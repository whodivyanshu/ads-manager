import { googleCampaigns, metaAdSets, metaCampaigns } from "@adcontrol/database";
import { AppError, ERROR_CODES, metaMinorToUnits, microsToUnits, type ExchangeRate } from "@adcontrol/shared";
import { and, eq, isNull, ne } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "./audit.service";
import type { EntityRef } from "./entities.service";
import { buildRateLookup, todayUtc } from "./fx.service";
import { getAllSettings, type AppSettingsShape } from "./settings.service";

type Ctx = Pick<AppContext, "db" | "redis" | "logger">;

/** Where a change originates. Automation and AI-originated changes are subject to the kill switch and hard limits. */
export type ChangeOrigin = "manual" | "automation" | "ai";

export interface SafetyCheck {
  rule: string;
  outcome: "pass" | "confirm" | "block";
  message: string;
}

export interface SafetyEvaluation {
  allowed: boolean;
  requiresConfirmation: boolean;
  checks: SafetyCheck[];
  reportingCurrency: string;
  rate: ExchangeRate | null;
  /** new budget expressed in the reporting currency (null if no FX rate) */
  newAmountReporting: number | null;
  changePercent: number | null;
}

export function originFromActor(actor: Actor, explicit?: ChangeOrigin): ChangeOrigin {
  if (explicit) return explicit;
  if (actor.type === "automation") return "automation";
  if (actor.type === "ai") return "ai";
  return "manual";
}

/** Throws when the kill switch is active for automated / AI originated changes. */
export async function assertKillSwitchOff(ctx: Ctx, origin: ChangeOrigin, settings?: AppSettingsShape) {
  if (origin === "manual") return;
  const s = settings ?? (await getAllSettings(ctx));
  if (s["automation.killSwitch"]) {
    throw new AppError(
      ERROR_CODES.KILL_SWITCH,
      `The automation kill switch is active${s["automation.killSwitchReason"] ? ` (${s["automation.killSwitchReason"]})` : ""}. Automated and AI-originated changes are blocked until it is turned off.`,
      423,
    );
  }
}

/** Sum of the account's active daily budgets in account units (shared Google budgets counted once). */
export async function accountDailyBudgetTotal(ctx: Pick<AppContext, "db">, adAccountId: string, platform: "meta" | "google", currency: string, exclude?: { level: string; id: string }) {
  let total = 0;
  if (platform === "meta") {
    const camps = await ctx.db
      .select({ id: metaCampaigns.id, daily: metaCampaigns.dailyBudget })
      .from(metaCampaigns)
      .where(and(eq(metaCampaigns.adAccountId, adAccountId), eq(metaCampaigns.status, "ACTIVE"), isNull(metaCampaigns.deletedAt)));
    const activeCampaigns = new Set(camps.map((c) => c.id));
    for (const c of camps) if (c.daily && !(exclude?.level === "campaign" && exclude.id === c.id)) total += metaMinorToUnits(c.daily, currency) ?? 0;
    const sets = await ctx.db
      .select({ id: metaAdSets.id, campaignId: metaAdSets.campaignId, daily: metaAdSets.dailyBudget })
      .from(metaAdSets)
      .where(and(eq(metaAdSets.adAccountId, adAccountId), eq(metaAdSets.status, "ACTIVE"), isNull(metaAdSets.deletedAt)));
    for (const s of sets) if (s.daily && activeCampaigns.has(s.campaignId) && !(exclude?.level === "ad_set" && exclude.id === s.id)) total += metaMinorToUnits(s.daily, currency) ?? 0;
  } else {
    const camps = await ctx.db
      .select({ id: googleCampaigns.id, budget: googleCampaigns.budgetResourceName, micros: googleCampaigns.budgetAmountMicros })
      .from(googleCampaigns)
      .where(and(eq(googleCampaigns.adAccountId, adAccountId), eq(googleCampaigns.status, "ENABLED"), isNull(googleCampaigns.deletedAt), ne(googleCampaigns.advertisingChannelType, "UNKNOWN")));
    const seen = new Set<string>();
    for (const c of camps) {
      if (exclude?.level === "campaign" && exclude.id === c.id) {
        if (c.budget) seen.add(c.budget);
        continue;
      }
      if (!c.micros || (c.budget && seen.has(c.budget))) continue;
      if (c.budget) seen.add(c.budget);
      total += microsToUnits(c.micros) ?? 0;
    }
  }
  return total;
}

/**
 * Evaluates every budget safety rule. Manual changes may be confirmed past soft limits; automation and AI
 * changes are blocked instead. Hard caps (max campaign budget) apply to everyone.
 */
export async function evaluateBudgetChange(
  ctx: Ctx,
  input: { ref: EntityRef; newAmount: number; budgetType: "daily" | "lifetime"; origin: ChangeOrigin; countTowardsAccount?: boolean },
): Promise<SafetyEvaluation> {
  const settings = await getAllSettings(ctx);
  const { ref, newAmount, budgetType, origin } = input;
  const automated = origin !== "manual";
  const checks: SafetyCheck[] = [];
  const reportingCurrency = settings["reporting.currency"];
  const lookup = await buildRateLookup(ctx, [ref.currency], reportingCurrency, todayUtc());
  const rate = ref.currency === reportingCurrency ? null : lookup.find(ref.currency, reportingCurrency, todayUtc());
  const toReporting = (v: number) => (ref.currency === reportingCurrency ? v : rate ? v * rate.rate : null);
  const newAmountReporting = toReporting(newAmount);
  const current = budgetType === "daily" ? ref.dailyBudget : ref.lifetimeBudget;
  const changePercent = current ? ((newAmount - current) / current) * 100 : null;

  if (!(newAmount > 0) || !Number.isFinite(newAmount)) checks.push({ rule: "positive", outcome: "block", message: "Budget must be a positive amount" });

  if (automated && settings["automation.killSwitch"]) checks.push({ rule: "kill_switch", outcome: "block", message: "Kill switch is active" });

  if (ref.currency !== reportingCurrency && !rate) {
    checks.push({
      rule: "fx_rate",
      outcome: automated ? "block" : "confirm",
      message: `No ${ref.currency}→${reportingCurrency} exchange rate available, so reporting-currency limits cannot be checked`,
    });
  }

  if (current === null) {
    checks.push({ rule: "unknown_current", outcome: automated ? "block" : "confirm", message: "Current budget is unknown locally – sync before changing" });
  } else if (changePercent !== null) {
    const maxInc = settings["safety.maxBudgetIncreasePercent"];
    if (changePercent > maxInc) {
      checks.push({
        rule: "max_increase_percent",
        outcome: automated ? "block" : "confirm",
        message: `Increase of ${changePercent.toFixed(1)}% exceeds the ${maxInc}% limit`,
      });
    }
    const confirmAbove = settings["safety.confirmChangesAbovePercent"];
    if (Math.abs(changePercent) > confirmAbove && !automated) {
      checks.push({ rule: "confirm_change_percent", outcome: "confirm", message: `Change of ${changePercent.toFixed(1)}% is above the ${confirmAbove}% confirmation threshold` });
    }
  }

  const maxCampaign = settings["safety.maxCampaignDailyBudget"];
  if (budgetType === "daily" && maxCampaign && newAmountReporting !== null && newAmountReporting > maxCampaign) {
    checks.push({
      rule: "max_campaign_daily_budget",
      outcome: "block",
      message: `New daily budget (${newAmountReporting.toFixed(2)} ${reportingCurrency}) exceeds the maximum of ${maxCampaign} ${reportingCurrency}`,
    });
  }

  const confirmBudgetAbove = settings["safety.confirmBudgetAbove"];
  if (confirmBudgetAbove && newAmountReporting !== null && newAmountReporting > confirmBudgetAbove && !automated) {
    checks.push({ rule: "confirm_budget_above", outcome: "confirm", message: `Budgets above ${confirmBudgetAbove} ${reportingCurrency} need confirmation` });
  }

  const maxAccount = settings["safety.maxDailyAccountSpend"];
  if (budgetType === "daily" && maxAccount && input.countTowardsAccount !== false) {
    const others = await accountDailyBudgetTotal(ctx, ref.adAccountId, ref.platform, ref.currency, { level: ref.level, id: ref.id });
    const projected = toReporting(others + newAmount);
    if (projected !== null && projected > maxAccount) {
      checks.push({
        rule: "max_daily_account_spend",
        outcome: automated ? "block" : "confirm",
        message: `Active daily budgets in this account would total ${projected.toFixed(2)} ${reportingCurrency}, above the ${maxAccount} ${reportingCurrency} account limit`,
      });
    }
  }

  if (ref.budgetShared) {
    checks.push({ rule: "shared_budget", outcome: automated ? "block" : "confirm", message: "This is a shared budget – the change affects every campaign that uses it" });
  }

  if (checks.length === 0) checks.push({ rule: "all", outcome: "pass", message: "All safety checks passed" });
  return {
    allowed: !checks.some((c) => c.outcome === "block"),
    requiresConfirmation: checks.some((c) => c.outcome === "confirm"),
    checks,
    reportingCurrency,
    rate,
    newAmountReporting,
    changePercent,
  };
}

/** Throws SAFETY_BLOCKED / CONFIRMATION_REQUIRED and records a "blocked" audit entry. */
export async function enforceSafety(ctx: Ctx, actor: Actor, evaluation: SafetyEvaluation, opts: { confirm: boolean; ref: EntityRef; action: string; newValues: Record<string, unknown> }) {
  if (!evaluation.allowed) {
    const reasons = evaluation.checks.filter((c) => c.outcome === "block").map((c) => c.message);
    await recordAudit(ctx, actor, {
      platform: opts.ref.platform,
      adAccountId: opts.ref.adAccountId,
      resourceType: opts.ref.level,
      resourceId: /^[0-9a-f-]{36}$/i.test(opts.ref.id) && !opts.ref.id.startsWith("00000000") ? opts.ref.id : null,
      externalResourceId: opts.ref.externalId,
      resourceName: opts.ref.name,
      action: opts.action,
      newValues: opts.newValues,
      result: "blocked",
      error: reasons.join("; "),
    });
    throw new AppError(ERROR_CODES.SAFETY_BLOCKED, `Blocked by safety rules: ${reasons.join("; ")}`, 422, { checks: evaluation.checks });
  }
  if (evaluation.requiresConfirmation && !opts.confirm) {
    throw new AppError(ERROR_CODES.CONFIRMATION_REQUIRED, "This change needs explicit confirmation", 409, { checks: evaluation.checks, changePercent: evaluation.changePercent });
  }
}

/** Safety evaluation for a budget on a NEW entity (no previous value → no percentage rules). */
export async function evaluateNewBudget(
  ctx: Ctx,
  input: { adAccountId: string; platform: "meta" | "google"; currency: string; amount: number; budgetType: "daily" | "lifetime"; level: "campaign" | "ad_set"; origin: ChangeOrigin; active: boolean },
) {
  const ref: EntityRef = {
    id: "00000000-0000-0000-0000-000000000000",
    level: input.level,
    platform: input.platform,
    adAccountId: input.adAccountId,
    externalId: "new",
    resourceName: null,
    name: "new",
    status: input.active ? "ACTIVE" : "PAUSED",
    campaignId: null,
    campaignExternalId: null,
    dailyBudget: input.budgetType === "daily" ? input.amount : null,
    lifetimeBudget: input.budgetType === "lifetime" ? input.amount : null,
    budgetResourceName: null,
    budgetShared: false,
    currency: input.currency,
    insightsEntityId: "new",
    insightsLevel: input.level,
  };
  return evaluateBudgetChange(ctx, { ref, newAmount: input.amount, budgetType: input.budgetType, origin: input.origin, countTowardsAccount: input.active });
}

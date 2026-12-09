import { automationExecutions, automationRules } from "@adcontrol/database";
import { AppError, ERROR_CODES, percentChange, type EntityLevel, type MetricsWithDerived, type Platform } from "@adcontrol/shared";
import { and, eq, gte, inArray, isNull, lte, notInArray, or } from "drizzle-orm";
import { randomUUID } from "node:crypto";
import type { Actor, AppContext } from "../context";
import { metricsByEntity } from "../services/analytics.service";
import { changeBudget, setEntityStatus } from "../services/changes.service";
import { listCampaigns, listGoogleAdGroups, listGoogleAds, listGoogleKeywords, listMetaAdSets, listMetaAds } from "../services/entities.service";
import { buildRateLookup, todayUtc } from "../services/fx.service";
import { notify } from "../services/notifications.service";
import { resolveScope } from "../services/scope.service";
import { getAllSettings } from "../services/settings.service";
import { createProposal } from "./proposals.service";
import { getRule } from "./rules.service";

type Rule = Awaited<ReturnType<typeof getRule>>;

export interface Candidate {
  id: string;
  platform: Platform;
  level: EntityLevel;
  adAccountId: string;
  accountName: string;
  externalId: string;
  insightsEntityId: string;
  name: string;
  configuredStatus: string;
  deliveryStatus: string | null;
  deliveryTone: string;
  approvalDisapproved: boolean;
  currency: string;
  budget: { amount: number | null; type: "daily" | "lifetime" | null; editable: boolean } | null;
  metrics: MetricsWithDerived & { frequency?: number | null; searchImpressionShare?: number | null };
}

export interface ConditionResult {
  metric: string;
  operator: string;
  threshold: number;
  actual: number | null;
  passed: boolean;
}

const CURRENCY_METRICS = new Set(["spend", "conversion_value", "cpc", "cpm", "cpa"]);

export function compare(actual: number | null, op: string, threshold: number): boolean {
  if (actual === null || !Number.isFinite(actual)) return false; // not computable never matches
  switch (op) {
    case "gt":
      return actual > threshold;
    case "gte":
      return actual >= threshold;
    case "lt":
      return actual < threshold;
    case "lte":
      return actual <= threshold;
    case "eq":
      return Math.abs(actual - threshold) < 1e-9;
    case "neq":
      return Math.abs(actual - threshold) >= 1e-9;
    default:
      return false;
  }
}

export function metricValue(c: Candidate, metric: string, prev: MetricsWithDerived | undefined, fx: (v: number | null) => number | null): number | null {
  const m = c.metrics;
  const pct = (cur: number | null, p: number | null | undefined) => {
    const v = percentChange(cur, p ?? null);
    return v === null ? null : v * 100;
  };
  const raw = (() => {
    switch (metric) {
      case "spend":
        return m.spend;
      case "impressions":
        return m.impressions;
      case "clicks":
        return m.clicks;
      case "conversions":
        return m.conversions;
      case "conversion_value":
        return m.conversionValue;
      case "ctr":
        return m.ctr === null ? null : m.ctr * 100;
      case "cpc":
        return m.cpc;
      case "cpm":
        return m.cpm;
      case "cpa":
        return m.cpa;
      case "roas":
        return m.roas;
      case "conversion_rate":
        return m.conversionRate === null ? null : m.conversionRate * 100;
      case "frequency":
        return m.frequency ?? null;
      case "search_impression_share":
        return m.searchImpressionShare == null ? null : m.searchImpressionShare * 100;
      case "ctr_change_pct":
        return pct(m.ctr, prev?.ctr);
      case "cpa_change_pct":
        return pct(m.cpa, prev?.cpa);
      case "roas_change_pct":
        return pct(m.roas, prev?.roas);
      case "cpc_change_pct":
        return pct(m.cpc, prev?.cpc);
      case "is_disapproved":
        return c.approvalDisapproved ? 1 : 0;
      case "is_not_delivering":
        return c.configuredStatus === "active" && c.deliveryTone !== "success" && c.deliveryTone !== "info" ? 1 : 0;
      default:
        return null;
    }
  })();
  return CURRENCY_METRICS.has(metric) ? fx(raw) : raw;
}

async function loadCandidates(ctx: AppContext, rule: Rule, accountIds: string[], range: { from: string; to: string }): Promise<Candidate[]> {
  const toCandidate = (r: {
    id: string;
    platform: Platform;
    level: EntityLevel;
    adAccountId: string;
    accountName: string;
    externalId: string;
    name: string;
    configuredStatus: string;
    deliveryStatus: string | null;
    deliveryTone: string;
    currency: string;
    budget: { amount: number | null; type: "daily" | "lifetime" | null; editable: boolean } | null;
    metrics: Candidate["metrics"];
    extra?: Record<string, unknown>;
  }): Candidate => ({
    ...r,
    insightsEntityId: r.externalId,
    approvalDisapproved: r.deliveryStatus === "DISAPPROVED" || r.extra?.approvalStatus === "DISAPPROVED",
  });
  const filters = { accountIds, preset: "custom" as const, from: range.from, to: range.to };
  switch (rule.level) {
    case "campaign":
      return (await listCampaigns(ctx, filters, { status: "all" })).rows.map(toCandidate);
    case "ad_set":
      return (await listMetaAdSets(ctx, { accountIds, range })).map(toCandidate);
    case "ad_group":
      return (await listGoogleAdGroups(ctx, { accountIds, range })).map(toCandidate);
    case "ad":
      return [...(await listMetaAds(ctx, { accountIds, range })), ...(await listGoogleAds(ctx, { accountIds, range }))].map(toCandidate);
    case "keyword":
      return (await listGoogleKeywords(ctx, { accountIds, range, negative: false })).map((k) => ({
        id: k.id,
        platform: "google" as const,
        level: "keyword" as const,
        adAccountId: k.adAccountId,
        accountName: k.accountName,
        externalId: k.criterionId,
        insightsEntityId: k.insightsEntityId,
        name: `${k.text} [${k.matchType}]`,
        configuredStatus: k.configuredStatus,
        deliveryStatus: k.systemServingStatus,
        deliveryTone: k.systemServingStatus === "RARELY_SERVED" ? "warning" : "success",
        approvalDisapproved: k.approvalStatus === "DISAPPROVED",
        currency: k.currency,
        budget: null,
        metrics: k.metrics!,
      }));
    default:
      return [];
  }
}

export interface PlannedAction {
  candidate: Pick<Candidate, "id" | "name" | "platform" | "level" | "adAccountId" | "accountName" | "externalId" | "currency">;
  action: Record<string, unknown>;
  conditionResults: ConditionResult[];
  metrics: Record<string, number | null>;
  reason: string;
}

export interface RuleRunSummary {
  runId: string;
  ruleId: string;
  ruleName: string;
  dryRun: boolean;
  range: { from: string; to: string };
  reportingCurrency: string;
  evaluated: number;
  matched: number;
  planned: PlannedAction[];
  skipped: { entity: string; reason: string }[];
  executed: { entity: string; status: string; error?: string }[];
}

const REASON_OPERATOR: Record<string, string> = { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", neq: "≠" };
const REASON_METRIC: Record<string, string> = {
  spend: "spend",
  conversion_value: "conversion value",
  conversion_rate: "conversion rate %",
  search_impression_share: "search impression share %",
  ctr: "CTR %",
  cpc: "CPC",
  cpm: "CPM",
  cpa: "CPA",
  roas: "ROAS",
  ctr_change_pct: "CTR change %",
  cpa_change_pct: "CPA change %",
  roas_change_pct: "ROAS change %",
  cpc_change_pct: "CPC change %",
  is_disapproved: "disapproved",
  is_not_delivering: "not delivering",
};
function fmtReasonNumber(v: number | null | undefined) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "n/a";
  return Math.abs(v) >= 100 ? Math.round(v).toLocaleString("en-US") : String(Math.round(v * 100) / 100);
}

function statusEligible(action: string, configured: string) {
  if (action === "enable") return configured === "paused";
  if (action === "notify") return configured === "active" || configured === "paused";
  return configured === "active";
}

/** Evaluate one rule. dryRun returns what would happen without writing anything. */
export async function evaluateRule(ctx: AppContext, ruleId: string, opts: { dryRun?: boolean } = {}): Promise<RuleRunSummary> {
  const rule = await getRule(ctx, ruleId);
  const runId = randomUUID();
  const scope = await resolveScope(ctx, {
    preset: rule.lookbackPreset as never,
    platforms: rule.platform ? [rule.platform] : undefined,
    brandIds: rule.brandId ? [rule.brandId] : undefined,
    accountIds: rule.adAccountIds.length ? rule.adAccountIds : undefined,
    compare: true,
  });
  const levelPlatform: Partial<Record<EntityLevel, Platform>> = { ad_set: "meta", ad_group: "google", keyword: "google" };
  const accounts = scope.accounts.filter((a) => !levelPlatform[rule.level] || a.platform === levelPlatform[rule.level]);
  const accountIds = accounts.map((a) => a.id);
  const summary: RuleRunSummary = {
    runId,
    ruleId,
    ruleName: rule.name,
    dryRun: !!opts.dryRun,
    range: scope.range,
    reportingCurrency: scope.reportingCurrency,
    evaluated: 0,
    matched: 0,
    planned: [],
    skipped: [],
    executed: [],
  };
  if (!accountIds.length) return summary;

  let candidates = await loadCandidates(ctx, rule, accountIds, scope.range);
  const action = rule.action;
  candidates = candidates.filter((c) => statusEligible(action.type, c.configuredStatus));
  if (rule.nameContains) {
    const q = rule.nameContains.toLowerCase();
    candidates = candidates.filter((c) => c.name.toLowerCase().includes(q));
  }
  summary.evaluated = candidates.length;

  const needsPrev = rule.conditions.some((c) => c.metric.endsWith("_change_pct"));
  const prevMap = needsPrev && scope.previous ? await metricsByEntity(ctx, accountIds, rule.level === "ad_set" ? "ad_set" : (rule.level as never), scope.previous) : new Map();
  const currencies = [...new Set(candidates.map((c) => c.currency))];
  const lookup = await buildRateLookup(ctx, currencies, scope.reportingCurrency, todayUtc());
  const rateFor = (currency: string) => (currency === scope.reportingCurrency ? 1 : (lookup.find(currency, scope.reportingCurrency, scope.range.to)?.rate ?? null));

  const matched: { c: Candidate; results: ConditionResult[]; values: Record<string, number | null> }[] = [];
  for (const c of candidates) {
    const rate = rateFor(c.currency);
    const fx = (v: number | null) => (v === null ? null : rate === null ? null : v * rate);
    const spendRep = fx(c.metrics.spend);
    if (rule.minSpend !== null && (spendRep === null || spendRep < Number(rule.minSpend))) continue;
    if (rule.minImpressions !== null && c.metrics.impressions < rule.minImpressions) continue;
    if (rule.minClicks !== null && c.metrics.clicks < rule.minClicks) continue;
    const prev = prevMap.get(`${c.adAccountId}|${c.insightsEntityId}`);
    const results = rule.conditions.map((cond) => {
      const actual = metricValue(c, cond.metric, prev, fx);
      return { metric: cond.metric, operator: cond.operator, threshold: cond.value, actual: actual === null ? null : Math.round(actual * 10000) / 10000, passed: compare(actual, cond.operator, cond.value) };
    });
    const ok = rule.conditionLogic === "or" ? results.some((r) => r.passed) : results.every((r) => r.passed);
    if (!ok) continue;
    if (rate === null && rule.conditions.some((x) => CURRENCY_METRICS.has(x.metric))) {
      summary.skipped.push({ entity: c.name, reason: `No ${c.currency}→${scope.reportingCurrency} exchange rate` });
      continue;
    }
    matched.push({ c, results, values: Object.fromEntries(results.map((r) => [r.metric, r.actual])) });
  }
  summary.matched = matched.length;
  matched.sort((a, b) => b.c.metrics.spend - a.c.metrics.spend);

  // Cooldown: skip entities this rule acted on recently (any non-terminal-negative state).
  const since = new Date(Date.now() - rule.cooldownMinutes * 60_000);
  const recent = matched.length
    ? await ctx.db
        .select({ entityId: automationExecutions.entityId })
        .from(automationExecutions)
        .where(
          and(
            eq(automationExecutions.ruleId, rule.id),
            gte(automationExecutions.createdAt, since),
            inArray(
              automationExecutions.entityId,
              matched.map((m) => m.c.id),
            ),
            notInArray(automationExecutions.status, ["skipped", "rejected", "expired"]),
          ),
        )
    : [];
  const cooling = new Set(recent.map((r) => r.entityId));

  for (const m of matched) {
    if (summary.planned.length >= rule.maxActionsPerRun) {
      summary.skipped.push({ entity: m.c.name, reason: `Max ${rule.maxActionsPerRun} actions per run reached` });
      continue;
    }
    if (cooling.has(m.c.id)) {
      summary.skipped.push({ entity: m.c.name, reason: `Cooldown (${rule.cooldownMinutes} min) still active` });
      continue;
    }
    const planned = planAction(rule, m.c, rateFor(m.c.currency));
    if ("skip" in planned) {
      summary.skipped.push({ entity: m.c.name, reason: planned.skip });
      continue;
    }
    const reason = `${rule.name}: ${m.results
      .filter((r) => r.passed)
      .map((r) => `${REASON_METRIC[r.metric] ?? r.metric} ${fmtReasonNumber(r.actual)} ${REASON_OPERATOR[r.operator] ?? r.operator} ${fmtReasonNumber(r.threshold)}`)
      .join(rule.conditionLogic === "or" ? " or " : " and ")} (${scope.range.from} → ${scope.range.to}, ${scope.reportingCurrency})`;
    summary.planned.push({
      candidate: { id: m.c.id, name: m.c.name, platform: m.c.platform, level: m.c.level, adAccountId: m.c.adAccountId, accountName: m.c.accountName, externalId: m.c.externalId, currency: m.c.currency },
      action: planned.action,
      conditionResults: m.results,
      metrics: { ...m.values, spend: m.c.metrics.spend, impressions: m.c.metrics.impressions, clicks: m.c.metrics.clicks, conversions: m.c.metrics.conversions },
      reason,
    });
  }

  if (opts.dryRun) return summary;

  const bucket = Math.floor(Date.now() / (rule.cooldownMinutes * 60_000));
  for (const p of summary.planned) {
    const dedupeKey = `${rule.id}:${p.candidate.id}:${String(p.action.type)}:${bucket}`;
    const [exec] = await ctx.db
      .insert(automationExecutions)
      .values({
        ruleId: rule.id,
        runId,
        status: "running",
        mode: rule.mode,
        platform: p.candidate.platform,
        adAccountId: p.candidate.adAccountId,
        level: p.candidate.level,
        entityId: p.candidate.id,
        entityExternalId: p.candidate.externalId,
        entityName: p.candidate.name,
        action: p.action,
        metricsSnapshot: { ...p.metrics, currency: p.candidate.currency, reportingCurrency: scope.reportingCurrency, range: scope.range },
        conditionResults: p.conditionResults,
        reason: p.reason,
        dedupeKey,
      })
      .onConflictDoNothing()
      .returning({ id: automationExecutions.id });
    if (!exec) {
      summary.executed.push({ entity: p.candidate.name, status: "deduplicated" });
      continue;
    }
    const status = await carryOut(ctx, rule, p, exec.id);
    summary.executed.push({ entity: p.candidate.name, ...status });
  }

  const now = new Date();
  await ctx.db
    .update(automationRules)
    .set({ lastEvaluatedAt: now, nextEvaluationAt: new Date(now.getTime() + rule.evaluationIntervalMinutes * 60_000) })
    .where(eq(automationRules.id, rule.id));

  const failures = summary.executed.filter((e) => e.status === "failed" || e.status === "blocked");
  const done = summary.executed.filter((e) => e.status === "succeeded");
  if (done.length || failures.length) {
    await notify(ctx, {
      type: "automation.run",
      severity: failures.length ? "warning" : "success",
      title: `Rule "${rule.name}": ${done.length} change(s) applied${failures.length ? `, ${failures.length} failed/blocked` : ""}`,
      body: [...done, ...failures].map((e) => `${e.entity}: ${e.status}${e.error ? ` – ${e.error}` : ""}`).join("\n").slice(0, 2000),
      link: `/automations/${rule.id}`,
    });
  }
  return summary;
}

/** Computes the concrete change. Budget changes are always bounded by the rule's ceiling/floor. */
function planAction(rule: Rule, c: Candidate, rateToReporting: number | null): { action: Record<string, unknown> } | { skip: string } {
  const a = rule.action;
  if (a.type === "pause") return { action: { type: "pause", status: "paused" } };
  if (a.type === "enable") return { action: { type: "enable", status: "active" } };
  if (a.type === "notify") return { action: { type: "notify" } };
  if (!c.budget || c.budget.amount === null || !c.budget.editable || !c.budget.type) return { skip: "No editable budget on this entity (e.g. ad set budget campaign or shared budget)" };
  if (!a.percent) return { skip: "Budget rule has no percentage" };
  const current = c.budget.amount;
  // Ceiling/floor are in the reporting currency → convert into the account currency.
  const toAccount = (v: number | undefined) => (v === undefined ? undefined : rateToReporting ? v / rateToReporting : null);
  if (a.type === "increase_budget") {
    const ceiling = toAccount(a.maxBudget);
    if (ceiling === undefined || ceiling === null) return { skip: "Budget increases require a convertible maximum budget (never unbounded)" };
    let next = current * (1 + a.percent / 100);
    next = Math.min(next, ceiling);
    next = Math.round(next * 100) / 100;
    if (next <= current + 0.005) return { skip: `Budget already at or above the ceiling (${ceiling.toFixed(2)} ${c.currency})` };
    return { action: { type: "increase_budget", budgetType: c.budget.type, from: current, amount: next, currency: c.currency, percent: a.percent, ceiling } };
  }
  const floor = toAccount(a.minBudget) ?? 1;
  if (floor === null) return { skip: "Minimum budget could not be converted to the account currency" };
  let next = current * (1 - a.percent / 100);
  next = Math.max(next, floor);
  next = Math.round(next * 100) / 100;
  if (next >= current - 0.005) return { skip: `Budget already at or below the floor (${floor.toFixed(2)} ${c.currency})` };
  return { action: { type: "decrease_budget", budgetType: c.budget.type, from: current, amount: next, currency: c.currency, percent: a.percent, floor } };
}

async function carryOut(ctx: AppContext, rule: Rule, p: PlannedAction, executionId: string): Promise<{ status: string; error?: string }> {
  const type = String(p.action.type);
  const setStatus = async (status: string, extra: Partial<typeof automationExecutions.$inferInsert> = {}) => {
    await ctx.db.update(automationExecutions).set({ status, ...extra }).where(eq(automationExecutions.id, executionId));
  };
  if (type === "notify") {
    await notify(ctx, {
      type: "automation.alert",
      severity: "warning",
      title: `${rule.name}: ${p.candidate.name}`,
      body: p.reason,
      link: `/automations/${rule.id}`,
      dedupeKey: `automation:${rule.id}:${p.candidate.id}`,
      dedupeWindowMinutes: rule.cooldownMinutes,
    });
    await setStatus("notified", { executedAt: new Date() });
    return { status: "notified" };
  }
  const changeType = type === "pause" || type === "enable" ? "set_status" : "change_budget";
  const payload =
    changeType === "set_status" ? { status: p.action.status } : { amount: p.action.amount, budgetType: p.action.budgetType, currency: p.action.currency, from: p.action.from };
  if (rule.mode !== "auto") {
    const proposal = await createProposal(ctx, {
      source: "automation",
      platform: p.candidate.platform,
      adAccountId: p.candidate.adAccountId,
      level: p.candidate.level,
      entityId: p.candidate.id,
      entityExternalId: p.candidate.externalId,
      entityName: p.candidate.name,
      changeType,
      payload,
      previousValues: changeType === "change_budget" ? { amount: p.action.from, budgetType: p.action.budgetType } : null,
      rationale: p.reason,
      automationExecutionId: executionId,
      ttlHours: Math.max(6, Math.min(72, rule.cooldownMinutes / 60)),
    });
    await setStatus("pending_approval", { proposalId: proposal.id });
    return { status: "pending_approval" };
  }
  const actor: Actor = { type: "automation", label: `rule:${rule.name}`, automationExecutionId: executionId };
  try {
    const result =
      changeType === "set_status"
        ? await setEntityStatus(ctx, actor, { level: p.candidate.level, id: p.candidate.id, status: p.action.status as "active" | "paused", reason: p.reason, origin: "automation" })
        : await changeBudget(ctx, actor, { level: p.candidate.level, id: p.candidate.id, amount: Number(p.action.amount), budgetType: p.action.budgetType as "daily" | "lifetime", reason: p.reason, origin: "automation" });
    await setStatus("succeeded", { executedAt: new Date(), result: result as unknown as Record<string, unknown> });
    return { status: "succeeded" };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    const blocked = err instanceof AppError && (err.code === ERROR_CODES.SAFETY_BLOCKED || err.code === ERROR_CODES.KILL_SWITCH || err.code === ERROR_CODES.CONFIRMATION_REQUIRED);
    await setStatus(blocked ? "blocked" : "failed", { error: message.slice(0, 2000), executedAt: new Date() });
    return { status: blocked ? "blocked" : "failed", error: message };
  }
}

/** Called by the worker scheduler: evaluates every enabled rule that is due. */
export async function evaluateDueRules(ctx: AppContext): Promise<{ evaluated: number; skipped: number }> {
  const settings = await getAllSettings(ctx);
  const now = new Date();
  const due = await ctx.db
    .select({ id: automationRules.id, mode: automationRules.mode, interval: automationRules.evaluationIntervalMinutes })
    .from(automationRules)
    .where(and(eq(automationRules.enabled, true), isNull(automationRules.deletedAt), or(isNull(automationRules.nextEvaluationAt), lte(automationRules.nextEvaluationAt, now))));
  let evaluated = 0,
    skipped = 0;
  for (const r of due) {
    if (r.mode === "auto" && settings["automation.killSwitch"]) {
      // Auto rules do nothing while the kill switch is on; suggestion rules may still create proposals.
      await ctx.db.update(automationRules).set({ nextEvaluationAt: new Date(now.getTime() + r.interval * 60_000) }).where(eq(automationRules.id, r.id));
      skipped++;
      continue;
    }
    const lockKey = `adcontrol:lock:automation-rule:${r.id}`;
    const got = await ctx.redis.set(lockKey, "1", "EX", 900, "NX");
    if (!got) {
      skipped++;
      continue;
    }
    try {
      await evaluateRule(ctx, r.id);
      evaluated++;
    } catch (err) {
      ctx.logger.error({ err: err instanceof Error ? err.message : String(err), ruleId: r.id }, "automation rule evaluation failed");
      await ctx.db.update(automationRules).set({ nextEvaluationAt: new Date(now.getTime() + r.interval * 60_000) }).where(eq(automationRules.id, r.id));
    } finally {
      await ctx.redis.del(lockKey);
    }
  }
  return { evaluated, skipped };
}

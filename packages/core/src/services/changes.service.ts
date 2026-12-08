import { googleAdGroups, googleAds, googleAssetGroups, googleCampaigns, googleKeywords, metaAdSets, metaAds, metaCampaigns } from "@adcontrol/database";
import { AppError, ERROR_CODES, metaMinorToUnits, microsToUnits, notSupported, unitsToMetaMinor, unitsToMicros, type EntityLevel } from "@adcontrol/shared";
import { eq } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { isProviderError } from "../errors";
import { gaqlString } from "../integrations/google/google.gaql";
import {
  setAdGroupAdStatus,
  setAdGroupStatus,
  setAssetGroupStatus,
  setCampaignBudgetAmount,
  setCampaignStatus,
  setKeywordStatus,
  type GoogleStatusValue,
} from "../integrations/google/google.mutations";
import { updateMetaObject } from "../integrations/meta/meta.resources";
import { recordAudit } from "./audit.service";
import { getAccountOrThrow, googleClientForAccount, markConnectionFailed, metaClientForAccount } from "./connections.service";
import { getEntityRef, type EntityRef } from "./entities.service";
import { assertKillSwitchOff, enforceSafety, evaluateBudgetChange, originFromActor, type ChangeOrigin, type SafetyEvaluation } from "./safety.service";
import { scheduleRefreshAfterMutation } from "./sync.service";

export interface ChangeResult {
  ok: boolean;
  /** true when a read-back from the provider confirmed the new value */
  verified: boolean;
  entity: { id: string; level: EntityLevel; platform: "meta" | "google"; name: string; externalId: string; adAccountId: string };
  previous: Record<string, unknown>;
  current: Record<string, unknown>;
  auditId: string | null;
  warnings: string[];
  safety?: SafetyEvaluation;
}

function entitySummary(ref: EntityRef): ChangeResult["entity"] {
  return { id: ref.id, level: ref.level, platform: ref.platform, name: ref.name, externalId: ref.externalId, adAccountId: ref.adAccountId };
}

const META_STATUS = { active: "ACTIVE", paused: "PAUSED" } as const;
const GOOGLE_STATUS = { active: "ENABLED", paused: "PAUSED" } as const;

// ------------------------------------------------------------------ local DB updates

async function updateLocal(ctx: Pick<AppContext, "db">, ref: EntityRef, values: { status?: string; delivery?: string | null; dailyMinor?: number | null; lifetimeMinor?: number | null; budgetMicros?: number }) {
  const now = new Date();
  if (ref.platform === "meta") {
    const set: Record<string, unknown> = { lastSyncedAt: now };
    if (values.status) set.status = values.status;
    if (values.delivery !== undefined) set.effectiveStatus = values.delivery;
    if (values.dailyMinor !== undefined) set.dailyBudget = values.dailyMinor;
    if (values.lifetimeMinor !== undefined) set.lifetimeBudget = values.lifetimeMinor;
    if (ref.level === "campaign") await ctx.db.update(metaCampaigns).set(set).where(eq(metaCampaigns.id, ref.id));
    else if (ref.level === "ad_set") await ctx.db.update(metaAdSets).set(set).where(eq(metaAdSets.id, ref.id));
    else if (ref.level === "ad") await ctx.db.update(metaAds).set(set).where(eq(metaAds.id, ref.id));
    return;
  }
  const set: Record<string, unknown> = { lastSyncedAt: now };
  if (values.status) set.status = values.status;
  if (values.delivery !== undefined && ref.level !== "keyword") set.primaryStatus = values.delivery;
  switch (ref.level) {
    case "campaign":
      if (values.budgetMicros !== undefined) {
        // Shared budgets: update every campaign using the same budget resource.
        if (ref.budgetResourceName) await ctx.db.update(googleCampaigns).set({ budgetAmountMicros: values.budgetMicros }).where(eq(googleCampaigns.budgetResourceName, ref.budgetResourceName));
      }
      await ctx.db.update(googleCampaigns).set(set).where(eq(googleCampaigns.id, ref.id));
      break;
    case "ad_group":
      await ctx.db.update(googleAdGroups).set(set).where(eq(googleAdGroups.id, ref.id));
      break;
    case "ad":
      await ctx.db.update(googleAds).set(set).where(eq(googleAds.id, ref.id));
      break;
    case "keyword":
      await ctx.db.update(googleKeywords).set(set).where(eq(googleKeywords.id, ref.id));
      break;
    case "asset_group":
      await ctx.db.update(googleAssetGroups).set(set).where(eq(googleAssetGroups.id, ref.id));
      break;
    default:
      break;
  }
}

// ------------------------------------------------------------------ read-back helpers

async function metaReadBack(ctx: AppContext, ref: EntityRef) {
  const account = await getAccountOrThrow(ctx, ref.adAccountId);
  const client = await metaClientForAccount(ctx, account);
  const fields = ref.level === "ad" ? "status,effective_status" : "status,effective_status,daily_budget,lifetime_budget";
  return client.get<{ status?: string; effective_status?: string; daily_budget?: string; lifetime_budget?: string }>(ref.externalId, { fields }, `${ref.level}.readback`);
}

async function googleReadBack(ctx: AppContext, ref: EntityRef): Promise<{ status?: string; primaryStatus?: string; budgetMicros?: number }> {
  const account = await getAccountOrThrow(ctx, ref.adAccountId);
  const client = await googleClientForAccount(ctx, account);
  const cid = account.externalId;
  const q: Record<string, string> = {
    campaign: `SELECT campaign.id, campaign.status, campaign.primary_status, campaign_budget.amount_micros FROM campaign WHERE campaign.id = ${Number(ref.externalId)}`,
    ad_group: `SELECT ad_group.id, ad_group.status, ad_group.primary_status FROM ad_group WHERE ad_group.id = ${Number(ref.externalId)}`,
    ad: `SELECT ad_group_ad.status, ad_group_ad.primary_status FROM ad_group_ad WHERE ad_group_ad.resource_name = ${gaqlString(ref.resourceName ?? "")}`,
    keyword: `SELECT ad_group_criterion.status FROM ad_group_criterion WHERE ad_group_criterion.resource_name = ${gaqlString(ref.resourceName ?? "")}`,
    asset_group: `SELECT asset_group.id, asset_group.status, asset_group.primary_status FROM asset_group WHERE asset_group.id = ${Number(ref.externalId)}`,
  };
  const query = q[ref.level];
  if (!query) return {};
  const rows = await client.search<Record<string, Record<string, unknown>>>(cid, query, { operation: `${ref.level}.readback` });
  const r = rows[0];
  if (!r) return {};
  const key = { campaign: "campaign", ad_group: "adGroup", ad: "adGroupAd", keyword: "adGroupCriterion", asset_group: "assetGroup" }[ref.level as "campaign"]!;
  const obj = r[key] ?? {};
  return {
    status: obj.status as string | undefined,
    primaryStatus: obj.primaryStatus as string | undefined,
    budgetMicros: r.campaignBudget?.amountMicros !== undefined ? Number(r.campaignBudget.amountMicros) : undefined,
  };
}

async function handleProviderFailure(ctx: AppContext, ref: EntityRef, err: unknown) {
  if (isProviderError(err) && err.kind === "auth") {
    const account = await getAccountOrThrow(ctx, ref.adAccountId).catch(() => null);
    if (account?.connectionId) await markConnectionFailed(ctx, account.connectionId, err);
  }
}

function errorMessage(err: unknown) {
  if (isProviderError(err)) return err.userMessage ?? err.message;
  return err instanceof Error ? err.message : String(err);
}

// ------------------------------------------------------------------ status

export interface SetStatusRequest {
  level: EntityLevel;
  id: string;
  status: "active" | "paused";
  reason?: string;
  origin?: ChangeOrigin;
}

export async function setEntityStatus(ctx: AppContext, actor: Actor, req: SetStatusRequest): Promise<ChangeResult> {
  const origin = originFromActor(actor, req.origin);
  const ref = await getEntityRef(ctx, req.level, req.id);
  const previous = { status: ref.status };
  const action = `${ref.level}.status.${req.status === "active" ? "enable" : "pause"}`;
  try {
    await assertKillSwitchOff(ctx, origin);
  } catch (err) {
    await recordAudit(ctx, actor, { platform: ref.platform, adAccountId: ref.adAccountId, resourceType: ref.level, resourceId: ref.id, externalResourceId: ref.externalId, resourceName: ref.name, action, previousValues: previous, newValues: { status: req.status, reason: req.reason }, result: "blocked", error: errorMessage(err) });
    throw err;
  }
  if (ref.platform === "meta" && !["campaign", "ad_set", "ad"].includes(ref.level)) throw notSupported(`Meta has no ${ref.level} level`);
  if (["REMOVED", "DELETED", "ARCHIVED"].includes(ref.status)) throw new AppError(ERROR_CODES.VALIDATION, `Cannot change the status of a ${ref.status.toLowerCase()} ${ref.level.replace("_", " ")}`, 422);

  const account = await getAccountOrThrow(ctx, ref.adAccountId);
  const warnings: string[] = [];
  let current: Record<string, unknown> = {};
  let verified = false;
  try {
    if (ref.platform === "meta") {
      const target = META_STATUS[req.status];
      const client = await metaClientForAccount(ctx, account);
      await updateMetaObject(client, ref.externalId, { status: target }, `${ref.level}.status`);
      const rb = await metaReadBack(ctx, ref);
      verified = rb.status === target;
      current = { status: rb.status, deliveryStatus: rb.effective_status };
      await updateLocal(ctx, ref, { status: rb.status ?? target, delivery: rb.effective_status ?? null });
    } else {
      const target = GOOGLE_STATUS[req.status] as GoogleStatusValue;
      const client = await googleClientForAccount(ctx, account);
      const cid = account.externalId;
      const rn = ref.resourceName!;
      if (ref.level === "campaign") await setCampaignStatus(client, cid, rn, target);
      else if (ref.level === "ad_group") await setAdGroupStatus(client, cid, rn, target);
      else if (ref.level === "ad") await setAdGroupAdStatus(client, cid, rn, target);
      else if (ref.level === "keyword") await setKeywordStatus(client, cid, rn, target);
      else if (ref.level === "asset_group") await setAssetGroupStatus(client, cid, rn, target);
      else throw notSupported(`Status changes are not supported for Google ${ref.level}`);
      const rb = await googleReadBack(ctx, ref);
      verified = rb.status === target;
      current = { status: rb.status, deliveryStatus: rb.primaryStatus };
      await updateLocal(ctx, ref, { status: rb.status ?? target, delivery: rb.primaryStatus ?? null });
    }
    if (!verified) warnings.push("The provider accepted the change but the read-back returned a different value. A refresh has been scheduled.");
  } catch (err) {
    await handleProviderFailure(ctx, ref, err);
    await recordAudit(ctx, actor, {
      platform: ref.platform,
      adAccountId: ref.adAccountId,
      resourceType: ref.level,
      resourceId: ref.id,
      externalResourceId: ref.externalId,
      resourceName: ref.name,
      action,
      previousValues: previous,
      newValues: { status: req.status, reason: req.reason },
      result: "failure",
      error: errorMessage(err),
      providerRequestId: isProviderError(err) ? (err.requestId ?? null) : null,
    });
    throw err;
  }
  const auditId = await recordAudit(ctx, actor, {
    platform: ref.platform,
    adAccountId: ref.adAccountId,
    resourceType: ref.level,
    resourceId: ref.id,
    externalResourceId: ref.externalId,
    resourceName: ref.name,
    action,
    previousValues: previous,
    newValues: { ...current, reason: req.reason, verified },
    result: verified ? "success" : "partial",
  });
  await scheduleRefreshAfterMutation(ctx, ref.platform, ref.adAccountId).catch(() => undefined);
  return { ok: true, verified, entity: entitySummary(ref), previous, current, auditId, warnings };
}

// ------------------------------------------------------------------ budget

export interface ChangeBudgetRequest {
  level: EntityLevel;
  id: string;
  amount: number;
  budgetType?: "daily" | "lifetime";
  confirm?: boolean;
  reason?: string;
  origin?: ChangeOrigin;
}

export async function previewBudgetChange(ctx: AppContext, actor: Actor, req: ChangeBudgetRequest) {
  const ref = await getEntityRef(ctx, req.level, req.id);
  const budgetType = req.budgetType ?? (ref.lifetimeBudget && !ref.dailyBudget ? "lifetime" : "daily");
  const evaluation = await evaluateBudgetChange(ctx, { ref, newAmount: req.amount, budgetType, origin: originFromActor(actor, req.origin) });
  return { entity: entitySummary(ref), currency: ref.currency, current: budgetType === "daily" ? ref.dailyBudget : ref.lifetimeBudget, budgetType, newAmount: req.amount, evaluation };
}

export async function changeBudget(ctx: AppContext, actor: Actor, req: ChangeBudgetRequest): Promise<ChangeResult> {
  const origin = originFromActor(actor, req.origin);
  const ref = await getEntityRef(ctx, req.level, req.id);
  if (ref.platform === "meta" && ref.level !== "campaign" && ref.level !== "ad_set") throw notSupported("Meta budgets live on campaigns (Advantage campaign budget) or ad sets");
  if (ref.platform === "google" && ref.level !== "campaign") throw notSupported("Google Ads budgets are set on campaigns (campaign budgets)");
  const hasDaily = ref.dailyBudget !== null;
  const hasLifetime = ref.lifetimeBudget !== null;
  if (!hasDaily && !hasLifetime) {
    throw new AppError(
      ERROR_CODES.VALIDATION,
      ref.platform === "meta" && ref.level === "campaign" ? "This campaign uses ad set budgets – change the budget on its ad sets instead" : "This entity has no budget to change",
      422,
    );
  }
  const budgetType = req.budgetType ?? (hasDaily ? "daily" : "lifetime");
  if ((budgetType === "daily" && !hasDaily) || (budgetType === "lifetime" && !hasLifetime)) {
    throw new AppError(ERROR_CODES.VALIDATION, `This ${ref.level.replace("_", " ")} uses a ${hasDaily ? "daily" : "lifetime"} budget; switching budget types is not supported here`, 422);
  }
  const previousAmount = budgetType === "daily" ? ref.dailyBudget : ref.lifetimeBudget;
  const previous = { budgetType, amount: previousAmount, currency: ref.currency };
  const action = `${ref.level}.budget.update`;
  const evaluation = await evaluateBudgetChange(ctx, { ref, newAmount: req.amount, budgetType, origin });
  await enforceSafety(ctx, actor, evaluation, { confirm: !!req.confirm, ref, action, newValues: { budgetType, amount: req.amount, currency: ref.currency, reason: req.reason } });

  const account = await getAccountOrThrow(ctx, ref.adAccountId);
  const warnings: string[] = [];
  let verified = false;
  let current: Record<string, unknown> = {};
  try {
    if (ref.platform === "meta") {
      const minor = unitsToMetaMinor(req.amount, ref.currency);
      const client = await metaClientForAccount(ctx, account);
      await updateMetaObject(client, ref.externalId, { [budgetType === "daily" ? "daily_budget" : "lifetime_budget"]: minor }, `${ref.level}.budget`);
      const rb = await metaReadBack(ctx, ref);
      const readValue = Number(budgetType === "daily" ? rb.daily_budget : rb.lifetime_budget);
      verified = readValue === minor;
      current = { budgetType, amount: metaMinorToUnits(readValue, ref.currency), currency: ref.currency };
      await updateLocal(ctx, ref, budgetType === "daily" ? { dailyMinor: readValue } : { lifetimeMinor: readValue });
    } else {
      if (!ref.budgetResourceName) throw new AppError(ERROR_CODES.VALIDATION, "Campaign budget resource unknown – run a structure sync first", 422);
      const micros = unitsToMicros(req.amount);
      const client = await googleClientForAccount(ctx, account);
      await setCampaignBudgetAmount(client, account.externalId, ref.budgetResourceName, micros);
      const rb = await googleReadBack(ctx, ref);
      verified = rb.budgetMicros === micros;
      current = { budgetType, amount: microsToUnits(rb.budgetMicros ?? micros), currency: ref.currency };
      await updateLocal(ctx, ref, { budgetMicros: rb.budgetMicros ?? micros });
      if (micros / 1_000_000 !== req.amount) warnings.push(`Google Ads budgets are rounded to the nearest 0.01; applied ${micros / 1_000_000}`);
    }
    if (!verified) warnings.push("The provider accepted the change but the read-back returned a different value. A refresh has been scheduled.");
  } catch (err) {
    await handleProviderFailure(ctx, ref, err);
    await recordAudit(ctx, actor, {
      platform: ref.platform,
      adAccountId: ref.adAccountId,
      resourceType: ref.level,
      resourceId: ref.id,
      externalResourceId: ref.externalId,
      resourceName: ref.name,
      action,
      previousValues: previous,
      newValues: { budgetType, amount: req.amount, currency: ref.currency, reason: req.reason },
      result: "failure",
      error: errorMessage(err),
      providerRequestId: isProviderError(err) ? (err.requestId ?? null) : null,
    });
    throw err;
  }
  const auditId = await recordAudit(ctx, actor, {
    platform: ref.platform,
    adAccountId: ref.adAccountId,
    resourceType: ref.level,
    resourceId: ref.id,
    externalResourceId: ref.externalId,
    resourceName: ref.name,
    action,
    previousValues: previous,
    newValues: { ...current, reason: req.reason, verified, changePercent: evaluation.changePercent, confirmed: !!req.confirm, safetyChecks: evaluation.checks },
    result: verified ? "success" : "partial",
  });
  await scheduleRefreshAfterMutation(ctx, ref.platform, ref.adAccountId).catch(() => undefined);
  return { ok: true, verified, entity: entitySummary(ref), previous, current, auditId, warnings, safety: evaluation };
}

// ------------------------------------------------------------------ bulk

export interface BulkItemResult {
  id: string;
  ok: boolean;
  name?: string;
  error?: { code: string; message: string; details?: unknown };
  result?: ChangeResult;
}

function toItemError(err: unknown): BulkItemResult["error"] {
  if (err instanceof AppError) return { code: String(err.code), message: err.message, details: err.details };
  if (isProviderError(err)) return { code: `PROVIDER_${err.kind.toUpperCase()}`, message: err.userMessage ?? err.message };
  return { code: "INTERNAL_ERROR", message: err instanceof Error ? err.message : String(err) };
}

/** Bulk operations run sequentially (provider rate limits) and never stop at the first failure. */
export async function bulkSetStatus(ctx: AppContext, actor: Actor, input: { level: EntityLevel; ids: string[]; status: "active" | "paused" }) {
  const results: BulkItemResult[] = [];
  for (const id of input.ids) {
    try {
      const r = await setEntityStatus(ctx, actor, { level: input.level, id, status: input.status });
      results.push({ id, ok: true, name: r.entity.name, result: r });
    } catch (err) {
      results.push({ id, ok: false, error: toItemError(err) });
    }
  }
  return { total: results.length, succeeded: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

export async function bulkChangeBudget(
  ctx: AppContext,
  actor: Actor,
  input: { level: EntityLevel; ids: string[]; mode: "set" | "increase_percent" | "decrease_percent"; value: number; confirm?: boolean },
) {
  const results: BulkItemResult[] = [];
  for (const id of input.ids) {
    try {
      const ref = await getEntityRef(ctx, input.level, id);
      const current = ref.dailyBudget ?? ref.lifetimeBudget;
      let amount: number;
      if (input.mode === "set") amount = input.value;
      else {
        if (current === null) throw new AppError(ERROR_CODES.VALIDATION, "No budget on this entity", 422);
        if (input.mode === "decrease_percent" && input.value >= 100) throw new AppError(ERROR_CODES.VALIDATION, "Decrease must be below 100%", 422);
        amount = current * (input.mode === "increase_percent" ? 1 + input.value / 100 : 1 - input.value / 100);
      }
      amount = Math.round(amount * 100) / 100;
      const r = await changeBudget(ctx, actor, { level: input.level, id, amount, confirm: input.confirm });
      results.push({ id, ok: true, name: r.entity.name, result: r });
    } catch (err) {
      results.push({ id, ok: false, error: toItemError(err) });
    }
  }
  return {
    total: results.length,
    succeeded: results.filter((r) => r.ok).length,
    failed: results.filter((r) => !r.ok).length,
    needsConfirmation: results.some((r) => r.error?.code === ERROR_CODES.CONFIRMATION_REQUIRED),
    results,
  };
}

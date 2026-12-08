import { metaAdSets, metaAds, metaAudiences, metaCampaigns, metaCreatives } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound, unitsToMetaMinor } from "@adcontrol/shared";
import type {
  MetaAdCreateInput,
  MetaAdSetCreateInput,
  MetaAdSetUpdateInput,
  MetaAdUpdateInput,
  MetaCampaignCreateInput,
  MetaCampaignUpdateInput,
  MetaCreativeSpecInput,
  MetaTargetingInput,
} from "@adcontrol/validation";
import { and, asc, eq, isNull } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { isProviderError } from "../errors";
import type { MetaGraphClient } from "../integrations/meta/meta.client";
import {
  copyMetaObject,
  createMetaAd,
  createMetaAdSet,
  createMetaCampaign,
  createMetaCreative,
  getMetaAd,
  getMetaAdSet,
  getMetaCampaign,
  getMetaCreative,
  getMetaCreativePreview,
  listMetaPages,
  listMetaPixels,
  updateMetaObject,
} from "../integrations/meta/meta.resources";
import { upsertMetaAdSets, upsertMetaAds, upsertMetaCampaigns, upsertMetaCreatives } from "../integrations/meta/meta.sync";
import { recordAudit, type AuditEntry } from "./audit.service";
import { getAccountOrThrow, metaClientForAccount } from "./connections.service";
import { ensureMetaMediaUpload } from "./creatives.service";
import { assertKillSwitchOff, enforceSafety, evaluateNewBudget, originFromActor, type ChangeOrigin } from "./safety.service";
import { scheduleRefreshAfterMutation } from "./sync.service";

type Ctx = AppContext;

async function audited<T>(ctx: Ctx, actor: Actor, entry: Omit<AuditEntry, "result">, fn: () => Promise<T>, after?: (r: T) => Partial<AuditEntry>): Promise<T> {
  try {
    const r = await fn();
    await recordAudit(ctx, actor, { ...entry, ...(after?.(r) ?? {}), result: "success" });
    return r;
  } catch (err) {
    await recordAudit(ctx, actor, {
      ...entry,
      result: "failure",
      error: isProviderError(err) ? (err.userMessage ?? err.message) : err instanceof Error ? err.message : String(err),
      providerRequestId: isProviderError(err) ? (err.requestId ?? null) : null,
    });
    throw err;
  }
}

async function accountClient(ctx: Ctx, adAccountId: string) {
  const account = await getAccountOrThrow(ctx, adAccountId);
  if (account.platform !== "meta") throw new AppError(ERROR_CODES.VALIDATION, "Not a Meta ad account", 422);
  const client = await metaClientForAccount(ctx, account);
  return { account, client };
}

async function campaignMapFor(ctx: Ctx, adAccountId: string) {
  const rows = await ctx.db.select({ id: metaCampaigns.id, e: metaCampaigns.externalId }).from(metaCampaigns).where(eq(metaCampaigns.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.e, r.id]));
}
async function adSetMapFor(ctx: Ctx, adAccountId: string) {
  const rows = await ctx.db.select({ id: metaAdSets.id, e: metaAdSets.externalId }).from(metaAdSets).where(eq(metaAdSets.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.e, r.id]));
}
async function creativeMapFor(ctx: Ctx, adAccountId: string) {
  const rows = await ctx.db.select({ id: metaCreatives.id, e: metaCreatives.externalId }).from(metaCreatives).where(eq(metaCreatives.adAccountId, adAccountId));
  return new Map(rows.map((r) => [r.e, r.id]));
}

/** Read the new/changed object back from Meta and store it locally (verification + immediate UI consistency). */
async function refreshCampaign(ctx: Ctx, client: MetaGraphClient, adAccountId: string, externalId: string) {
  const c = await getMetaCampaign(client, externalId);
  const map = await upsertMetaCampaigns(ctx, adAccountId, [c]);
  return { remote: c, id: map.get(externalId)! };
}
async function refreshAdSet(ctx: Ctx, client: MetaGraphClient, adAccountId: string, externalId: string) {
  const s = await getMetaAdSet(client, externalId);
  const map = await upsertMetaAdSets(ctx, adAccountId, [s], await campaignMapFor(ctx, adAccountId));
  return { remote: s, id: map.get(externalId)! };
}
async function refreshCreative(ctx: Ctx, client: MetaGraphClient, adAccountId: string, externalId: string, mediaAssetId?: string) {
  const c = await getMetaCreative(client, externalId);
  const map = await upsertMetaCreatives(ctx, adAccountId, [c]);
  const id = map.get(externalId)!;
  if (mediaAssetId) await ctx.db.update(metaCreatives).set({ mediaAssetId }).where(eq(metaCreatives.id, id));
  return { remote: c, id };
}
async function refreshAd(ctx: Ctx, client: MetaGraphClient, adAccountId: string, externalId: string) {
  const a = await getMetaAd(client, externalId);
  const map = await upsertMetaAds(ctx, adAccountId, [a], { campaigns: await campaignMapFor(ctx, adAccountId), adSets: await adSetMapFor(ctx, adAccountId), creatives: await creativeMapFor(ctx, adAccountId) });
  return { remote: a, id: map.get(externalId)! };
}

export function targetingSpec(t: MetaTargetingInput, existing?: Record<string, unknown>): Record<string, unknown> {
  // Preserve keys AdControl does not edit (interests, behaviours, locales …) when updating.
  const spec: Record<string, unknown> = { ...(existing ?? {}) };
  spec.geo_locations = { ...((existing?.geo_locations as Record<string, unknown>) ?? {}), countries: t.countries };
  spec.age_min = t.ageMin;
  spec.age_max = t.ageMax;
  if (t.genders.length) spec.genders = t.genders;
  else delete spec.genders;
  for (const [key, val] of [
    ["publisher_platforms", t.publisherPlatforms],
    ["facebook_positions", t.facebookPositions],
    ["instagram_positions", t.instagramPositions],
    ["device_platforms", t.devicePlatforms],
  ] as const) {
    if (val.length) spec[key] = val;
    else delete spec[key];
  }
  if (t.customAudienceIds.length) spec.custom_audiences = t.customAudienceIds.map((id) => ({ id }));
  else delete spec.custom_audiences;
  if (t.excludedCustomAudienceIds.length) spec.excluded_custom_audiences = t.excludedCustomAudienceIds.map((id) => ({ id }));
  else delete spec.excluded_custom_audiences;
  spec.targeting_automation = { advantage_audience: t.advantageAudience ? 1 : 0 };
  return spec;
}

// ------------------------------------------------------------------ campaigns

export async function createCampaign(ctx: Ctx, actor: Actor, input: MetaCampaignCreateInput, opts: { origin?: ChangeOrigin; confirm?: boolean } = {}) {
  const origin = originFromActor(actor, opts.origin);
  await assertKillSwitchOff(ctx, origin);
  const { account, client } = await accountClient(ctx, input.adAccountId);
  const budget = input.budgetMode === "campaign" ? (input.dailyBudget ?? input.lifetimeBudget) : undefined;
  if (budget) {
    const evaluation = await evaluateNewBudget(ctx, { adAccountId: account.id, platform: "meta", currency: account.currency, amount: budget, budgetType: input.dailyBudget ? "daily" : "lifetime", level: "campaign", origin, active: input.status === "ACTIVE" });
    await enforceSafety(ctx, actor, evaluation, { confirm: !!opts.confirm, ref: { id: "new", level: "campaign", platform: "meta", adAccountId: account.id, externalId: "new", name: input.name } as never, action: "campaign.create", newValues: { ...input } });
  }
  const params: Record<string, unknown> = {
    name: input.name,
    objective: input.objective,
    status: input.status,
    special_ad_categories: input.specialAdCategories,
    buying_type: "AUCTION",
  };
  if (input.budgetMode === "campaign") {
    if (input.dailyBudget) params.daily_budget = unitsToMetaMinor(input.dailyBudget, account.currency);
    if (input.lifetimeBudget) params.lifetime_budget = unitsToMetaMinor(input.lifetimeBudget, account.currency);
    if (input.bidStrategy) params.bid_strategy = input.bidStrategy;
  } else {
    params.is_adset_budget_sharing_enabled = false;
  }
  if (input.startTime) params.start_time = input.startTime;
  if (input.stopTime) params.stop_time = input.stopTime;
  const res = await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "campaign", resourceName: input.name, action: "campaign.create", newValues: params },
    () => createMetaCampaign(client, account.externalId, params),
    (r) => ({ externalResourceId: r.id }),
  );
  const local = await refreshCampaign(ctx, client, account.id, res.id);
  await scheduleRefreshAfterMutation(ctx, "meta", account.id).catch(() => undefined);
  return { id: local.id, externalId: res.id, status: local.remote.status, verified: local.remote.name === input.name };
}

export async function updateCampaign(ctx: Ctx, actor: Actor, id: string, input: MetaCampaignUpdateInput) {
  const [c] = await ctx.db.select().from(metaCampaigns).where(eq(metaCampaigns.id, id));
  if (!c) throw notFound("Campaign");
  const { account, client } = await accountClient(ctx, c.adAccountId);
  const params: Record<string, unknown> = {};
  if (input.name !== undefined) params.name = input.name;
  if (input.bidStrategy !== undefined) {
    if (!c.dailyBudget && !c.lifetimeBudget) throw new AppError(ERROR_CODES.VALIDATION, "Bid strategy is set on ad sets for campaigns without a campaign budget", 422);
    params.bid_strategy = input.bidStrategy;
  }
  if (input.stopTime !== undefined) params.stop_time = input.stopTime ?? 0;
  if (input.specialAdCategories !== undefined) params.special_ad_categories = input.specialAdCategories;
  if (!Object.keys(params).length) throw new AppError(ERROR_CODES.VALIDATION, "Nothing to update", 400);
  await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "campaign", resourceId: id, externalResourceId: c.externalId, resourceName: c.name, action: "campaign.update", previousValues: { name: c.name, bidStrategy: c.bidStrategy, stopTime: c.stopTime }, newValues: params },
    () => updateMetaObject(client, c.externalId, params, "campaign.update"),
  );
  const local = await refreshCampaign(ctx, client, account.id, c.externalId);
  return { id, verified: input.name === undefined || local.remote.name === input.name };
}

// ------------------------------------------------------------------ ad sets

export async function createAdSet(ctx: Ctx, actor: Actor, input: MetaAdSetCreateInput, opts: { origin?: ChangeOrigin; confirm?: boolean } = {}) {
  const origin = originFromActor(actor, opts.origin);
  await assertKillSwitchOff(ctx, origin);
  const [campaign] = await ctx.db.select().from(metaCampaigns).where(eq(metaCampaigns.id, input.campaignId));
  if (!campaign) throw notFound("Campaign");
  const { account, client } = await accountClient(ctx, campaign.adAccountId);
  const cbo = Boolean(campaign.dailyBudget || campaign.lifetimeBudget);
  if (cbo && (input.dailyBudget || input.lifetimeBudget)) throw new AppError(ERROR_CODES.VALIDATION, "This campaign uses Advantage campaign budget – ad sets cannot have their own budget", 422);
  if (!cbo && !input.dailyBudget && !input.lifetimeBudget) throw new AppError(ERROR_CODES.VALIDATION, "This campaign uses ad set budgets – set a daily or lifetime budget", 422);
  const budget = input.dailyBudget ?? input.lifetimeBudget;
  if (budget) {
    const evaluation = await evaluateNewBudget(ctx, { adAccountId: account.id, platform: "meta", currency: account.currency, amount: budget, budgetType: input.dailyBudget ? "daily" : "lifetime", level: "ad_set", origin, active: input.status === "ACTIVE" && campaign.status === "ACTIVE" });
    await enforceSafety(ctx, actor, evaluation, { confirm: !!opts.confirm, ref: { id: "new", level: "ad_set", platform: "meta", adAccountId: account.id, externalId: "new", name: input.name } as never, action: "ad_set.create", newValues: { ...input } });
  }
  const params: Record<string, unknown> = {
    name: input.name,
    campaign_id: campaign.externalId,
    status: input.status,
    billing_event: input.billingEvent,
    optimization_goal: input.optimizationGoal,
    targeting: targetingSpec(input.targeting),
  };
  if (input.dailyBudget) params.daily_budget = unitsToMetaMinor(input.dailyBudget, account.currency);
  if (input.lifetimeBudget) params.lifetime_budget = unitsToMetaMinor(input.lifetimeBudget, account.currency);
  if (!cbo && input.bidStrategy) params.bid_strategy = input.bidStrategy;
  if (input.bidAmount) params.bid_amount = unitsToMetaMinor(input.bidAmount, account.currency);
  if (input.promotedObject) {
    params.promoted_object = Object.fromEntries(
      Object.entries({ pixel_id: input.promotedObject.pixelId, custom_event_type: input.promotedObject.customEventType, page_id: input.promotedObject.pageId }).filter(([, v]) => v),
    );
  }
  if (input.startTime) params.start_time = input.startTime;
  if (input.endTime) params.end_time = input.endTime;
  const res = await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "ad_set", resourceName: input.name, action: "ad_set.create", newValues: params },
    () => createMetaAdSet(client, account.externalId, params),
    (r) => ({ externalResourceId: r.id }),
  );
  const local = await refreshAdSet(ctx, client, account.id, res.id);
  await scheduleRefreshAfterMutation(ctx, "meta", account.id).catch(() => undefined);
  return { id: local.id, externalId: res.id, status: local.remote.status };
}

export async function updateAdSet(ctx: Ctx, actor: Actor, id: string, input: MetaAdSetUpdateInput) {
  const [s] = await ctx.db.select().from(metaAdSets).where(eq(metaAdSets.id, id));
  if (!s) throw notFound("Ad set");
  const { account, client } = await accountClient(ctx, s.adAccountId);
  const params: Record<string, unknown> = {};
  if (input.name !== undefined) params.name = input.name;
  if (input.optimizationGoal !== undefined) params.optimization_goal = input.optimizationGoal;
  if (input.bidStrategy !== undefined) params.bid_strategy = input.bidStrategy;
  if (input.bidAmount !== undefined) params.bid_amount = input.bidAmount === null ? 0 : unitsToMetaMinor(input.bidAmount, account.currency);
  if (input.targeting) params.targeting = targetingSpec(input.targeting, s.targeting);
  if (input.endTime !== undefined) params.end_time = input.endTime ?? 0;
  if (!Object.keys(params).length) throw new AppError(ERROR_CODES.VALIDATION, "Nothing to update", 400);
  await audited(
    ctx,
    actor,
    {
      platform: "meta",
      adAccountId: account.id,
      resourceType: "ad_set",
      resourceId: id,
      externalResourceId: s.externalId,
      resourceName: s.name,
      action: "ad_set.update",
      previousValues: { name: s.name, optimizationGoal: s.optimizationGoal, bidStrategy: s.bidStrategy, targeting: input.targeting ? s.targeting : undefined },
      newValues: params,
    },
    () => updateMetaObject(client, s.externalId, params, "adset.update"),
  );
  await refreshAdSet(ctx, client, account.id, s.externalId);
  await scheduleRefreshAfterMutation(ctx, "meta", account.id).catch(() => undefined);
  return { id };
}

// ------------------------------------------------------------------ creatives & ads

export async function createCreative(ctx: Ctx, actor: Actor, adAccountId: string, spec: MetaCreativeSpecInput) {
  const { account, client } = await accountClient(ctx, adAccountId);
  const params: Record<string, unknown> = { name: spec.name };
  if (spec.urlTags) params.url_tags = spec.urlTags;
  const cta = (link: string) => ({ type: spec.callToAction, value: { link } });
  const base = { page_id: spec.pageId, ...(spec.instagramUserId ? { instagram_user_id: spec.instagramUserId } : {}) };
  if (spec.format === "existing_post") {
    params.object_story_id = spec.objectStoryId;
  } else if (spec.format === "image") {
    const up = await ensureMetaMediaUpload(ctx, actor, spec.mediaAssetId!, adAccountId);
    if (up.kind !== "image") throw new AppError(ERROR_CODES.VALIDATION, "Selected asset is not an image", 422);
    params.object_story_spec = { ...base, link_data: { image_hash: up.imageHash, link: spec.link, message: spec.primaryText, name: spec.headline, description: spec.description, call_to_action: cta(spec.link!) } };
  } else if (spec.format === "video") {
    const up = await ensureMetaMediaUpload(ctx, actor, spec.mediaAssetId!, adAccountId);
    if (up.kind !== "video") throw new AppError(ERROR_CODES.VALIDATION, "Selected asset is not a video", 422);
    const thumb = spec.thumbnailMediaAssetId ? await ensureMetaMediaUpload(ctx, actor, spec.thumbnailMediaAssetId, adAccountId) : null;
    params.object_story_spec = {
      ...base,
      video_data: { video_id: up.videoId, message: spec.primaryText, title: spec.headline, link_description: spec.description, call_to_action: cta(spec.link!), ...(thumb?.imageHash ? { image_hash: thumb.imageHash } : {}) },
    };
  } else {
    const cards = [];
    for (const card of spec.cards ?? []) {
      const up = await ensureMetaMediaUpload(ctx, actor, card.mediaAssetId, adAccountId);
      cards.push({ image_hash: up.imageHash, link: card.link, name: card.headline, description: card.description, call_to_action: { type: spec.callToAction, value: { link: card.link } } });
    }
    params.object_story_spec = { ...base, link_data: { link: spec.link ?? spec.cards![0]!.link, message: spec.primaryText, child_attachments: cards, multi_share_optimized: true } };
  }
  const res = await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "creative", resourceName: spec.name, action: "creative.create", newValues: { format: spec.format, name: spec.name, link: spec.link } },
    () => createMetaCreative(client, account.externalId, params),
    (r) => ({ externalResourceId: r.id }),
  );
  const local = await refreshCreative(ctx, client, account.id, res.id, spec.format === "image" || spec.format === "video" ? spec.mediaAssetId : undefined);
  return { id: local.id, externalId: res.id };
}

export async function createAd(ctx: Ctx, actor: Actor, input: MetaAdCreateInput, opts: { origin?: ChangeOrigin } = {}) {
  await assertKillSwitchOff(ctx, originFromActor(actor, opts.origin));
  const [set] = await ctx.db.select().from(metaAdSets).where(eq(metaAdSets.id, input.adSetId));
  if (!set) throw notFound("Ad set");
  const { account, client } = await accountClient(ctx, set.adAccountId);
  let creativeExternalId: string;
  if (input.creativeId) {
    const [cr] = await ctx.db.select().from(metaCreatives).where(eq(metaCreatives.id, input.creativeId));
    if (!cr || cr.adAccountId !== account.id) throw notFound("Creative in this ad account");
    creativeExternalId = cr.externalId;
  } else {
    creativeExternalId = (await createCreative(ctx, actor, account.id, input.creative!)).externalId;
  }
  const params: Record<string, unknown> = { name: input.name, adset_id: set.externalId, status: input.status, creative: { creative_id: creativeExternalId } };
  if (input.urlTags) params.url_tags = input.urlTags;
  const res = await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "ad", resourceName: input.name, action: "ad.create", newValues: params },
    () => createMetaAd(client, account.externalId, params),
    (r) => ({ externalResourceId: r.id }),
  );
  const local = await refreshAd(ctx, client, account.id, res.id);
  await scheduleRefreshAfterMutation(ctx, "meta", account.id).catch(() => undefined);
  return { id: local.id, externalId: res.id, status: local.remote.status, effectiveStatus: local.remote.effective_status };
}

export async function updateAd(ctx: Ctx, actor: Actor, id: string, input: MetaAdUpdateInput) {
  const [ad] = await ctx.db.select().from(metaAds).where(eq(metaAds.id, id));
  if (!ad) throw notFound("Ad");
  const { account, client } = await accountClient(ctx, ad.adAccountId);
  const params: Record<string, unknown> = {};
  if (input.name !== undefined) params.name = input.name;
  if (input.creativeId) {
    const [cr] = await ctx.db.select().from(metaCreatives).where(eq(metaCreatives.id, input.creativeId));
    if (!cr || cr.adAccountId !== account.id) throw notFound("Creative in this ad account");
    params.creative = { creative_id: cr.externalId };
  }
  if (!Object.keys(params).length) throw new AppError(ERROR_CODES.VALIDATION, "Nothing to update", 400);
  await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: "ad", resourceId: id, externalResourceId: ad.externalId, resourceName: ad.name, action: "ad.update", previousValues: { name: ad.name, creativeExternalId: ad.creativeExternalId }, newValues: params },
    () => updateMetaObject(client, ad.externalId, params, "ad.update"),
  );
  await refreshAd(ctx, client, account.id, ad.externalId);
  return { id, note: input.creativeId ? "Changing the creative sends the ad back to review." : undefined };
}

// ------------------------------------------------------------------ duplication

/** Duplicates via Meta's /copies edge. Copies are always created PAUSED. */
export async function duplicate(ctx: Ctx, actor: Actor, level: "campaign" | "ad_set" | "ad", id: string, opts: { deepCopy?: boolean; renameSuffix?: string; targetCampaignId?: string; targetAdSetId?: string } = {}) {
  const table = level === "campaign" ? metaCampaigns : level === "ad_set" ? metaAdSets : metaAds;
  const [row] = await ctx.db.select({ id: table.id, adAccountId: table.adAccountId, externalId: table.externalId, name: table.name }).from(table).where(eq(table.id, id));
  if (!row) throw notFound(level);
  const { account, client } = await accountClient(ctx, row.adAccountId);
  let campaignExt: string | undefined;
  let adSetExt: string | undefined;
  if (opts.targetCampaignId) {
    const [c] = await ctx.db.select({ e: metaCampaigns.externalId }).from(metaCampaigns).where(eq(metaCampaigns.id, opts.targetCampaignId));
    campaignExt = c?.e;
  }
  if (opts.targetAdSetId) {
    const [s] = await ctx.db.select({ e: metaAdSets.externalId }).from(metaAdSets).where(eq(metaAdSets.id, opts.targetAdSetId));
    adSetExt = s?.e;
  }
  const res = await audited(
    ctx,
    actor,
    { platform: "meta", adAccountId: account.id, resourceType: level, resourceId: id, externalResourceId: row.externalId, resourceName: row.name, action: `${level}.duplicate`, newValues: { deepCopy: opts.deepCopy ?? level !== "ad", statusOption: "PAUSED" } },
    () => copyMetaObject(client, row.externalId, { deepCopy: level === "ad" ? undefined : (opts.deepCopy ?? true), renameSuffix: opts.renameSuffix, campaignId: campaignExt, adsetId: adSetExt }),
  );
  const newId = res.copied_campaign_id ?? res.copied_adset_id ?? res.copied_ad_id ?? null;
  // A full structure refresh picks up every deep-copied child object.
  await scheduleRefreshAfterMutation(ctx, "meta", account.id).catch(() => undefined);
  let localId: string | null = null;
  if (newId) {
    if (level === "campaign") localId = (await refreshCampaign(ctx, client, account.id, newId)).id;
    else if (level === "ad_set") localId = (await refreshAdSet(ctx, client, account.id, newId)).id;
    else localId = (await refreshAd(ctx, client, account.id, newId)).id;
  }
  return { externalId: newId, id: localId, status: "PAUSED" };
}

export async function creativePreview(ctx: Ctx, creativeId: string, adFormat?: string) {
  const [cr] = await ctx.db.select().from(metaCreatives).where(eq(metaCreatives.id, creativeId));
  if (!cr) throw notFound("Creative");
  const { client } = await accountClient(ctx, cr.adAccountId);
  return { html: await getMetaCreativePreview(client, cr.externalId, adFormat), creative: cr };
}

export async function listCreatives(ctx: Pick<AppContext, "db">, adAccountId?: string) {
  const q = ctx.db.select().from(metaCreatives);
  return adAccountId ? q.where(eq(metaCreatives.adAccountId, adAccountId)) : q;
}

/**
 * Identities and tracking assets needed by the campaign/ad builders: Facebook Pages (with linked Instagram accounts),
 * pixels/datasets and synced custom audiences. Pages and pixels are read live because they change outside ad accounts.
 */
export async function accountAssets(ctx: Ctx, adAccountId: string) {
  const { account, client } = await accountClient(ctx, adAccountId);
  const warnings: string[] = [];
  const pages = await listMetaPages(client).catch((err) => {
    warnings.push(`Pages could not be listed: ${isProviderError(err) ? (err.userMessage ?? err.message) : String(err)}`);
    return [];
  });
  const pixels = await listMetaPixels(client, account.externalId).catch((err) => {
    warnings.push(`Pixels could not be listed: ${isProviderError(err) ? (err.userMessage ?? err.message) : String(err)}`);
    return [];
  });
  const audiences = await ctx.db
    .select({ id: metaAudiences.id, externalId: metaAudiences.externalId, name: metaAudiences.name, subtype: metaAudiences.subtype, lower: metaAudiences.approximateCountLower, upper: metaAudiences.approximateCountUpper })
    .from(metaAudiences)
    .where(and(eq(metaAudiences.adAccountId, adAccountId), isNull(metaAudiences.deletedAt)))
    .orderBy(asc(metaAudiences.name));
  return {
    pages: pages.map((p) => {
      const ig = (p as { instagram_business_account?: { id: string; username?: string } }).instagram_business_account;
      return { id: p.id, name: p.name, instagram: ig ? { id: ig.id, username: ig.username ?? null } : null };
    }),
    pixels: pixels.map((p) => ({ id: p.id, name: p.name, lastFiredTime: (p as { last_fired_time?: string }).last_fired_time ?? null })),
    audiences,
    warnings,
  };
}

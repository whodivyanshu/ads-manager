import { googleAdGroups, googleAds, googleCampaignCriteria, googleCampaigns, googleKeywords } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound, notSupported, unitsToMicros } from "@adcontrol/shared";
import type {
  GoogleAdGroupCreateInput,
  GoogleAdGroupUpdateInput,
  GoogleBiddingInput,
  GoogleCampaignCreateInput,
  GoogleCampaignUpdateInput,
  GoogleKeywordsCreateInput,
  GoogleNegativeKeywordsInput,
  GoogleRsaInput,
  GoogleRsaUpdateInput,
} from "@adcontrol/validation";
import { and, eq, isNull } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { isProviderError } from "../errors";
import { normalizeCustomerId, partialFailureIndexes, type GoogleAdsClient } from "../integrations/google/google.client";
import { gaqlString } from "../integrations/google/google.gaql";
import {
  biddingFields,
  createAdGroup as createAdGroupOp,
  createCampaign as createCampaignOp,
  createCampaignNegativeKeywords,
  createKeywords,
  createResponsiveSearchAd,
  removeAdGroupAd,
  removeAdGroupCriterion,
  removeCampaignCriterion,
  updateAdGroupFields,
  updateCampaignFields,
  updateKeywordBid,
  updateResponsiveSearchAd,
  type PmaxAssetPayload,
} from "../integrations/google/google.mutations";
import { syncGoogleStructure } from "../integrations/google/google.sync";
import { recordAudit, type AuditEntry } from "./audit.service";
import { getAccountOrThrow, googleClientForAccount } from "./connections.service";
import { getMediaAsset } from "./creatives.service";
import { assertKillSwitchOff, enforceSafety, evaluateNewBudget, originFromActor, type ChangeOrigin } from "./safety.service";
import { scheduleRefreshAfterMutation } from "./sync.service";
import { setEntityStatus } from "./changes.service";

type Ctx = AppContext;

async function audited<T>(ctx: Ctx, actor: Actor, entry: Omit<AuditEntry, "result">, fn: () => Promise<T>, after?: (r: T) => Partial<AuditEntry>): Promise<T> {
  try {
    const r = await fn();
    await recordAudit(ctx, actor, { platform: "google", ...entry, ...(after?.(r) ?? {}), result: "success" });
    return r;
  } catch (err) {
    await recordAudit(ctx, actor, {
      platform: "google",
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
  if (account.platform !== "google") throw new AppError(ERROR_CODES.VALIDATION, "Not a Google Ads account", 422);
  const client = await googleClientForAccount(ctx, account);
  return { account, client, cid: normalizeCustomerId(account.externalId) };
}

/** Re-reads structure after a mutation so local data reflects the provider (read-back verification). */
async function resync(ctx: Ctx, account: Awaited<ReturnType<typeof getAccountOrThrow>>, client: GoogleAdsClient) {
  try {
    await syncGoogleStructure(ctx, account, client);
  } catch (err) {
    ctx.logger.warn({ err: err instanceof Error ? err.message : String(err), adAccountId: account.id }, "post-mutation structure sync failed; scheduled a retry");
    await scheduleRefreshAfterMutation(ctx, "google", account.id).catch(() => undefined);
  }
}

async function campaignOrThrow(ctx: Ctx, id: string) {
  const [c] = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.id, id));
  if (!c) throw notFound("Campaign");
  return c;
}
async function adGroupOrThrow(ctx: Ctx, id: string) {
  const [g] = await ctx.db.select().from(googleAdGroups).where(eq(googleAdGroups.id, id));
  if (!g) throw notFound("Ad group");
  return g;
}

// ------------------------------------------------------------------ campaigns

export async function createCampaign(ctx: Ctx, actor: Actor, input: GoogleCampaignCreateInput, opts: { origin?: ChangeOrigin; confirm?: boolean; validateOnly?: boolean } = {}) {
  const origin = originFromActor(actor, opts.origin);
  await assertKillSwitchOff(ctx, origin);
  const { account, client, cid } = await accountClient(ctx, input.adAccountId);
  const evaluation = await evaluateNewBudget(ctx, { adAccountId: account.id, platform: "google", currency: account.currency, amount: input.dailyBudget, budgetType: "daily", level: "campaign", origin, active: input.status === "ENABLED" });
  await enforceSafety(ctx, actor, evaluation, { confirm: !!opts.confirm, ref: { id: "new", level: "campaign", platform: "google", adAccountId: account.id, externalId: "new", name: input.name } as never, action: "campaign.create", newValues: { ...input } });

  let pmax: PmaxAssetPayload | undefined;
  if (input.channelType === "PERFORMANCE_MAX") {
    const load = async (ids: string[]) => Promise.all(ids.map(async (id) => (await ctx.storage.getBuffer((await getMediaAsset(ctx, id)).storageKey)).toString("base64")));
    pmax = {
      imageData: {
        marketing: await load(input.assetGroup.marketingImageAssetIds),
        square: await load(input.assetGroup.squareMarketingImageAssetIds),
        logo: await load(input.assetGroup.logoAssetIds),
      },
    };
  }
  const res = await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "campaign", resourceName: input.name, action: opts.validateOnly ? "campaign.validate" : "campaign.create", newValues: { ...input, assetGroup: undefined } },
    () => createCampaignOp(client, cid, input, pmax, !!opts.validateOnly),
    (r) => ({ externalResourceId: r.campaignResourceName }),
  );
  if (opts.validateOnly) return { validated: true, id: null, resourceName: null };
  await resync(ctx, account, client);
  const [local] = res.campaignResourceName ? await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.resourceName, res.campaignResourceName)) : [];
  return { validated: true, id: local?.id ?? null, resourceName: res.campaignResourceName, status: local?.status ?? input.status, verified: local?.name === input.name };
}

export async function updateCampaign(ctx: Ctx, actor: Actor, id: string, input: GoogleCampaignUpdateInput) {
  const c = await campaignOrThrow(ctx, id);
  const { account, client, cid } = await accountClient(ctx, c.adAccountId);
  const fields: Record<string, unknown> = {};
  const mask: string[] = [];
  if (input.name !== undefined) {
    fields.name = input.name;
    mask.push("name");
  }
  if (input.startDate !== undefined) {
    fields.startDate = input.startDate;
    mask.push("startDate");
  }
  if (input.endDate !== undefined) {
    // Google uses 2037-12-30 to mean "no end date".
    fields.endDate = input.endDate ?? "2037-12-30";
    mask.push("endDate");
  }
  if (input.bidding) {
    if (c.advertisingChannelType === "PERFORMANCE_MAX" && (input.bidding.strategy === "MANUAL_CPC" || input.bidding.strategy === "MAXIMIZE_CLICKS")) {
      throw new AppError(ERROR_CODES.VALIDATION, "Performance Max requires Maximize conversions or conversion value", 422);
    }
    const b = biddingFields(input.bidding);
    Object.assign(fields, b.fields);
    mask.push(...b.mask);
  }
  if (input.networks) {
    if (c.advertisingChannelType !== "SEARCH") throw notSupported("Network settings can only be edited on Search campaigns");
    fields.networkSettings = { targetGoogleSearch: input.networks.googleSearch, targetSearchNetwork: input.networks.searchNetwork, targetContentNetwork: input.networks.contentNetwork };
    mask.push("networkSettings.targetGoogleSearch", "networkSettings.targetSearchNetwork", "networkSettings.targetContentNetwork");
  }
  if (!mask.length) throw new AppError(ERROR_CODES.VALIDATION, "Nothing to update", 400);
  await audited(
    ctx,
    actor,
    {
      adAccountId: account.id,
      resourceType: "campaign",
      resourceId: id,
      externalResourceId: c.externalId,
      resourceName: c.name,
      action: "campaign.update",
      previousValues: { name: c.name, startDate: c.startDate, endDate: c.endDate, biddingStrategyType: c.biddingStrategyType, targetCpaMicros: c.targetCpaMicros, targetRoas: c.targetRoas, networkSettings: c.networkSettings },
      newValues: input,
    },
    () => updateCampaignFields(client, cid, c.resourceName, fields, mask),
  );
  const rb = await client.search<{ campaign: { name: string; biddingStrategyType?: string } }>(cid, `SELECT campaign.name, campaign.bidding_strategy_type FROM campaign WHERE campaign.id = ${Number(c.externalId)}`, { operation: "campaign.readback" });
  await resync(ctx, account, client);
  return { id, verified: input.name === undefined || rb[0]?.campaign.name === input.name };
}

/** Duplicates a Search campaign (budget, bidding, networks, geo/language, ad groups, keywords, RSAs, negatives). The copy is always PAUSED. */
export async function duplicateCampaign(ctx: Ctx, actor: Actor, id: string, opts: { name?: string } = {}) {
  const c = await campaignOrThrow(ctx, id);
  if (c.advertisingChannelType !== "SEARCH") {
    throw notSupported(`Duplicating ${c.advertisingChannelType} campaigns is not supported via the Google Ads API in AdControl yet. Only Search campaigns can be duplicated; create other campaign types from scratch.`);
  }
  const { account, client, cid } = await accountClient(ctx, c.adAccountId);
  const name = opts.name ?? `${c.name} – Copy ${new Date().toISOString().slice(0, 16).replace("T", " ")}`;
  const ops: Record<string, unknown>[] = [];
  let temp = -1;
  const budgetRn = `customers/${cid}/campaignBudgets/${temp--}`;
  const campaignRn = `customers/${cid}/campaigns/${temp--}`;
  ops.push({ campaignBudgetOperation: { create: { resourceName: budgetRn, name: `${name} budget`, amountMicros: String(c.budgetAmountMicros ?? 1_000_000), deliveryMethod: c.budgetDeliveryMethod ?? "STANDARD", explicitlyShared: false } } });
  const bidding = storedBidding(c);
  const campaign: Record<string, unknown> = {
    resourceName: campaignRn,
    name,
    status: "PAUSED",
    advertisingChannelType: "SEARCH",
    campaignBudget: budgetRn,
    containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
    networkSettings: {
      targetGoogleSearch: c.networkSettings?.targetGoogleSearch ?? true,
      targetSearchNetwork: c.networkSettings?.targetSearchNetwork ?? false,
      targetContentNetwork: c.networkSettings?.targetContentNetwork ?? false,
      targetPartnerSearchNetwork: false,
    },
    ...(c.portfolioBiddingStrategy ? { biddingStrategy: c.portfolioBiddingStrategy } : biddingFields(bidding).fields),
  };
  if (c.endDate && c.endDate >= new Date().toISOString().slice(0, 10)) campaign.endDate = c.endDate;
  ops.push({ campaignOperation: { create: campaign } });

  const criteria = await ctx.db.select().from(googleCampaignCriteria).where(eq(googleCampaignCriteria.campaignId, id));
  for (const cc of criteria) {
    const raw = cc.raw as Record<string, unknown>;
    if (cc.type === "LOCATION" && raw.location) ops.push({ campaignCriterionOperation: { create: { campaign: campaignRn, negative: cc.negative, location: raw.location } } });
    else if (cc.type === "LANGUAGE" && raw.language) ops.push({ campaignCriterionOperation: { create: { campaign: campaignRn, language: raw.language } } });
    else if (cc.type === "KEYWORD" && cc.negative && raw.keyword) ops.push({ campaignCriterionOperation: { create: { campaign: campaignRn, negative: true, keyword: raw.keyword } } });
  }
  const groups = await ctx.db.select().from(googleAdGroups).where(and(eq(googleAdGroups.campaignId, id), isNull(googleAdGroups.deletedAt)));
  let copiedGroups = 0,
    copiedKeywords = 0,
    copiedAds = 0;
  for (const g of groups.filter((x) => x.status !== "REMOVED")) {
    const groupRn = `customers/${cid}/adGroups/${temp--}`;
    ops.push({ adGroupOperation: { create: { resourceName: groupRn, campaign: campaignRn, name: g.name, status: g.status === "ENABLED" ? "ENABLED" : "PAUSED", type: g.type ?? "SEARCH_STANDARD", ...(g.cpcBidMicros ? { cpcBidMicros: String(g.cpcBidMicros) } : {}) } } });
    copiedGroups++;
    const kws = await ctx.db.select().from(googleKeywords).where(and(eq(googleKeywords.adGroupId, g.id), isNull(googleKeywords.deletedAt)));
    for (const k of kws.filter((x) => x.status !== "REMOVED")) {
      ops.push({
        adGroupCriterionOperation: {
          create: {
            adGroup: groupRn,
            keyword: { text: k.text, matchType: k.matchType },
            ...(k.negative ? { negative: true } : { status: k.status === "ENABLED" ? "ENABLED" : "PAUSED", ...(k.cpcBidMicros ? { cpcBidMicros: String(k.cpcBidMicros) } : {}) }),
          },
        },
      });
      copiedKeywords++;
    }
    const ads = await ctx.db.select().from(googleAds).where(and(eq(googleAds.adGroupId, g.id), isNull(googleAds.deletedAt)));
    for (const ad of ads.filter((x) => x.status !== "REMOVED" && x.adType === "RESPONSIVE_SEARCH_AD" && x.headlines.length >= 3)) {
      ops.push({
        adGroupAdOperation: {
          create: {
            adGroup: groupRn,
            status: ad.status === "ENABLED" ? "ENABLED" : "PAUSED",
            ad: {
              finalUrls: ad.finalUrls,
              responsiveSearchAd: { headlines: ad.headlines, descriptions: ad.descriptions, ...(ad.path1 ? { path1: ad.path1 } : {}), ...(ad.path2 ? { path2: ad.path2 } : {}) },
            },
          },
        },
      });
      copiedAds++;
    }
  }
  if (ops.length > 5000) throw notSupported("Campaign is too large to duplicate in one atomic request (5,000 operations)");
  const res = await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "campaign", resourceId: id, externalResourceId: c.externalId, resourceName: c.name, action: "campaign.duplicate", newValues: { name, status: "PAUSED", adGroups: copiedGroups, keywords: copiedKeywords, ads: copiedAds } },
    () => client.mutateAll(cid, ops, { operation: "campaign.duplicate" }),
  );
  const newRn = (res.mutateOperationResponses ?? []).map((r) => (r as Record<string, { resourceName?: string }>).campaignResult?.resourceName).find(Boolean) ?? null;
  await resync(ctx, account, client);
  const [local] = newRn ? await ctx.db.select({ id: googleCampaigns.id }).from(googleCampaigns).where(eq(googleCampaigns.resourceName, newRn)) : [];
  return { id: local?.id ?? null, resourceName: newRn, status: "PAUSED", copied: { adGroups: copiedGroups, keywords: copiedKeywords, ads: copiedAds } };
}

function storedBidding(c: typeof googleCampaigns.$inferSelect): GoogleBiddingInput {
  switch (c.biddingStrategyType) {
    case "MANUAL_CPC":
      return { strategy: "MANUAL_CPC" };
    case "TARGET_SPEND":
    case "MAXIMIZE_CLICKS":
      return { strategy: "MAXIMIZE_CLICKS" };
    case "TARGET_CPA":
      return { strategy: "TARGET_CPA", targetCpa: (c.targetCpaMicros ?? 0) / 1e6 || undefined };
    case "MAXIMIZE_CONVERSIONS":
      return c.targetCpaMicros ? { strategy: "TARGET_CPA", targetCpa: c.targetCpaMicros / 1e6 } : { strategy: "MAXIMIZE_CONVERSIONS" };
    case "TARGET_ROAS":
      return { strategy: "TARGET_ROAS", targetRoas: c.targetRoas ?? undefined };
    case "MAXIMIZE_CONVERSION_VALUE":
      return c.targetRoas ? { strategy: "TARGET_ROAS", targetRoas: c.targetRoas } : { strategy: "MAXIMIZE_CONVERSION_VALUE" };
    default:
      return { strategy: "MAXIMIZE_CONVERSIONS" };
  }
}

// ------------------------------------------------------------------ ad groups

export async function createAdGroup(ctx: Ctx, actor: Actor, input: GoogleAdGroupCreateInput, opts: { origin?: ChangeOrigin } = {}) {
  await assertKillSwitchOff(ctx, originFromActor(actor, opts.origin));
  const c = await campaignOrThrow(ctx, input.campaignId);
  if (c.advertisingChannelType === "PERFORMANCE_MAX") throw notSupported("Performance Max campaigns use asset groups, not ad groups");
  const defaultType: Record<string, string> = { SEARCH: "SEARCH_STANDARD", DISPLAY: "DISPLAY_STANDARD", SHOPPING: "SHOPPING_PRODUCT_ADS" };
  const channelDefault = defaultType[c.advertisingChannelType ?? ""];
  const type = channelDefault ? (input.type ?? channelDefault) : undefined;
  if (!type) throw notSupported(`Creating ad groups in ${c.advertisingChannelType ?? "this type of"} campaigns is not supported in AdControl yet. Create them in Google Ads; they will appear here after the next sync.`);
  const { account, client, cid } = await accountClient(ctx, c.adAccountId);
  const res = await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "ad_group", resourceName: input.name, action: "ad_group.create", newValues: { ...input, type } },
    () => createAdGroupOp(client, cid, { campaignResourceName: c.resourceName, name: input.name, status: input.status, type, cpcBidMicros: input.cpcBid ? unitsToMicros(input.cpcBid) : undefined }),
    (r) => ({ externalResourceId: r.results?.[0]?.resourceName }),
  );
  await resync(ctx, account, client);
  const rn = res.results?.[0]?.resourceName;
  const [local] = rn ? await ctx.db.select({ id: googleAdGroups.id }).from(googleAdGroups).where(eq(googleAdGroups.resourceName, rn)) : [];
  return { id: local?.id ?? null, resourceName: rn ?? null };
}

export async function updateAdGroup(ctx: Ctx, actor: Actor, id: string, input: GoogleAdGroupUpdateInput) {
  const g = await adGroupOrThrow(ctx, id);
  const { account, client, cid } = await accountClient(ctx, g.adAccountId);
  const fields: Record<string, unknown> = {};
  const mask: string[] = [];
  if (input.name !== undefined) {
    fields.name = input.name;
    mask.push("name");
  }
  if (input.cpcBid !== undefined) {
    if (input.cpcBid !== null) fields.cpcBidMicros = String(unitsToMicros(input.cpcBid));
    mask.push("cpcBidMicros");
  }
  if (input.targetCpa !== undefined) {
    if (input.targetCpa !== null) fields.targetCpaMicros = String(unitsToMicros(input.targetCpa));
    mask.push("targetCpaMicros");
  }
  if (!mask.length) throw new AppError(ERROR_CODES.VALIDATION, "Nothing to update", 400);
  await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "ad_group", resourceId: id, externalResourceId: g.externalId, resourceName: g.name, action: "ad_group.update", previousValues: { name: g.name, cpcBidMicros: g.cpcBidMicros, targetCpaMicros: g.targetCpaMicros }, newValues: input },
    () => updateAdGroupFields(client, cid, g.resourceName, fields, mask),
  );
  await resync(ctx, account, client);
  return { id };
}

// ------------------------------------------------------------------ ads

export async function createRsa(ctx: Ctx, actor: Actor, input: GoogleRsaInput, opts: { origin?: ChangeOrigin } = {}) {
  await assertKillSwitchOff(ctx, originFromActor(actor, opts.origin));
  const g = await adGroupOrThrow(ctx, input.adGroupId);
  if (g.type && g.type !== "SEARCH_STANDARD") throw notSupported("Responsive search ads can only be added to Search ad groups");
  const { account, client, cid } = await accountClient(ctx, g.adAccountId);
  const res = await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "ad", resourceName: input.headlines[0]?.text ?? "RSA", action: "ad.create.rsa", newValues: { adGroup: g.name, headlines: input.headlines.length, descriptions: input.descriptions.length, finalUrls: input.finalUrls, status: input.status } },
    () => createResponsiveSearchAd(client, cid, g.resourceName, input),
    (r) => ({ externalResourceId: r.results?.[0]?.resourceName }),
  );
  await resync(ctx, account, client);
  const rn = res.results?.[0]?.resourceName;
  const [local] = rn ? await ctx.db.select({ id: googleAds.id }).from(googleAds).where(eq(googleAds.resourceName, rn)) : [];
  return { id: local?.id ?? null, resourceName: rn ?? null, note: "New ads go through Google's policy review before serving." };
}

export async function updateRsa(ctx: Ctx, actor: Actor, id: string, input: GoogleRsaUpdateInput) {
  const [ad] = await ctx.db.select().from(googleAds).where(eq(googleAds.id, id));
  if (!ad) throw notFound("Ad");
  if (ad.adType !== "RESPONSIVE_SEARCH_AD") throw notSupported("Only responsive search ads can be edited in place. Create a new ad and pause the old one instead.");
  const { account, client, cid } = await accountClient(ctx, ad.adAccountId);
  await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "ad", resourceId: id, externalResourceId: ad.externalId, resourceName: ad.name, action: "ad.update.rsa", previousValues: { headlines: ad.headlines, descriptions: ad.descriptions, finalUrls: ad.finalUrls, path1: ad.path1, path2: ad.path2 }, newValues: input },
    () => updateResponsiveSearchAd(client, cid, ad.externalId, input, { headlines: ad.headlines, descriptions: ad.descriptions }),
  );
  await resync(ctx, account, client);
  return { id, note: "Edited ads go back to policy review." };
}

export async function removeAd(ctx: Ctx, actor: Actor, id: string) {
  const [ad] = await ctx.db.select().from(googleAds).where(eq(googleAds.id, id));
  if (!ad) throw notFound("Ad");
  const { account, client, cid } = await accountClient(ctx, ad.adAccountId);
  await audited(ctx, actor, { adAccountId: account.id, resourceType: "ad", resourceId: id, externalResourceId: ad.externalId, resourceName: ad.name, action: "ad.remove", previousValues: { status: ad.status } }, () =>
    removeAdGroupAd(client, cid, ad.resourceName),
  );
  await resync(ctx, account, client);
  return { id, removed: true };
}

// ------------------------------------------------------------------ keywords

export interface KeywordResult {
  text: string;
  matchType: string;
  ok: boolean;
  resourceName?: string;
  error?: string;
  code?: string;
}

function keywordResults(keywords: { text: string; matchType: string }[], res: Awaited<ReturnType<typeof createKeywords>>): KeywordResult[] {
  const failures = partialFailureIndexes(res);
  return keywords.map((k, i) => {
    const f = failures.find((x) => x.index === i);
    if (f) return { ...k, ok: false, error: f.message, code: f.code };
    return { ...k, ok: true, resourceName: res.results?.[i]?.resourceName };
  });
}

export async function addKeywords(ctx: Ctx, actor: Actor, input: GoogleKeywordsCreateInput, opts: { origin?: ChangeOrigin } = {}) {
  await assertKillSwitchOff(ctx, originFromActor(actor, opts.origin));
  const g = await adGroupOrThrow(ctx, input.adGroupId);
  if (g.type === "SHOPPING_PRODUCT_ADS") throw notSupported("Shopping ad groups do not use keywords; products come from the Merchant Center feed");
  const { account, client, cid } = await accountClient(ctx, g.adAccountId);
  const res = await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "keyword", resourceName: g.name, action: "keyword.create", newValues: { adGroup: g.name, keywords: input.keywords, cpcBid: input.cpcBid, status: input.status } },
    () => createKeywords(client, cid, g.resourceName, input.keywords, { status: input.status, cpcBidMicros: input.cpcBid ? unitsToMicros(input.cpcBid) : undefined }),
  );
  const results = keywordResults(input.keywords, res);
  if (results.some((r) => !r.ok)) {
    await recordAudit(ctx, actor, { platform: "google", adAccountId: account.id, resourceType: "keyword", resourceName: g.name, action: "keyword.create.partial_failure", newValues: { failed: results.filter((r) => !r.ok) }, result: "partial" });
  }
  await resync(ctx, account, client);
  return { added: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

export async function addNegativeKeywords(ctx: Ctx, actor: Actor, input: GoogleNegativeKeywordsInput, opts: { origin?: ChangeOrigin } = {}) {
  await assertKillSwitchOff(ctx, originFromActor(actor, opts.origin));
  let adAccountId: string;
  let res;
  let targetName: string;
  if (input.level === "campaign") {
    const c = await campaignOrThrow(ctx, input.campaignId!);
    adAccountId = c.adAccountId;
    targetName = c.name;
    const { client, cid } = await accountClient(ctx, adAccountId);
    res = await audited(ctx, actor, { adAccountId, resourceType: "campaign", resourceId: c.id, externalResourceId: c.externalId, resourceName: c.name, action: "negative_keyword.create", newValues: { level: "campaign", keywords: input.keywords } }, () =>
      createCampaignNegativeKeywords(client, cid, c.resourceName, input.keywords),
    );
  } else {
    const g = await adGroupOrThrow(ctx, input.adGroupId!);
    adAccountId = g.adAccountId;
    targetName = g.name;
    const { client, cid } = await accountClient(ctx, adAccountId);
    res = await audited(ctx, actor, { adAccountId, resourceType: "ad_group", resourceId: g.id, externalResourceId: g.externalId, resourceName: g.name, action: "negative_keyword.create", newValues: { level: "ad_group", keywords: input.keywords } }, () =>
      createKeywords(client, cid, g.resourceName, input.keywords, { negative: true }),
    );
  }
  const results = keywordResults(input.keywords, res);
  const { account, client } = await accountClient(ctx, adAccountId);
  await resync(ctx, account, client);
  return { target: targetName, added: results.filter((r) => r.ok).length, failed: results.filter((r) => !r.ok).length, results };
}

export async function updateKeyword(ctx: Ctx, actor: Actor, id: string, input: { status?: "active" | "paused"; cpcBid?: number | null }) {
  const [k] = await ctx.db.select().from(googleKeywords).where(eq(googleKeywords.id, id));
  if (!k) throw notFound("Keyword");
  const out: Record<string, unknown> = { id };
  if (input.status) out.status = await setEntityStatus(ctx, actor, { level: "keyword", id, status: input.status });
  if (input.cpcBid !== undefined) {
    if (k.negative) throw new AppError(ERROR_CODES.VALIDATION, "Negative keywords have no bid", 422);
    const { account, client, cid } = await accountClient(ctx, k.adAccountId);
    await audited(
      ctx,
      actor,
      { adAccountId: account.id, resourceType: "keyword", resourceId: id, externalResourceId: k.criterionId, resourceName: k.text, action: "keyword.bid.update", previousValues: { cpcBidMicros: k.cpcBidMicros }, newValues: { cpcBid: input.cpcBid } },
      () => updateKeywordBid(client, cid, k.resourceName, input.cpcBid === null ? null : unitsToMicros(input.cpcBid!)),
    );
    const rb = await client.search<{ adGroupCriterion: { cpcBidMicros?: string } }>(cid, `SELECT ad_group_criterion.cpc_bid_micros FROM ad_group_criterion WHERE ad_group_criterion.resource_name = ${gaqlString(k.resourceName)}`, { operation: "keyword.readback" });
    const micros = rb[0]?.adGroupCriterion.cpcBidMicros ? Number(rb[0].adGroupCriterion.cpcBidMicros) : null;
    await ctx.db.update(googleKeywords).set({ cpcBidMicros: micros }).where(eq(googleKeywords.id, id));
    out.cpcBid = { verified: input.cpcBid === null || micros === unitsToMicros(input.cpcBid!), cpcBidMicros: micros };
  }
  return out;
}

export async function removeKeyword(ctx: Ctx, actor: Actor, id: string) {
  const [k] = await ctx.db.select().from(googleKeywords).where(eq(googleKeywords.id, id));
  if (!k) throw notFound("Keyword");
  const { account, client, cid } = await accountClient(ctx, k.adAccountId);
  await audited(
    ctx,
    actor,
    { adAccountId: account.id, resourceType: "keyword", resourceId: id, externalResourceId: k.criterionId, resourceName: `${k.text} [${k.matchType}]`, action: k.negative ? "negative_keyword.remove" : "keyword.remove", previousValues: { text: k.text, matchType: k.matchType, status: k.status } },
    () => (k.level === "campaign" ? removeCampaignCriterion(client, cid, k.resourceName) : removeAdGroupCriterion(client, cid, k.resourceName)),
  );
  await ctx.db.update(googleKeywords).set({ status: "REMOVED", deletedAt: new Date() }).where(eq(googleKeywords.id, id));
  await scheduleRefreshAfterMutation(ctx, "google", account.id).catch(() => undefined);
  return { id, removed: true };
}

export async function removeCampaignNegative(ctx: Ctx, actor: Actor, criterionRowId: string) {
  const [cc] = await ctx.db.select().from(googleCampaignCriteria).where(eq(googleCampaignCriteria.id, criterionRowId));
  if (!cc || !cc.negative) throw notFound("Campaign negative keyword");
  const { account, client, cid } = await accountClient(ctx, cc.adAccountId);
  await audited(ctx, actor, { adAccountId: account.id, resourceType: "campaign_criterion", resourceId: cc.id, externalResourceId: cc.criterionId, resourceName: cc.displayValue, action: "negative_keyword.remove" }, () =>
    removeCampaignCriterion(client, cid, cc.resourceName),
  );
  await ctx.db.delete(googleCampaignCriteria).where(eq(googleCampaignCriteria.id, criterionRowId));
  return { id: criterionRowId, removed: true };
}

/** Search-term actions used by the search terms report. */
export async function searchTermAction(ctx: Ctx, actor: Actor, input: { action: "add_keyword" | "add_negative"; searchTerm: string; adGroupId?: string; campaignId?: string; matchType?: "EXACT" | "PHRASE" | "BROAD"; level?: "campaign" | "ad_group" }) {
  const keyword = { text: input.searchTerm.slice(0, 80), matchType: input.matchType ?? (input.action === "add_keyword" ? "EXACT" : "PHRASE") } as const;
  if (input.action === "add_keyword") {
    if (!input.adGroupId) throw new AppError(ERROR_CODES.VALIDATION, "Choose an ad group", 400);
    return addKeywords(ctx, actor, { adGroupId: input.adGroupId, keywords: [keyword], status: "ENABLED" });
  }
  const level = input.level ?? (input.campaignId ? "campaign" : "ad_group");
  return addNegativeKeywords(ctx, actor, { level, campaignId: input.campaignId, adGroupId: input.adGroupId, keywords: [keyword] });
}

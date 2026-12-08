import {
  adAccounts,
  conversionMetrics,
  dailyInsights,
  googleAdGroups,
  googleAds,
  googleAssetGroupAssets,
  googleAssetGroups,
  googleAssets,
  googleAudiences,
  googleCampaignCriteria,
  googleCampaigns,
  googleKeywords,
  googleSearchTerms,
} from "@adcontrol/database";
import type { GoogleAdsRow } from "@adcontrol/provider-types";
import { addDays, todayInTimezone } from "@adcontrol/shared";
import { and, eq, gte, isNull, lte, notInArray } from "drizzle-orm";
import type { AppContext } from "../../context";
import { ProviderError } from "../../errors";
import { chunk, excludedSet, toNumberOrNull, type SyncStats } from "../../sync/db-helpers";
import type { GoogleAdsClient } from "./google.client";
import { GOOGLE_QUERIES } from "./google.queries";

type AdAccountRow = typeof adAccounts.$inferSelect;

const num = (v: unknown) => toNumberOrNull(v) ?? 0;

function extractDate(v: string | undefined | null): string | null {
  if (!v) return null;
  return v.slice(0, 10);
}

/** Tries the scheduling-field variants (renamed across API versions) and returns campaignId → dates. */
async function fetchCampaignDates(client: GoogleAdsClient, cid: string) {
  for (const q of GOOGLE_QUERIES.campaignDatesCandidates()) {
    try {
      const rows = await client.search(cid, q, { operation: "campaigns.dates" });
      const map = new Map<string, { start: string | null; end: string | null }>();
      for (const r of rows) {
        const c = r.campaign!;
        map.set(c.id, { start: extractDate((c.startDateTime as string) ?? c.startDate), end: extractDate((c.endDateTime as string) ?? c.endDate) });
      }
      return map;
    } catch (e) {
      if (e instanceof ProviderError && e.kind === "validation") continue;
      throw e;
    }
  }
  return new Map<string, { start: string | null; end: string | null }>();
}

async function softDeleteMissing(
  ctx: Pick<AppContext, "db">,
  table: typeof googleCampaigns | typeof googleAdGroups | typeof googleAds | typeof googleKeywords | typeof googleAssetGroups,
  accountId: string,
  seenResourceNames: string[],
) {
  const where = seenResourceNames.length
    ? and(eq(table.adAccountId, accountId), isNull(table.deletedAt), notInArray(table.resourceName, seenResourceNames))
    : and(eq(table.adAccountId, accountId), isNull(table.deletedAt));
  const res = await ctx.db.update(table).set({ deletedAt: new Date(), status: "REMOVED" }).where(where).returning({ id: table.id });
  return res.length;
}

export async function syncGoogleStructure(ctx: Pick<AppContext, "db" | "logger">, account: AdAccountRow, client: GoogleAdsClient): Promise<SyncStats> {
  const cid = account.externalId;
  // ---- campaigns
  const campaignRows = await client.search(cid, GOOGLE_QUERIES.campaigns(), { operation: "campaigns.list" });
  const dates = await fetchCampaignDates(client, cid);
  const campaignValues = campaignRows.map((r) => {
    const c = r.campaign!;
    const b = r.campaignBudget;
    const d = dates.get(c.id);
    return {
      adAccountId: account.id,
      externalId: c.id,
      resourceName: c.resourceName,
      name: c.name,
      status: c.status,
      servingStatus: c.servingStatus ?? null,
      primaryStatus: c.primaryStatus ?? null,
      primaryStatusReasons: c.primaryStatusReasons ?? [],
      advertisingChannelType: c.advertisingChannelType ?? "UNKNOWN",
      advertisingChannelSubType: c.advertisingChannelSubType ?? null,
      biddingStrategyType: c.biddingStrategyType ?? null,
      portfolioBiddingStrategy: c.biddingStrategy ?? null,
      targetCpaMicros: toNumberOrNull(c.maximizeConversions?.targetCpaMicros ?? c.targetCpa?.targetCpaMicros),
      targetRoas: toNumberOrNull(c.maximizeConversionValue?.targetRoas ?? c.targetRoas?.targetRoas),
      budgetResourceName: b?.resourceName ?? c.campaignBudget ?? null,
      budgetAmountMicros: toNumberOrNull(b?.amountMicros),
      budgetDeliveryMethod: b?.deliveryMethod ?? null,
      budgetExplicitlyShared: b?.explicitlyShared ?? null,
      startDate: d?.start ?? null,
      endDate: d?.end ?? null,
      networkSettings: (c.networkSettings ?? null) as Record<string, boolean> | null,
      shoppingSetting: (c.shoppingSetting ?? null) as Record<string, unknown> | null,
      raw: { campaign: c, campaignBudget: b } as Record<string, unknown>,
      lastSyncedAt: new Date(),
      deletedAt: null,
    };
  });
  const campaignMap = new Map<string, string>();
  for (const part of chunk(campaignValues, 300)) {
    const rows = await ctx.db
      .insert(googleCampaigns)
      .values(part)
      .onConflictDoUpdate({
        target: googleCampaigns.resourceName,
        set: excludedSet(googleCampaigns, [
          "name",
          "status",
          "servingStatus",
          "primaryStatus",
          "primaryStatusReasons",
          "advertisingChannelType",
          "advertisingChannelSubType",
          "biddingStrategyType",
          "portfolioBiddingStrategy",
          "targetCpaMicros",
          "targetRoas",
          "budgetResourceName",
          "budgetAmountMicros",
          "budgetDeliveryMethod",
          "budgetExplicitlyShared",
          "startDate",
          "endDate",
          "networkSettings",
          "shoppingSetting",
          "raw",
          "lastSyncedAt",
          "deletedAt",
        ]),
      })
      .returning({ id: googleCampaigns.id, externalId: googleCampaigns.externalId });
    for (const r of rows) campaignMap.set(r.externalId, r.id);
  }

  // ---- ad groups
  const adGroupRows = await client.search(cid, GOOGLE_QUERIES.adGroups(), { operation: "adgroups.list" });
  const adGroupValues = adGroupRows
    .filter((r) => campaignMap.has(r.campaign!.id))
    .map((r) => {
      const g = r.adGroup!;
      return {
        adAccountId: account.id,
        campaignId: campaignMap.get(r.campaign!.id)!,
        externalId: g.id,
        resourceName: g.resourceName,
        campaignExternalId: r.campaign!.id,
        name: g.name,
        status: g.status,
        type: g.type ?? null,
        primaryStatus: g.primaryStatus ?? null,
        primaryStatusReasons: g.primaryStatusReasons ?? [],
        cpcBidMicros: toNumberOrNull(g.cpcBidMicros),
        cpmBidMicros: toNumberOrNull(g.cpmBidMicros),
        targetCpaMicros: toNumberOrNull(g.targetCpaMicros),
        targetRoas: toNumberOrNull(g.targetRoas),
        raw: g as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
        deletedAt: null,
      };
    });
  const adGroupMap = new Map<string, string>();
  for (const part of chunk(adGroupValues, 300)) {
    const rows = await ctx.db
      .insert(googleAdGroups)
      .values(part)
      .onConflictDoUpdate({
        target: googleAdGroups.resourceName,
        set: excludedSet(googleAdGroups, [
          "campaignId",
          "campaignExternalId",
          "name",
          "status",
          "type",
          "primaryStatus",
          "primaryStatusReasons",
          "cpcBidMicros",
          "cpmBidMicros",
          "targetCpaMicros",
          "targetRoas",
          "raw",
          "lastSyncedAt",
          "deletedAt",
        ]),
      })
      .returning({ id: googleAdGroups.id, externalId: googleAdGroups.externalId });
    for (const r of rows) adGroupMap.set(r.externalId, r.id);
  }

  // ---- ads
  const adRows = await client.search(cid, GOOGLE_QUERIES.ads(), { operation: "ads.list" });
  const adValues = adRows
    .filter((r) => adGroupMap.has(r.adGroup!.id) && campaignMap.has(r.campaign!.id))
    .map((r) => {
      const aga = r.adGroupAd!;
      const ad = aga.ad;
      const rsa = ad.responsiveSearchAd;
      const rda = ad.responsiveDisplayAd;
      const headlines = (rsa?.headlines ?? rda?.headlines ?? []).map((h) => ({ text: h.text, ...(h.pinnedField ? { pinnedField: h.pinnedField } : {}) }));
      const descriptions = (rsa?.descriptions ?? rda?.descriptions ?? []).map((d) => ({ text: d.text, ...(d.pinnedField ? { pinnedField: d.pinnedField } : {}) }));
      return {
        adAccountId: account.id,
        campaignId: campaignMap.get(r.campaign!.id)!,
        adGroupId: adGroupMap.get(r.adGroup!.id)!,
        externalId: ad.id,
        resourceName: aga.resourceName,
        adGroupExternalId: r.adGroup!.id,
        name: ad.name ?? null,
        adType: ad.type ?? null,
        status: aga.status,
        primaryStatus: aga.primaryStatus ?? null,
        primaryStatusReasons: aga.primaryStatusReasons ?? [],
        approvalStatus: aga.policySummary?.approvalStatus ?? null,
        reviewStatus: aga.policySummary?.reviewStatus ?? null,
        policyTopics: (aga.policySummary?.policyTopicEntries ?? []) as unknown[],
        adStrength: aga.adStrength ?? null,
        finalUrls: ad.finalUrls ?? [],
        headlines,
        descriptions,
        path1: rsa?.path1 ?? null,
        path2: rsa?.path2 ?? null,
        raw: aga as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
        deletedAt: null,
      };
    });
  let adCount = 0;
  for (const part of chunk(adValues, 300)) {
    const rows = await ctx.db
      .insert(googleAds)
      .values(part)
      .onConflictDoUpdate({
        target: googleAds.resourceName,
        set: excludedSet(googleAds, [
          "campaignId",
          "adGroupId",
          "name",
          "adType",
          "status",
          "primaryStatus",
          "primaryStatusReasons",
          "approvalStatus",
          "reviewStatus",
          "policyTopics",
          "adStrength",
          "finalUrls",
          "headlines",
          "descriptions",
          "path1",
          "path2",
          "raw",
          "lastSyncedAt",
          "deletedAt",
        ]),
      })
      .returning({ id: googleAds.id });
    adCount += rows.length;
  }

  // ---- keywords (ad group level) + campaign negatives
  const kwRows = await client.search(cid, GOOGLE_QUERIES.keywords(), { operation: "keywords.list" });
  const ccRows = await client.search(cid, GOOGLE_QUERIES.campaignCriteria(), { operation: "campaign_criteria.list" });
  const kwValues: (typeof googleKeywords.$inferInsert)[] = [];
  for (const r of kwRows) {
    const k = r.adGroupCriterion!;
    if (!campaignMap.has(r.campaign!.id) || !adGroupMap.has(r.adGroup!.id) || !k.keyword) continue;
    kwValues.push({
      adAccountId: account.id,
      campaignId: campaignMap.get(r.campaign!.id)!,
      adGroupId: adGroupMap.get(r.adGroup!.id)!,
      level: "ad_group",
      criterionId: k.criterionId,
      resourceName: k.resourceName,
      text: k.keyword.text,
      matchType: k.keyword.matchType,
      negative: Boolean(k.negative),
      status: k.status,
      systemServingStatus: k.systemServingStatus ?? null,
      approvalStatus: k.approvalStatus ?? null,
      cpcBidMicros: toNumberOrNull(k.cpcBidMicros),
      effectiveCpcBidMicros: toNumberOrNull(k.effectiveCpcBidMicros),
      qualityScore: k.qualityInfo?.qualityScore ?? null,
      creativeQuality: k.qualityInfo?.creativeQualityScore ?? null,
      postClickQuality: k.qualityInfo?.postClickQualityScore ?? null,
      searchPredictedCtr: k.qualityInfo?.searchPredictedCtr ?? null,
      finalUrls: k.finalUrls ?? null,
      raw: k as unknown as Record<string, unknown>,
      lastSyncedAt: new Date(),
      deletedAt: null,
    });
  }
  const criteriaValues: (typeof googleCampaignCriteria.$inferInsert)[] = [];
  for (const r of ccRows) {
    const c = r.campaignCriterion!;
    if (!campaignMap.has(r.campaign!.id)) continue;
    if (c.type === "KEYWORD" && c.keyword) {
      kwValues.push({
        adAccountId: account.id,
        campaignId: campaignMap.get(r.campaign!.id)!,
        adGroupId: null,
        level: "campaign",
        criterionId: c.criterionId,
        resourceName: c.resourceName,
        text: c.keyword.text,
        matchType: c.keyword.matchType,
        negative: Boolean(c.negative),
        status: c.status ?? "ENABLED",
        raw: c as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
        deletedAt: null,
      });
      continue;
    }
    criteriaValues.push({
      adAccountId: account.id,
      campaignId: campaignMap.get(r.campaign!.id)!,
      criterionId: c.criterionId,
      resourceName: c.resourceName,
      type: c.type ?? "UNKNOWN",
      negative: Boolean(c.negative),
      displayValue: c.location?.geoTargetConstant ?? c.language?.languageConstant ?? c.device?.type ?? null,
      bidModifier: c.bidModifier ?? null,
      raw: c as unknown as Record<string, unknown>,
      lastSyncedAt: new Date(),
    });
  }
  for (const part of chunk(kwValues, 500)) {
    await ctx.db
      .insert(googleKeywords)
      .values(part)
      .onConflictDoUpdate({
        target: googleKeywords.resourceName,
        set: excludedSet(googleKeywords, [
          "campaignId",
          "adGroupId",
          "level",
          "text",
          "matchType",
          "negative",
          "status",
          "systemServingStatus",
          "approvalStatus",
          "cpcBidMicros",
          "effectiveCpcBidMicros",
          "qualityScore",
          "creativeQuality",
          "postClickQuality",
          "searchPredictedCtr",
          "finalUrls",
          "raw",
          "lastSyncedAt",
          "deletedAt",
        ]),
      });
  }
  for (const part of chunk(criteriaValues, 500)) {
    await ctx.db
      .insert(googleCampaignCriteria)
      .values(part)
      .onConflictDoUpdate({ target: googleCampaignCriteria.resourceName, set: excludedSet(googleCampaignCriteria, ["type", "negative", "displayValue", "bidModifier", "raw", "lastSyncedAt"]) });
  }
  if (criteriaValues.length || ccRows.length === 0) {
    const seen = criteriaValues.map((c) => c.resourceName);
    await ctx.db
      .delete(googleCampaignCriteria)
      .where(seen.length ? and(eq(googleCampaignCriteria.adAccountId, account.id), notInArray(googleCampaignCriteria.resourceName, seen)) : eq(googleCampaignCriteria.adAccountId, account.id));
  }

  // ---- asset groups (Performance Max)
  const assetGroupRows = await client.search(cid, GOOGLE_QUERIES.assetGroups(), { operation: "assetgroups.list" });
  const assetGroupMap = new Map<string, string>();
  const agValues = assetGroupRows
    .filter((r) => campaignMap.has(r.campaign!.id))
    .map((r) => {
      const g = r.assetGroup!;
      return {
        adAccountId: account.id,
        campaignId: campaignMap.get(r.campaign!.id)!,
        externalId: g.id,
        resourceName: g.resourceName,
        name: g.name,
        status: g.status,
        primaryStatus: g.primaryStatus ?? null,
        adStrength: g.adStrength ?? null,
        finalUrls: g.finalUrls ?? [],
        path1: g.path1 ?? null,
        path2: g.path2 ?? null,
        raw: g as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
        deletedAt: null,
      };
    });
  for (const part of chunk(agValues, 300)) {
    const rows = await ctx.db
      .insert(googleAssetGroups)
      .values(part)
      .onConflictDoUpdate({
        target: googleAssetGroups.resourceName,
        set: excludedSet(googleAssetGroups, ["campaignId", "name", "status", "primaryStatus", "adStrength", "finalUrls", "path1", "path2", "raw", "lastSyncedAt", "deletedAt"]),
      })
      .returning({ id: googleAssetGroups.id, resourceName: googleAssetGroups.resourceName });
    for (const r of rows) assetGroupMap.set(r.resourceName, r.id);
  }
  let assetLinks = 0;
  if (assetGroupMap.size) {
    const agaRows = await client.search(cid, GOOGLE_QUERIES.assetGroupAssets(), { operation: "assetgroupassets.list" });
    const assetValues = new Map<string, typeof googleAssets.$inferInsert>();
    for (const r of agaRows) {
      const a = r.asset;
      if (!a) continue;
      assetValues.set(a.resourceName, {
        adAccountId: account.id,
        externalId: a.id,
        resourceName: a.resourceName,
        name: a.name ?? null,
        type: a.type ?? "UNKNOWN",
        textContent: a.textAsset?.text ?? null,
        imageUrl: a.imageAsset?.fullSize?.url ?? null,
        imageWidth: toNumberOrNull(a.imageAsset?.fullSize?.widthPixels),
        imageHeight: toNumberOrNull(a.imageAsset?.fullSize?.heightPixels),
        youtubeVideoId: a.youtubeVideoAsset?.youtubeVideoId ?? null,
        raw: a as unknown as Record<string, unknown>,
        lastSyncedAt: new Date(),
      });
    }
    const assetIdMap = new Map<string, string>();
    for (const part of chunk([...assetValues.values()], 300)) {
      const rows = await ctx.db
        .insert(googleAssets)
        .values(part)
        .onConflictDoUpdate({
          target: googleAssets.resourceName,
          set: excludedSet(googleAssets, ["name", "type", "textContent", "imageUrl", "imageWidth", "imageHeight", "youtubeVideoId", "raw", "lastSyncedAt"]),
        })
        .returning({ id: googleAssets.id, resourceName: googleAssets.resourceName });
      for (const r of rows) assetIdMap.set(r.resourceName, r.id);
    }
    const linkValues = agaRows
      .filter((r) => r.assetGroupAsset && assetGroupMap.has(r.assetGroupAsset.assetGroup) && assetIdMap.has(r.assetGroupAsset.asset))
      .map((r) => ({
        adAccountId: account.id,
        assetGroupId: assetGroupMap.get(r.assetGroupAsset!.assetGroup)!,
        assetId: assetIdMap.get(r.assetGroupAsset!.asset)!,
        resourceName: r.assetGroupAsset!.resourceName,
        fieldType: r.assetGroupAsset!.fieldType,
        status: r.assetGroupAsset!.status ?? null,
        performanceLabel: r.assetGroupAsset!.performanceLabel ?? null,
        primaryStatus: r.assetGroupAsset!.primaryStatus ?? null,
        lastSyncedAt: new Date(),
      }));
    for (const part of chunk(linkValues, 500)) {
      await ctx.db
        .insert(googleAssetGroupAssets)
        .values(part)
        .onConflictDoUpdate({
          target: googleAssetGroupAssets.resourceName,
          set: excludedSet(googleAssetGroupAssets, ["fieldType", "status", "performanceLabel", "primaryStatus", "lastSyncedAt"]),
        });
    }
    assetLinks = linkValues.length;
  }

  const deleted = {
    campaigns: await softDeleteMissing(ctx, googleCampaigns, account.id, campaignValues.map((c) => c.resourceName)),
    adGroups: await softDeleteMissing(ctx, googleAdGroups, account.id, adGroupValues.map((g) => g.resourceName)),
    ads: await softDeleteMissing(ctx, googleAds, account.id, adValues.map((a) => a.resourceName)),
    keywords: await softDeleteMissing(ctx, googleKeywords, account.id, kwValues.map((k) => k.resourceName)),
    assetGroups: await softDeleteMissing(ctx, googleAssetGroups, account.id, agValues.map((a) => a.resourceName)),
  };
  await ctx.db.update(adAccounts).set({ lastStructureSyncAt: new Date(), lastSyncedAt: new Date() }).where(eq(adAccounts.id, account.id));
  return {
    campaigns: campaignMap.size,
    adGroups: adGroupMap.size,
    ads: adCount,
    keywords: kwValues.length,
    campaignCriteria: criteriaValues.length,
    assetGroups: assetGroupMap.size,
    assetGroupAssets: assetLinks,
    deletedCampaigns: deleted.campaigns,
    deletedAdGroups: deleted.adGroups,
    deletedAds: deleted.ads,
    deletedKeywords: deleted.keywords,
  };
}

export async function syncGoogleAudiences(ctx: Pick<AppContext, "db">, account: AdAccountRow, client: GoogleAdsClient): Promise<SyncStats> {
  const rows = await client.search(account.externalId, GOOGLE_QUERIES.userLists(), { operation: "userlists.list" });
  for (const part of chunk(rows, 300)) {
    await ctx.db
      .insert(googleAudiences)
      .values(
        part.map((r) => {
          const u = r.userList!;
          return {
            adAccountId: account.id,
            externalId: u.id,
            resourceName: u.resourceName,
            name: u.name,
            type: u.type ?? null,
            membershipStatus: u.membershipStatus ?? null,
            sizeForDisplay: toNumberOrNull(u.sizeForDisplay),
            sizeForSearch: toNumberOrNull(u.sizeForSearch),
            eligibleForSearch: u.eligibleForSearch ?? null,
            eligibleForDisplay: u.eligibleForDisplay ?? null,
            description: u.description ?? null,
            raw: u as unknown as Record<string, unknown>,
            lastSyncedAt: new Date(),
          };
        }),
      )
      .onConflictDoUpdate({
        target: googleAudiences.resourceName,
        set: excludedSet(googleAudiences, ["name", "type", "membershipStatus", "sizeForDisplay", "sizeForSearch", "eligibleForSearch", "eligibleForDisplay", "description", "raw", "lastSyncedAt"]),
      });
  }
  return { audiences: rows.length };
}

type InsightLevel = "campaign" | "ad_group" | "ad" | "keyword" | "asset_group";

function rowToInsight(level: InsightLevel, r: GoogleAdsRow, account: AdAccountRow, finalBefore: string, apiVersion: string) {
  const m = r.metrics ?? {};
  const date = r.segments!.date!;
  const entity =
    level === "campaign"
      ? r.campaign!.id
      : level === "ad_group"
        ? r.adGroup!.id
        : level === "ad"
          ? r.adGroupAd!.ad.id
          : level === "keyword"
            ? `${r.adGroup!.id}~${r.adGroupCriterion!.criterionId}`
            : r.assetGroup!.id;
  const parent = level === "ad" || level === "keyword" ? r.adGroup?.id ?? null : level === "ad_group" || level === "asset_group" ? r.campaign?.id ?? null : null;
  return {
    platform: "google" as const,
    adAccountId: account.id,
    level,
    entityExternalId: entity,
    campaignExternalId: r.campaign?.id ?? null,
    parentExternalId: parent,
    date,
    currency: account.currency,
    breakdownKey: "",
    breakdowns: {},
    attributionSetting: "google_ads_conversion_actions",
    spend: String(num(m.costMicros) / 1_000_000),
    impressions: num(m.impressions),
    clicks: num(m.clicks),
    conversions: String(num(m.conversions)),
    conversionValue: String(num(m.conversionsValue)),
    allConversions: String(num(m.allConversions)),
    allConversionsValue: String(num(m.allConversionsValue)),
    searchImpressionShare: toNumberOrNull(m.searchImpressionShare),
    searchBudgetLostImpressionShare: toNumberOrNull(m.searchBudgetLostImpressionShare),
    searchRankLostImpressionShare: toNumberOrNull(m.searchRankLostImpressionShare),
    searchTopImpressionShare: toNumberOrNull(m.searchTopImpressionShare),
    searchAbsoluteTopImpressionShare: toNumberOrNull(m.searchAbsoluteTopImpressionShare),
    platformMetrics: {
      ctr: m.ctr,
      averageCpc: m.averageCpc,
      averageCpm: m.averageCpm,
      costPerConversion: m.costPerConversion,
      conversionsFromInteractionsRate: m.conversionsFromInteractionsRate,
      valuePerConversion: m.valuePerConversion,
    },
    reportConfig: { source: "google_ads_gaql", apiVersion, level, conversionDefinition: "metrics.conversions (primary conversion actions included in 'Conversions')" },
    isFinal: date < finalBefore,
    fetchedAt: new Date(),
  };
}

export interface GoogleInsightsSyncOptions {
  from: string;
  to: string;
  levels?: InsightLevel[];
  searchTerms?: boolean;
  conversionActions?: boolean;
  conversionLagDays?: number;
}

/** Fetches daily metrics via GAQL and replaces the stored rows for the range (historical reconciliation). */
export async function syncGoogleInsights(ctx: Pick<AppContext, "db" | "logger">, account: AdAccountRow, client: GoogleAdsClient, opts: GoogleInsightsSyncOptions): Promise<SyncStats> {
  const cid = account.externalId;
  const levels = opts.levels ?? ["campaign", "ad_group", "ad", "keyword", "asset_group"];
  const today = todayInTimezone(account.timezone);
  const finalBefore = addDays(today, -(opts.conversionLagDays ?? 30));
  const stats: SyncStats = {};
  const queries: Record<InsightLevel, string> = {
    campaign: GOOGLE_QUERIES.campaignDaily(opts.from, opts.to),
    ad_group: GOOGLE_QUERIES.adGroupDaily(opts.from, opts.to),
    ad: GOOGLE_QUERIES.adDaily(opts.from, opts.to),
    keyword: GOOGLE_QUERIES.keywordDaily(opts.from, opts.to),
    asset_group: GOOGLE_QUERIES.assetGroupDaily(opts.from, opts.to),
  };
  for (const level of levels) {
    const rows = await client.searchStream(cid, queries[level], { operation: `insights.${level}` });
    const values = rows.map((r) => rowToInsight(level, r, account, finalBefore, client.apiVersion));
    await ctx.db.transaction(async (tx) => {
      await tx
        .delete(dailyInsights)
        .where(
          and(
            eq(dailyInsights.adAccountId, account.id),
            eq(dailyInsights.level, level),
            eq(dailyInsights.breakdownKey, ""),
            gte(dailyInsights.date, opts.from),
            lte(dailyInsights.date, opts.to),
          ),
        );
      for (const part of chunk(values, 500)) await tx.insert(dailyInsights).values(part).onConflictDoNothing();
    });
    stats[level] = values.length;
  }

  if (opts.conversionActions !== false) {
    try {
      const convRows = await client.searchStream(cid, GOOGLE_QUERIES.campaignConversionsByAction(opts.from, opts.to), { operation: "insights.conversion_actions" });
      const insightIds = await ctx.db
        .select({ id: dailyInsights.id, entity: dailyInsights.entityExternalId, date: dailyInsights.date })
        .from(dailyInsights)
        .where(
          and(
            eq(dailyInsights.adAccountId, account.id),
            eq(dailyInsights.level, "campaign"),
            eq(dailyInsights.breakdownKey, ""),
            gte(dailyInsights.date, opts.from),
            lte(dailyInsights.date, opts.to),
          ),
        );
      const idMap = new Map(insightIds.map((r) => [`${r.entity}|${r.date}`, r.id]));
      const values: (typeof conversionMetrics.$inferInsert)[] = [];
      for (const r of convRows) {
        const id = idMap.get(`${r.campaign!.id}|${r.segments!.date}`);
        if (!id) continue;
        const m = r.metrics ?? {};
        values.push({
          dailyInsightId: id,
          platform: "google",
          actionType: String(r.segments!.conversionAction ?? "unknown"),
          actionName: (r.segments!.conversionActionName as string) ?? null,
          attributionWindow: "default",
          count: String(num(m.conversions)),
          value: String(num(m.conversionsValue)),
          isPrimary: num(m.conversions) > 0,
        });
      }
      for (const part of chunk(values, 1000)) await ctx.db.insert(conversionMetrics).values(part).onConflictDoNothing();
      stats.conversionActions = values.length;
    } catch (e) {
      ctx.logger.warn({ err: e instanceof Error ? e.message : e }, "conversion action breakdown failed (non-fatal)");
    }
  }

  if (opts.searchTerms !== false) {
    const stRows = await client.searchStream(cid, GOOGLE_QUERIES.searchTermsDaily(opts.from, opts.to), { operation: "insights.search_terms" });
    const campaigns = await ctx.db.select({ id: googleCampaigns.id, ext: googleCampaigns.externalId }).from(googleCampaigns).where(eq(googleCampaigns.adAccountId, account.id));
    const adGroups = await ctx.db.select({ id: googleAdGroups.id, ext: googleAdGroups.externalId }).from(googleAdGroups).where(eq(googleAdGroups.adAccountId, account.id));
    const cMap = new Map(campaigns.map((c) => [c.ext, c.id]));
    const gMap = new Map(adGroups.map((g) => [g.ext, g.id]));
    const values = stRows.map((r) => ({
      adAccountId: account.id,
      campaignId: cMap.get(r.campaign!.id) ?? null,
      adGroupId: gMap.get(r.adGroup!.id) ?? null,
      campaignExternalId: r.campaign!.id,
      adGroupExternalId: r.adGroup!.id,
      searchTerm: r.searchTermView!.searchTerm,
      status: r.searchTermView!.status ?? null,
      date: r.segments!.date!,
      currency: account.currency,
      costMicros: num(r.metrics?.costMicros),
      impressions: num(r.metrics?.impressions),
      clicks: num(r.metrics?.clicks),
      conversions: num(r.metrics?.conversions),
      conversionValue: num(r.metrics?.conversionsValue),
    }));
    await ctx.db.transaction(async (tx) => {
      await tx.delete(googleSearchTerms).where(and(eq(googleSearchTerms.adAccountId, account.id), gte(googleSearchTerms.date, opts.from), lte(googleSearchTerms.date, opts.to)));
      for (const part of chunk(values, 500)) await tx.insert(googleSearchTerms).values(part).onConflictDoNothing();
    });
    stats.searchTerms = values.length;
  }
  await ctx.db.update(adAccounts).set({ lastInsightsSyncAt: new Date(), lastSyncedAt: new Date() }).where(eq(adAccounts.id, account.id));
  return stats;
}

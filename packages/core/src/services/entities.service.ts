import {
  adAccounts,
  brandAdAccounts,
  brands,
  googleAdGroups,
  googleAds,
  googleAssetGroupAssets,
  googleAssetGroups,
  googleAssets,
  googleCampaignCriteria,
  googleCampaigns,
  googleKeywords,
  metaAdSets,
  metaAds,
  metaCampaigns,
  metaCreatives,
} from "@adcontrol/database";
import {
  deliveryStatusTone,
  metaMinorToUnits,
  microsToUnits,
  normalizeConfiguredStatus,
  notFound,
  withDerived,
  type DateRange,
  type EntityLevel,
  type MetricsWithDerived,
  type NormalizedConfiguredStatus,
  type Platform,
  type StatusTone,
} from "@adcontrol/shared";
import type { AnalyticsFilters } from "@adcontrol/validation";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { AppContext } from "../context";
import { aggregate, convertRows, entityDailySeries, loadCampaignDaily, metricsByEntity, OBJECTIVE_LABELS, scopeSummary } from "./analytics.service";
import { resolveScope } from "./scope.service";

type Ctx = Pick<AppContext, "db" | "redis">;

export interface BudgetInfo {
  amount: number | null;
  type: "daily" | "lifetime" | null;
  /** where the budget lives: on the campaign (CBO / Google), on its ad sets (ABO) or a shared Google budget */
  level: "campaign" | "ad_set" | "shared" | null;
  currency: string;
  /** for ABO campaigns: sum of active ad set daily budgets */
  childDailyTotal?: number | null;
  editable: boolean;
  note?: string;
}

export interface EntityRow {
  id: string;
  level: EntityLevel;
  platform: Platform;
  adAccountId: string;
  accountName: string;
  accountExternalId: string;
  brandId: string | null;
  brandName: string | null;
  brandColor: string | null;
  externalId: string;
  name: string;
  parentId: string | null;
  parentName: string | null;
  campaignId: string | null;
  campaignName: string | null;
  objective: string | null;
  objectiveLabel: string | null;
  status: string;
  configuredStatus: NormalizedConfiguredStatus;
  deliveryStatus: string | null;
  deliveryTone: StatusTone;
  deliveryReasons: string[];
  budget: BudgetInfo | null;
  bidStrategy: string | null;
  currency: string;
  metrics: MetricsWithDerived & { reach?: number | null; frequency?: number | null; searchImpressionShare?: number | null };
  lastSyncedAt: Date | null;
  extra: Record<string, unknown>;
}

type AccountInfo = { id: string; name: string; externalId: string; currency: string; timezone: string; platform: Platform; brandId: string | null; brandName: string | null; brandColor: string | null };

async function accountInfo(ctx: Pick<AppContext, "db">, ids: string[]): Promise<Map<string, AccountInfo>> {
  if (!ids.length) return new Map();
  const rows = await ctx.db
    .select({
      id: adAccounts.id,
      name: adAccounts.name,
      externalId: adAccounts.externalId,
      currency: adAccounts.currency,
      timezone: adAccounts.timezone,
      platform: adAccounts.platform,
      brandId: brandAdAccounts.brandId,
      brandName: brands.name,
      brandColor: brands.color,
    })
    .from(adAccounts)
    .leftJoin(brandAdAccounts, eq(brandAdAccounts.adAccountId, adAccounts.id))
    .leftJoin(brands, eq(brands.id, brandAdAccounts.brandId))
    .where(inArray(adAccounts.id, ids));
  return new Map(rows.map((r) => [r.id, r as AccountInfo]));
}

const emptyMetrics = () => withDerived({ spend: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 });

function baseRow(a: AccountInfo, level: EntityLevel, platform: Platform): Pick<EntityRow, "level" | "platform" | "adAccountId" | "accountName" | "accountExternalId" | "brandId" | "brandName" | "brandColor" | "currency"> {
  return { level, platform, adAccountId: a.id, accountName: a.name, accountExternalId: a.externalId, brandId: a.brandId, brandName: a.brandName, brandColor: a.brandColor, currency: a.currency };
}

function metaBudget(daily: number | null, lifetime: number | null, currency: string, level: "campaign" | "ad_set"): BudgetInfo | null {
  if (daily) return { amount: metaMinorToUnits(daily, currency), type: "daily", level, currency, editable: true };
  if (lifetime) return { amount: metaMinorToUnits(lifetime, currency), type: "lifetime", level, currency, editable: true };
  return null;
}

// ------------------------------------------------------------------ campaigns

export interface CampaignListOptions {
  search?: string;
  status?: "all" | "active" | "paused" | "not_delivering" | "with_issues";
  includeRemoved?: boolean;
  sort?: string;
  dir?: "asc" | "desc";
}

export async function listCampaigns(ctx: Ctx, filters: Partial<AnalyticsFilters>, opts: CampaignListOptions = {}) {
  const scope = await resolveScope(ctx, filters);
  const accounts = await accountInfo(ctx, scope.accountIds);
  const metaIds = scope.accounts.filter((a) => a.platform === "meta").map((a) => a.id);
  const googleIds = scope.accounts.filter((a) => a.platform === "google").map((a) => a.id);
  const metricsMap = await metricsByEntity(ctx, scope.accountIds, "campaign", scope.range);
  const rows: EntityRow[] = [];

  if (metaIds.length) {
    const camps = await ctx.db
      .select()
      .from(metaCampaigns)
      .where(and(inArray(metaCampaigns.adAccountId, metaIds), opts.includeRemoved ? undefined : isNull(metaCampaigns.deletedAt)));
    // ABO: sum ad set daily budgets for display
    const adsetBudgets = await ctx.db
      .select({ campaignId: metaAdSets.campaignId, daily: metaAdSets.dailyBudget, status: metaAdSets.status })
      .from(metaAdSets)
      .where(and(inArray(metaAdSets.adAccountId, metaIds), isNull(metaAdSets.deletedAt)));
    const aboTotals = new Map<string, number>();
    for (const s of adsetBudgets) if (s.status === "ACTIVE" && s.daily) aboTotals.set(s.campaignId, (aboTotals.get(s.campaignId) ?? 0) + s.daily);
    for (const c of camps) {
      const a = accounts.get(c.adAccountId)!;
      let budget = metaBudget(c.dailyBudget, c.lifetimeBudget, a.currency, "campaign");
      if (!budget) {
        const total = aboTotals.get(c.id);
        budget = { amount: null, type: null, level: "ad_set", currency: a.currency, childDailyTotal: total ? metaMinorToUnits(total, a.currency) : null, editable: false, note: "Budgets are set on ad sets" };
      }
      rows.push({
        ...baseRow(a, "campaign", "meta"),
        id: c.id,
        externalId: c.externalId,
        name: c.name,
        parentId: null,
        parentName: null,
        campaignId: c.id,
        campaignName: c.name,
        objective: c.objective,
        objectiveLabel: c.objective ? (OBJECTIVE_LABELS[c.objective] ?? c.objective) : null,
        status: c.status,
        configuredStatus: normalizeConfiguredStatus("meta", c.status),
        deliveryStatus: c.effectiveStatus,
        deliveryTone: deliveryStatusTone("meta", c.effectiveStatus),
        deliveryReasons: [],
        budget,
        bidStrategy: c.bidStrategy,
        metrics: metricsMap.get(`${c.adAccountId}|${c.externalId}`) ?? emptyMetrics(),
        lastSyncedAt: c.lastSyncedAt,
        extra: { buyingType: c.buyingType, startTime: c.startTime, stopTime: c.stopTime, specialAdCategories: c.specialAdCategories, deleted: !!c.deletedAt },
      });
    }
  }

  if (googleIds.length) {
    const camps = await ctx.db
      .select()
      .from(googleCampaigns)
      .where(and(inArray(googleCampaigns.adAccountId, googleIds), opts.includeRemoved ? undefined : isNull(googleCampaigns.deletedAt)));
    for (const c of camps) {
      const a = accounts.get(c.adAccountId)!;
      if (!opts.includeRemoved && c.status === "REMOVED") continue;
      rows.push({
        ...baseRow(a, "campaign", "google"),
        id: c.id,
        externalId: c.externalId,
        name: c.name,
        parentId: null,
        parentName: null,
        campaignId: c.id,
        campaignName: c.name,
        objective: c.advertisingChannelType,
        objectiveLabel: OBJECTIVE_LABELS[c.advertisingChannelType] ?? c.advertisingChannelType,
        status: c.status,
        configuredStatus: normalizeConfiguredStatus("google", c.status),
        deliveryStatus: c.primaryStatus ?? c.servingStatus,
        deliveryTone: deliveryStatusTone("google", c.primaryStatus ?? c.servingStatus),
        deliveryReasons: c.primaryStatusReasons,
        budget: c.budgetAmountMicros
          ? {
              amount: microsToUnits(c.budgetAmountMicros),
              type: "daily",
              level: c.budgetExplicitlyShared ? "shared" : "campaign",
              currency: a.currency,
              editable: true,
              note: c.budgetExplicitlyShared ? "Shared budget – changing it affects every campaign using it" : undefined,
            }
          : null,
        bidStrategy: c.biddingStrategyType,
        metrics: metricsMap.get(`${c.adAccountId}|${c.externalId}`) ?? emptyMetrics(),
        lastSyncedAt: c.lastSyncedAt,
        extra: {
          channelSubType: c.advertisingChannelSubType,
          targetCpa: microsToUnits(c.targetCpaMicros),
          targetRoas: c.targetRoas,
          startDate: c.startDate,
          endDate: c.endDate,
          networkSettings: c.networkSettings,
          budgetResourceName: c.budgetResourceName,
        },
      });
    }
  }

  let filtered = rows;
  if (scope.objective) filtered = filtered.filter((r) => r.objective === scope.objective);
  if (scope.campaignIds.length) filtered = filtered.filter((r) => scope.campaignIds.includes(r.externalId));
  if (opts.search) {
    const q = opts.search.toLowerCase();
    filtered = filtered.filter((r) => r.name.toLowerCase().includes(q) || r.externalId.includes(q) || r.accountName.toLowerCase().includes(q));
  }
  filtered = filtered.filter((r) => statusFilter(r, opts.status));
  sortRows(filtered, opts.sort ?? "spend", opts.dir ?? "desc");

  // Totals in the reporting currency (converted per day). Never sums native currencies.
  const daily = await loadCampaignDaily(ctx, scope.accountIds, scope.range);
  const keys = new Set(filtered.map((r) => `${r.adAccountId}|${r.externalId}`));
  const conv = await convertRows(
    ctx,
    daily.filter((d) => keys.has(`${d.adAccountId}|${d.campaignExternalId}`)),
    scope.reportingCurrency,
    scope.range.to,
  );
  return { scope: scopeSummary(scope), rows: filtered, totals: aggregate(conv.rows), currency: conv.disclosure };
}

function statusFilter(r: EntityRow, status: CampaignListOptions["status"]) {
  switch (status) {
    case "active":
      return r.configuredStatus === "active";
    case "paused":
      return r.configuredStatus === "paused";
    case "not_delivering":
      return r.configuredStatus === "active" && r.deliveryTone !== "success" && r.deliveryTone !== "info";
    case "with_issues":
      return r.deliveryTone === "danger" || r.deliveryTone === "warning";
    default:
      return r.configuredStatus !== "removed" && r.configuredStatus !== "archived";
  }
}

function sortRows(rows: EntityRow[], sort: string, dir: "asc" | "desc") {
  const sign = dir === "asc" ? 1 : -1;
  const val = (r: EntityRow): number | string => {
    if (sort === "name") return r.name.toLowerCase();
    if (sort === "status") return r.configuredStatus;
    if (sort === "budget") return r.budget?.amount ?? r.budget?.childDailyTotal ?? -1;
    const m = (r.metrics as unknown as Record<string, number | null>)[sort];
    return m ?? -Infinity;
  };
  rows.sort((a, b) => {
    const va = val(a),
      vb = val(b);
    if (typeof va === "string" || typeof vb === "string") return String(va).localeCompare(String(vb)) * sign;
    return (va - vb) * sign;
  });
}

// ------------------------------------------------------------------ children

export interface ChildListOptions {
  campaignId?: string;
  parentId?: string;
  accountIds?: string[];
  range: DateRange;
  includeRemoved?: boolean;
}

export async function listMetaAdSets(ctx: Ctx, opts: ChildListOptions): Promise<EntityRow[]> {
  const where = [opts.includeRemoved ? undefined : isNull(metaAdSets.deletedAt)];
  if (opts.campaignId) where.push(eq(metaAdSets.campaignId, opts.campaignId));
  if (opts.accountIds) where.push(inArray(metaAdSets.adAccountId, opts.accountIds));
  const sets = await ctx.db
    .select({ s: metaAdSets, campaignName: metaCampaigns.name, campaignObjective: metaCampaigns.objective })
    .from(metaAdSets)
    .innerJoin(metaCampaigns, eq(metaCampaigns.id, metaAdSets.campaignId))
    .where(and(...where));
  const accIds = [...new Set(sets.map((x) => x.s.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "ad_set", opts.range);
  return sets.map(({ s, campaignName, campaignObjective }) => {
    const a = accounts.get(s.adAccountId)!;
    return {
      ...baseRow(a, "ad_set", "meta"),
      id: s.id,
      externalId: s.externalId,
      name: s.name,
      parentId: s.campaignId,
      parentName: campaignName,
      campaignId: s.campaignId,
      campaignName,
      objective: campaignObjective,
      objectiveLabel: campaignObjective ? (OBJECTIVE_LABELS[campaignObjective] ?? null) : null,
      status: s.status,
      configuredStatus: normalizeConfiguredStatus("meta", s.status),
      deliveryStatus: s.effectiveStatus,
      deliveryTone: deliveryStatusTone("meta", s.effectiveStatus),
      deliveryReasons: s.learningStage ? [`Learning: ${s.learningStage}`] : [],
      budget: metaBudget(s.dailyBudget, s.lifetimeBudget, a.currency, "ad_set") ?? { amount: null, type: null, level: "campaign", currency: a.currency, editable: false, note: "Uses the campaign budget (Advantage campaign budget)" },
      bidStrategy: s.bidStrategy,
      metrics: metrics.get(`${s.adAccountId}|${s.externalId}`) ?? emptyMetrics(),
      lastSyncedAt: s.lastSyncedAt,
      extra: {
        optimizationGoal: s.optimizationGoal,
        billingEvent: s.billingEvent,
        destinationType: s.destinationType,
        targeting: s.targeting,
        promotedObject: s.promotedObject,
        startTime: s.startTime,
        endTime: s.endTime,
        bidAmount: s.bidAmount ? metaMinorToUnits(s.bidAmount, a.currency) : null,
        learningStage: s.learningStage,
      },
    } satisfies EntityRow;
  });
}

/** Flattens Meta's ad_review_feedback ({ global: { "Policy": "explanation" }, placement_specific: {...} }) into readable lines. */
function metaReviewReasons(feedback: Record<string, unknown> | null | undefined): string[] {
  if (!feedback) return [];
  const out: string[] = [];
  for (const [scope, value] of Object.entries(feedback)) {
    if (value && typeof value === "object") {
      for (const [policy, text] of Object.entries(value as Record<string, unknown>)) {
        out.push(`${policy}${scope !== "global" ? ` (${scope.replace(/_/g, " ")})` : ""}: ${typeof text === "string" ? text : JSON.stringify(text)}`);
      }
    } else if (typeof value === "string") out.push(`${scope}: ${value}`);
  }
  return out;
}

export async function listMetaAds(ctx: Ctx, opts: ChildListOptions): Promise<EntityRow[]> {
  const where = [opts.includeRemoved ? undefined : isNull(metaAds.deletedAt)];
  if (opts.campaignId) where.push(eq(metaAds.campaignId, opts.campaignId));
  if (opts.parentId) where.push(eq(metaAds.adSetId, opts.parentId));
  if (opts.accountIds) where.push(inArray(metaAds.adAccountId, opts.accountIds));
  const ads = await ctx.db
    .select({ ad: metaAds, setName: metaAdSets.name, campaignName: metaCampaigns.name, creative: metaCreatives })
    .from(metaAds)
    .innerJoin(metaAdSets, eq(metaAdSets.id, metaAds.adSetId))
    .innerJoin(metaCampaigns, eq(metaCampaigns.id, metaAds.campaignId))
    .leftJoin(metaCreatives, eq(metaCreatives.id, metaAds.creativeId))
    .where(and(...where));
  const accIds = [...new Set(ads.map((x) => x.ad.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "ad", opts.range);
  return ads.map(({ ad, setName, campaignName, creative }) => {
    const a = accounts.get(ad.adAccountId)!;
    const reasons = metaReviewReasons(ad.reviewFeedback);
    return {
      ...baseRow(a, "ad", "meta"),
      id: ad.id,
      externalId: ad.externalId,
      name: ad.name,
      parentId: ad.adSetId,
      parentName: setName,
      campaignId: ad.campaignId,
      campaignName,
      objective: null,
      objectiveLabel: null,
      status: ad.status,
      configuredStatus: normalizeConfiguredStatus("meta", ad.status),
      deliveryStatus: ad.effectiveStatus,
      deliveryTone: deliveryStatusTone("meta", ad.effectiveStatus),
      deliveryReasons: reasons,
      budget: null,
      bidStrategy: null,
      metrics: metrics.get(`${ad.adAccountId}|${ad.externalId}`) ?? emptyMetrics(),
      lastSyncedAt: ad.lastSyncedAt,
      extra: creative
        ? {
            creativeId: creative.id,
            creativeExternalId: creative.externalId,
            format: creative.format,
            title: creative.title,
            body: creative.body,
            callToActionType: creative.callToActionType,
            linkUrl: creative.linkUrl,
            imageUrl: creative.imageUrl ?? creative.thumbnailUrl,
            mediaAssetId: creative.mediaAssetId,
          }
        : {},
    } satisfies EntityRow;
  });
}

export async function listGoogleAdGroups(ctx: Ctx, opts: ChildListOptions): Promise<EntityRow[]> {
  const where = [opts.includeRemoved ? undefined : isNull(googleAdGroups.deletedAt)];
  if (opts.campaignId) where.push(eq(googleAdGroups.campaignId, opts.campaignId));
  if (opts.accountIds) where.push(inArray(googleAdGroups.adAccountId, opts.accountIds));
  const groups = await ctx.db
    .select({ g: googleAdGroups, campaignName: googleCampaigns.name, channel: googleCampaigns.advertisingChannelType })
    .from(googleAdGroups)
    .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleAdGroups.campaignId))
    .where(and(...where));
  const accIds = [...new Set(groups.map((x) => x.g.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "ad_group", opts.range);
  return groups
    .filter((x) => opts.includeRemoved || x.g.status !== "REMOVED")
    .map(({ g, campaignName, channel }) => {
      const a = accounts.get(g.adAccountId)!;
      return {
        ...baseRow(a, "ad_group", "google"),
        id: g.id,
        externalId: g.externalId,
        name: g.name,
        parentId: g.campaignId,
        parentName: campaignName,
        campaignId: g.campaignId,
        campaignName,
        objective: channel,
        objectiveLabel: OBJECTIVE_LABELS[channel] ?? channel,
        status: g.status,
        configuredStatus: normalizeConfiguredStatus("google", g.status),
        deliveryStatus: g.primaryStatus,
        deliveryTone: deliveryStatusTone("google", g.primaryStatus),
        deliveryReasons: g.primaryStatusReasons,
        budget: null,
        bidStrategy: null,
        metrics: metrics.get(`${g.adAccountId}|${g.externalId}`) ?? emptyMetrics(),
        lastSyncedAt: g.lastSyncedAt,
        extra: { type: g.type, cpcBid: microsToUnits(g.cpcBidMicros), targetCpa: microsToUnits(g.targetCpaMicros), targetRoas: g.targetRoas, resourceName: g.resourceName },
      } satisfies EntityRow;
    });
}

export async function listGoogleAds(ctx: Ctx, opts: ChildListOptions): Promise<EntityRow[]> {
  const where = [opts.includeRemoved ? undefined : isNull(googleAds.deletedAt)];
  if (opts.campaignId) where.push(eq(googleAds.campaignId, opts.campaignId));
  if (opts.parentId) where.push(eq(googleAds.adGroupId, opts.parentId));
  if (opts.accountIds) where.push(inArray(googleAds.adAccountId, opts.accountIds));
  const ads = await ctx.db
    .select({ ad: googleAds, groupName: googleAdGroups.name, campaignName: googleCampaigns.name })
    .from(googleAds)
    .innerJoin(googleAdGroups, eq(googleAdGroups.id, googleAds.adGroupId))
    .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleAds.campaignId))
    .where(and(...where));
  const accIds = [...new Set(ads.map((x) => x.ad.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "ad", opts.range);
  return ads
    .filter((x) => opts.includeRemoved || x.ad.status !== "REMOVED")
    .map(({ ad, groupName, campaignName }) => {
      const a = accounts.get(ad.adAccountId)!;
      const policy = (ad.policyTopics as { topic?: string; type?: string }[]).map((p) => `${p.topic ?? "policy"} (${p.type ?? "?"})`);
      return {
        ...baseRow(a, "ad", "google"),
        id: ad.id,
        externalId: ad.externalId,
        name: ad.name ?? ad.headlines[0]?.text ?? `Ad ${ad.externalId}`,
        parentId: ad.adGroupId,
        parentName: groupName,
        campaignId: ad.campaignId,
        campaignName,
        objective: null,
        objectiveLabel: null,
        status: ad.status,
        configuredStatus: normalizeConfiguredStatus("google", ad.status),
        deliveryStatus: ad.primaryStatus ?? ad.approvalStatus,
        deliveryTone: deliveryStatusTone("google", ad.primaryStatus ?? ad.approvalStatus),
        deliveryReasons: [...ad.primaryStatusReasons, ...policy],
        budget: null,
        bidStrategy: null,
        metrics: metrics.get(`${ad.adAccountId}|${ad.externalId}`) ?? emptyMetrics(),
        lastSyncedAt: ad.lastSyncedAt,
        extra: {
          adType: ad.adType,
          approvalStatus: ad.approvalStatus,
          reviewStatus: ad.reviewStatus,
          adStrength: ad.adStrength,
          headlines: ad.headlines,
          descriptions: ad.descriptions,
          finalUrls: ad.finalUrls,
          path1: ad.path1,
          path2: ad.path2,
          resourceName: ad.resourceName,
        },
      } satisfies EntityRow;
    });
}

export async function listGoogleKeywords(ctx: Ctx, opts: ChildListOptions & { negative?: boolean }) {
  const where = [opts.includeRemoved ? undefined : isNull(googleKeywords.deletedAt)];
  if (opts.campaignId) where.push(eq(googleKeywords.campaignId, opts.campaignId));
  if (opts.parentId) where.push(eq(googleKeywords.adGroupId, opts.parentId));
  if (opts.accountIds) where.push(inArray(googleKeywords.adAccountId, opts.accountIds));
  if (opts.negative !== undefined) where.push(eq(googleKeywords.negative, opts.negative));
  const kws = await ctx.db
    .select({ k: googleKeywords, groupName: googleAdGroups.name, groupExternalId: googleAdGroups.externalId, campaignName: googleCampaigns.name })
    .from(googleKeywords)
    .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleKeywords.campaignId))
    .leftJoin(googleAdGroups, eq(googleAdGroups.id, googleKeywords.adGroupId))
    .where(and(...where));
  const accIds = [...new Set(kws.map((x) => x.k.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "keyword", opts.range);
  return kws
    .filter((x) => opts.includeRemoved || x.k.status !== "REMOVED")
    .map(({ k, groupName, groupExternalId, campaignName }) => {
      const a = accounts.get(k.adAccountId)!;
      return {
        id: k.id,
        platform: "google" as const,
        adAccountId: k.adAccountId,
        accountName: a.name,
        currency: a.currency,
        campaignId: k.campaignId,
        campaignName,
        adGroupId: k.adGroupId,
        adGroupName: groupName,
        level: k.level,
        criterionId: k.criterionId,
        insightsEntityId: `${groupExternalId}~${k.criterionId}`,
        text: k.text,
        matchType: k.matchType,
        negative: k.negative,
        status: k.status,
        configuredStatus: normalizeConfiguredStatus("google", k.status),
        systemServingStatus: k.systemServingStatus,
        approvalStatus: k.approvalStatus,
        cpcBid: microsToUnits(k.cpcBidMicros),
        effectiveCpcBid: microsToUnits(k.effectiveCpcBidMicros),
        qualityScore: k.qualityScore,
        creativeQuality: k.creativeQuality,
        postClickQuality: k.postClickQuality,
        searchPredictedCtr: k.searchPredictedCtr,
        finalUrls: k.finalUrls,
        metrics: k.negative ? null : (metrics.get(`${k.adAccountId}|${groupExternalId}~${k.criterionId}`) ?? emptyMetrics()),
        lastSyncedAt: k.lastSyncedAt,
      };
    });
}

export async function listCampaignNegatives(ctx: Pick<AppContext, "db">, campaignId: string) {
  return ctx.db
    .select()
    .from(googleCampaignCriteria)
    .where(and(eq(googleCampaignCriteria.campaignId, campaignId), eq(googleCampaignCriteria.negative, true), eq(googleCampaignCriteria.type, "KEYWORD")));
}

export async function listCampaignCriteria(ctx: Pick<AppContext, "db">, campaignId: string) {
  return ctx.db.select().from(googleCampaignCriteria).where(eq(googleCampaignCriteria.campaignId, campaignId));
}

export async function listGoogleAssetGroups(ctx: Ctx, opts: ChildListOptions) {
  const where = [opts.includeRemoved ? undefined : isNull(googleAssetGroups.deletedAt)];
  if (opts.campaignId) where.push(eq(googleAssetGroups.campaignId, opts.campaignId));
  if (opts.accountIds) where.push(inArray(googleAssetGroups.adAccountId, opts.accountIds));
  const groups = await ctx.db
    .select({ g: googleAssetGroups, campaignName: googleCampaigns.name })
    .from(googleAssetGroups)
    .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleAssetGroups.campaignId))
    .where(and(...where));
  const accIds = [...new Set(groups.map((x) => x.g.adAccountId))];
  const accounts = await accountInfo(ctx, accIds);
  const metrics = await metricsByEntity(ctx, accIds, "asset_group", opts.range);
  const assets = groups.length
    ? await ctx.db
        .select({ link: googleAssetGroupAssets, asset: googleAssets })
        .from(googleAssetGroupAssets)
        .innerJoin(googleAssets, eq(googleAssets.id, googleAssetGroupAssets.assetId))
        .where(
          inArray(
            googleAssetGroupAssets.assetGroupId,
            groups.map((g) => g.g.id),
          ),
        )
    : [];
  return groups.map(({ g, campaignName }) => {
    const a = accounts.get(g.adAccountId)!;
    const linked = assets.filter((x) => x.link.assetGroupId === g.id);
    return {
      ...baseRow(a, "asset_group", "google"),
      id: g.id,
      externalId: g.externalId,
      name: g.name,
      parentId: g.campaignId,
      parentName: campaignName,
      campaignId: g.campaignId,
      campaignName,
      objective: "PERFORMANCE_MAX",
      objectiveLabel: "Performance Max",
      status: g.status,
      configuredStatus: normalizeConfiguredStatus("google", g.status),
      deliveryStatus: g.primaryStatus,
      deliveryTone: deliveryStatusTone("google", g.primaryStatus),
      deliveryReasons: [],
      budget: null,
      bidStrategy: null,
      metrics: metrics.get(`${g.adAccountId}|${g.externalId}`) ?? emptyMetrics(),
      lastSyncedAt: g.lastSyncedAt,
      extra: {
        adStrength: g.adStrength,
        finalUrls: g.finalUrls,
        path1: g.path1,
        path2: g.path2,
        assets: linked.map((x) => ({
          id: x.asset.id,
          fieldType: x.link.fieldType,
          type: x.asset.type,
          text: x.asset.textContent,
          imageUrl: x.asset.imageUrl,
          youtubeVideoId: x.asset.youtubeVideoId,
          performanceLabel: x.link.performanceLabel,
          status: x.link.status,
          primaryStatus: x.link.primaryStatus,
        })),
        assetCounts: linked.reduce<Record<string, number>>((acc, x) => ({ ...acc, [x.link.fieldType]: (acc[x.link.fieldType] ?? 0) + 1 }), {}),
      },
    } satisfies EntityRow;
  });
}

// ------------------------------------------------------------------ single entity lookup

export interface EntityRef {
  id: string;
  level: EntityLevel;
  platform: Platform;
  adAccountId: string;
  externalId: string;
  resourceName: string | null;
  name: string;
  status: string;
  campaignId: string | null;
  campaignExternalId: string | null;
  /** budget in account units; null when the entity holds no budget */
  dailyBudget: number | null;
  lifetimeBudget: number | null;
  budgetResourceName: string | null;
  budgetShared: boolean;
  currency: string;
  insightsEntityId: string;
  insightsLevel: EntityLevel;
}

/** Loads any entity by internal id and level, with what the change service needs. */
export async function getEntityRef(ctx: Pick<AppContext, "db">, level: EntityLevel, id: string): Promise<EntityRef> {
  const acc = async (adAccountId: string) => {
    const [a] = await ctx.db.select({ currency: adAccounts.currency }).from(adAccounts).where(eq(adAccounts.id, adAccountId));
    return a?.currency ?? "USD";
  };
  switch (level) {
    case "campaign": {
      const [m] = await ctx.db.select().from(metaCampaigns).where(eq(metaCampaigns.id, id));
      if (m) {
        const cur = await acc(m.adAccountId);
        return {
          id,
          level,
          platform: "meta",
          adAccountId: m.adAccountId,
          externalId: m.externalId,
          resourceName: null,
          name: m.name,
          status: m.status,
          campaignId: m.id,
          campaignExternalId: m.externalId,
          dailyBudget: metaMinorToUnits(m.dailyBudget, cur),
          lifetimeBudget: metaMinorToUnits(m.lifetimeBudget, cur),
          budgetResourceName: null,
          budgetShared: false,
          currency: cur,
          insightsEntityId: m.externalId,
          insightsLevel: "campaign",
        };
      }
      const [g] = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.id, id));
      if (g) {
        return {
          id,
          level,
          platform: "google",
          adAccountId: g.adAccountId,
          externalId: g.externalId,
          resourceName: g.resourceName,
          name: g.name,
          status: g.status,
          campaignId: g.id,
          campaignExternalId: g.externalId,
          dailyBudget: microsToUnits(g.budgetAmountMicros),
          lifetimeBudget: null,
          budgetResourceName: g.budgetResourceName,
          budgetShared: !!g.budgetExplicitlyShared,
          currency: await acc(g.adAccountId),
          insightsEntityId: g.externalId,
          insightsLevel: "campaign",
        };
      }
      break;
    }
    case "ad_set": {
      const [s] = await ctx.db.select().from(metaAdSets).where(eq(metaAdSets.id, id));
      if (s) {
        const cur = await acc(s.adAccountId);
        return {
          id,
          level,
          platform: "meta",
          adAccountId: s.adAccountId,
          externalId: s.externalId,
          resourceName: null,
          name: s.name,
          status: s.status,
          campaignId: s.campaignId,
          campaignExternalId: s.campaignExternalId,
          dailyBudget: metaMinorToUnits(s.dailyBudget, cur),
          lifetimeBudget: metaMinorToUnits(s.lifetimeBudget, cur),
          budgetResourceName: null,
          budgetShared: false,
          currency: cur,
          insightsEntityId: s.externalId,
          insightsLevel: "ad_set",
        };
      }
      break;
    }
    case "ad": {
      const [m] = await ctx.db.select().from(metaAds).where(eq(metaAds.id, id));
      if (m)
        return {
          id,
          level,
          platform: "meta",
          adAccountId: m.adAccountId,
          externalId: m.externalId,
          resourceName: null,
          name: m.name,
          status: m.status,
          campaignId: m.campaignId,
          campaignExternalId: m.campaignExternalId,
          dailyBudget: null,
          lifetimeBudget: null,
          budgetResourceName: null,
          budgetShared: false,
          currency: await acc(m.adAccountId),
          insightsEntityId: m.externalId,
          insightsLevel: "ad",
        };
      const [g] = await ctx.db.select({ ad: googleAds, campaignExternalId: googleCampaigns.externalId }).from(googleAds).innerJoin(googleCampaigns, eq(googleCampaigns.id, googleAds.campaignId)).where(eq(googleAds.id, id));
      if (g)
        return {
          id,
          level,
          platform: "google",
          adAccountId: g.ad.adAccountId,
          externalId: g.ad.externalId,
          resourceName: g.ad.resourceName,
          name: g.ad.name ?? `Ad ${g.ad.externalId}`,
          status: g.ad.status,
          campaignId: g.ad.campaignId,
          campaignExternalId: g.campaignExternalId,
          dailyBudget: null,
          lifetimeBudget: null,
          budgetResourceName: null,
          budgetShared: false,
          currency: await acc(g.ad.adAccountId),
          insightsEntityId: g.ad.externalId,
          insightsLevel: "ad",
        };
      break;
    }
    case "ad_group": {
      const [g] = await ctx.db.select().from(googleAdGroups).where(eq(googleAdGroups.id, id));
      if (g)
        return {
          id,
          level,
          platform: "google",
          adAccountId: g.adAccountId,
          externalId: g.externalId,
          resourceName: g.resourceName,
          name: g.name,
          status: g.status,
          campaignId: g.campaignId,
          campaignExternalId: g.campaignExternalId,
          dailyBudget: null,
          lifetimeBudget: null,
          budgetResourceName: null,
          budgetShared: false,
          currency: await acc(g.adAccountId),
          insightsEntityId: g.externalId,
          insightsLevel: "ad_group",
        };
      break;
    }
    case "keyword": {
      const [k] = await ctx.db
        .select({ k: googleKeywords, groupExternalId: googleAdGroups.externalId, campaignExternalId: googleCampaigns.externalId })
        .from(googleKeywords)
        .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleKeywords.campaignId))
        .leftJoin(googleAdGroups, eq(googleAdGroups.id, googleKeywords.adGroupId))
        .where(eq(googleKeywords.id, id));
      if (k)
        return {
          id,
          level,
          platform: "google",
          adAccountId: k.k.adAccountId,
          externalId: k.k.criterionId,
          resourceName: k.k.resourceName,
          name: `${k.k.text} [${k.k.matchType}]`,
          status: k.k.status,
          campaignId: k.k.campaignId,
          campaignExternalId: k.campaignExternalId,
          dailyBudget: null,
          lifetimeBudget: null,
          budgetResourceName: null,
          budgetShared: false,
          currency: await acc(k.k.adAccountId),
          insightsEntityId: `${k.groupExternalId}~${k.k.criterionId}`,
          insightsLevel: "keyword",
        };
      break;
    }
    case "asset_group": {
      const [g] = await ctx.db.select({ g: googleAssetGroups, campaignExternalId: googleCampaigns.externalId }).from(googleAssetGroups).innerJoin(googleCampaigns, eq(googleCampaigns.id, googleAssetGroups.campaignId)).where(eq(googleAssetGroups.id, id));
      if (g)
        return {
          id,
          level,
          platform: "google",
          adAccountId: g.g.adAccountId,
          externalId: g.g.externalId,
          resourceName: g.g.resourceName,
          name: g.g.name,
          status: g.g.status,
          campaignId: g.g.campaignId,
          campaignExternalId: g.campaignExternalId,
          dailyBudget: null,
          lifetimeBudget: null,
          budgetResourceName: null,
          budgetShared: false,
          currency: await acc(g.g.adAccountId),
          insightsEntityId: g.g.externalId,
          insightsLevel: "asset_group",
        };
      break;
    }
    default:
      break;
  }
  throw notFound(`${level.replace("_", " ")} ${id}`);
}

/** Campaign detail: entity + children summary + daily series. */
export async function getCampaignDetail(ctx: Ctx, id: string, filters: Partial<AnalyticsFilters>) {
  const ref = await getEntityRef(ctx, "campaign", id);
  const scope = await resolveScope(ctx, { ...filters, accountIds: undefined, brandIds: undefined, platforms: undefined, campaignIds: undefined });
  const list = await listCampaigns(ctx, { ...filters, accountIds: [ref.adAccountId], brandIds: undefined, platforms: undefined, campaignIds: [ref.externalId], objective: undefined }, { status: "all", includeRemoved: true });
  const row = list.rows.find((r) => r.id === id) ?? null;
  const series = await entityDailySeries(ctx, ref.adAccountId, "campaign", ref.externalId, scope.range);
  const childOpts = { campaignId: id, range: scope.range };
  const children =
    ref.platform === "meta"
      ? { adSets: await listMetaAdSets(ctx, childOpts), ads: await listMetaAds(ctx, childOpts) }
      : {
          adGroups: await listGoogleAdGroups(ctx, childOpts),
          ads: await listGoogleAds(ctx, childOpts),
          keywords: await listGoogleKeywords(ctx, { ...childOpts, negative: false }),
          negatives: [...(await listGoogleKeywords(ctx, { ...childOpts, negative: true })), ...(await listCampaignNegatives(ctx, id)).map((n) => ({ id: n.id, level: "campaign", text: n.displayValue, criterionId: n.criterionId, negative: true }))],
          assetGroups: await listGoogleAssetGroups(ctx, childOpts),
          criteria: await listCampaignCriteria(ctx, id),
        };
  return { ref, row, range: scope.range, series, children };
}

/** Lightweight id → display name lookup for audit/log screens. */
export async function entityNames(ctx: Pick<AppContext, "db">, ids: string[]) {
  const out = new Map<string, string>();
  if (!ids.length) return out;
  const q = [
    ctx.db.select({ id: metaCampaigns.id, name: metaCampaigns.name }).from(metaCampaigns).where(inArray(metaCampaigns.id, ids)),
    ctx.db.select({ id: metaAdSets.id, name: metaAdSets.name }).from(metaAdSets).where(inArray(metaAdSets.id, ids)),
    ctx.db.select({ id: metaAds.id, name: metaAds.name }).from(metaAds).where(inArray(metaAds.id, ids)),
    ctx.db.select({ id: googleCampaigns.id, name: googleCampaigns.name }).from(googleCampaigns).where(inArray(googleCampaigns.id, ids)),
    ctx.db.select({ id: googleAdGroups.id, name: googleAdGroups.name }).from(googleAdGroups).where(inArray(googleAdGroups.id, ids)),
  ];
  for (const rows of await Promise.all(q)) for (const r of rows) out.set(r.id, r.name);
  return out;
}

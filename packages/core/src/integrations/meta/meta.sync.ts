import {
  adAccounts,
  conversionMetrics,
  dailyInsights,
  metaAdSets,
  metaAds,
  metaAudiences,
  metaCampaigns,
  metaCreatives,
} from "@adcontrol/database";
import { addDays, todayInTimezone } from "@adcontrol/shared";
import type { MetaAd, MetaAdSet, MetaCampaign, MetaCreative } from "@adcontrol/provider-types";
import { and, eq, gte, isNull, lte, notInArray, sql } from "drizzle-orm";
import type { AppContext } from "../../context";
import { chunk, excludedSet, parseProviderTime, toNumberOrNull, type SyncStats } from "../../sync/db-helpers";
import type { MetaGraphClient } from "./meta.client";
import { breakdownKey, fetchMetaInsights, META_BREAKDOWN_SETS, parseMetaInsightRow, type MetaInsightsLevel } from "./meta.insights";
import { listMetaAds, listMetaAdSets, listMetaCampaigns, listMetaCreatives, listMetaCustomAudiences, META_FIELDS } from "./meta.resources";

type AdAccountRow = typeof adAccounts.$inferSelect;

export function creativeFormat(c: MetaCreative): string {
  const spec = (c.object_story_spec ?? {}) as Record<string, any>;
  if (spec.video_data || c.video_id) return "video";
  if (spec.link_data?.child_attachments?.length) return "carousel";
  if (c.asset_feed_spec) return "dynamic";
  if (spec.link_data || spec.photo_data || c.image_hash) return "image";
  if (c.object_story_id || c.effective_object_story_id) return "existing_post";
  return "unknown";
}

export function mapMetaCampaign(c: MetaCampaign, adAccountId: string): typeof metaCampaigns.$inferInsert {
  return {
    adAccountId,
    externalId: c.id,
    name: c.name,
    objective: c.objective ?? null,
    status: c.status ?? c.configured_status ?? "UNKNOWN",
    effectiveStatus: c.effective_status ?? null,
    buyingType: c.buying_type ?? null,
    bidStrategy: c.bid_strategy ?? null,
    dailyBudget: toNumberOrNull(c.daily_budget),
    lifetimeBudget: toNumberOrNull(c.lifetime_budget),
    budgetRemaining: toNumberOrNull(c.budget_remaining),
    specialAdCategories: c.special_ad_categories ?? [],
    startTime: parseProviderTime(c.start_time),
    stopTime: parseProviderTime(c.stop_time),
    providerCreatedAt: parseProviderTime(c.created_time),
    providerUpdatedAt: parseProviderTime(c.updated_time),
    raw: c as unknown as Record<string, unknown>,
    lastSyncedAt: new Date(),
    deletedAt: null,
  };
}

export function mapMetaAdSet(s: MetaAdSet, adAccountId: string, campaignId: string): typeof metaAdSets.$inferInsert {
  return {
    adAccountId,
    campaignId,
    externalId: s.id,
    campaignExternalId: s.campaign_id,
    name: s.name,
    status: s.status,
    effectiveStatus: s.effective_status ?? null,
    dailyBudget: toNumberOrNull(s.daily_budget),
    lifetimeBudget: toNumberOrNull(s.lifetime_budget),
    budgetRemaining: toNumberOrNull(s.budget_remaining),
    bidStrategy: s.bid_strategy ?? null,
    bidAmount: toNumberOrNull(s.bid_amount),
    billingEvent: s.billing_event ?? null,
    optimizationGoal: s.optimization_goal ?? null,
    destinationType: s.destination_type ?? null,
    targeting: (s.targeting ?? {}) as Record<string, unknown>,
    promotedObject: (s.promoted_object ?? null) as Record<string, unknown> | null,
    startTime: parseProviderTime(s.start_time),
    endTime: parseProviderTime(s.end_time),
    learningStage: s.learning_stage_info?.status ?? null,
    raw: s as unknown as Record<string, unknown>,
    lastSyncedAt: new Date(),
    deletedAt: null,
  };
}

export function mapMetaCreative(c: MetaCreative, adAccountId: string): typeof metaCreatives.$inferInsert {
  const spec = (c.object_story_spec ?? {}) as Record<string, any>;
  const link = spec.link_data ?? {};
  const video = spec.video_data ?? {};
  return {
    adAccountId,
    externalId: c.id,
    name: c.name ?? null,
    format: creativeFormat(c),
    title: c.title ?? link.name ?? video.title ?? null,
    body: c.body ?? link.message ?? video.message ?? null,
    callToActionType: c.call_to_action_type ?? link.call_to_action?.type ?? video.call_to_action?.type ?? null,
    linkUrl: c.link_url ?? link.link ?? video.call_to_action?.value?.link ?? null,
    imageHash: c.image_hash ?? link.image_hash ?? null,
    imageUrl: c.image_url ?? null,
    videoId: c.video_id ?? video.video_id ?? null,
    thumbnailUrl: c.thumbnail_url ?? null,
    objectStoryId: c.object_story_id ?? c.effective_object_story_id ?? null,
    objectStorySpec: (c.object_story_spec ?? null) as Record<string, unknown> | null,
    assetFeedSpec: (c.asset_feed_spec ?? null) as Record<string, unknown> | null,
    urlTags: c.url_tags ?? null,
    raw: c as unknown as Record<string, unknown>,
    lastSyncedAt: new Date(),
    deletedAt: null,
  };
}

export function mapMetaAd(
  a: MetaAd,
  adAccountId: string,
  ids: { campaignId: string; adSetId: string; creativeId: string | null },
): typeof metaAds.$inferInsert {
  return {
    adAccountId,
    campaignId: ids.campaignId,
    adSetId: ids.adSetId,
    creativeId: ids.creativeId,
    externalId: a.id,
    adSetExternalId: a.adset_id,
    campaignExternalId: a.campaign_id,
    creativeExternalId: a.creative?.id ?? null,
    name: a.name,
    status: a.status,
    effectiveStatus: a.effective_status ?? null,
    trackingSpecs: (a.tracking_specs ?? null) as unknown[] | null,
    reviewFeedback: (a.ad_review_feedback ?? null) as Record<string, unknown> | null,
    raw: a as unknown as Record<string, unknown>,
    lastSyncedAt: new Date(),
    deletedAt: null,
  };
}

const CAMPAIGN_UPDATE = [
  "name",
  "objective",
  "status",
  "effectiveStatus",
  "buyingType",
  "bidStrategy",
  "dailyBudget",
  "lifetimeBudget",
  "budgetRemaining",
  "specialAdCategories",
  "startTime",
  "stopTime",
  "providerCreatedAt",
  "providerUpdatedAt",
  "raw",
  "lastSyncedAt",
  "deletedAt",
  "adAccountId",
] as const;
const ADSET_UPDATE = [
  "campaignId",
  "campaignExternalId",
  "name",
  "status",
  "effectiveStatus",
  "dailyBudget",
  "lifetimeBudget",
  "budgetRemaining",
  "bidStrategy",
  "bidAmount",
  "billingEvent",
  "optimizationGoal",
  "destinationType",
  "targeting",
  "promotedObject",
  "startTime",
  "endTime",
  "learningStage",
  "raw",
  "lastSyncedAt",
  "deletedAt",
] as const;
const CREATIVE_UPDATE = [
  "name",
  "format",
  "title",
  "body",
  "callToActionType",
  "linkUrl",
  "imageHash",
  "imageUrl",
  "videoId",
  "thumbnailUrl",
  "objectStoryId",
  "objectStorySpec",
  "assetFeedSpec",
  "urlTags",
  "raw",
  "lastSyncedAt",
  "deletedAt",
] as const;
const AD_UPDATE = [
  "campaignId",
  "adSetId",
  "creativeId",
  "adSetExternalId",
  "campaignExternalId",
  "creativeExternalId",
  "name",
  "status",
  "effectiveStatus",
  "trackingSpecs",
  "reviewFeedback",
  "raw",
  "lastSyncedAt",
  "deletedAt",
] as const;

export async function upsertMetaCampaigns(ctx: Pick<AppContext, "db">, accountId: string, items: MetaCampaign[]) {
  const map = new Map<string, string>();
  for (const part of chunk(items.map((c) => mapMetaCampaign(c, accountId)), 300)) {
    const rows = await ctx.db
      .insert(metaCampaigns)
      .values(part)
      .onConflictDoUpdate({ target: metaCampaigns.externalId, set: excludedSet(metaCampaigns, [...CAMPAIGN_UPDATE]) })
      .returning({ id: metaCampaigns.id, externalId: metaCampaigns.externalId });
    for (const r of rows) map.set(r.externalId, r.id);
  }
  return map;
}

export async function upsertMetaAdSets(ctx: Pick<AppContext, "db">, accountId: string, items: MetaAdSet[], campaignMap: Map<string, string>) {
  const map = new Map<string, string>();
  const mapped = items.filter((s) => campaignMap.has(s.campaign_id)).map((s) => mapMetaAdSet(s, accountId, campaignMap.get(s.campaign_id)!));
  for (const part of chunk(mapped, 300)) {
    const rows = await ctx.db
      .insert(metaAdSets)
      .values(part)
      .onConflictDoUpdate({ target: metaAdSets.externalId, set: excludedSet(metaAdSets, [...ADSET_UPDATE]) })
      .returning({ id: metaAdSets.id, externalId: metaAdSets.externalId });
    for (const r of rows) map.set(r.externalId, r.id);
  }
  return map;
}

export async function upsertMetaCreatives(ctx: Pick<AppContext, "db">, accountId: string, items: MetaCreative[]) {
  const map = new Map<string, string>();
  for (const part of chunk(items.map((c) => mapMetaCreative(c, accountId)), 300)) {
    const rows = await ctx.db
      .insert(metaCreatives)
      .values(part)
      .onConflictDoUpdate({ target: metaCreatives.externalId, set: excludedSet(metaCreatives, [...CREATIVE_UPDATE]) })
      .returning({ id: metaCreatives.id, externalId: metaCreatives.externalId });
    for (const r of rows) map.set(r.externalId, r.id);
  }
  return map;
}

export async function upsertMetaAds(
  ctx: Pick<AppContext, "db">,
  accountId: string,
  items: MetaAd[],
  maps: { campaigns: Map<string, string>; adSets: Map<string, string>; creatives: Map<string, string> },
) {
  const map = new Map<string, string>();
  const mapped = items
    .filter((a) => maps.campaigns.has(a.campaign_id) && maps.adSets.has(a.adset_id))
    .map((a) =>
      mapMetaAd(a, accountId, {
        campaignId: maps.campaigns.get(a.campaign_id)!,
        adSetId: maps.adSets.get(a.adset_id)!,
        creativeId: a.creative?.id ? maps.creatives.get(a.creative.id) ?? null : null,
      }),
    );
  for (const part of chunk(mapped, 300)) {
    const rows = await ctx.db
      .insert(metaAds)
      .values(part)
      .onConflictDoUpdate({ target: metaAds.externalId, set: excludedSet(metaAds, [...AD_UPDATE]) })
      .returning({ id: metaAds.id, externalId: metaAds.externalId });
    for (const r of rows) map.set(r.externalId, r.id);
  }
  return map;
}

async function existingCreativeMap(ctx: Pick<AppContext, "db">, accountId: string) {
  const rows = await ctx.db.select({ id: metaCreatives.id, externalId: metaCreatives.externalId }).from(metaCreatives).where(eq(metaCreatives.adAccountId, accountId));
  return new Map(rows.map((r) => [r.externalId, r.id]));
}

/** Marks rows that no longer come back from Meta as deleted (they were deleted on the platform). */
async function softDeleteMissing(ctx: Pick<AppContext, "db">, table: typeof metaCampaigns | typeof metaAdSets | typeof metaAds, accountId: string, seen: string[]) {
  const where = seen.length
    ? and(eq(table.adAccountId, accountId), isNull(table.deletedAt), notInArray(table.externalId, seen))
    : and(eq(table.adAccountId, accountId), isNull(table.deletedAt));
  const res = await ctx.db.update(table).set({ deletedAt: new Date(), status: "DELETED" }).where(where).returning({ id: table.id });
  return res.length;
}

export async function syncMetaStructure(ctx: Pick<AppContext, "db" | "logger">, account: AdAccountRow, client: MetaGraphClient, opts: { includeCreatives?: boolean } = {}): Promise<SyncStats> {
  const actId = account.externalId;
  const campaigns = await listMetaCampaigns(client, actId);
  const campaignMap = await upsertMetaCampaigns(ctx, account.id, campaigns);
  const adSets = await listMetaAdSets(client, actId);
  const adSetMap = await upsertMetaAdSets(ctx, account.id, adSets, campaignMap);
  let creativeMap: Map<string, string>;
  let creativeCount = 0;
  if (opts.includeCreatives) {
    const creatives = await listMetaCreatives(client, actId);
    creativeCount = creatives.length;
    creativeMap = await upsertMetaCreatives(ctx, account.id, creatives);
  } else {
    creativeMap = await existingCreativeMap(ctx, account.id);
  }
  const ads = await listMetaAds(client, actId);
  // Creatives referenced by ads but not yet known: fetch individually (small number).
  const missingCreatives = [...new Set(ads.map((a) => a.creative?.id).filter((id): id is string => Boolean(id) && !creativeMap.has(id!)))];
  if (missingCreatives.length) {
    const fetched: MetaCreative[] = [];
    for (const ids of chunk(missingCreatives, 50)) {
      const res = await client.get<Record<string, MetaCreative>>("", { ids: ids.join(","), fields: META_FIELDS.creative }, "creatives.batch_get");
      fetched.push(...Object.values(res));
    }
    for (const [k, v] of await upsertMetaCreatives(ctx, account.id, fetched)) creativeMap.set(k, v);
  }
  const adMap = await upsertMetaAds(ctx, account.id, ads, { campaigns: campaignMap, adSets: adSetMap, creatives: creativeMap });
  const deleted = {
    campaigns: await softDeleteMissing(ctx, metaCampaigns, account.id, campaigns.map((c) => c.id)),
    adSets: await softDeleteMissing(ctx, metaAdSets, account.id, adSets.map((s) => s.id)),
    ads: await softDeleteMissing(ctx, metaAds, account.id, ads.map((a) => a.id)),
  };
  await ctx.db.update(adAccounts).set({ lastStructureSyncAt: new Date(), lastSyncedAt: new Date() }).where(eq(adAccounts.id, account.id));
  return {
    campaigns: campaignMap.size,
    adSets: adSetMap.size,
    ads: adMap.size,
    creatives: creativeCount || creativeMap.size,
    deletedCampaigns: deleted.campaigns,
    deletedAdSets: deleted.adSets,
    deletedAds: deleted.ads,
  };
}

export async function syncMetaCreatives(ctx: Pick<AppContext, "db">, account: AdAccountRow, client: MetaGraphClient): Promise<SyncStats> {
  const creatives = await listMetaCreatives(client, account.externalId);
  const map = await upsertMetaCreatives(ctx, account.id, creatives);
  return { creatives: map.size };
}

export async function syncMetaAudiences(ctx: Pick<AppContext, "db">, account: AdAccountRow, client: MetaGraphClient): Promise<SyncStats> {
  const audiences = await listMetaCustomAudiences(client, account.externalId);
  for (const part of chunk(audiences, 200)) {
    await ctx.db
      .insert(metaAudiences)
      .values(
        part.map((a) => ({
          adAccountId: account.id,
          externalId: a.id,
          name: a.name,
          subtype: a.subtype ?? null,
          description: a.description ?? null,
          approximateCountLower: a.approximate_count_lower_bound ?? null,
          approximateCountUpper: a.approximate_count_upper_bound ?? null,
          deliveryStatus: a.delivery_status?.description ?? (a.delivery_status ? String(a.delivery_status.code) : null),
          operationStatus: a.operation_status?.description ?? null,
          retentionDays: a.retention_days ?? null,
          raw: a as unknown as Record<string, unknown>,
          lastSyncedAt: new Date(),
        })),
      )
      .onConflictDoUpdate({
        target: metaAudiences.externalId,
        set: excludedSet(metaAudiences, ["name", "subtype", "description", "approximateCountLower", "approximateCountUpper", "deliveryStatus", "operationStatus", "retentionDays", "raw", "lastSyncedAt"]),
      });
  }
  return { audiences: audiences.length };
}

const LEVEL_MAP: Record<MetaInsightsLevel, "account" | "campaign" | "ad_set" | "ad"> = { account: "account", campaign: "campaign", adset: "ad_set", ad: "ad" };

export interface MetaInsightsSyncOptions {
  from: string;
  to: string;
  levels?: MetaInsightsLevel[];
  breakdowns?: boolean;
  /** Days within this many days of "today" are considered not final (attribution window still open). */
  attributionLagDays?: number;
  apiVersion?: string;
}

/**
 * Fetches daily insights and REPLACES stored rows for the account/level/range so that
 * corrections made by Meta (late conversions, invalid-activity adjustments) are reflected.
 */
export async function syncMetaInsights(ctx: Pick<AppContext, "db" | "logger">, account: AdAccountRow, client: MetaGraphClient, opts: MetaInsightsSyncOptions): Promise<SyncStats> {
  const levels = opts.levels ?? ["campaign", "adset", "ad"];
  const today = todayInTimezone(account.timezone);
  const finalBefore = addDays(today, -(opts.attributionLagDays ?? 7));
  const stats: SyncStats = {};
  const jobs: { level: MetaInsightsLevel; breakdowns?: string[]; setName: string }[] = levels.map((l) => ({ level: l, setName: "" }));
  if (opts.breakdowns) for (const [name, bd] of Object.entries(META_BREAKDOWN_SETS)) jobs.push({ level: "campaign", breakdowns: bd, setName: name });

  for (const job of jobs) {
    const rows = await fetchMetaInsights(client, account.externalId, { level: job.level, since: opts.from, until: opts.to, breakdowns: job.breakdowns });
    const level = LEVEL_MAP[job.level];
    const parsed = rows.map(parseMetaInsightRow);
    const reportConfig = {
      source: "meta_insights",
      apiVersion: opts.apiVersion ?? client.apiVersion,
      level: job.level,
      breakdowns: job.breakdowns ?? [],
      breakdownSet: job.setName,
      unifiedAttribution: true,
      conversionDefinition: "purchases (first matching of omni_purchase, purchase, offsite_conversion.fb_pixel_purchase)",
    };
    await ctx.db.transaction(async (tx) => {
      const bdCondition = job.breakdowns?.length
        ? sql`${dailyInsights.breakdownKey} ~ ${breakdownKeyPattern(job.breakdowns)}`
        : eq(dailyInsights.breakdownKey, "");
      await tx
        .delete(dailyInsights)
        .where(and(eq(dailyInsights.adAccountId, account.id), eq(dailyInsights.level, level), gte(dailyInsights.date, opts.from), lte(dailyInsights.date, opts.to), bdCondition));
      for (const part of chunk(parsed, 400)) {
        const values = part.map((p) => {
          const entity = job.level === "campaign" ? p.campaignId : job.level === "adset" ? p.adSetId : job.level === "ad" ? p.adId : account.externalId;
          return {
            platform: "meta" as const,
            adAccountId: account.id,
            level,
            entityExternalId: entity ?? account.externalId,
            campaignExternalId: p.campaignId ?? null,
            parentExternalId: job.level === "ad" ? p.adSetId ?? null : job.level === "adset" ? p.campaignId ?? null : null,
            date: p.date,
            currency: p.accountCurrency ?? account.currency,
            breakdownKey: breakdownKey(p.breakdowns),
            breakdowns: p.breakdowns,
            attributionSetting: p.attributionSetting,
            spend: String(p.spend),
            impressions: p.impressions,
            clicks: p.clicks,
            reach: p.reach,
            frequency: p.frequency,
            linkClicks: p.linkClicks,
            landingPageViews: p.landingPageViews === null ? null : String(p.landingPageViews),
            addsToCart: p.addsToCart === null ? null : String(p.addsToCart),
            initiateCheckouts: p.initiateCheckouts === null ? null : String(p.initiateCheckouts),
            conversions: String(p.purchases),
            conversionValue: String(p.purchaseValue),
            platformMetrics: { ...p.platformMetrics, purchaseActionType: p.purchaseActionType },
            reportConfig,
            isFinal: p.date < finalBefore,
            fetchedAt: new Date(),
          };
        });
        const inserted = await tx
          .insert(dailyInsights)
          .values(values)
          .onConflictDoNothing()
          .returning({ id: dailyInsights.id, entity: dailyInsights.entityExternalId, date: dailyInsights.date, bk: dailyInsights.breakdownKey });
        // Per-action conversion detail (only for non-breakdown rows to keep volume sane).
        if (!job.breakdowns?.length) {
          const idByKey = new Map(inserted.map((r) => [`${r.entity}|${r.date}|${r.bk}`, r.id]));
          const convRows: (typeof conversionMetrics.$inferInsert)[] = [];
          for (const p of part) {
            const entity = job.level === "campaign" ? p.campaignId : job.level === "adset" ? p.adSetId : job.level === "ad" ? p.adId : account.externalId;
            const id = idByKey.get(`${entity ?? account.externalId}|${p.date}|${breakdownKey(p.breakdowns)}`);
            if (!id) continue;
            for (const a of p.actions) {
              convRows.push({
                dailyInsightId: id,
                platform: "meta",
                actionType: a.actionType,
                attributionWindow: "default",
                count: String(a.count),
                value: a.value === null ? null : String(a.value),
                isPrimary: a.actionType === p.purchaseActionType,
              });
            }
          }
          for (const cpart of chunk(convRows, 1000)) await tx.insert(conversionMetrics).values(cpart).onConflictDoNothing();
        }
      }
    });
    stats[`${job.level}${job.setName ? `:${job.setName}` : ""}`] = parsed.length;
  }
  await ctx.db.update(adAccounts).set({ lastInsightsSyncAt: new Date(), lastSyncedAt: new Date() }).where(eq(adAccounts.id, account.id));
  return stats;
}

/** Regex matching every breakdown_key produced for a set of breakdown dimensions (keys are sorted). */
export function breakdownKeyPattern(dimensions: string[]): string {
  return `^${[...dimensions].sort().map((d) => `${d.replace(/[^a-z_]/g, "")}=[^|]*`).join("\\|")}$`;
}

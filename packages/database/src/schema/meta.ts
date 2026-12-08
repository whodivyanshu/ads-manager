import { bigint, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, softDelete, syncedAt, timestamps } from "./_common";
import { adAccounts } from "./accounts";

/**
 * Meta hierarchy: Business Portfolio → Ad Account → Campaign → Ad Set → Ad → Creative.
 * Budgets are stored exactly as Meta returns them: integer minor units of the account currency
 * (see packages/shared/src/money.ts for the per-currency offset).
 */
export const metaCampaigns = pgTable(
  "meta_campaigns",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    objective: text("objective"),
    /** Configured status (ACTIVE/PAUSED/ARCHIVED/DELETED) — what the advertiser set. */
    status: text("status").notNull(),
    /** Delivery status (effective_status) — what Meta is actually doing. */
    effectiveStatus: text("effective_status"),
    buyingType: text("buying_type"),
    bidStrategy: text("bid_strategy"),
    dailyBudget: bigint("daily_budget", { mode: "number" }),
    lifetimeBudget: bigint("lifetime_budget", { mode: "number" }),
    budgetRemaining: bigint("budget_remaining", { mode: "number" }),
    specialAdCategories: jsonb("special_ad_categories").$type<string[]>().notNull().default([]),
    startTime: timestamp("start_time", { withTimezone: true }),
    stopTime: timestamp("stop_time", { withTimezone: true }),
    providerCreatedAt: timestamp("provider_created_at", { withTimezone: true }),
    providerUpdatedAt: timestamp("provider_updated_at", { withTimezone: true }),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("meta_campaigns_external_unique").on(t.externalId),
    index("meta_campaigns_account_idx").on(t.adAccountId),
    index("meta_campaigns_status_idx").on(t.status),
  ],
);

export const metaAdSets = pgTable(
  "meta_ad_sets",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => metaCampaigns.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    campaignExternalId: text("campaign_external_id").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    effectiveStatus: text("effective_status"),
    dailyBudget: bigint("daily_budget", { mode: "number" }),
    lifetimeBudget: bigint("lifetime_budget", { mode: "number" }),
    budgetRemaining: bigint("budget_remaining", { mode: "number" }),
    bidStrategy: text("bid_strategy"),
    bidAmount: bigint("bid_amount", { mode: "number" }),
    billingEvent: text("billing_event"),
    optimizationGoal: text("optimization_goal"),
    destinationType: text("destination_type"),
    /** Full Meta targeting spec, preserved verbatim. */
    targeting: jsonb("targeting").$type<Record<string, unknown>>().notNull().default({}),
    promotedObject: jsonb("promoted_object").$type<Record<string, unknown>>(),
    startTime: timestamp("start_time", { withTimezone: true }),
    endTime: timestamp("end_time", { withTimezone: true }),
    learningStage: text("learning_stage"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("meta_ad_sets_external_unique").on(t.externalId),
    index("meta_ad_sets_campaign_idx").on(t.campaignId),
    index("meta_ad_sets_account_idx").on(t.adAccountId),
  ],
);

export const metaCreatives = pgTable(
  "meta_creatives",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name"),
    /** image | video | carousel | existing_post | dynamic | unknown */
    format: text("format").notNull().default("unknown"),
    title: text("title"),
    body: text("body"),
    callToActionType: text("call_to_action_type"),
    linkUrl: text("link_url"),
    imageHash: text("image_hash"),
    imageUrl: text("image_url"),
    videoId: text("video_id"),
    thumbnailUrl: text("thumbnail_url"),
    objectStoryId: text("object_story_id"),
    objectStorySpec: jsonb("object_story_spec").$type<Record<string, unknown>>(),
    assetFeedSpec: jsonb("asset_feed_spec").$type<Record<string, unknown>>(),
    urlTags: text("url_tags"),
    mediaAssetId: uuid("media_asset_id"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [uniqueIndex("meta_creatives_external_unique").on(t.externalId), index("meta_creatives_account_idx").on(t.adAccountId)],
);

export const metaAds = pgTable(
  "meta_ads",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => metaCampaigns.id, { onDelete: "cascade" }),
    adSetId: uuid("ad_set_id")
      .notNull()
      .references(() => metaAdSets.id, { onDelete: "cascade" }),
    creativeId: uuid("creative_id").references(() => metaCreatives.id, { onDelete: "set null" }),
    externalId: text("external_id").notNull(),
    adSetExternalId: text("ad_set_external_id").notNull(),
    campaignExternalId: text("campaign_external_id").notNull(),
    creativeExternalId: text("creative_external_id"),
    name: text("name").notNull(),
    status: text("status").notNull(),
    effectiveStatus: text("effective_status"),
    trackingSpecs: jsonb("tracking_specs").$type<unknown[]>(),
    reviewFeedback: jsonb("review_feedback").$type<Record<string, unknown>>(),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("meta_ads_external_unique").on(t.externalId),
    index("meta_ads_ad_set_idx").on(t.adSetId),
    index("meta_ads_campaign_idx").on(t.campaignId),
    index("meta_ads_account_idx").on(t.adAccountId),
  ],
);

export const metaAudiences = pgTable(
  "meta_audiences",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    subtype: text("subtype"),
    description: text("description"),
    approximateCountLower: integer("approximate_count_lower"),
    approximateCountUpper: integer("approximate_count_upper"),
    deliveryStatus: text("delivery_status"),
    operationStatus: text("operation_status"),
    retentionDays: integer("retention_days"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [uniqueIndex("meta_audiences_external_unique").on(t.externalId), index("meta_audiences_account_idx").on(t.adAccountId)],
);

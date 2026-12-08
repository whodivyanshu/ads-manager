import { bigint, boolean, date, doublePrecision, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, softDelete, syncedAt, timestamps } from "./_common";
import { adAccounts } from "./accounts";

/**
 * Google hierarchy: Manager (MCC) → Customer → Campaign → Ad Group → Ad (AdGroupAd) / Criteria,
 * plus campaign-type specific entities (asset groups for Performance Max, listing groups for Shopping).
 * Money is stored in micros exactly as returned by the API.
 */
export const googleCampaigns = pgTable(
  "google_campaigns",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    resourceName: text("resource_name").notNull(),
    name: text("name").notNull(),
    /** Configured status: ENABLED / PAUSED / REMOVED */
    status: text("status").notNull(),
    /** Delivery: serving_status + primary_status (+ reasons) */
    servingStatus: text("serving_status"),
    primaryStatus: text("primary_status"),
    primaryStatusReasons: jsonb("primary_status_reasons").$type<string[]>().notNull().default([]),
    advertisingChannelType: text("advertising_channel_type").notNull(),
    advertisingChannelSubType: text("advertising_channel_sub_type"),
    biddingStrategyType: text("bidding_strategy_type"),
    portfolioBiddingStrategy: text("portfolio_bidding_strategy"),
    targetCpaMicros: bigint("target_cpa_micros", { mode: "number" }),
    targetRoas: doublePrecision("target_roas"),
    budgetResourceName: text("budget_resource_name"),
    budgetAmountMicros: bigint("budget_amount_micros", { mode: "number" }),
    budgetDeliveryMethod: text("budget_delivery_method"),
    budgetExplicitlyShared: boolean("budget_explicitly_shared"),
    startDate: text("start_date"),
    endDate: text("end_date"),
    networkSettings: jsonb("network_settings").$type<Record<string, boolean>>(),
    shoppingSetting: jsonb("shopping_setting").$type<Record<string, unknown>>(),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("google_campaigns_resource_unique").on(t.resourceName),
    uniqueIndex("google_campaigns_account_external_unique").on(t.adAccountId, t.externalId),
    index("google_campaigns_account_idx").on(t.adAccountId),
    index("google_campaigns_channel_idx").on(t.advertisingChannelType),
  ],
);

export const googleAdGroups = pgTable(
  "google_ad_groups",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => googleCampaigns.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    resourceName: text("resource_name").notNull(),
    campaignExternalId: text("campaign_external_id").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    type: text("type"),
    primaryStatus: text("primary_status"),
    primaryStatusReasons: jsonb("primary_status_reasons").$type<string[]>().notNull().default([]),
    cpcBidMicros: bigint("cpc_bid_micros", { mode: "number" }),
    cpmBidMicros: bigint("cpm_bid_micros", { mode: "number" }),
    targetCpaMicros: bigint("target_cpa_micros", { mode: "number" }),
    targetRoas: doublePrecision("target_roas"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("google_ad_groups_resource_unique").on(t.resourceName),
    index("google_ad_groups_campaign_idx").on(t.campaignId),
    index("google_ad_groups_account_idx").on(t.adAccountId),
  ],
);

export const googleAds = pgTable(
  "google_ads",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => googleCampaigns.id, { onDelete: "cascade" }),
    adGroupId: uuid("ad_group_id")
      .notNull()
      .references(() => googleAdGroups.id, { onDelete: "cascade" }),
    /** ad.id */
    externalId: text("external_id").notNull(),
    /** adGroupAds resource name: customers/{cid}/adGroupAds/{adGroupId}~{adId} */
    resourceName: text("resource_name").notNull(),
    adGroupExternalId: text("ad_group_external_id").notNull(),
    name: text("name"),
    adType: text("ad_type"),
    status: text("status").notNull(),
    primaryStatus: text("primary_status"),
    primaryStatusReasons: jsonb("primary_status_reasons").$type<string[]>().notNull().default([]),
    approvalStatus: text("approval_status"),
    reviewStatus: text("review_status"),
    policyTopics: jsonb("policy_topics").$type<unknown[]>().notNull().default([]),
    adStrength: text("ad_strength"),
    finalUrls: jsonb("final_urls").$type<string[]>().notNull().default([]),
    headlines: jsonb("headlines").$type<{ text: string; pinnedField?: string }[]>().notNull().default([]),
    descriptions: jsonb("descriptions").$type<{ text: string; pinnedField?: string }[]>().notNull().default([]),
    path1: text("path1"),
    path2: text("path2"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("google_ads_resource_unique").on(t.resourceName),
    index("google_ads_ad_group_idx").on(t.adGroupId),
    index("google_ads_campaign_idx").on(t.campaignId),
    index("google_ads_account_idx").on(t.adAccountId),
  ],
);

/** Positive and negative keywords at ad group level, and negative keywords at campaign level. */
export const googleKeywords = pgTable(
  "google_keywords",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => googleCampaigns.id, { onDelete: "cascade" }),
    adGroupId: uuid("ad_group_id").references(() => googleAdGroups.id, { onDelete: "cascade" }),
    /** ad_group | campaign */
    level: text("level").notNull(),
    criterionId: text("criterion_id").notNull(),
    resourceName: text("resource_name").notNull(),
    text: text("text").notNull(),
    matchType: text("match_type").notNull(),
    negative: boolean("negative").notNull().default(false),
    status: text("status").notNull(),
    systemServingStatus: text("system_serving_status"),
    approvalStatus: text("approval_status"),
    cpcBidMicros: bigint("cpc_bid_micros", { mode: "number" }),
    effectiveCpcBidMicros: bigint("effective_cpc_bid_micros", { mode: "number" }),
    qualityScore: integer("quality_score"),
    creativeQuality: text("creative_quality"),
    postClickQuality: text("post_click_quality"),
    searchPredictedCtr: text("search_predicted_ctr"),
    finalUrls: jsonb("final_urls").$type<string[]>(),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("google_keywords_resource_unique").on(t.resourceName),
    index("google_keywords_ad_group_idx").on(t.adGroupId),
    index("google_keywords_campaign_idx").on(t.campaignId),
    index("google_keywords_account_idx").on(t.adAccountId),
    index("google_keywords_text_idx").on(t.text),
  ],
);

export const googleAssetGroups = pgTable(
  "google_asset_groups",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => googleCampaigns.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    resourceName: text("resource_name").notNull(),
    name: text("name").notNull(),
    status: text("status").notNull(),
    primaryStatus: text("primary_status"),
    adStrength: text("ad_strength"),
    finalUrls: jsonb("final_urls").$type<string[]>().notNull().default([]),
    path1: text("path1"),
    path2: text("path2"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [uniqueIndex("google_asset_groups_resource_unique").on(t.resourceName), index("google_asset_groups_campaign_idx").on(t.campaignId)],
);

export const googleAssets = pgTable(
  "google_assets",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    resourceName: text("resource_name").notNull(),
    name: text("name"),
    type: text("type").notNull(),
    textContent: text("text_content"),
    imageUrl: text("image_url"),
    imageWidth: integer("image_width"),
    imageHeight: integer("image_height"),
    youtubeVideoId: text("youtube_video_id"),
    mediaAssetId: uuid("media_asset_id"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_assets_resource_unique").on(t.resourceName), index("google_assets_account_idx").on(t.adAccountId)],
);

/** Link between Performance Max asset groups and assets, with field type (HEADLINE, MARKETING_IMAGE, ...). */
export const googleAssetGroupAssets = pgTable(
  "google_asset_group_assets",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    assetGroupId: uuid("asset_group_id")
      .notNull()
      .references(() => googleAssetGroups.id, { onDelete: "cascade" }),
    assetId: uuid("asset_id")
      .notNull()
      .references(() => googleAssets.id, { onDelete: "cascade" }),
    resourceName: text("resource_name").notNull(),
    fieldType: text("field_type").notNull(),
    status: text("status"),
    performanceLabel: text("performance_label"),
    primaryStatus: text("primary_status"),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_asset_group_assets_resource_unique").on(t.resourceName), index("google_aga_group_idx").on(t.assetGroupId)],
);

export const googleAudiences = pgTable(
  "google_audiences",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id").notNull(),
    resourceName: text("resource_name").notNull(),
    name: text("name").notNull(),
    /** user_list type: REMARKETING, CRM_BASED (Customer Match), RULE_BASED, LOGICAL, SIMILAR ... */
    type: text("type"),
    membershipStatus: text("membership_status"),
    sizeForDisplay: bigint("size_for_display", { mode: "number" }),
    sizeForSearch: bigint("size_for_search", { mode: "number" }),
    eligibleForSearch: boolean("eligible_for_search"),
    eligibleForDisplay: boolean("eligible_for_display"),
    description: text("description"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_audiences_resource_unique").on(t.resourceName), index("google_audiences_account_idx").on(t.adAccountId)],
);

/** Campaign-level targeting criteria snapshot (locations, languages, devices, audiences, exclusions). */
export const googleCampaignCriteria = pgTable(
  "google_campaign_criteria",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id")
      .notNull()
      .references(() => googleCampaigns.id, { onDelete: "cascade" }),
    criterionId: text("criterion_id").notNull(),
    resourceName: text("resource_name").notNull(),
    type: text("type").notNull(),
    negative: boolean("negative").notNull().default(false),
    displayValue: text("display_value"),
    bidModifier: doublePrecision("bid_modifier"),
    raw: jsonb("raw").$type<Record<string, unknown>>().notNull().default({}),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_campaign_criteria_resource_unique").on(t.resourceName), index("google_cc_campaign_idx").on(t.campaignId)],
);

/** Daily search term report rows (search_term_view). */
export const googleSearchTerms = pgTable(
  "google_search_terms",
  {
    id: id(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    campaignId: uuid("campaign_id").references(() => googleCampaigns.id, { onDelete: "cascade" }),
    adGroupId: uuid("ad_group_id").references(() => googleAdGroups.id, { onDelete: "cascade" }),
    campaignExternalId: text("campaign_external_id").notNull(),
    adGroupExternalId: text("ad_group_external_id").notNull(),
    searchTerm: text("search_term").notNull(),
    /** ADDED / EXCLUDED / ADDED_EXCLUDED / NONE */
    status: text("status"),
    date: date("date").notNull(),
    currency: text("currency").notNull(),
    costMicros: bigint("cost_micros", { mode: "number" }).notNull().default(0),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    conversions: doublePrecision("conversions").notNull().default(0),
    conversionValue: doublePrecision("conversion_value").notNull().default(0),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("google_search_terms_unique").on(t.adAccountId, t.adGroupExternalId, t.searchTerm, t.date),
    index("google_search_terms_date_idx").on(t.adAccountId, t.date),
  ],
);

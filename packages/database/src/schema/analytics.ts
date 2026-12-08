import { bigint, boolean, date, doublePrecision, index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { entityLevelEnum, id, platformEnum, timestamps } from "./_common";
import { adAccounts } from "./accounts";

/**
 * Daily performance facts per platform entity. One row per
 * (platform, account, level, entity, date, breakdown, attribution setting).
 *
 * - Money columns are NUMERIC in the account's native currency (never converted at rest).
 * - conversions / conversion_value are PLATFORM-ATTRIBUTED (Meta purchases, Google primary conversions).
 *   Detailed per-action conversions live in conversion_metrics.
 * - reach/frequency/impression share are NOT additive; aggregate them with care.
 * - platform_metrics keeps every other metric the provider returned; report_config keeps the request
 *   configuration (fields, attribution windows, API version) so historical rows stay interpretable.
 */
export const dailyInsights = pgTable(
  "daily_insights",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    level: entityLevelEnum("level").notNull(),
    entityExternalId: text("entity_external_id").notNull(),
    campaignExternalId: text("campaign_external_id"),
    parentExternalId: text("parent_external_id"),
    date: date("date").notNull(),
    currency: text("currency").notNull(),
    breakdownKey: text("breakdown_key").notNull().default(""),
    breakdowns: jsonb("breakdowns").$type<Record<string, string>>().notNull().default({}),
    attributionSetting: text("attribution_setting").notNull().default(""),
    spend: numeric("spend", { precision: 20, scale: 6 }).notNull().default("0"),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    reach: bigint("reach", { mode: "number" }),
    frequency: doublePrecision("frequency"),
    linkClicks: bigint("link_clicks", { mode: "number" }),
    landingPageViews: numeric("landing_page_views", { precision: 20, scale: 6 }),
    addsToCart: numeric("adds_to_cart", { precision: 20, scale: 6 }),
    initiateCheckouts: numeric("initiate_checkouts", { precision: 20, scale: 6 }),
    conversions: numeric("conversions", { precision: 20, scale: 6 }).notNull().default("0"),
    conversionValue: numeric("conversion_value", { precision: 20, scale: 6 }).notNull().default("0"),
    allConversions: numeric("all_conversions", { precision: 20, scale: 6 }),
    allConversionsValue: numeric("all_conversions_value", { precision: 20, scale: 6 }),
    videoViews: bigint("video_views", { mode: "number" }),
    searchImpressionShare: doublePrecision("search_impression_share"),
    searchBudgetLostImpressionShare: doublePrecision("search_budget_lost_impression_share"),
    searchRankLostImpressionShare: doublePrecision("search_rank_lost_impression_share"),
    searchTopImpressionShare: doublePrecision("search_top_impression_share"),
    searchAbsoluteTopImpressionShare: doublePrecision("search_absolute_top_impression_share"),
    platformMetrics: jsonb("platform_metrics").$type<Record<string, unknown>>().notNull().default({}),
    reportConfig: jsonb("report_config").$type<Record<string, unknown>>().notNull().default({}),
    /** false while the day is still inside the platform's conversion lag window. */
    isFinal: boolean("is_final").notNull().default(false),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("daily_insights_unique").on(
      t.platform,
      t.adAccountId,
      t.level,
      t.entityExternalId,
      t.date,
      t.breakdownKey,
      t.attributionSetting,
    ),
    index("daily_insights_account_date_idx").on(t.adAccountId, t.date),
    index("daily_insights_level_date_idx").on(t.level, t.date),
    index("daily_insights_campaign_date_idx").on(t.campaignExternalId, t.date),
    index("daily_insights_entity_idx").on(t.entityExternalId),
  ],
);

export const hourlyInsights = pgTable(
  "hourly_insights",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    level: entityLevelEnum("level").notNull(),
    entityExternalId: text("entity_external_id").notNull(),
    date: date("date").notNull(),
    hour: integer("hour").notNull(),
    currency: text("currency").notNull(),
    spend: numeric("spend", { precision: 20, scale: 6 }).notNull().default("0"),
    impressions: bigint("impressions", { mode: "number" }).notNull().default(0),
    clicks: bigint("clicks", { mode: "number" }).notNull().default(0),
    conversions: numeric("conversions", { precision: 20, scale: 6 }).notNull().default("0"),
    conversionValue: numeric("conversion_value", { precision: 20, scale: 6 }).notNull().default("0"),
    fetchedAt: timestamp("fetched_at", { withTimezone: true }).notNull().defaultNow(),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("hourly_insights_unique").on(t.platform, t.adAccountId, t.level, t.entityExternalId, t.date, t.hour),
    index("hourly_insights_account_date_idx").on(t.adAccountId, t.date),
  ],
);

/**
 * Per-action conversion detail for a daily insight row.
 * Meta: one row per action_type × attribution window (actions / action_values).
 * Google: one row per conversion action (segments.conversion_action) when fetched.
 */
export const conversionMetrics = pgTable(
  "conversion_metrics",
  {
    id: id(),
    dailyInsightId: uuid("daily_insight_id")
      .notNull()
      .references(() => dailyInsights.id, { onDelete: "cascade" }),
    platform: platformEnum("platform").notNull(),
    actionType: text("action_type").notNull(),
    actionName: text("action_name"),
    attributionWindow: text("attribution_window").notNull().default("default"),
    count: numeric("count", { precision: 20, scale: 6 }).notNull().default("0"),
    value: numeric("value", { precision: 20, scale: 6 }),
    isPrimary: boolean("is_primary").notNull().default(false),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("conversion_metrics_unique").on(t.dailyInsightId, t.actionType, t.attributionWindow),
    index("conversion_metrics_action_idx").on(t.actionType),
  ],
);

export const reportingJobs = pgTable(
  "reporting_jobs",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "cascade" }),
    /** meta_async_insights | google_gaql | export */
    kind: text("kind").notNull(),
    externalReportId: text("external_report_id"),
    status: text("status").notNull().default("pending"),
    progress: integer("progress").notNull().default(0),
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    resultSummary: jsonb("result_summary").$type<Record<string, unknown>>(),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    completedAt: timestamp("completed_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [index("reporting_jobs_account_idx").on(t.adAccountId), index("reporting_jobs_status_idx").on(t.status)],
);

/** 1 base_currency = rate quote_currency on rate_date. */
export const currencyExchangeRates = pgTable(
  "currency_exchange_rates",
  {
    id: id(),
    baseCurrency: text("base_currency").notNull(),
    quoteCurrency: text("quote_currency").notNull(),
    rate: numeric("rate", { precision: 24, scale: 10 }).notNull(),
    rateDate: date("rate_date").notNull(),
    source: text("source").notNull().default("manual"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("currency_exchange_rates_unique").on(t.baseCurrency, t.quoteCurrency, t.rateDate),
    index("currency_exchange_rates_pair_idx").on(t.baseCurrency, t.quoteCurrency),
  ],
);

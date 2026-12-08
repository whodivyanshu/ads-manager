/**
 * Meta Marketing API (Graph API) object shapes as returned by the API.
 * Only fields AdControl requests are typed; unknown fields are preserved in raw JSONB snapshots.
 * Reference: https://developers.facebook.com/docs/marketing-api/reference
 */

export type MetaConfiguredStatus = "ACTIVE" | "PAUSED" | "DELETED" | "ARCHIVED";

export type MetaEffectiveStatus =
  | "ACTIVE"
  | "PAUSED"
  | "DELETED"
  | "PENDING_REVIEW"
  | "DISAPPROVED"
  | "PREAPPROVED"
  | "PENDING_BILLING_INFO"
  | "CAMPAIGN_PAUSED"
  | "ARCHIVED"
  | "ADSET_PAUSED"
  | "IN_PROCESS"
  | "WITH_ISSUES";

export const META_OBJECTIVES = [
  "OUTCOME_SALES",
  "OUTCOME_LEADS",
  "OUTCOME_TRAFFIC",
  "OUTCOME_ENGAGEMENT",
  "OUTCOME_AWARENESS",
  "OUTCOME_APP_PROMOTION",
] as const;
export type MetaObjective = (typeof META_OBJECTIVES)[number];

export const META_BID_STRATEGIES = [
  "LOWEST_COST_WITHOUT_CAP",
  "LOWEST_COST_WITH_BID_CAP",
  "COST_CAP",
  "LOWEST_COST_WITH_MIN_ROAS",
] as const;
export type MetaBidStrategy = (typeof META_BID_STRATEGIES)[number];

export const META_BILLING_EVENTS = ["IMPRESSIONS", "LINK_CLICKS", "THRUPLAY", "POST_ENGAGEMENT", "APP_INSTALLS"] as const;
export type MetaBillingEvent = (typeof META_BILLING_EVENTS)[number];

export const META_OPTIMIZATION_GOALS = [
  "OFFSITE_CONVERSIONS",
  "VALUE",
  "LINK_CLICKS",
  "LANDING_PAGE_VIEWS",
  "IMPRESSIONS",
  "REACH",
  "THRUPLAY",
  "POST_ENGAGEMENT",
  "LEAD_GENERATION",
  "QUALITY_LEAD",
  "APP_INSTALLS",
  "CONVERSATIONS",
] as const;
export type MetaOptimizationGoal = (typeof META_OPTIMIZATION_GOALS)[number];

export const META_CTA_TYPES = [
  "SHOP_NOW",
  "LEARN_MORE",
  "SIGN_UP",
  "BUY_NOW",
  "ORDER_NOW",
  "GET_OFFER",
  "CONTACT_US",
  "SUBSCRIBE",
  "DOWNLOAD",
  "BOOK_TRAVEL",
  "SEE_MORE",
  "NO_BUTTON",
] as const;
export type MetaCtaType = (typeof META_CTA_TYPES)[number];

export const META_CUSTOM_EVENT_TYPES = [
  "PURCHASE",
  "ADD_TO_CART",
  "INITIATED_CHECKOUT",
  "ADD_PAYMENT_INFO",
  "LEAD",
  "COMPLETE_REGISTRATION",
  "CONTENT_VIEW",
  "SEARCH",
] as const;

export interface MetaPaging {
  cursors?: { before?: string; after?: string };
  next?: string;
  previous?: string;
}

export interface MetaListResponse<T> {
  data: T[];
  paging?: MetaPaging;
}

export interface MetaErrorBody {
  error: {
    message: string;
    type?: string;
    code: number;
    error_subcode?: number;
    error_user_title?: string;
    error_user_msg?: string;
    fbtrace_id?: string;
    is_transient?: boolean;
  };
}

export interface MetaBusiness {
  id: string;
  name: string;
  verification_status?: string;
  created_time?: string;
}

export interface MetaAdAccount {
  id: string; // "act_123"
  account_id: string; // "123"
  name: string;
  currency: string;
  timezone_name: string;
  timezone_offset_hours_utc?: number;
  account_status: number; // 1 ACTIVE, 2 DISABLED, 3 UNSETTLED, 7 PENDING_RISK_REVIEW, 8 PENDING_SETTLEMENT, 9 IN_GRACE_PERIOD, 100 PENDING_CLOSURE, 101 CLOSED, 201 ANY_ACTIVE, 202 ANY_CLOSED
  disable_reason?: number;
  amount_spent?: string;
  spend_cap?: string;
  balance?: string;
  business?: { id: string; name: string };
}

export const META_ACCOUNT_STATUS: Record<number, string> = {
  1: "ACTIVE",
  2: "DISABLED",
  3: "UNSETTLED",
  7: "PENDING_RISK_REVIEW",
  8: "PENDING_SETTLEMENT",
  9: "IN_GRACE_PERIOD",
  100: "PENDING_CLOSURE",
  101: "CLOSED",
  201: "ANY_ACTIVE",
  202: "ANY_CLOSED",
};

export interface MetaCampaign {
  id: string;
  account_id?: string;
  name: string;
  objective?: MetaObjective | string;
  status: MetaConfiguredStatus;
  configured_status?: MetaConfiguredStatus;
  effective_status: MetaEffectiveStatus | string;
  buying_type?: string;
  bid_strategy?: MetaBidStrategy;
  daily_budget?: string;
  lifetime_budget?: string;
  budget_remaining?: string;
  special_ad_categories?: string[];
  start_time?: string;
  stop_time?: string;
  created_time?: string;
  updated_time?: string;
  is_adset_budget_sharing_enabled?: boolean;
  issues_info?: unknown[];
}

export interface MetaGeoLocations {
  countries?: string[];
  regions?: { key: string; name?: string }[];
  cities?: { key: string; radius?: number; distance_unit?: string; name?: string }[];
  location_types?: string[];
}

/** The full Meta targeting spec is preserved as-is (it has many more keys than typed here). */
export interface MetaTargeting {
  geo_locations?: MetaGeoLocations;
  excluded_geo_locations?: MetaGeoLocations;
  age_min?: number;
  age_max?: number;
  genders?: number[]; // 1 male, 2 female
  publisher_platforms?: string[];
  facebook_positions?: string[];
  instagram_positions?: string[];
  audience_network_positions?: string[];
  messenger_positions?: string[];
  device_platforms?: string[];
  custom_audiences?: { id: string; name?: string }[];
  excluded_custom_audiences?: { id: string; name?: string }[];
  flexible_spec?: Record<string, unknown>[];
  exclusions?: Record<string, unknown>;
  targeting_automation?: { advantage_audience?: 0 | 1 };
  [key: string]: unknown;
}

export interface MetaPromotedObject {
  pixel_id?: string;
  custom_event_type?: string;
  page_id?: string;
  application_id?: string;
  object_store_url?: string;
  product_catalog_id?: string;
  product_set_id?: string;
  [key: string]: unknown;
}

export interface MetaAdSet {
  id: string;
  name: string;
  campaign_id: string;
  status: MetaConfiguredStatus;
  effective_status: string;
  daily_budget?: string;
  lifetime_budget?: string;
  budget_remaining?: string;
  bid_strategy?: MetaBidStrategy;
  bid_amount?: number | string;
  billing_event?: string;
  optimization_goal?: string;
  targeting?: MetaTargeting;
  promoted_object?: MetaPromotedObject;
  start_time?: string;
  end_time?: string;
  created_time?: string;
  updated_time?: string;
  destination_type?: string;
  attribution_spec?: unknown[];
  learning_stage_info?: { status?: string };
}

export interface MetaAd {
  id: string;
  name: string;
  adset_id: string;
  campaign_id: string;
  status: MetaConfiguredStatus;
  effective_status: string;
  creative?: { id: string };
  tracking_specs?: unknown[];
  conversion_specs?: unknown[];
  ad_review_feedback?: { global?: Record<string, string>; placement_specific?: unknown };
  created_time?: string;
  updated_time?: string;
  preview_shareable_link?: string;
}

export interface MetaCreative {
  id: string;
  name?: string;
  title?: string;
  body?: string;
  status?: string;
  object_type?: string;
  object_story_id?: string;
  effective_object_story_id?: string;
  object_story_spec?: Record<string, unknown>;
  asset_feed_spec?: Record<string, unknown>;
  image_hash?: string;
  image_url?: string;
  video_id?: string;
  thumbnail_url?: string;
  call_to_action_type?: string;
  link_url?: string;
  url_tags?: string;
  instagram_permalink_url?: string;
}

export interface MetaCustomAudience {
  id: string;
  name: string;
  subtype?: string;
  description?: string;
  approximate_count_lower_bound?: number;
  approximate_count_upper_bound?: number;
  delivery_status?: { code: number; description?: string };
  operation_status?: { code: number; description?: string };
  retention_days?: number;
  time_updated?: number;
}

export interface MetaActionStat {
  action_type: string;
  value: string;
  [window: string]: string | undefined; // e.g. "7d_click", "1d_view"
}

export interface MetaInsightRow {
  account_id?: string;
  account_currency?: string;
  campaign_id?: string;
  campaign_name?: string;
  adset_id?: string;
  adset_name?: string;
  ad_id?: string;
  ad_name?: string;
  date_start: string;
  date_stop: string;
  spend?: string;
  impressions?: string;
  reach?: string;
  frequency?: string;
  clicks?: string;
  inline_link_clicks?: string;
  ctr?: string;
  cpc?: string;
  cpm?: string;
  actions?: MetaActionStat[];
  action_values?: MetaActionStat[];
  cost_per_action_type?: MetaActionStat[];
  purchase_roas?: MetaActionStat[];
  attribution_setting?: string;
  // breakdown columns
  age?: string;
  gender?: string;
  country?: string;
  region?: string;
  publisher_platform?: string;
  platform_position?: string;
  impression_device?: string;
  device_platform?: string;
  hourly_stats_aggregated_by_advertiser_time_zone?: string;
}

export interface MetaAsyncReportRun {
  id: string;
  async_status: "Job Not Started" | "Job Started" | "Job Running" | "Job Completed" | "Job Failed" | "Job Skipped" | string;
  async_percent_completion: number;
  date_start?: string;
  date_stop?: string;
}

export interface MetaPermission {
  permission: string;
  status: "granted" | "declined" | "expired";
}

export interface MetaDebugTokenData {
  app_id: string;
  type: string;
  application?: string;
  expires_at: number; // 0 = never
  data_access_expires_at?: number;
  is_valid: boolean;
  scopes: string[];
  granular_scopes?: { scope: string; target_ids?: string[] }[];
  user_id?: string;
  error?: { code: number; message: string; subcode?: number };
}

export interface MetaPage {
  id: string;
  name: string;
  instagram_business_account?: { id: string; username?: string };
}

export interface MetaPixel {
  id: string;
  name: string;
  last_fired_time?: string;
}

import { ASSET_GROUP_METRICS, CAMPAIGN_IS_METRICS, CORE_METRICS, gaql } from "./google.gaql";

/**
 * Managed GAQL templates. Every report AdControl runs comes from here (or from the validated builder),
 * so resource/segment/metric compatibility is reviewed in one place.
 */
export const GOOGLE_QUERIES = {
  customer: () =>
    gaql()
      .select(
        "customer.id",
        "customer.descriptive_name",
        "customer.currency_code",
        "customer.time_zone",
        "customer.manager",
        "customer.test_account",
        "customer.status",
        "customer.auto_tagging_enabled",
      )
      .from("customer")
      .build(),

  customerClients: (maxLevel = 1) =>
    gaql()
      .select(
        "customer_client.client_customer",
        "customer_client.id",
        "customer_client.descriptive_name",
        "customer_client.currency_code",
        "customer_client.time_zone",
        "customer_client.manager",
        "customer_client.level",
        "customer_client.test_account",
        "customer_client.status",
        "customer_client.hidden",
      )
      .from("customer_client")
      .where("customer_client.level", "<=", maxLevel)
      .build(),

  campaigns: () =>
    gaql()
      .select(
        "campaign.resource_name",
        "campaign.id",
        "campaign.name",
        "campaign.status",
        "campaign.serving_status",
        "campaign.primary_status",
        "campaign.primary_status_reasons",
        "campaign.advertising_channel_type",
        "campaign.advertising_channel_sub_type",
        "campaign.bidding_strategy_type",
        "campaign.bidding_strategy",
        "campaign.campaign_budget",
        "campaign.network_settings.target_google_search",
        "campaign.network_settings.target_search_network",
        "campaign.network_settings.target_content_network",
        "campaign.network_settings.target_partner_search_network",
        "campaign.target_cpa.target_cpa_micros",
        "campaign.target_roas.target_roas",
        "campaign.maximize_conversions.target_cpa_micros",
        "campaign.maximize_conversion_value.target_roas",
        "campaign.shopping_setting.merchant_id",
        "campaign.shopping_setting.feed_label",
        "campaign.shopping_setting.campaign_priority",
        "campaign.shopping_setting.enable_local",
        "campaign.final_url_suffix",
        "campaign.tracking_url_template",
        "campaign_budget.resource_name",
        "campaign_budget.amount_micros",
        "campaign_budget.delivery_method",
        "campaign_budget.explicitly_shared",
      )
      .from("campaign")
      .where("campaign.status", "!=", "REMOVED")
      .build(),

  /** Campaign scheduling fields changed names across API versions; tried in order. */
  campaignDatesCandidates: () => [
    gaql().select("campaign.id", "campaign.start_date_time", "campaign.end_date_time").from("campaign").where("campaign.status", "!=", "REMOVED").build(),
    gaql().select("campaign.id", "campaign.start_date", "campaign.end_date").from("campaign").where("campaign.status", "!=", "REMOVED").build(),
  ],

  adGroups: () =>
    gaql()
      .select(
        "ad_group.resource_name",
        "ad_group.id",
        "ad_group.name",
        "ad_group.status",
        "ad_group.type",
        "ad_group.campaign",
        "ad_group.cpc_bid_micros",
        "ad_group.cpm_bid_micros",
        "ad_group.target_cpa_micros",
        "ad_group.target_roas",
        "ad_group.primary_status",
        "ad_group.primary_status_reasons",
        "campaign.id",
      )
      .from("ad_group")
      .where("ad_group.status", "!=", "REMOVED")
      .where("campaign.status", "!=", "REMOVED")
      .build(),

  ads: () =>
    gaql()
      .select(
        "ad_group_ad.resource_name",
        "ad_group_ad.status",
        "ad_group_ad.ad_strength",
        "ad_group_ad.primary_status",
        "ad_group_ad.primary_status_reasons",
        "ad_group_ad.policy_summary.approval_status",
        "ad_group_ad.policy_summary.review_status",
        "ad_group_ad.policy_summary.policy_topic_entries",
        "ad_group_ad.ad.id",
        "ad_group_ad.ad.name",
        "ad_group_ad.ad.type",
        "ad_group_ad.ad.final_urls",
        "ad_group_ad.ad.responsive_search_ad.headlines",
        "ad_group_ad.ad.responsive_search_ad.descriptions",
        "ad_group_ad.ad.responsive_search_ad.path1",
        "ad_group_ad.ad.responsive_search_ad.path2",
        "ad_group_ad.ad.responsive_display_ad.headlines",
        "ad_group_ad.ad.responsive_display_ad.long_headline",
        "ad_group_ad.ad.responsive_display_ad.descriptions",
        "ad_group_ad.ad.responsive_display_ad.business_name",
        "ad_group.id",
        "campaign.id",
      )
      .from("ad_group_ad")
      .where("ad_group_ad.status", "!=", "REMOVED")
      .where("campaign.status", "!=", "REMOVED")
      .build(),

  keywords: () =>
    gaql()
      .select(
        "ad_group_criterion.resource_name",
        "ad_group_criterion.criterion_id",
        "ad_group_criterion.status",
        "ad_group_criterion.negative",
        "ad_group_criterion.keyword.text",
        "ad_group_criterion.keyword.match_type",
        "ad_group_criterion.cpc_bid_micros",
        "ad_group_criterion.effective_cpc_bid_micros",
        "ad_group_criterion.approval_status",
        "ad_group_criterion.system_serving_status",
        "ad_group_criterion.quality_info.quality_score",
        "ad_group_criterion.quality_info.creative_quality_score",
        "ad_group_criterion.quality_info.post_click_quality_score",
        "ad_group_criterion.quality_info.search_predicted_ctr",
        "ad_group_criterion.final_urls",
        "ad_group.id",
        "campaign.id",
      )
      .from("ad_group_criterion")
      .where("ad_group_criterion.type", "=", "KEYWORD")
      .where("ad_group_criterion.status", "!=", "REMOVED")
      .where("campaign.status", "!=", "REMOVED")
      .build(),

  campaignCriteria: () =>
    gaql()
      .select(
        "campaign_criterion.resource_name",
        "campaign_criterion.criterion_id",
        "campaign_criterion.type",
        "campaign_criterion.negative",
        "campaign_criterion.status",
        "campaign_criterion.keyword.text",
        "campaign_criterion.keyword.match_type",
        "campaign_criterion.location.geo_target_constant",
        "campaign_criterion.language.language_constant",
        "campaign_criterion.device.type",
        "campaign_criterion.bid_modifier",
        "campaign.id",
      )
      .from("campaign_criterion")
      .where("campaign_criterion.status", "!=", "REMOVED")
      .where("campaign_criterion.type", "IN", ["KEYWORD", "LOCATION", "LANGUAGE", "DEVICE", "USER_LIST", "AGE_RANGE", "GENDER", "PLACEMENT"])
      .where("campaign.status", "!=", "REMOVED")
      .build(),

  assetGroups: () =>
    gaql()
      .select(
        "asset_group.resource_name",
        "asset_group.id",
        "asset_group.name",
        "asset_group.status",
        "asset_group.final_urls",
        "asset_group.path1",
        "asset_group.path2",
        "asset_group.ad_strength",
        "asset_group.primary_status",
        "campaign.id",
      )
      .from("asset_group")
      .where("asset_group.status", "!=", "REMOVED")
      .build(),

  assetGroupAssets: () =>
    gaql()
      .select(
        "asset_group_asset.resource_name",
        "asset_group_asset.asset_group",
        "asset_group_asset.asset",
        "asset_group_asset.field_type",
        "asset_group_asset.status",
        "asset_group_asset.primary_status",
        "asset.id",
        "asset.resource_name",
        "asset.name",
        "asset.type",
        "asset.text_asset.text",
        "asset.image_asset.full_size.url",
        "asset.image_asset.full_size.width_pixels",
        "asset.image_asset.full_size.height_pixels",
        "asset.youtube_video_asset.youtube_video_id",
      )
      .from("asset_group_asset")
      .where("asset_group_asset.status", "!=", "REMOVED")
      .build(),

  userLists: () =>
    gaql()
      .select(
        "user_list.resource_name",
        "user_list.id",
        "user_list.name",
        "user_list.type",
        "user_list.membership_status",
        "user_list.size_for_display",
        "user_list.size_for_search",
        "user_list.description",
        "user_list.eligible_for_search",
        "user_list.eligible_for_display",
      )
      .from("user_list")
      .build(),

  // ------------- reporting -------------
  campaignDaily: (from: string, to: string) =>
    gaql()
      .select("campaign.id", "segments.date", ...CORE_METRICS, ...CAMPAIGN_IS_METRICS)
      .from("campaign")
      .dateRange(from, to)
      .build(),

  adGroupDaily: (from: string, to: string) =>
    gaql()
      .select("ad_group.id", "campaign.id", "segments.date", ...CORE_METRICS)
      .from("ad_group")
      .dateRange(from, to)
      .build(),

  adDaily: (from: string, to: string) =>
    gaql()
      .select("ad_group_ad.ad.id", "ad_group.id", "campaign.id", "segments.date", ...CORE_METRICS)
      .from("ad_group_ad")
      .dateRange(from, to)
      .build(),

  keywordDaily: (from: string, to: string) =>
    gaql()
      .select("ad_group_criterion.criterion_id", "ad_group.id", "campaign.id", "segments.date", ...CORE_METRICS)
      .from("keyword_view")
      .dateRange(from, to)
      .build(),

  assetGroupDaily: (from: string, to: string) =>
    gaql()
      .select("asset_group.id", "campaign.id", "segments.date", ...ASSET_GROUP_METRICS)
      .from("asset_group")
      .dateRange(from, to)
      .build(),

  searchTermsDaily: (from: string, to: string) =>
    gaql()
      .select(
        "search_term_view.search_term",
        "search_term_view.status",
        "ad_group.id",
        "campaign.id",
        "segments.date",
        "metrics.cost_micros",
        "metrics.impressions",
        "metrics.clicks",
        "metrics.conversions",
        "metrics.conversions_value",
      )
      .from("search_term_view")
      .dateRange(from, to)
      .build(),

  /** Conversion-action segmentation cannot be combined with cost metrics, so it is a separate query. */
  campaignConversionsByAction: (from: string, to: string) =>
    gaql()
      .select(
        "campaign.id",
        "segments.date",
        "segments.conversion_action",
        "segments.conversion_action_name",
        "segments.conversion_action_category",
        "metrics.conversions",
        "metrics.conversions_value",
        "metrics.all_conversions",
        "metrics.all_conversions_value",
      )
      .from("campaign")
      .dateRange(from, to)
      .build(),

  campaignByDevice: (from: string, to: string) =>
    gaql().select("campaign.id", "segments.date", "segments.device", ...CORE_METRICS).from("campaign").dateRange(from, to).build(),

  campaignByNetwork: (from: string, to: string) =>
    gaql().select("campaign.id", "segments.date", "segments.ad_network_type", ...CORE_METRICS).from("campaign").dateRange(from, to).build(),

  campaignByCountry: (from: string, to: string) =>
    gaql()
      .select("campaign.id", "segments.date", "geographic_view.country_criterion_id", "geographic_view.location_type", ...CORE_METRICS)
      .from("geographic_view")
      .dateRange(from, to)
      .build(),
};

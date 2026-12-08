/**
 * Google Ads API (REST transport) shapes. The REST interface uses lowerCamelCase JSON,
 * int64 values as strings and enums as strings.
 * Reference: https://developers.google.com/google-ads/api/rest/overview
 */

export type GoogleStatus = "ENABLED" | "PAUSED" | "REMOVED" | "UNKNOWN" | "UNSPECIFIED";

export const GOOGLE_CHANNEL_TYPES = [
  "SEARCH",
  "DISPLAY",
  "SHOPPING",
  "VIDEO",
  "PERFORMANCE_MAX",
  "DEMAND_GEN",
  "MULTI_CHANNEL",
  "LOCAL",
  "SMART",
  "HOTEL",
  "LOCAL_SERVICES",
  "TRAVEL",
] as const;
export type GoogleChannelType = (typeof GOOGLE_CHANNEL_TYPES)[number];

export const GOOGLE_CHANNEL_LABELS: Record<string, string> = {
  SEARCH: "Search",
  DISPLAY: "Display",
  SHOPPING: "Shopping",
  VIDEO: "Video (YouTube)",
  PERFORMANCE_MAX: "Performance Max",
  DEMAND_GEN: "Demand Gen",
  MULTI_CHANNEL: "App",
  LOCAL: "Local",
  SMART: "Smart",
  HOTEL: "Hotel",
  LOCAL_SERVICES: "Local Services",
  TRAVEL: "Travel",
};

export const GOOGLE_BIDDING_STRATEGIES = [
  "MANUAL_CPC",
  "MANUAL_CPM",
  "MANUAL_CPV",
  "MAXIMIZE_CLICKS",
  "TARGET_SPEND",
  "MAXIMIZE_CONVERSIONS",
  "MAXIMIZE_CONVERSION_VALUE",
  "TARGET_CPA",
  "TARGET_ROAS",
  "TARGET_IMPRESSION_SHARE",
  "TARGET_CPM",
] as const;
export type GoogleBiddingStrategyType = (typeof GOOGLE_BIDDING_STRATEGIES)[number];

export const GOOGLE_MATCH_TYPES = ["EXACT", "PHRASE", "BROAD"] as const;
export type GoogleKeywordMatchType = (typeof GOOGLE_MATCH_TYPES)[number];

export interface GoogleAdsFailureError {
  errorCode: Record<string, string>;
  message: string;
  trigger?: { stringValue?: string };
  location?: { fieldPathElements?: { fieldName: string; index?: number }[] };
  details?: Record<string, unknown>;
}

export interface GoogleAdsErrorResponse {
  error: {
    code: number;
    message: string;
    status: string;
    details?: {
      "@type": string;
      errors?: GoogleAdsFailureError[];
      requestId?: string;
      retryDelay?: string;
    }[];
  };
}

export interface GoogleSearchResponse<Row = GoogleAdsRow> {
  results?: Row[];
  nextPageToken?: string;
  totalResultsCount?: string;
  fieldMask?: string;
  requestId?: string;
}

export interface GoogleCustomer {
  resourceName: string;
  id: string;
  descriptiveName?: string;
  currencyCode?: string;
  timeZone?: string;
  manager?: boolean;
  testAccount?: boolean;
  status?: "ENABLED" | "CANCELED" | "SUSPENDED" | "CLOSED" | string;
  autoTaggingEnabled?: boolean;
}

export interface GoogleCustomerClient {
  resourceName: string;
  clientCustomer: string;
  id: string;
  descriptiveName?: string;
  currencyCode?: string;
  timeZone?: string;
  manager?: boolean;
  level?: string;
  testAccount?: boolean;
  status?: string;
  hidden?: boolean;
}

export interface GoogleCampaignBudget {
  resourceName: string;
  id?: string;
  name?: string;
  amountMicros?: string;
  deliveryMethod?: "STANDARD" | "ACCELERATED" | string;
  explicitlyShared?: boolean;
  period?: string;
  referenceCount?: string;
  status?: string;
}

export interface GoogleCampaign {
  resourceName: string;
  id: string;
  name: string;
  status: GoogleStatus;
  servingStatus?: string;
  primaryStatus?: string;
  primaryStatusReasons?: string[];
  advertisingChannelType?: GoogleChannelType | string;
  advertisingChannelSubType?: string;
  biddingStrategyType?: GoogleBiddingStrategyType | string;
  biddingStrategy?: string;
  campaignBudget?: string;
  startDate?: string;
  endDate?: string;
  startDateTime?: string;
  endDateTime?: string;
  networkSettings?: {
    targetGoogleSearch?: boolean;
    targetSearchNetwork?: boolean;
    targetContentNetwork?: boolean;
    targetPartnerSearchNetwork?: boolean;
    targetYoutube?: boolean;
    targetGoogleTvNetwork?: boolean;
  };
  targetCpa?: { targetCpaMicros?: string };
  targetRoas?: { targetRoas?: number };
  maximizeConversions?: { targetCpaMicros?: string };
  maximizeConversionValue?: { targetRoas?: number };
  manualCpc?: { enhancedCpcEnabled?: boolean };
  targetSpend?: { cpcBidCeilingMicros?: string };
  shoppingSetting?: { merchantId?: string; feedLabel?: string; campaignPriority?: number; enableLocal?: boolean };
  geoTargetTypeSetting?: Record<string, string>;
  urlCustomParameters?: unknown[];
  finalUrlSuffix?: string;
  trackingUrlTemplate?: string;
  [key: string]: unknown;
}

export interface GoogleAdGroup {
  resourceName: string;
  id: string;
  name: string;
  status: GoogleStatus;
  type?: string;
  campaign?: string;
  cpcBidMicros?: string;
  cpmBidMicros?: string;
  targetCpaMicros?: string;
  targetRoas?: number;
  primaryStatus?: string;
  primaryStatusReasons?: string[];
}

export interface GoogleAdTextAsset {
  text: string;
  pinnedField?: string;
  assetPerformanceLabel?: string;
  policySummaryInfo?: unknown;
}

export interface GoogleAd {
  resourceName: string;
  id: string;
  name?: string;
  type?: string;
  finalUrls?: string[];
  displayUrl?: string;
  responsiveSearchAd?: { headlines?: GoogleAdTextAsset[]; descriptions?: GoogleAdTextAsset[]; path1?: string; path2?: string };
  responsiveDisplayAd?: {
    headlines?: GoogleAdTextAsset[];
    longHeadline?: GoogleAdTextAsset;
    descriptions?: GoogleAdTextAsset[];
    businessName?: string;
    marketingImages?: { asset: string }[];
    squareMarketingImages?: { asset: string }[];
    logoImages?: { asset: string }[];
  };
  imageAd?: Record<string, unknown>;
  videoAd?: Record<string, unknown>;
  shoppingProductAd?: Record<string, unknown>;
  appAd?: Record<string, unknown>;
  demandGenMultiAssetAd?: Record<string, unknown>;
  [key: string]: unknown;
}

export interface GoogleAdGroupAd {
  resourceName: string;
  status: GoogleStatus;
  adGroup?: string;
  ad: GoogleAd;
  adStrength?: string;
  primaryStatus?: string;
  primaryStatusReasons?: string[];
  policySummary?: { approvalStatus?: string; reviewStatus?: string; policyTopicEntries?: { topic?: string; type?: string }[] };
}

export interface GoogleAdGroupCriterion {
  resourceName: string;
  criterionId: string;
  status: GoogleStatus;
  negative?: boolean;
  type?: string;
  adGroup?: string;
  keyword?: { text: string; matchType: GoogleKeywordMatchType };
  cpcBidMicros?: string;
  effectiveCpcBidMicros?: string;
  approvalStatus?: string;
  systemServingStatus?: string;
  qualityInfo?: { qualityScore?: number; creativeQualityScore?: string; postClickQualityScore?: string; searchPredictedCtr?: string };
  finalUrls?: string[];
}

export interface GoogleCampaignCriterion {
  resourceName: string;
  criterionId: string;
  campaign?: string;
  negative?: boolean;
  status?: GoogleStatus;
  type?: string;
  keyword?: { text: string; matchType: GoogleKeywordMatchType };
  location?: { geoTargetConstant: string };
  language?: { languageConstant: string };
  device?: { type: string };
  bidModifier?: number;
}

export interface GoogleAssetGroup {
  resourceName: string;
  id: string;
  name: string;
  campaign?: string;
  status: GoogleStatus;
  finalUrls?: string[];
  finalMobileUrls?: string[];
  path1?: string;
  path2?: string;
  adStrength?: string;
  primaryStatus?: string;
  primaryStatusReasons?: string[];
}

export interface GoogleAsset {
  resourceName: string;
  id: string;
  name?: string;
  type?: string;
  textAsset?: { text: string };
  imageAsset?: { fullSize?: { url?: string; widthPixels?: string; heightPixels?: string }; fileSize?: string; mimeType?: string };
  youtubeVideoAsset?: { youtubeVideoId: string; youtubeVideoTitle?: string };
  policySummary?: unknown;
}

export interface GoogleAssetGroupAsset {
  resourceName: string;
  assetGroup: string;
  asset: string;
  fieldType: string;
  status?: GoogleStatus;
  performanceLabel?: string;
  primaryStatus?: string;
}

export interface GoogleUserList {
  resourceName: string;
  id: string;
  name: string;
  type?: string;
  membershipStatus?: string;
  sizeForDisplay?: string;
  sizeForSearch?: string;
  description?: string;
  eligibleForSearch?: boolean;
  eligibleForDisplay?: boolean;
}

export interface GoogleMetrics {
  costMicros?: string;
  impressions?: string;
  clicks?: string;
  ctr?: number;
  averageCpc?: number;
  averageCpm?: number;
  conversions?: number;
  allConversions?: number;
  conversionsValue?: number;
  allConversionsValue?: number;
  costPerConversion?: number;
  conversionsFromInteractionsRate?: number;
  valuePerConversion?: number;
  interactions?: string;
  videoViews?: string;
  searchImpressionShare?: number;
  searchBudgetLostImpressionShare?: number;
  searchRankLostImpressionShare?: number;
  searchTopImpressionShare?: number;
  searchAbsoluteTopImpressionShare?: number;
  contentImpressionShare?: number;
  historicalQualityScore?: string;
  [key: string]: unknown;
}

export interface GoogleSegments {
  date?: string;
  device?: string;
  adNetworkType?: string;
  hour?: number;
  geoTargetCountry?: string;
  conversionAction?: string;
  conversionActionName?: string;
  conversionActionCategory?: string;
  [key: string]: unknown;
}

export interface GoogleAdsRow {
  customer?: GoogleCustomer;
  customerClient?: GoogleCustomerClient;
  campaign?: GoogleCampaign;
  campaignBudget?: GoogleCampaignBudget;
  adGroup?: GoogleAdGroup;
  adGroupAd?: GoogleAdGroupAd;
  adGroupCriterion?: GoogleAdGroupCriterion;
  campaignCriterion?: GoogleCampaignCriterion;
  assetGroup?: GoogleAssetGroup;
  asset?: GoogleAsset;
  assetGroupAsset?: GoogleAssetGroupAsset;
  userList?: GoogleUserList;
  searchTermView?: { resourceName: string; searchTerm: string; status?: string };
  keywordView?: { resourceName: string };
  geographicView?: { resourceName: string; countryCriterionId?: string; locationType?: string };
  metrics?: GoogleMetrics;
  segments?: GoogleSegments;
  [key: string]: unknown;
}

export interface GoogleMutateResult {
  resourceName: string;
  [resource: string]: unknown;
}

export interface GoogleMutateResponse {
  results?: GoogleMutateResult[];
  mutateOperationResponses?: Record<string, GoogleMutateResult>[];
  partialFailureError?: GoogleAdsErrorResponse["error"];
}

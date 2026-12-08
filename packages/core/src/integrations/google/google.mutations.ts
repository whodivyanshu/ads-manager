import type { GoogleBiddingInput, GoogleCampaignCreateInput, GoogleRsaInput, GoogleRsaUpdateInput } from "@adcontrol/validation";
import { unitsToMicros } from "@adcontrol/shared";
import type { GoogleAdsClient } from "./google.client";
import { normalizeCustomerId } from "./google.client";

export type GoogleStatusValue = "ENABLED" | "PAUSED";

const rn = {
  campaign: (cid: string, id: string) => `customers/${cid}/campaigns/${id}`,
  budget: (cid: string, id: string) => `customers/${cid}/campaignBudgets/${id}`,
  adGroup: (cid: string, id: string) => `customers/${cid}/adGroups/${id}`,
  ad: (cid: string, id: string) => `customers/${cid}/ads/${id}`,
  asset: (cid: string, id: string) => `customers/${cid}/assets/${id}`,
  assetGroup: (cid: string, id: string) => `customers/${cid}/assetGroups/${id}`,
};

/** Converts the bidding input into the Campaign bidding-scheme oneof + matching update mask. */
export function biddingFields(b: GoogleBiddingInput): { fields: Record<string, unknown>; mask: string[] } {
  switch (b.strategy) {
    case "MANUAL_CPC":
      return { fields: { manualCpc: { enhancedCpcEnabled: false } }, mask: ["manualCpc.enhancedCpcEnabled"] };
    case "MAXIMIZE_CLICKS":
      return {
        fields: { targetSpend: b.maxCpcBidCeiling ? { cpcBidCeilingMicros: String(unitsToMicros(b.maxCpcBidCeiling)) } : {} },
        mask: [b.maxCpcBidCeiling ? "targetSpend.cpcBidCeilingMicros" : "targetSpend"],
      };
    case "MAXIMIZE_CONVERSIONS":
      return { fields: { maximizeConversions: {} }, mask: ["maximizeConversions"] };
    case "TARGET_CPA":
      return { fields: { maximizeConversions: { targetCpaMicros: String(unitsToMicros(b.targetCpa!)) } }, mask: ["maximizeConversions.targetCpaMicros"] };
    case "MAXIMIZE_CONVERSION_VALUE":
      return { fields: { maximizeConversionValue: {} }, mask: ["maximizeConversionValue"] };
    case "TARGET_ROAS":
      return { fields: { maximizeConversionValue: { targetRoas: b.targetRoas } }, mask: ["maximizeConversionValue.targetRoas"] };
  }
}

// ---------------- status / budget / simple updates ----------------
export function setCampaignStatus(client: GoogleAdsClient, customerId: string, resourceName: string, status: GoogleStatusValue) {
  return client.mutate(customerId, "campaigns", [{ update: { resourceName, status }, updateMask: "status" }], { operation: "campaign.status" });
}

export function setAdGroupStatus(client: GoogleAdsClient, customerId: string, resourceName: string, status: GoogleStatusValue) {
  return client.mutate(customerId, "adGroups", [{ update: { resourceName, status }, updateMask: "status" }], { operation: "adgroup.status" });
}

export function setAdGroupAdStatus(client: GoogleAdsClient, customerId: string, resourceName: string, status: GoogleStatusValue) {
  return client.mutate(customerId, "adGroupAds", [{ update: { resourceName, status }, updateMask: "status" }], { operation: "ad.status" });
}

export function setKeywordStatus(client: GoogleAdsClient, customerId: string, resourceName: string, status: GoogleStatusValue) {
  return client.mutate(customerId, "adGroupCriteria", [{ update: { resourceName, status }, updateMask: "status" }], { operation: "keyword.status" });
}

export function setAssetGroupStatus(client: GoogleAdsClient, customerId: string, resourceName: string, status: GoogleStatusValue) {
  return client.mutate(customerId, "assetGroups", [{ update: { resourceName, status }, updateMask: "status" }], { operation: "assetgroup.status" });
}

/** Budgets live on CampaignBudget resources (possibly shared between campaigns). */
export function setCampaignBudgetAmount(client: GoogleAdsClient, customerId: string, budgetResourceName: string, amountMicros: number) {
  return client.mutate(customerId, "campaignBudgets", [{ update: { resourceName: budgetResourceName, amountMicros: String(amountMicros) }, updateMask: "amountMicros" }], {
    operation: "budget.update",
  });
}

export function updateCampaignFields(client: GoogleAdsClient, customerId: string, resourceName: string, fields: Record<string, unknown>, mask: string[]) {
  return client.mutate(customerId, "campaigns", [{ update: { resourceName, ...fields }, updateMask: mask.join(",") }], { operation: "campaign.update" });
}

export function removeCampaign(client: GoogleAdsClient, customerId: string, resourceName: string) {
  return client.mutate(customerId, "campaigns", [{ remove: resourceName }], { operation: "campaign.remove" });
}

export function updateAdGroupFields(client: GoogleAdsClient, customerId: string, resourceName: string, fields: Record<string, unknown>, mask: string[]) {
  return client.mutate(customerId, "adGroups", [{ update: { resourceName, ...fields }, updateMask: mask.join(",") }], { operation: "adgroup.update" });
}

export function createAdGroup(
  client: GoogleAdsClient,
  customerId: string,
  input: { campaignResourceName: string; name: string; status: GoogleStatusValue; type?: string; cpcBidMicros?: number },
) {
  return client.mutate(
    customerId,
    "adGroups",
    [
      {
        create: {
          campaign: input.campaignResourceName,
          name: input.name,
          status: input.status,
          ...(input.type ? { type: input.type } : {}),
          ...(input.cpcBidMicros ? { cpcBidMicros: String(input.cpcBidMicros) } : {}),
        },
      },
    ],
    { operation: "adgroup.create" },
  );
}

// ---------------- ads ----------------
export function rsaPayload(input: Pick<GoogleRsaInput, "headlines" | "descriptions" | "path1" | "path2">) {
  return {
    headlines: input.headlines.map((h) => ({ text: h.text, ...(h.pinnedField ? { pinnedField: h.pinnedField } : {}) })),
    descriptions: input.descriptions.map((d) => ({ text: d.text, ...(d.pinnedField ? { pinnedField: d.pinnedField } : {}) })),
    ...(input.path1 ? { path1: input.path1 } : {}),
    ...(input.path2 ? { path2: input.path2 } : {}),
  };
}

export function createResponsiveSearchAd(client: GoogleAdsClient, customerId: string, adGroupResourceName: string, input: GoogleRsaInput) {
  return client.mutate(
    customerId,
    "adGroupAds",
    [
      {
        create: {
          adGroup: adGroupResourceName,
          status: input.status,
          ad: { finalUrls: input.finalUrls, responsiveSearchAd: rsaPayload(input) },
        },
      },
    ],
    { operation: "rsa.create" },
  );
}

/**
 * Responsive search ads can be updated in place through AdService (the ad goes back to review).
 * Other ad types are immutable – callers must use the replace workflow (create new, pause/remove old).
 */
export function updateResponsiveSearchAd(client: GoogleAdsClient, customerId: string, adId: string, input: GoogleRsaUpdateInput, current: { headlines: { text: string; pinnedField?: string }[]; descriptions: { text: string; pinnedField?: string }[] }) {
  const cid = normalizeCustomerId(customerId);
  const mask: string[] = [];
  const ad: Record<string, unknown> = { resourceName: rn.ad(cid, adId) };
  const rsa: Record<string, unknown> = {};
  if (input.headlines || input.descriptions || input.path1 !== undefined || input.path2 !== undefined) {
    const merged = rsaPayload({
      headlines: (input.headlines ?? current.headlines) as GoogleRsaInput["headlines"],
      descriptions: (input.descriptions ?? current.descriptions) as GoogleRsaInput["descriptions"],
      path1: input.path1,
      path2: input.path2,
    });
    if (input.headlines) {
      rsa.headlines = merged.headlines;
      mask.push("responsiveSearchAd.headlines");
    }
    if (input.descriptions) {
      rsa.descriptions = merged.descriptions;
      mask.push("responsiveSearchAd.descriptions");
    }
    if (input.path1 !== undefined) {
      rsa.path1 = input.path1;
      mask.push("responsiveSearchAd.path1");
    }
    if (input.path2 !== undefined) {
      rsa.path2 = input.path2;
      mask.push("responsiveSearchAd.path2");
    }
    ad.responsiveSearchAd = rsa;
  }
  if (input.finalUrls) {
    ad.finalUrls = input.finalUrls;
    mask.push("finalUrls");
  }
  return client.mutate(customerId, "ads", [{ update: ad, updateMask: mask.join(",") }], { operation: "rsa.update" });
}

export function removeAdGroupAd(client: GoogleAdsClient, customerId: string, resourceName: string) {
  return client.mutate(customerId, "adGroupAds", [{ remove: resourceName }], { operation: "ad.remove" });
}

// ---------------- keywords ----------------
export function createKeywords(
  client: GoogleAdsClient,
  customerId: string,
  adGroupResourceName: string,
  keywords: { text: string; matchType: string }[],
  opts: { negative?: boolean; status?: GoogleStatusValue; cpcBidMicros?: number; validateOnly?: boolean } = {},
) {
  return client.mutate(
    customerId,
    "adGroupCriteria",
    keywords.map((k) => ({
      create: {
        adGroup: adGroupResourceName,
        keyword: { text: k.text, matchType: k.matchType },
        ...(opts.negative ? { negative: true } : { status: opts.status ?? "ENABLED" }),
        ...(!opts.negative && opts.cpcBidMicros ? { cpcBidMicros: String(opts.cpcBidMicros) } : {}),
      },
    })),
    { partialFailure: true, validateOnly: opts.validateOnly, operation: opts.negative ? "negative_keyword.create" : "keyword.create" },
  );
}

export function createCampaignNegativeKeywords(client: GoogleAdsClient, customerId: string, campaignResourceName: string, keywords: { text: string; matchType: string }[]) {
  return client.mutate(
    customerId,
    "campaignCriteria",
    keywords.map((k) => ({ create: { campaign: campaignResourceName, negative: true, keyword: { text: k.text, matchType: k.matchType } } })),
    { partialFailure: true, operation: "campaign_negative_keyword.create" },
  );
}

export function updateKeywordBid(client: GoogleAdsClient, customerId: string, resourceName: string, cpcBidMicros: number | null) {
  return client.mutate(
    customerId,
    "adGroupCriteria",
    [{ update: { resourceName, ...(cpcBidMicros === null ? {} : { cpcBidMicros: String(cpcBidMicros) }) }, updateMask: "cpcBidMicros" }],
    { operation: "keyword.bid" },
  );
}

export function removeAdGroupCriterion(client: GoogleAdsClient, customerId: string, resourceName: string) {
  return client.mutate(customerId, "adGroupCriteria", [{ remove: resourceName }], { operation: "keyword.remove" });
}

export function removeCampaignCriterion(client: GoogleAdsClient, customerId: string, resourceName: string) {
  return client.mutate(customerId, "campaignCriteria", [{ remove: resourceName }], { operation: "campaign_criterion.remove" });
}

// ---------------- campaign creation ----------------
export interface PmaxAssetPayload {
  imageData: { marketing: string[]; square: string[]; logo: string[] }; // base64 image bytes
}

/**
 * Builds the atomic GoogleAdsService.Mutate operations for a new campaign using temporary ids.
 * Campaigns are always created PAUSED unless the caller explicitly asked otherwise.
 */
export function buildCampaignCreateOperations(customerId: string, input: GoogleCampaignCreateInput, pmaxImages?: PmaxAssetPayload): Record<string, unknown>[] {
  const cid = normalizeCustomerId(customerId);
  const budgetRn = rn.budget(cid, "-1");
  const campaignRn = rn.campaign(cid, "-2");
  const ops: Record<string, unknown>[] = [];
  ops.push({
    campaignBudgetOperation: {
      create: {
        resourceName: budgetRn,
        name: `${input.name} budget ${Date.now()}`,
        amountMicros: String(unitsToMicros(input.dailyBudget)),
        deliveryMethod: "STANDARD",
        // Performance Max requires non-shared budgets.
        explicitlyShared: false,
      },
    },
  });
  const bidding = biddingFields(input.bidding).fields;
  const campaign: Record<string, unknown> = {
    resourceName: campaignRn,
    name: input.name,
    status: input.status,
    advertisingChannelType: input.channelType,
    campaignBudget: budgetRn,
    containsEuPoliticalAdvertising: "DOES_NOT_CONTAIN_EU_POLITICAL_ADVERTISING",
    ...bidding,
  };
  if (input.startDate) campaign.startDate = input.startDate;
  if (input.endDate) campaign.endDate = input.endDate;
  if (input.channelType === "SEARCH") {
    campaign.networkSettings = {
      targetGoogleSearch: input.networks.googleSearch,
      targetSearchNetwork: input.networks.searchNetwork,
      targetContentNetwork: input.networks.contentNetwork,
      targetPartnerSearchNetwork: false,
    };
  }
  if (input.channelType === "DISPLAY") {
    campaign.networkSettings = { targetGoogleSearch: false, targetSearchNetwork: false, targetContentNetwork: true, targetPartnerSearchNetwork: false };
  }
  if (input.channelType === "SHOPPING") {
    campaign.shoppingSetting = {
      merchantId: input.merchantId,
      ...(input.feedLabel ? { feedLabel: input.feedLabel } : {}),
      campaignPriority: input.campaignPriority,
      enableLocal: input.enableLocal,
    };
  }
  if (input.channelType === "PERFORMANCE_MAX" && input.merchantId) {
    campaign.shoppingSetting = { merchantId: input.merchantId, ...(input.feedLabel ? { feedLabel: input.feedLabel } : {}) };
  }
  ops.push({ campaignOperation: { create: campaign } });

  for (const loc of input.locationIds) {
    ops.push({ campaignCriterionOperation: { create: { campaign: campaignRn, location: { geoTargetConstant: `geoTargetConstants/${loc}` } } } });
  }
  for (const lang of input.languageIds) {
    ops.push({ campaignCriterionOperation: { create: { campaign: campaignRn, language: { languageConstant: `languageConstants/${lang}` } } } });
  }

  if (input.channelType === "SHOPPING") {
    const adGroupRn = rn.adGroup(cid, "-3");
    ops.push({ adGroupOperation: { create: { resourceName: adGroupRn, campaign: campaignRn, name: `${input.name} – products`, status: "ENABLED", type: "SHOPPING_PRODUCT_ADS" } } });
    ops.push({ adGroupAdOperation: { create: { adGroup: adGroupRn, status: "ENABLED", ad: { shoppingProductAd: {} } } } });
    // Root listing group ("all products") so the ad group can serve.
    ops.push({ adGroupCriterionOperation: { create: { adGroup: adGroupRn, status: "ENABLED", listingGroup: { type: "UNIT" }, cpcBidMicros: "500000" } } });
  }

  if (input.channelType === "PERFORMANCE_MAX") {
    const ag = input.assetGroup;
    let tempId = -100;
    const assetGroupRn = rn.assetGroup(cid, String(tempId--));
    const textAsset = (text: string, fieldType: string) => {
      const assetRn = rn.asset(cid, String(tempId--));
      ops.push({ assetOperation: { create: { resourceName: assetRn, textAsset: { text } } } });
      return { assetRn, fieldType };
    };
    const imageAsset = (b64: string, fieldType: string, i: number) => {
      const assetRn = rn.asset(cid, String(tempId--));
      ops.push({ assetOperation: { create: { resourceName: assetRn, name: `${input.name} ${fieldType} ${i + 1}`, type: "IMAGE", imageAsset: { data: b64 } } } });
      return { assetRn, fieldType };
    };
    const links: { assetRn: string; fieldType: string }[] = [];
    ag.headlines.forEach((h) => links.push(textAsset(h, "HEADLINE")));
    ag.longHeadlines.forEach((h) => links.push(textAsset(h, "LONG_HEADLINE")));
    ag.descriptions.forEach((d) => links.push(textAsset(d, "DESCRIPTION")));
    links.push(textAsset(ag.businessName, "BUSINESS_NAME"));
    pmaxImages?.imageData.marketing.forEach((b, i) => links.push(imageAsset(b, "MARKETING_IMAGE", i)));
    pmaxImages?.imageData.square.forEach((b, i) => links.push(imageAsset(b, "SQUARE_MARKETING_IMAGE", i)));
    pmaxImages?.imageData.logo.forEach((b, i) => links.push(imageAsset(b, "LOGO", i)));
    ag.youtubeVideoIds.forEach((v) => {
      const assetRn = rn.asset(cid, String(tempId--));
      ops.push({ assetOperation: { create: { resourceName: assetRn, youtubeVideoAsset: { youtubeVideoId: v } } } });
      links.push({ assetRn, fieldType: "YOUTUBE_VIDEO" });
    });
    ops.push({ assetGroupOperation: { create: { resourceName: assetGroupRn, campaign: campaignRn, name: ag.name, finalUrls: [ag.finalUrl], status: "ENABLED" } } });
    for (const l of links) ops.push({ assetGroupAssetOperation: { create: { assetGroup: assetGroupRn, asset: l.assetRn, fieldType: l.fieldType } } });
  }
  return ops;
}

export async function createCampaign(client: GoogleAdsClient, customerId: string, input: GoogleCampaignCreateInput, pmaxImages?: PmaxAssetPayload, validateOnly = false) {
  const ops = buildCampaignCreateOperations(customerId, input, pmaxImages);
  const res = await client.mutateAll(customerId, ops, { validateOnly, operation: `campaign.create.${input.channelType.toLowerCase()}` });
  const campaignResult = (res.mutateOperationResponses ?? []).map((r) => (r as Record<string, { resourceName?: string }>).campaignResult?.resourceName).find(Boolean);
  return { response: res, campaignResourceName: campaignResult ?? null };
}

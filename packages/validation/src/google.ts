import { GOOGLE_MATCH_TYPES } from "@adcontrol/provider-types";
import { z } from "zod";

const moneyUnits = z.number().positive().max(100_000_000);
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/);

export const GOOGLE_CREATABLE_CHANNELS = ["SEARCH", "DISPLAY", "SHOPPING", "PERFORMANCE_MAX", "DEMAND_GEN"] as const;

export const googleBiddingSchema = z
  .object({
    strategy: z.enum(["MANUAL_CPC", "MAXIMIZE_CLICKS", "MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE", "TARGET_CPA", "TARGET_ROAS"]),
    targetCpa: moneyUnits.optional(),
    targetRoas: z.number().positive().max(1000).optional(),
    maxCpcBidCeiling: moneyUnits.optional(),
  })
  .superRefine((v, ctx) => {
    if (v.strategy === "TARGET_CPA" && !v.targetCpa) ctx.addIssue({ code: "custom", message: "Target CPA required", path: ["targetCpa"] });
    if (v.strategy === "TARGET_ROAS" && !v.targetRoas) ctx.addIssue({ code: "custom", message: "Target ROAS required", path: ["targetRoas"] });
  });
export type GoogleBiddingInput = z.infer<typeof googleBiddingSchema>;

const base = {
  adAccountId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  dailyBudget: moneyUnits,
  status: z.enum(["PAUSED", "ENABLED"]).default("PAUSED"),
  startDate: isoDate.optional(),
  endDate: isoDate.optional(),
  bidding: googleBiddingSchema,
  /** Geo target constant IDs, e.g. 2356 = India. */
  locationIds: z.array(z.string().regex(/^\d+$/)).default([]),
  /** Language constant IDs, e.g. 1000 = English. */
  languageIds: z.array(z.string().regex(/^\d+$/)).default([]),
};

export const googleSearchCampaignSchema = z.object({
  ...base,
  channelType: z.literal("SEARCH"),
  networks: z
    .object({ googleSearch: z.boolean().default(true), searchNetwork: z.boolean().default(false), contentNetwork: z.boolean().default(false) })
    .default({ googleSearch: true, searchNetwork: false, contentNetwork: false }),
});

export const googleDisplayCampaignSchema = z.object({ ...base, channelType: z.literal("DISPLAY") });

export const googleShoppingCampaignSchema = z.object({
  ...base,
  channelType: z.literal("SHOPPING"),
  merchantId: z.string().regex(/^\d+$/, "Merchant Center ID"),
  feedLabel: z.string().max(64).optional(),
  campaignPriority: z.number().int().min(0).max(2).default(0),
  enableLocal: z.boolean().default(false),
});

export const googlePmaxCampaignSchema = z.object({
  ...base,
  channelType: z.literal("PERFORMANCE_MAX"),
  merchantId: z.string().regex(/^\d+$/).optional(),
  feedLabel: z.string().max(64).optional(),
  assetGroup: z.object({
    name: z.string().min(1).max(255),
    finalUrl: z.url(),
    businessName: z.string().min(1).max(25),
    headlines: z.array(z.string().min(1).max(30)).min(3).max(15),
    longHeadlines: z.array(z.string().min(1).max(90)).min(1).max(5),
    descriptions: z.array(z.string().min(1).max(90)).min(2).max(5),
    marketingImageAssetIds: z.array(z.uuid()).min(1),
    squareMarketingImageAssetIds: z.array(z.uuid()).min(1),
    logoAssetIds: z.array(z.uuid()).min(1),
    youtubeVideoIds: z.array(z.string()).default([]),
  }),
});

export const googleDemandGenCampaignSchema = z.object({ ...base, channelType: z.literal("DEMAND_GEN") });

export const googleCampaignCreateSchema = z
  .discriminatedUnion("channelType", [
    googleSearchCampaignSchema,
    googleDisplayCampaignSchema,
    googleShoppingCampaignSchema,
    googlePmaxCampaignSchema,
    googleDemandGenCampaignSchema,
  ])
  .superRefine((v, ctx) => {
    if (v.startDate && v.endDate && v.startDate > v.endDate) ctx.addIssue({ code: "custom", message: "End date must be after start date", path: ["endDate"] });
    if (v.channelType === "SHOPPING" && v.bidding.strategy !== "MANUAL_CPC" && v.bidding.strategy !== "MAXIMIZE_CLICKS" && v.bidding.strategy !== "TARGET_ROAS")
      ctx.addIssue({ code: "custom", message: "Standard Shopping supports Manual CPC, Maximize clicks or Target ROAS", path: ["bidding", "strategy"] });
    if (v.channelType === "PERFORMANCE_MAX" && (v.bidding.strategy === "MANUAL_CPC" || v.bidding.strategy === "MAXIMIZE_CLICKS"))
      ctx.addIssue({ code: "custom", message: "Performance Max requires Maximize conversions or conversion value", path: ["bidding", "strategy"] });
  });
export type GoogleCampaignCreateInput = z.infer<typeof googleCampaignCreateSchema>;

export const googleCampaignUpdateSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  startDate: isoDate.optional(),
  endDate: isoDate.nullable().optional(),
  bidding: googleBiddingSchema.optional(),
  networks: z.object({ googleSearch: z.boolean(), searchNetwork: z.boolean(), contentNetwork: z.boolean() }).optional(),
});
export type GoogleCampaignUpdateInput = z.infer<typeof googleCampaignUpdateSchema>;

export const googleAdGroupCreateSchema = z.object({
  campaignId: z.uuid(),
  name: z.string().trim().min(1).max(255),
  status: z.enum(["PAUSED", "ENABLED"]).default("PAUSED"),
  type: z.enum(["SEARCH_STANDARD", "DISPLAY_STANDARD", "SHOPPING_PRODUCT_ADS"]).optional(),
  cpcBid: moneyUnits.optional(),
});
export type GoogleAdGroupCreateInput = z.infer<typeof googleAdGroupCreateSchema>;

export const googleAdGroupUpdateSchema = z.object({
  name: z.string().trim().min(1).max(255).optional(),
  cpcBid: moneyUnits.nullable().optional(),
  targetCpa: moneyUnits.nullable().optional(),
});
export type GoogleAdGroupUpdateInput = z.infer<typeof googleAdGroupUpdateSchema>;

const headline = z.object({ text: z.string().trim().min(1).max(30), pinnedField: z.enum(["HEADLINE_1", "HEADLINE_2", "HEADLINE_3"]).optional() });
const description = z.object({ text: z.string().trim().min(1).max(90), pinnedField: z.enum(["DESCRIPTION_1", "DESCRIPTION_2"]).optional() });

export const googleRsaSchema = z.object({
  adGroupId: z.uuid(),
  status: z.enum(["PAUSED", "ENABLED"]).default("PAUSED"),
  headlines: z.array(headline).min(3).max(15),
  descriptions: z.array(description).min(2).max(4),
  finalUrls: z.array(z.url()).min(1).max(1),
  path1: z.string().max(15).optional(),
  path2: z.string().max(15).optional(),
});
export type GoogleRsaInput = z.infer<typeof googleRsaSchema>;

export const googleRsaUpdateSchema = googleRsaSchema.omit({ adGroupId: true, status: true }).partial();
export type GoogleRsaUpdateInput = z.infer<typeof googleRsaUpdateSchema>;

const keywordText = z
  .string()
  .trim()
  .min(1)
  .max(80)
  .refine((t) => t.split(/\s+/).length <= 10, "Keywords can have at most 10 words")
  .refine((t) => !/[!@%,*^=;~`<>?\\|]/.test(t), "Keyword contains characters Google Ads does not allow");

export const googleKeywordsCreateSchema = z.object({
  adGroupId: z.uuid(),
  keywords: z
    .array(z.object({ text: keywordText, matchType: z.enum(GOOGLE_MATCH_TYPES) }))
    .min(1)
    .max(500),
  cpcBid: moneyUnits.optional(),
  /** New keywords start PAUSED unless the user explicitly enables them. */
  status: z.enum(["PAUSED", "ENABLED"]).default("PAUSED"),
});
export type GoogleKeywordsCreateInput = z.infer<typeof googleKeywordsCreateSchema>;

export const googleNegativeKeywordsSchema = z
  .object({
    level: z.enum(["campaign", "ad_group"]),
    campaignId: z.uuid().optional(),
    adGroupId: z.uuid().optional(),
    keywords: z
      .array(z.object({ text: keywordText, matchType: z.enum(GOOGLE_MATCH_TYPES) }))
      .min(1)
      .max(500),
  })
  .refine((v) => (v.level === "campaign" ? Boolean(v.campaignId) : Boolean(v.adGroupId)), { message: "Target campaign/ad group required", path: ["level"] });
export type GoogleNegativeKeywordsInput = z.infer<typeof googleNegativeKeywordsSchema>;

export const googleKeywordUpdateSchema = z.object({
  status: z.enum(["active", "paused"]).optional(),
  cpcBid: moneyUnits.nullable().optional(),
});
export type GoogleKeywordUpdateInput = z.infer<typeof googleKeywordUpdateSchema>;

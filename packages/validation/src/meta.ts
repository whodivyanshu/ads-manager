import { META_BID_STRATEGIES, META_BILLING_EVENTS, META_CTA_TYPES, META_OBJECTIVES, META_OPTIMIZATION_GOALS } from "@adcontrol/provider-types";
import { z } from "zod";

const moneyUnits = z.number().positive().max(100_000_000);
const optionalDateTime = z.iso.datetime({ offset: true }).optional().nullable();

export const metaCampaignCreateSchema = z
  .object({
    adAccountId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    objective: z.enum(META_OBJECTIVES),
    /** New campaigns always start PAUSED unless explicitly activated later. */
    status: z.enum(["PAUSED", "ACTIVE"]).default("PAUSED"),
    specialAdCategories: z.array(z.enum(["NONE", "EMPLOYMENT", "HOUSING", "FINANCIAL_PRODUCTS_SERVICES", "ISSUES_ELECTIONS_POLITICS"])).default([]),
    /** campaign = Advantage campaign budget (CBO); adset = budgets on ad sets. */
    budgetMode: z.enum(["campaign", "adset"]).default("adset"),
    dailyBudget: moneyUnits.optional(),
    lifetimeBudget: moneyUnits.optional(),
    bidStrategy: z.enum(META_BID_STRATEGIES).optional(),
    startTime: optionalDateTime,
    stopTime: optionalDateTime,
  })
  .superRefine((v, ctx) => {
    if (v.budgetMode === "campaign") {
      if (!v.dailyBudget && !v.lifetimeBudget) ctx.addIssue({ code: "custom", message: "Campaign budget mode requires a daily or lifetime budget", path: ["dailyBudget"] });
      if (v.dailyBudget && v.lifetimeBudget) ctx.addIssue({ code: "custom", message: "Use either a daily or a lifetime budget", path: ["lifetimeBudget"] });
      if (v.lifetimeBudget && !v.stopTime) ctx.addIssue({ code: "custom", message: "Lifetime budgets require an end time", path: ["stopTime"] });
    } else if (v.dailyBudget || v.lifetimeBudget) {
      ctx.addIssue({ code: "custom", message: "Budgets are set on ad sets in ad set budget mode", path: ["budgetMode"] });
    }
  });
export type MetaCampaignCreateInput = z.infer<typeof metaCampaignCreateSchema>;

export const metaCampaignUpdateSchema = z.object({
  name: z.string().trim().min(1).max(400).optional(),
  bidStrategy: z.enum(META_BID_STRATEGIES).optional(),
  stopTime: optionalDateTime,
  specialAdCategories: z.array(z.string()).optional(),
});
export type MetaCampaignUpdateInput = z.infer<typeof metaCampaignUpdateSchema>;

/** Editable subset of the Meta targeting spec. Unknown keys of the existing spec are preserved on update. */
export const metaTargetingSchema = z.object({
  countries: z.array(z.string().regex(/^[A-Z]{2}$/)).min(1).max(250),
  ageMin: z.number().int().min(13).max(65).default(18),
  ageMax: z.number().int().min(13).max(65).default(65),
  genders: z.array(z.union([z.literal(1), z.literal(2)])).default([]),
  advantageAudience: z.boolean().default(true),
  /** empty = Advantage+ placements (automatic) */
  publisherPlatforms: z.array(z.enum(["facebook", "instagram", "audience_network", "messenger", "threads"])).default([]),
  facebookPositions: z.array(z.string()).default([]),
  instagramPositions: z.array(z.string()).default([]),
  devicePlatforms: z.array(z.enum(["mobile", "desktop"])).default([]),
  customAudienceIds: z.array(z.string()).default([]),
  excludedCustomAudienceIds: z.array(z.string()).default([]),
});
export type MetaTargetingInput = z.infer<typeof metaTargetingSchema>;

export const metaAdSetCreateSchema = z
  .object({
    campaignId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    status: z.enum(["PAUSED", "ACTIVE"]).default("PAUSED"),
    dailyBudget: moneyUnits.optional(),
    lifetimeBudget: moneyUnits.optional(),
    billingEvent: z.enum(META_BILLING_EVENTS).default("IMPRESSIONS"),
    optimizationGoal: z.enum(META_OPTIMIZATION_GOALS),
    bidStrategy: z.enum(META_BID_STRATEGIES).optional(),
    bidAmount: moneyUnits.optional(),
    targeting: metaTargetingSchema,
    promotedObject: z
      .object({
        pixelId: z.string().regex(/^\d+$/).optional(),
        customEventType: z.string().optional(),
        pageId: z.string().regex(/^\d+$/).optional(),
      })
      .optional(),
    startTime: optionalDateTime,
    endTime: optionalDateTime,
  })
  .superRefine((v, ctx) => {
    if (v.targeting.ageMin > v.targeting.ageMax) ctx.addIssue({ code: "custom", message: "Minimum age must be ≤ maximum age", path: ["targeting", "ageMin"] });
    if (v.dailyBudget && v.lifetimeBudget) ctx.addIssue({ code: "custom", message: "Use either a daily or a lifetime budget", path: ["lifetimeBudget"] });
    if (v.lifetimeBudget && !v.endTime) ctx.addIssue({ code: "custom", message: "Lifetime budgets require an end time", path: ["endTime"] });
    if ((v.bidStrategy === "LOWEST_COST_WITH_BID_CAP" || v.bidStrategy === "COST_CAP") && !v.bidAmount)
      ctx.addIssue({ code: "custom", message: "Bid cap / cost cap strategies require a bid amount", path: ["bidAmount"] });
  });
export type MetaAdSetCreateInput = z.infer<typeof metaAdSetCreateSchema>;

export const metaAdSetUpdateSchema = z.object({
  name: z.string().trim().min(1).max(400).optional(),
  optimizationGoal: z.enum(META_OPTIMIZATION_GOALS).optional(),
  bidStrategy: z.enum(META_BID_STRATEGIES).optional(),
  bidAmount: moneyUnits.optional().nullable(),
  targeting: metaTargetingSchema.optional(),
  endTime: optionalDateTime,
});
export type MetaAdSetUpdateInput = z.infer<typeof metaAdSetUpdateSchema>;

const carouselCard = z.object({
  mediaAssetId: z.uuid(),
  headline: z.string().max(255).optional(),
  description: z.string().max(255).optional(),
  link: z.url(),
});

export const metaCreativeSpecSchema = z
  .object({
    format: z.enum(["image", "video", "carousel", "existing_post"]),
    name: z.string().trim().min(1).max(400),
    pageId: z.string().regex(/^\d+$/, "Facebook Page ID"),
    instagramUserId: z.string().regex(/^\d+$/).optional(),
    primaryText: z.string().max(2200).optional(),
    headline: z.string().max(255).optional(),
    description: z.string().max(255).optional(),
    callToAction: z.enum(META_CTA_TYPES).default("SHOP_NOW"),
    link: z.url().optional(),
    mediaAssetId: z.uuid().optional(),
    thumbnailMediaAssetId: z.uuid().optional(),
    cards: z.array(carouselCard).min(2).max(10).optional(),
    objectStoryId: z.string().regex(/^\d+_\d+$/).optional(),
    urlTags: z.string().max(1000).optional(),
  })
  .superRefine((v, ctx) => {
    if (v.format === "image" || v.format === "video") {
      if (!v.mediaAssetId) ctx.addIssue({ code: "custom", message: "Select an image or video from the creative library", path: ["mediaAssetId"] });
      if (!v.link) ctx.addIssue({ code: "custom", message: "Destination URL is required", path: ["link"] });
    }
    if (v.format === "carousel" && (!v.cards || v.cards.length < 2)) ctx.addIssue({ code: "custom", message: "Carousels need 2–10 cards", path: ["cards"] });
    if (v.format === "existing_post" && !v.objectStoryId) ctx.addIssue({ code: "custom", message: "Existing post ID ({page_id}_{post_id}) required", path: ["objectStoryId"] });
  });
export type MetaCreativeSpecInput = z.infer<typeof metaCreativeSpecSchema>;

export const metaAdCreateSchema = z
  .object({
    adSetId: z.uuid(),
    name: z.string().trim().min(1).max(400),
    status: z.enum(["PAUSED", "ACTIVE"]).default("PAUSED"),
    creativeId: z.uuid().optional(),
    creative: metaCreativeSpecSchema.optional(),
    urlTags: z.string().max(1000).optional(),
  })
  .refine((v) => Boolean(v.creativeId) !== Boolean(v.creative), { message: "Choose an existing creative or define a new one", path: ["creativeId"] });
export type MetaAdCreateInput = z.infer<typeof metaAdCreateSchema>;

export const metaAdUpdateSchema = z.object({
  name: z.string().trim().min(1).max(400).optional(),
  creativeId: z.uuid().optional(),
});
export type MetaAdUpdateInput = z.infer<typeof metaAdUpdateSchema>;

import { DATE_PRESETS, PLATFORMS, isIsoDate } from "@adcontrol/shared";
import { z } from "zod";

export const uuidSchema = z.uuid();
export const platformSchema = z.enum(PLATFORMS);
export const isoDateSchema = z.string().refine(isIsoDate, "Expected a date in YYYY-MM-DD format");
export const currencySchema = z
  .string()
  .regex(/^[A-Z]{3}$/, "Expected an ISO-4217 currency code")
  .transform((v) => v.toUpperCase());

/** Comma separated list in query strings → string[] */
export const csvList = <T extends z.ZodTypeAny>(item: T) =>
  z.preprocess((v) => {
    if (v === undefined || v === null || v === "") return undefined;
    if (Array.isArray(v)) return v.flatMap((x) => String(x).split(",")).filter(Boolean);
    return String(v).split(",").filter(Boolean);
  }, z.array(item).optional());

export const paginationQuery = z.object({
  page: z.coerce.number().int().min(1).default(1),
  pageSize: z.coerce.number().int().min(1).max(500).default(50),
});

export const sortQuery = z.object({
  sortBy: z.string().max(64).optional(),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
});

export const datePresetSchema = z.enum(DATE_PRESETS);

export const dateRangeQuery = z
  .object({
    preset: datePresetSchema.default("last_30d"),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
  })
  .refine((v) => v.preset !== "custom" || (v.from && v.to && v.from <= v.to), {
    message: "Custom ranges need from ≤ to",
    path: ["from"],
  });

/** Global analytics filters shared by dashboard, analytics, campaign tables and the AI tools. */
export const analyticsFiltersSchema = z
  .object({
    preset: datePresetSchema.default("last_30d"),
    from: isoDateSchema.optional(),
    to: isoDateSchema.optional(),
    brandIds: csvList(z.string()),
    platforms: csvList(platformSchema),
    accountIds: csvList(z.uuid()),
    campaignIds: csvList(z.string()),
    objective: z.string().max(64).optional(),
    reportingCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
    compare: z.coerce.boolean().optional(),
  })
  .refine((v) => v.preset !== "custom" || (v.from && v.to && v.from <= v.to), {
    message: "Custom ranges need from ≤ to",
    path: ["from"],
  });
export type AnalyticsFilters = z.infer<typeof analyticsFiltersSchema>;

export const setStatusSchema = z.object({
  status: z.enum(["active", "paused"]),
  reason: z.string().max(500).optional(),
});
export type SetStatusInput = z.infer<typeof setStatusSchema>;

export const changeBudgetSchema = z.object({
  /** Amount in account currency units (e.g. 1500.00 INR). */
  amount: z.number().positive().max(1_000_000_000),
  budgetType: z.enum(["daily", "lifetime"]).default("daily"),
  /** Must be true to apply a change that exceeds the confirmation threshold. */
  confirm: z.boolean().default(false),
  reason: z.string().max(500).optional(),
});
export type ChangeBudgetInput = z.infer<typeof changeBudgetSchema>;

export const bulkStatusSchema = z.object({
  level: z.enum(["campaign", "ad_set", "ad_group", "ad", "keyword"]),
  ids: z.array(z.uuid()).min(1).max(200),
  status: z.enum(["active", "paused"]),
});

export const bulkBudgetSchema = z.object({
  level: z.enum(["campaign", "ad_set"]),
  ids: z.array(z.uuid()).min(1).max(100),
  mode: z.enum(["set", "increase_percent", "decrease_percent"]),
  value: z.number().positive(),
  confirm: z.boolean().default(false),
});

import { PLATFORMS, DATE_PRESETS } from "@adcontrol/shared";
import { z } from "zod";

export const REPORT_DIMENSIONS = ["date", "week", "month", "platform", "brand", "account", "campaign", "ad_set_or_group", "ad"] as const;
export const REPORT_METRICS = [
  "spend",
  "impressions",
  "clicks",
  "conversions",
  "conversionValue",
  "ctr",
  "cpc",
  "cpm",
  "cpa",
  "roas",
  "conversionRate",
] as const;

export const reportConfigSchema = z.object({
  dimensions: z.array(z.enum(REPORT_DIMENSIONS)).min(1).max(3),
  metrics: z.array(z.enum(REPORT_METRICS)).min(1).max(11),
  preset: z.enum(DATE_PRESETS).default("last_30d"),
  from: z.string().optional(),
  to: z.string().optional(),
  platforms: z.array(z.enum(PLATFORMS)).default([]),
  brandIds: z.array(z.uuid()).default([]),
  accountIds: z.array(z.uuid()).default([]),
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  sortBy: z.string().optional(),
  sortDir: z.enum(["asc", "desc"]).default("desc"),
  limit: z.number().int().min(1).max(5000).default(500),
});
export type ReportConfig = z.infer<typeof reportConfigSchema>;

export const savedReportSchema = z.object({
  name: z.string().trim().min(1).max(200),
  description: z.string().max(2000).optional().nullable(),
  schedule: z.enum(["daily", "weekly", "monthly"]).nullable().optional(),
  config: reportConfigSchema,
});
export type SavedReportInput = z.infer<typeof savedReportSchema>;

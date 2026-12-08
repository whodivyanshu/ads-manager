import { PLATFORMS } from "@adcontrol/shared";
import { z } from "zod";

export const AUTOMATION_METRICS = [
  { key: "spend", label: "Spend", unit: "currency" },
  { key: "impressions", label: "Impressions", unit: "number" },
  { key: "clicks", label: "Clicks", unit: "number" },
  { key: "conversions", label: "Conversions / purchases", unit: "number" },
  { key: "conversion_value", label: "Conversion value", unit: "currency" },
  { key: "ctr", label: "CTR (%)", unit: "percent" },
  { key: "cpc", label: "CPC", unit: "currency" },
  { key: "cpm", label: "CPM", unit: "currency" },
  { key: "cpa", label: "CPA", unit: "currency" },
  { key: "roas", label: "ROAS", unit: "ratio" },
  { key: "conversion_rate", label: "Conversion rate (%)", unit: "percent" },
  { key: "frequency", label: "Frequency (Meta)", unit: "number" },
  { key: "search_impression_share", label: "Search impression share (%) (Google)", unit: "percent" },
  { key: "ctr_change_pct", label: "CTR change vs previous period (%)", unit: "percent" },
  { key: "cpa_change_pct", label: "CPA change vs previous period (%)", unit: "percent" },
  { key: "roas_change_pct", label: "ROAS change vs previous period (%)", unit: "percent" },
  { key: "cpc_change_pct", label: "CPC change vs previous period (%)", unit: "percent" },
  { key: "is_disapproved", label: "Is disapproved (1 = yes)", unit: "flag" },
  { key: "is_not_delivering", label: "Enabled but not delivering (1 = yes)", unit: "flag" },
] as const;
export type AutomationMetricKey = (typeof AUTOMATION_METRICS)[number]["key"];
const metricKeys = AUTOMATION_METRICS.map((m) => m.key) as [AutomationMetricKey, ...AutomationMetricKey[]];

export const AUTOMATION_OPERATORS = ["gt", "gte", "lt", "lte", "eq", "neq"] as const;
export type AutomationOperator = (typeof AUTOMATION_OPERATORS)[number];
export const OPERATOR_LABELS: Record<AutomationOperator, string> = { gt: ">", gte: "≥", lt: "<", lte: "≤", eq: "=", neq: "≠" };

export const AUTOMATION_ACTIONS = ["pause", "enable", "notify", "increase_budget", "decrease_budget"] as const;

export const automationConditionSchema = z.object({
  metric: z.enum(metricKeys),
  operator: z.enum(AUTOMATION_OPERATORS),
  value: z.number().finite(),
});
export type AutomationConditionInput = z.infer<typeof automationConditionSchema>;

export const automationActionSchema = z
  .object({
    type: z.enum(AUTOMATION_ACTIONS),
    percent: z.number().min(1).max(100).optional(),
    maxBudget: z.number().positive().optional(),
    minBudget: z.number().positive().optional(),
  })
  .superRefine((v, ctx) => {
    if (v.type === "increase_budget" || v.type === "decrease_budget") {
      if (!v.percent) ctx.addIssue({ code: "custom", message: "Budget actions need a percentage", path: ["percent"] });
    }
    // Never allow an unbounded budget increase.
    if (v.type === "increase_budget" && !v.maxBudget) ctx.addIssue({ code: "custom", message: "Budget increases require a maximum budget ceiling", path: ["maxBudget"] });
  });

export const automationRuleSchema = z
  .object({
    name: z.string().trim().min(1).max(200),
    description: z.string().max(2000).optional().nullable(),
    enabled: z.boolean().default(false),
    mode: z.enum(["suggest", "auto"]).default("suggest"),
    platform: z.enum(PLATFORMS).nullable().default(null),
    brandId: z.uuid().nullable().optional(),
    adAccountIds: z.array(z.uuid()).default([]),
    level: z.enum(["campaign", "ad_set", "ad_group", "ad", "keyword"]),
    nameContains: z.string().max(200).optional().nullable(),
    conditionLogic: z.enum(["and", "or"]).default("and"),
    conditions: z.array(automationConditionSchema).min(1).max(10),
    action: automationActionSchema,
    lookbackPreset: z.enum(["today", "yesterday", "last_7d", "last_14d", "last_30d"]).default("last_7d"),
    evaluationIntervalMinutes: z.number().int().min(15).max(10080).default(60),
    minSpend: z.number().min(0).nullable().optional(),
    minImpressions: z.number().int().min(0).nullable().optional(),
    minClicks: z.number().int().min(0).nullable().optional(),
    cooldownMinutes: z.number().int().min(15).max(43200).default(1440),
    maxActionsPerRun: z.number().int().min(1).max(100).default(10),
  })
  .superRefine((v, ctx) => {
    if (v.level === "ad_set" && v.platform === "google") ctx.addIssue({ code: "custom", message: "Google uses ad groups, not ad sets", path: ["level"] });
    if (v.level === "ad_group" && v.platform === "meta") ctx.addIssue({ code: "custom", message: "Meta uses ad sets, not ad groups", path: ["level"] });
    if (v.level === "keyword" && v.platform !== "google") ctx.addIssue({ code: "custom", message: "Keyword rules are Google-only; select Google as the platform", path: ["platform"] });
    if ((v.action.type === "increase_budget" || v.action.type === "decrease_budget") && !["campaign", "ad_set"].includes(v.level))
      ctx.addIssue({ code: "custom", message: "Budget actions are available for campaigns and ad sets", path: ["action", "type"] });
  });
export type AutomationRuleInput = z.infer<typeof automationRuleSchema>;

export const proposalDecisionSchema = z.object({
  decision: z.enum(["approve", "reject"]),
  note: z.string().max(1000).optional(),
  confirm: z.boolean().default(false),
});

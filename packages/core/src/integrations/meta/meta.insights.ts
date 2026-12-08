import type { MetaActionStat, MetaAsyncReportRun, MetaInsightRow } from "@adcontrol/provider-types";
import { ProviderError } from "../../errors";
import type { MetaGraphClient } from "./meta.client";
import { normalizeActId } from "./meta.resources";

export type MetaInsightsLevel = "account" | "campaign" | "adset" | "ad";

export const META_INSIGHT_FIELDS = [
  "account_id",
  "account_currency",
  "campaign_id",
  "campaign_name",
  "adset_id",
  "adset_name",
  "ad_id",
  "ad_name",
  "spend",
  "impressions",
  "reach",
  "frequency",
  "clicks",
  "inline_link_clicks",
  "ctr",
  "cpc",
  "cpm",
  "actions",
  "action_values",
  "cost_per_action_type",
  "purchase_roas",
  "attribution_setting",
] as const;

/** Breakdown sets AdControl stores (each fetched separately at campaign level). */
export const META_BREAKDOWN_SETS: Record<string, string[]> = {
  age_gender: ["age", "gender"],
  placement: ["publisher_platform", "platform_position"],
  country: ["country"],
  region: ["region"],
  device: ["device_platform"],
  impression_device: ["impression_device"],
};

export interface MetaInsightsRequest {
  level: MetaInsightsLevel;
  since: string;
  until: string;
  breakdowns?: string[];
  timeIncrement?: 1 | "all_days";
  /** Force the asynchronous report job API (recommended for large accounts / long ranges). */
  async?: boolean;
  actionAttributionWindows?: string[];
}

/** Purchase action types in priority order — only ONE is counted to avoid double counting omni/pixel/app variants. */
export const PURCHASE_ACTION_PRIORITY = ["omni_purchase", "purchase", "offsite_conversion.fb_pixel_purchase", "onsite_web_purchase", "app_custom_event.fb_mobile_purchase"];
const ADD_TO_CART_PRIORITY = ["omni_add_to_cart", "add_to_cart", "offsite_conversion.fb_pixel_add_to_cart"];
const CHECKOUT_PRIORITY = ["omni_initiated_checkout", "initiate_checkout", "offsite_conversion.fb_pixel_initiate_checkout"];
const LPV_PRIORITY = ["landing_page_view", "omni_landing_page_view"];

export function pickAction(actions: MetaActionStat[] | undefined, priority: string[]): { type: string; value: number } | null {
  if (!actions?.length) return null;
  for (const type of priority) {
    const found = actions.find((a) => a.action_type === type);
    if (found) return { type, value: Number(found.value) || 0 };
  }
  return null;
}

export interface ParsedMetaInsight {
  date: string;
  campaignId?: string;
  adSetId?: string;
  adId?: string;
  accountCurrency?: string;
  breakdowns: Record<string, string>;
  spend: number;
  impressions: number;
  clicks: number;
  reach: number | null;
  frequency: number | null;
  linkClicks: number | null;
  landingPageViews: number | null;
  addsToCart: number | null;
  initiateCheckouts: number | null;
  purchases: number;
  purchaseValue: number;
  purchaseActionType: string | null;
  attributionSetting: string;
  actions: { actionType: string; count: number; value: number | null }[];
  platformMetrics: Record<string, unknown>;
}

const BREAKDOWN_KEYS = ["age", "gender", "country", "region", "publisher_platform", "platform_position", "impression_device", "device_platform"] as const;

export function parseMetaInsightRow(row: MetaInsightRow): ParsedMetaInsight {
  const purchase = pickAction(row.actions, PURCHASE_ACTION_PRIORITY);
  const purchaseValue = purchase ? pickAction(row.action_values, [purchase.type]) : null;
  const breakdowns: Record<string, string> = {};
  for (const k of BREAKDOWN_KEYS) if (row[k] !== undefined) breakdowns[k] = String(row[k]);
  const valuesByType = new Map((row.action_values ?? []).map((a) => [a.action_type, Number(a.value) || 0]));
  return {
    date: row.date_start,
    campaignId: row.campaign_id,
    adSetId: row.adset_id,
    adId: row.ad_id,
    accountCurrency: row.account_currency,
    breakdowns,
    spend: Number(row.spend ?? 0) || 0,
    impressions: Number(row.impressions ?? 0) || 0,
    clicks: Number(row.clicks ?? 0) || 0,
    reach: row.reach !== undefined ? Number(row.reach) : null,
    frequency: row.frequency !== undefined ? Number(row.frequency) : null,
    linkClicks: row.inline_link_clicks !== undefined ? Number(row.inline_link_clicks) : null,
    landingPageViews: pickAction(row.actions, LPV_PRIORITY)?.value ?? null,
    addsToCart: pickAction(row.actions, ADD_TO_CART_PRIORITY)?.value ?? null,
    initiateCheckouts: pickAction(row.actions, CHECKOUT_PRIORITY)?.value ?? null,
    purchases: purchase?.value ?? 0,
    purchaseValue: purchaseValue?.value ?? 0,
    purchaseActionType: purchase?.type ?? null,
    attributionSetting: row.attribution_setting ?? "account_default",
    actions: (row.actions ?? []).map((a) => ({ actionType: a.action_type, count: Number(a.value) || 0, value: valuesByType.get(a.action_type) ?? null })),
    platformMetrics: {
      ctr: row.ctr !== undefined ? Number(row.ctr) : undefined,
      cpc: row.cpc !== undefined ? Number(row.cpc) : undefined,
      cpm: row.cpm !== undefined ? Number(row.cpm) : undefined,
      purchase_roas: row.purchase_roas,
      cost_per_action_type: row.cost_per_action_type,
    },
  };
}

export function breakdownKey(breakdowns: Record<string, string>): string {
  return Object.keys(breakdowns)
    .sort()
    .map((k) => `${k}=${breakdowns[k]}`)
    .join("|");
}

function buildParams(req: MetaInsightsRequest): Record<string, unknown> {
  const params: Record<string, unknown> = {
    level: req.level,
    fields: META_INSIGHT_FIELDS.join(","),
    time_range: { since: req.since, until: req.until },
    time_increment: req.timeIncrement ?? 1,
    // Use the ad account's unified attribution setting and report it per row.
    use_unified_attribution_setting: true,
    limit: 500,
  };
  if (req.breakdowns?.length) params.breakdowns = req.breakdowns.join(",");
  if (req.actionAttributionWindows?.length) params.action_attribution_windows = req.actionAttributionWindows;
  return params;
}

/** Synchronous insights read (paginated). */
export function fetchMetaInsightsSync(client: MetaGraphClient, actId: string, req: MetaInsightsRequest) {
  return client.getAll<MetaInsightRow>(`${normalizeActId(actId)}/insights`, buildParams(req), { operation: `insights.${req.level}` });
}

/** Asynchronous insights report: create job → poll → read paginated results. */
export async function fetchMetaInsightsAsync(
  client: MetaGraphClient,
  actId: string,
  req: MetaInsightsRequest,
  opts: { pollIntervalMs?: number; timeoutMs?: number; sleep?: (ms: number) => Promise<void>; onProgress?: (pct: number, runId: string) => void } = {},
): Promise<MetaInsightRow[]> {
  const sleep = opts.sleep ?? ((ms: number) => new Promise((r) => setTimeout(r, ms)));
  const { report_run_id: runId } = await client.post<{ report_run_id: string }>(`${normalizeActId(actId)}/insights`, buildParams(req), `insights.async.${req.level}`);
  const deadline = Date.now() + (opts.timeoutMs ?? 15 * 60_000);
  let interval = opts.pollIntervalMs ?? 2_000;
  for (;;) {
    const run = await client.get<MetaAsyncReportRun>(runId, {}, "insights.async.poll");
    opts.onProgress?.(run.async_percent_completion ?? 0, runId);
    if (run.async_status === "Job Completed" && run.async_percent_completion >= 100) break;
    if (run.async_status === "Job Failed" || run.async_status === "Job Skipped") {
      throw new ProviderError({ platform: "meta", kind: "transient", message: `Meta async insights report ${run.async_status}`, details: { runId } });
    }
    if (Date.now() > deadline) throw new ProviderError({ platform: "meta", kind: "transient", message: "Meta async insights report timed out", details: { runId } });
    await sleep(interval);
    interval = Math.min(interval * 1.5, 15_000);
  }
  return client.getAll<MetaInsightRow>(`${runId}/insights`, { limit: 500 }, { operation: "insights.async.read" });
}

/** Chooses async for long ranges / deep levels. */
export function fetchMetaInsights(client: MetaGraphClient, actId: string, req: MetaInsightsRequest) {
  const days = Math.round((Date.parse(req.until) - Date.parse(req.since)) / 86_400_000) + 1;
  const useAsync = req.async ?? (days > 14 && (req.level === "ad" || req.level === "adset" || Boolean(req.breakdowns?.length)));
  return useAsync ? fetchMetaInsightsAsync(client, actId, req) : fetchMetaInsightsSync(client, actId, req);
}

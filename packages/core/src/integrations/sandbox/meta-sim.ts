/**
 * Sandbox simulator for the Meta Graph / Marketing API (only used when META_PROVIDER_MODE=sandbox).
 * Implements the subset of endpoints AdControl calls, with Graph-style errors, paging and usage headers.
 */
import { createHash, randomBytes } from "node:crypto";
import { addDays, eachDay } from "@adcontrol/shared";
import type { FetchLike } from "../../http/request-log";
import { jitter, splitFloat, splitInt } from "./random";
import {
  applyStatusChange,
  isActiveOn,
  loadWorld,
  metaAdDay,
  metaMinorFactor,
  nextId,
  sandboxMediaUrl,
  saveWorld,
  sumMetaDays,
  type MetaDay,
  type SandboxWorld,
  type SMetaAd,
  type SMetaAdSet,
  type SMetaCampaign,
  type SMetaCreative,
} from "./world";
import { todayInTimezone } from "@adcontrol/shared";

export interface SandboxOptions {
  dir: string;
  appUrl: string;
}

type Params = Record<string, string>;

class GraphError extends Error {
  constructor(
    public status: number,
    public code: number,
    message: string,
    public subcode?: number,
    public userMsg?: string,
  ) {
    super(message);
  }
}

const json = (status: number, body: unknown, extraHeaders: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), {
    status,
    headers: {
      "content-type": "application/json",
      "x-fb-trace-id": randomBytes(6).toString("base64url"),
      "x-app-usage": JSON.stringify({ call_count: 3, total_cputime: 2, total_time: 2 }),
      ...extraHeaders,
    },
  });

function parseFields(fields: string | undefined): string[] | null {
  if (!fields) return null;
  const out: string[] = [];
  let depth = 0;
  let cur = "";
  for (const ch of fields) {
    if (ch === "{") depth++;
    if (ch === "}") depth--;
    if (ch === "," && depth === 0) {
      out.push(cur.trim());
      cur = "";
    } else cur += ch;
  }
  if (cur.trim()) out.push(cur.trim());
  return out.map((f) => f.replace(/\{.*$/, ""));
}

function pick(obj: Record<string, unknown>, fields: string[] | null): Record<string, unknown> {
  if (!fields) return obj;
  const out: Record<string, unknown> = { id: obj.id };
  for (const f of fields) if (obj[f] !== undefined && obj[f] !== null) out[f] = obj[f];
  return out;
}

function parseJsonParam<T>(v: string | undefined, fallback: T): T {
  if (v === undefined || v === "") return fallback;
  try {
    return JSON.parse(v) as T;
  } catch {
    return v as unknown as T;
  }
}

const ACTIVE_STATUSES = ["ACTIVE"];

export function metaCampaignEffective(c: SMetaCampaign): string {
  return c.status;
}
export function metaAdSetEffective(w: SandboxWorld, s: SMetaAdSet): string {
  if (s.status !== "ACTIVE") return s.status;
  const c = w.meta.campaigns.find((x) => x.id === s.campaignId);
  if (c && !ACTIVE_STATUSES.includes(c.status)) return "CAMPAIGN_PAUSED";
  return "ACTIVE";
}
export function metaAdEffective(w: SandboxWorld, a: SMetaAd): string {
  if (a.status !== "ACTIVE") return a.status;
  const c = w.meta.campaigns.find((x) => x.id === a.campaignId);
  if (c && c.status !== "ACTIVE") return "CAMPAIGN_PAUSED";
  const s = w.meta.adsets.find((x) => x.id === a.adsetId);
  if (s && s.status !== "ACTIVE") return "ADSET_PAUSED";
  if (a.review === "DISAPPROVED") return "DISAPPROVED";
  if (a.review === "PENDING_REVIEW") return "PENDING_REVIEW";
  return "ACTIVE";
}

function accountOf(w: SandboxWorld, accountId: string) {
  const a = w.meta.accounts.find((x) => x.id === accountId);
  if (!a) throw new GraphError(400, 100, `Unsupported get request. Object with ID '${accountId}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, 33);
  return a;
}

function todaySpendMinor(w: SandboxWorld, ads: SMetaAd[], tz: string, currency: string) {
  const today = todayInTimezone(tz);
  const spend = ads.reduce((s, a) => s + (metaAdDay(w, a, today)?.spend ?? 0), 0);
  return Math.round(spend * metaMinorFactor(currency));
}

function serializeCampaign(w: SandboxWorld, c: SMetaCampaign) {
  const acc = accountOf(w, c.accountId);
  const ads = w.meta.ads.filter((a) => a.campaignId === c.id);
  return {
    id: c.id,
    account_id: acc.account_id,
    name: c.name,
    objective: c.objective,
    status: c.status,
    configured_status: c.status,
    effective_status: metaCampaignEffective(c),
    buying_type: c.buying_type,
    bid_strategy: c.bid_strategy ?? undefined,
    daily_budget: c.daily_budget !== null ? String(c.daily_budget) : undefined,
    lifetime_budget: c.lifetime_budget !== null ? String(c.lifetime_budget) : undefined,
    budget_remaining: c.daily_budget ? String(Math.max(0, c.daily_budget - todaySpendMinor(w, ads, acc.timezone_name, acc.currency))) : undefined,
    special_ad_categories: c.special_ad_categories,
    start_time: c.start_time,
    stop_time: c.stop_time ?? undefined,
    created_time: c.created_time,
    updated_time: c.updated_time,
    is_adset_budget_sharing_enabled: false,
    issues_info: ads.some((a) => a.review === "DISAPPROVED") ? [{ level: "AD", error_code: 1487, error_summary: "Ad disapproved", error_message: "One or more ads were rejected for policy reasons.", error_type: "SOFT_ERROR" }] : undefined,
  };
}

function serializeAdSet(w: SandboxWorld, s: SMetaAdSet) {
  const acc = accountOf(w, s.accountId);
  const ads = w.meta.ads.filter((a) => a.adsetId === s.id);
  const created = Date.parse(s.created_time.replace(/\+0000$/, "Z"));
  const learning = Date.now() - created < 7 * 86_400_000 ? "LEARNING" : "SUCCESS";
  return {
    id: s.id,
    name: s.name,
    campaign_id: s.campaignId,
    status: s.status,
    effective_status: metaAdSetEffective(w, s),
    daily_budget: s.daily_budget !== null ? String(s.daily_budget) : undefined,
    lifetime_budget: s.lifetime_budget !== null ? String(s.lifetime_budget) : undefined,
    budget_remaining: s.daily_budget ? String(Math.max(0, s.daily_budget - todaySpendMinor(w, ads, acc.timezone_name, acc.currency))) : undefined,
    bid_strategy: s.bid_strategy ?? undefined,
    bid_amount: s.bid_amount ?? undefined,
    billing_event: s.billing_event,
    optimization_goal: s.optimization_goal,
    destination_type: s.destination_type ?? undefined,
    targeting: s.targeting,
    promoted_object: s.promoted_object ?? undefined,
    start_time: s.start_time,
    end_time: s.end_time ?? undefined,
    created_time: s.created_time,
    updated_time: s.updated_time,
    learning_stage_info: { status: learning },
  };
}

function serializeAd(w: SandboxWorld, a: SMetaAd) {
  return {
    id: a.id,
    name: a.name,
    adset_id: a.adsetId,
    campaign_id: a.campaignId,
    status: a.status,
    effective_status: metaAdEffective(w, a),
    creative: { id: a.creativeId },
    tracking_specs: [{ "action.type": ["offsite_conversion"], fb_pixel: [`${a.accountId.slice(4)}77`] }],
    ad_review_feedback: a.review === "DISAPPROVED" ? { global: { "Personal Attributes": "Ads can't imply knowledge of personal attributes. Revise the ad text and resubmit." } } : undefined,
    created_time: a.created_time,
    updated_time: a.updated_time,
    preview_shareable_link: `https://fb.me/sandbox-preview-${a.id}`,
  };
}

function serializeCreative(w: SandboxWorld, c: SMetaCreative, appUrl: string) {
  return {
    id: c.id,
    name: c.name,
    title: c.title,
    body: c.body,
    status: "ACTIVE",
    object_type: c.format === "video" ? "VIDEO" : "SHARE",
    object_story_spec: c.object_story_spec,
    effective_object_story_id: `${(c.object_story_spec.page_id as string) ?? "0"}_${c.id}`,
    image_hash: c.image_hash ?? undefined,
    image_url: c.format !== "video" ? sandboxMediaUrl(appUrl, `creative-${c.id}`) : undefined,
    video_id: c.video_id ?? undefined,
    thumbnail_url: sandboxMediaUrl(appUrl, `creative-${c.id}`),
    call_to_action_type: c.call_to_action_type,
    link_url: c.link_url,
    url_tags: c.url_tags ?? undefined,
  };
}

function paginate(items: Record<string, unknown>[], params: Params, url: URL) {
  const limit = Math.min(Number(params.limit ?? 25) || 25, 500);
  const offset = params.after ? Number(Buffer.from(params.after, "base64url").toString()) || 0 : 0;
  const page = items.slice(offset, offset + limit);
  const body: Record<string, unknown> = { data: page };
  if (offset + limit < items.length) {
    const next = new URL(url.toString());
    for (const [k, v] of Object.entries(params)) next.searchParams.set(k, v);
    next.searchParams.set("after", Buffer.from(String(offset + limit)).toString("base64url"));
    body.paging = { cursors: { after: Buffer.from(String(offset + limit)).toString("base64url") }, next: next.toString() };
  }
  return body;
}

function filterByEffective<T extends { effective_status?: string }>(items: T[], params: Params): T[] {
  const filter = parseJsonParam<string[] | null>(params.effective_status, null);
  if (!filter || !Array.isArray(filter)) return items.filter((i) => i.effective_status !== "DELETED");
  return items.filter((i) => filter.includes(i.effective_status ?? ""));
}

// ---------------------------------------------------------------- insights
const BREAKDOWN_VALUES: Record<string, (country: string) => [string, number][]> = {
  age: () => [["18-24", 0.22], ["25-34", 0.38], ["35-44", 0.22], ["45-54", 0.11], ["55-64", 0.05], ["65+", 0.02]],
  gender: () => [["female", 0.52], ["male", 0.45], ["unknown", 0.03]],
  country: (c) => (c === "US" ? [["US", 0.94], ["CA", 0.04], ["GB", 0.02]] : [["IN", 0.96], ["AE", 0.02], ["US", 0.02]]),
  region: (c) =>
    c === "US"
      ? [["California", 0.18], ["New York", 0.14], ["Texas", 0.12], ["Florida", 0.09], ["Illinois", 0.06], ["Washington", 0.05], ["Other", 0.36]]
      : [["Maharashtra", 0.22], ["Karnataka", 0.16], ["Delhi", 0.15], ["Uttar Pradesh", 0.12], ["Tamil Nadu", 0.1], ["Telangana", 0.09], ["Gujarat", 0.08], ["West Bengal", 0.08]],
  device_platform: () => [["mobile", 0.93], ["desktop", 0.07]],
  impression_device: (c) => (c === "US" ? [["iphone", 0.56], ["android_smartphone", 0.3], ["desktop", 0.1], ["ipad", 0.04]] : [["android_smartphone", 0.64], ["iphone", 0.26], ["desktop", 0.07], ["ipad", 0.03]]),
};
const PLACEMENTS: [string, string, number][] = [
  ["facebook", "feed", 0.3],
  ["facebook", "facebook_reels", 0.07],
  ["instagram", "feed", 0.22],
  ["instagram", "instagram_stories", 0.16],
  ["instagram", "instagram_reels", 0.17],
  ["audience_network", "an_classic", 0.05],
  ["messenger", "messenger_inbox", 0.03],
];

function breakdownBuckets(breakdowns: string[], country: string): { values: Record<string, string>; w: number }[] {
  let buckets: { values: Record<string, string>; w: number }[] = [{ values: {}, w: 1 }];
  const dims = [...breakdowns];
  if (dims.includes("publisher_platform") || dims.includes("platform_position")) {
    buckets = PLACEMENTS.map(([pp, pos, w]) => ({ values: (dims.includes("platform_position") ? { publisher_platform: pp, platform_position: pos } : { publisher_platform: pp }) as Record<string, string>, w }));
    if (!dims.includes("platform_position")) {
      const merged = new Map<string, number>();
      for (const b of buckets) merged.set(b.values.publisher_platform!, (merged.get(b.values.publisher_platform!) ?? 0) + b.w);
      buckets = [...merged].map(([pp, w]) => ({ values: { publisher_platform: pp }, w }));
    }
  }
  for (const d of dims) {
    if (d === "publisher_platform" || d === "platform_position") continue;
    const vals = BREAKDOWN_VALUES[d]?.(country);
    if (!vals) throw new GraphError(400, 100, `(#100) ${d} is not a valid breakdown field`);
    buckets = buckets.flatMap((b) => vals.map(([v, w]) => ({ values: { ...b.values, [d]: v }, w: b.w * w })));
  }
  return buckets;
}

function splitDay(m: MetaDay, buckets: { values: Record<string, string>; w: number }[], entityKey: string): MetaDay[] {
  const wFor = (metric: string) => buckets.map((b) => b.w * jitter(`${entityKey}|${JSON.stringify(b.values)}|${metric}`, 0.3));
  const spendW = wFor("spend");
  const effW = wFor("eff").map((e, i) => e * spendW[i]!);
  const spend = splitFloat(m.spend, spendW);
  const imp = splitInt(m.impressions, spendW);
  const reach = splitInt(m.reach, spendW);
  const clicks = splitInt(m.clicks, effW);
  const lc = splitInt(m.linkClicks, effW);
  const lpv = splitInt(m.lpv, effW);
  const atc = splitInt(m.atc, effW);
  const ic = splitInt(m.ic, effW);
  const purchases = splitInt(m.purchases, effW);
  const value = purchases.map(() => 0);
  const valueParts = splitFloat(m.value, purchases.map((p) => p));
  valueParts.forEach((v, i) => (value[i] = v));
  const vv = splitInt(m.videoViews, spendW);
  const leads = splitInt(m.leads, effW);
  const eng = splitInt(m.engagements, spendW);
  return buckets.map((_, i) => ({
    spend: spend[i]!,
    impressions: imp[i]!,
    reach: reach[i]!,
    clicks: clicks[i]!,
    linkClicks: lc[i]!,
    lpv: lpv[i]!,
    atc: atc[i]!,
    ic: ic[i]!,
    purchases: purchases[i]!,
    value: value[i]!,
    videoViews: vv[i]!,
    leads: leads[i]!,
    engagements: eng[i]!,
  }));
}

function insightRow(m: MetaDay, base: Record<string, unknown>, windows: string[]) {
  const s = (n: number) => String(Math.round(n * 1e6) / 1e6);
  const act = (type: string, v: number) => {
    const out: Record<string, string> = { action_type: type, value: s(v) };
    if (windows.length) {
      const click = Math.round(v * 0.86 * 100) / 100;
      for (const win of windows) out[win] = s(win.includes("view") ? Math.round((v - click) * 100) / 100 : click);
    }
    return out;
  };
  const actions = [
    act("link_click", m.linkClicks),
    act("landing_page_view", m.lpv),
    act("omni_landing_page_view", m.lpv),
    act("add_to_cart", m.atc),
    act("omni_add_to_cart", m.atc),
    act("offsite_conversion.fb_pixel_add_to_cart", m.atc),
    act("initiate_checkout", m.ic),
    act("omni_initiated_checkout", m.ic),
    act("offsite_conversion.fb_pixel_initiate_checkout", m.ic),
    act("purchase", m.purchases),
    act("omni_purchase", m.purchases),
    act("offsite_conversion.fb_pixel_purchase", m.purchases),
    act("post_engagement", m.engagements),
    act("page_engagement", m.engagements),
  ];
  if (m.videoViews) actions.push(act("video_view", m.videoViews));
  if (m.leads) actions.push(act("lead", m.leads), act("onsite_conversion.lead_grouped", m.leads));
  const values = [act("purchase", m.value), act("omni_purchase", m.value), act("offsite_conversion.fb_pixel_purchase", m.value)];
  const row: Record<string, unknown> = {
    ...base,
    spend: m.spend.toFixed(2),
    impressions: String(m.impressions),
    reach: String(m.reach),
    frequency: m.reach ? (m.impressions / m.reach).toFixed(6) : "0",
    clicks: String(m.clicks),
    inline_link_clicks: String(m.linkClicks),
    ctr: m.impressions ? ((m.clicks / m.impressions) * 100).toFixed(6) : "0",
    cpc: m.clicks ? (m.spend / m.clicks).toFixed(6) : undefined,
    cpm: m.impressions ? ((m.spend / m.impressions) * 1000).toFixed(6) : "0",
    actions: actions.filter((a) => Number(a.value) > 0),
    action_values: m.value > 0 ? values : undefined,
    cost_per_action_type: m.purchases ? [{ action_type: "omni_purchase", value: (m.spend / m.purchases).toFixed(6) }] : undefined,
    purchase_roas: m.spend && m.value ? [{ action_type: "omni_purchase", value: (m.value / m.spend).toFixed(6) }] : undefined,
    attribution_setting: "7d_click_1d_view",
  };
  return row;
}

function computeInsights(w: SandboxWorld, accountId: string, params: Params) {
  const acc = accountOf(w, accountId);
  const level = (params.level ?? "account") as "account" | "campaign" | "adset" | "ad";
  const range = parseJsonParam<{ since: string; until: string } | null>(params.time_range, null);
  const today = todayInTimezone(acc.timezone_name);
  const since = range?.since ?? addDays(today, -6);
  const until = range?.until ?? today;
  if (since > until) throw new GraphError(400, 100, "(#100) time_range: since must be before until");
  const allDays = params.time_increment === "all_days";
  const breakdowns = (params.breakdowns ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  const windows = parseJsonParam<string[]>(params.action_attribution_windows, []);
  const country = acc.currency === "USD" ? "US" : "IN";
  const buckets = breakdowns.length ? breakdownBuckets(breakdowns, country) : [{ values: {}, w: 1 }];
  const ads = w.meta.ads.filter((a) => a.accountId === accountId && a.status !== "DELETED");
  const days = eachDay({ from: since, to: until });
  const groups = new Map<string, { base: Record<string, unknown>; days: Map<string, MetaDay[]> }>();
  for (const ad of ads) {
    const c = w.meta.campaigns.find((x) => x.id === ad.campaignId)!;
    const s = w.meta.adsets.find((x) => x.id === ad.adsetId)!;
    const key = level === "account" ? acc.id : level === "campaign" ? c.id : level === "adset" ? s.id : ad.id;
    let g = groups.get(key);
    if (!g) {
      const base: Record<string, unknown> = { account_id: acc.account_id, account_currency: acc.currency };
      if (level !== "account") Object.assign(base, { campaign_id: c.id, campaign_name: c.name });
      if (level === "adset" || level === "ad") Object.assign(base, { adset_id: s.id, adset_name: s.name });
      if (level === "ad") Object.assign(base, { ad_id: ad.id, ad_name: ad.name });
      g = { base, days: new Map() };
      groups.set(key, g);
    }
    for (const day of days) {
      const m = metaAdDay(w, ad, day);
      if (!m) continue;
      const list = g.days.get(day) ?? [];
      list.push(m);
      g.days.set(day, list);
    }
  }
  const rows: Record<string, unknown>[] = [];
  for (const [key, g] of groups) {
    const perDay: [string, string, MetaDay][] = [];
    if (allDays) {
      const all = [...g.days.values()].flat();
      if (all.length) perDay.push([since, until, sumMetaDays(all)]);
    } else {
      for (const day of days) {
        const list = g.days.get(day);
        if (list?.length) perDay.push([day, day, list.length === 1 ? list[0]! : sumMetaDays(list)]);
      }
    }
    for (const [start, stop, m] of perDay) {
      if (m.impressions <= 0) continue;
      const parts = breakdowns.length ? splitDay(m, buckets, `${key}|${start}`) : [m];
      parts.forEach((p, i) => {
        if (p.impressions <= 0 && p.spend <= 0) return;
        rows.push({ ...insightRow(p, g.base, windows), ...buckets[i]!.values, date_start: start, date_stop: stop });
      });
    }
  }
  return rows;
}

// ---------------------------------------------------------------- validation helpers
const OBJECTIVES = ["OUTCOME_SALES", "OUTCOME_LEADS", "OUTCOME_TRAFFIC", "OUTCOME_AWARENESS", "OUTCOME_ENGAGEMENT", "OUTCOME_APP_PROMOTION"];

function minBudgetMinor(currency: string) {
  return currency === "USD" || currency === "EUR" || currency === "GBP" ? 100 : currency === "INR" ? 10_000 : 100;
}

function checkBudget(value: string | undefined, currency: string, label: string): number | null {
  if (value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isInteger(n) || n <= 0) throw new GraphError(400, 100, `(#100) Invalid parameter: ${label} must be a positive integer in the account currency's minor unit`, 1885272, `${label} must be a whole number in minor units`);
  if (n < minBudgetMinor(currency)) throw new GraphError(400, 100, `(#100) Invalid parameter`, 1885272, `Your budget is too low. The minimum budget for this ad set is ${minBudgetMinor(currency) / metaMinorFactor(currency)} ${currency}.`);
  return n;
}

function nowIso() {
  return new Date().toISOString().replace(/\.\d{3}Z$/, "+0000");
}

// ---------------------------------------------------------------- main handler
export function createMetaSandboxFetch(opts: SandboxOptions): FetchLike {
  return async (input, init) => {
    try {
      const url = new URL(typeof input === "string" ? input : input.toString());
      if (url.hostname !== "graph.facebook.com") throw new GraphError(400, 1, `Sandbox: unexpected host ${url.hostname}`);
      const method = (init?.method ?? "GET").toUpperCase();
      const params: Params = Object.fromEntries(url.searchParams);
      let form: FormData | null = null;
      if (init?.body) {
        if (typeof init.body === "string") Object.assign(params, Object.fromEntries(new URLSearchParams(init.body)));
        else if (init.body instanceof FormData) {
          form = init.body;
          for (const [k, v] of form.entries()) if (typeof v === "string") params[k] = v;
        }
      }
      const path = url.pathname.replace(/^\/v\d+\.\d+\//, "").replace(/^\//, "");
      const segments = path.split("/").filter(Boolean);
      const w = loadWorld(opts.dir, opts.appUrl);

      // --- OAuth & app-token endpoints (no user token) ---
      if (path === "oauth/access_token") {
        if (params.grant_type === "fb_exchange_token") {
          if (!params.fb_exchange_token?.startsWith("sbx_")) throw new GraphError(400, 190, "Invalid OAuth access token.");
          return json(200, { access_token: `sbx_meta_${randomBytes(18).toString("hex")}`, token_type: "bearer", expires_in: 60 * 86_400 });
        }
        const code = params.code ?? "";
        if (!w.meta.codes[code]) throw new GraphError(400, 100, "Invalid verification code format.", 36007);
        delete w.meta.codes[code];
        saveWorld(opts.dir, w);
        return json(200, { access_token: `sbx_meta_${randomBytes(18).toString("hex")}`, token_type: "bearer", expires_in: 5_183_944 });
      }
      if (path === "debug_token") {
        const t = params.input_token ?? "";
        const valid = t.startsWith("sbx_");
        const system = t.startsWith("sbx_sys");
        return json(200, {
          data: {
            app_id: "sandbox",
            application: "AdControl Sandbox",
            type: system ? "SYSTEM_USER" : "USER",
            is_valid: valid,
            expires_at: system ? 0 : Math.floor(Date.now() / 1000) + 58 * 86_400,
            data_access_expires_at: Math.floor(Date.now() / 1000) + 89 * 86_400,
            scopes: ["ads_read", "ads_management", "business_management", "pages_show_list", "pages_read_engagement"],
            user_id: w.meta.user.id,
            ...(valid ? {} : { error: { code: 190, message: "Invalid OAuth access token" } }),
          },
        });
      }

      const token = params.access_token ?? "";
      if (!token.startsWith("sbx_")) throw new GraphError(400, 190, "Invalid OAuth access token - Cannot parse access token", 0);

      const fields = parseFields(params.fields);
      const [first, second, third] = segments;

      // --- multiple-ID read: GET /?ids=a,b&fields=… returns { a: {...}, b: {...} } ---
      if (!first && method === "GET" && params.ids) {
        const out: Record<string, unknown> = {};
        for (const oid of params.ids.split(",").map((x) => x.trim()).filter(Boolean)) {
          const c = w.meta.campaigns.find((x) => x.id === oid);
          const s2 = w.meta.adsets.find((x) => x.id === oid);
          const a2 = w.meta.ads.find((x) => x.id === oid);
          const cr = w.meta.creatives.find((x) => x.id === oid);
          const obj = c ? serializeCampaign(w, c) : s2 ? serializeAdSet(w, s2) : a2 ? serializeAd(w, a2) : cr ? serializeCreative(w, cr, opts.appUrl) : null;
          if (!obj) throw new GraphError(400, 100, `Unsupported get request. Object with ID '${oid}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, 33);
          out[oid] = pick(obj, fields);
        }
        return json(200, out);
      }

      // --- me/* ---
      if (first === "me") {
        if (!second) return json(200, pick({ id: w.meta.user.id, name: token.startsWith("sbx_sys") ? "AdControl System User (sandbox)" : w.meta.user.name }, fields));
        if (second === "permissions") {
          const granted = ["ads_read", "ads_management", "business_management", "pages_show_list", "pages_read_engagement", "public_profile"];
          return json(200, { data: [...granted.map((p) => ({ permission: p, status: "granted" })), { permission: "instagram_basic", status: "declined" }] });
        }
        if (second === "businesses") return json(200, paginate(w.meta.businesses.map((b) => pick(b, fields)), params, url));
        if (second === "adaccounts") {
          const items = w.meta.accounts.map((a) => {
            const biz = w.meta.businesses.find((b) => b.id === a.businessId);
            return pick(
              {
                id: a.id,
                account_id: a.account_id,
                name: a.name,
                currency: a.currency,
                timezone_name: a.timezone_name,
                timezone_offset_hours_utc: a.timezone_offset_hours_utc,
                account_status: a.account_status,
                disable_reason: 0,
                amount_spent: String(Math.round(w.meta.ads.filter((x) => x.accountId === a.id).length * 1_234_567)),
                spend_cap: "0",
                business: biz ? { id: biz.id, name: biz.name } : undefined,
              },
              fields,
            );
          });
          return json(200, paginate(items, params, url));
        }
        if (second === "accounts") {
          return json(200, paginate(w.meta.pages.map((p) => ({ id: p.id, name: p.name, instagram_business_account: p.instagram })), params, url));
        }
        throw new GraphError(400, 100, `Sandbox: unsupported edge me/${second}`);
      }

      // --- ad account edges ---
      if (first?.startsWith("act_")) {
        const acc = accountOf(w, first);
        if (!second) {
          if (method !== "GET") throw new GraphError(400, 100, "Sandbox: ad account updates are not supported");
          const biz = w.meta.businesses.find((b) => b.id === acc.businessId);
          return json(200, pick({ id: acc.id, account_id: acc.account_id, name: acc.name, currency: acc.currency, timezone_name: acc.timezone_name, timezone_offset_hours_utc: acc.timezone_offset_hours_utc, account_status: acc.account_status, disable_reason: 0, business: biz ? { id: biz.id, name: biz.name } : undefined }, fields));
        }
        const accountUsage = { "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 4, reset_time_duration: 0 }) };
        if (method === "GET") {
          if (second === "campaigns") return json(200, paginate(filterByEffective(w.meta.campaigns.filter((c) => c.accountId === acc.id).map((c) => serializeCampaign(w, c)), params).map((c) => pick(c, fields)), params, url), accountUsage);
          if (second === "adsets") return json(200, paginate(filterByEffective(w.meta.adsets.filter((s) => s.accountId === acc.id).map((s) => serializeAdSet(w, s)), params).map((s) => pick(s, fields)), params, url), accountUsage);
          if (second === "ads") return json(200, paginate(filterByEffective(w.meta.ads.filter((a) => a.accountId === acc.id).map((a) => serializeAd(w, a)), params).map((a) => pick(a, fields)), params, url), accountUsage);
          if (second === "adcreatives") return json(200, paginate(w.meta.creatives.filter((c) => c.accountId === acc.id).map((c) => pick(serializeCreative(w, c, opts.appUrl), fields)), params, url), accountUsage);
          if (second === "customaudiences") {
            return json(
              200,
              paginate(
                w.meta.audiences
                  .filter((a) => a.accountId === acc.id)
                  .map((a) => pick({ id: a.id, name: a.name, subtype: a.subtype, description: a.description, approximate_count_lower_bound: a.lower, approximate_count_upper_bound: a.upper, delivery_status: { code: 200, description: "This audience is ready for use." }, operation_status: { code: 200, description: "Normal" }, retention_days: a.retention_days ?? undefined, time_updated: Math.floor(Date.now() / 1000) - 3600 }, fields)),
                params,
                url,
              ),
            );
          }
          if (second === "adspixels") return json(200, { data: [{ id: `${acc.account_id}77`, name: `${acc.name} Pixel`, last_fired_time: nowIso() }] });
          if (second === "insights") return json(200, paginate(computeInsights(w, acc.id, params), params, url), accountUsage);
          throw new GraphError(400, 100, `Sandbox: unsupported edge ${second}`);
        }
        if (method === "POST") {
          if (second === "insights") {
            const runId = nextId(w, "6100000000");
            const stored = { ...params };
            delete stored.access_token;
            delete stored.appsecret_proof;
            w.meta.reportRuns[runId] = { accountId: acc.id, params: stored, createdAt: Date.now() };
            saveWorld(opts.dir, w);
            return json(200, { report_run_id: runId });
          }
          if (second === "campaigns") return json(200, createCampaign(w, opts, acc.id, params));
          if (second === "adsets") return json(200, createAdSet(w, opts, acc.id, params));
          if (second === "adcreatives") return json(200, createCreative(w, opts, acc.id, params));
          if (second === "ads") return json(200, createAd(w, opts, acc.id, params));
          if (second === "adimages") {
            const bytes = params.bytes ? Buffer.from(params.bytes, "base64") : Buffer.alloc(0);
            if (!bytes.length) throw new GraphError(400, 100, "(#100) Image data is empty", 1487242, "The image file is empty or could not be read.");
            const hash = createHash("md5").update(bytes).digest("hex");
            w.meta.images[hash] = { hash, name: params.name ?? "image", accountId: acc.id };
            saveWorld(opts.dir, w);
            return json(200, { images: { [params.name ?? "image"]: { hash, url: sandboxMediaUrl(opts.appUrl, `img-${hash}`) } } });
          }
          if (second === "advideos") {
            if (params.upload_phase === "start") {
              const id = nextId(w, "1202500000");
              w.meta.videos[id] = { id, title: "uploading", accountId: acc.id };
              saveWorld(opts.dir, w);
              const size = Number(params.file_size ?? 0);
              return json(200, { upload_session_id: `sess_${id}`, video_id: id, start_offset: "0", end_offset: String(Math.min(size, 10 * 1024 * 1024)) });
            }
            if (params.upload_phase === "transfer") {
              const startOffset = Number(params.start_offset ?? 0);
              const chunk = form?.get("video_file_chunk");
              const len = chunk instanceof Blob ? chunk.size : 0;
              const next = startOffset + len;
              return json(200, { start_offset: String(next), end_offset: String(next) });
            }
            if (params.upload_phase === "finish") return json(200, { success: true });
            const id = nextId(w, "1202500000");
            w.meta.videos[id] = { id, title: params.title ?? "video", accountId: acc.id };
            saveWorld(opts.dir, w);
            return json(200, { id });
          }
        }
        throw new GraphError(400, 100, `Sandbox: unsupported ${method} ${path}`);
      }

      // --- object by id ---
      const id = first!;
      const campaign = w.meta.campaigns.find((c) => c.id === id);
      const adset = w.meta.adsets.find((s) => s.id === id);
      const ad = w.meta.ads.find((a) => a.id === id);
      const creative = w.meta.creatives.find((c) => c.id === id);
      const run = w.meta.reportRuns[id];
      const notFound = () => new GraphError(400, 100, `Unsupported get request. Object with ID '${id}' does not exist, cannot be loaded due to missing permissions, or does not support this operation.`, 33);

      if (run) {
        if (second === "insights") return json(200, paginate(computeInsights(w, run.accountId, { ...run.params, ...(params.after ? { after: params.after } : {}), ...(params.limit ? { limit: params.limit } : {}) }), params, url));
        const pct = Math.min(100, Math.round(((Date.now() - run.createdAt) / 1500) * 100));
        return json(200, { id, async_status: pct >= 100 ? "Job Completed" : "Job Running", async_percent_completion: pct, date_start: "", date_stop: "" });
      }

      if (second === "copies" && method === "POST") {
        const res = copyObject(w, opts, id, params);
        return json(200, res);
      }
      if (second === "previews" && creative) {
        return json(200, { data: [{ body: previewHtml(creative, opts.appUrl, w, params.ad_format ?? "MOBILE_FEED_STANDARD") }] });
      }
      if (third) throw new GraphError(400, 100, `Sandbox: unsupported path ${path}`);
      if (second) throw new GraphError(400, 100, `Sandbox: unsupported edge ${second}`);

      if (method === "GET") {
        if (campaign) return json(200, pick(serializeCampaign(w, campaign), fields));
        if (adset) return json(200, pick(serializeAdSet(w, adset), fields));
        if (ad) return json(200, pick(serializeAd(w, ad), fields));
        if (creative) return json(200, pick(serializeCreative(w, creative, opts.appUrl), fields));
        const biz = w.meta.businesses.find((b) => b.id === id);
        if (biz) return json(200, pick(biz, fields));
        const video = w.meta.videos[id];
        if (video) return json(200, { id, title: video.title, status: { video_status: "ready" } });
        throw notFound();
      }
      if (method === "DELETE") {
        const target = campaign ?? adset ?? ad;
        if (!target) throw notFound();
        const acc = accountOf(w, target.accountId);
        applyStatusChange(target, "DELETED", acc.timezone_name);
        saveWorld(opts.dir, w);
        return json(200, { success: true });
      }
      if (method === "POST") {
        if (campaign) updateCampaign(w, campaign, params);
        else if (adset) updateAdSet(w, adset, params);
        else if (ad) updateAd(w, ad, params);
        else throw notFound();
        saveWorld(opts.dir, w);
        return json(200, { success: true });
      }
      throw new GraphError(400, 100, `Sandbox: unsupported method ${method}`);
    } catch (e) {
      if (e instanceof GraphError) {
        return json(e.status, {
          error: {
            message: e.message,
            type: e.code === 190 ? "OAuthException" : "GraphMethodException",
            code: e.code,
            error_subcode: e.subcode,
            error_user_title: e.userMsg ? "Invalid parameter" : undefined,
            error_user_msg: e.userMsg,
            fbtrace_id: randomBytes(6).toString("base64url"),
          },
        });
      }
      return json(500, { error: { message: e instanceof Error ? e.message : "Sandbox error", type: "OAuthException", code: 2, is_transient: true } });
    }
  };
}

// ---------------------------------------------------------------- mutations
function statusParam(v: string | undefined, def: string) {
  const s = (v ?? def).toUpperCase();
  if (!["ACTIVE", "PAUSED", "ARCHIVED", "DELETED"].includes(s)) throw new GraphError(400, 100, `(#100) Param status must be one of {ACTIVE, PAUSED, DELETED, ARCHIVED}`);
  return s;
}

function createCampaign(w: SandboxWorld, opts: SandboxOptions, accountId: string, p: Params) {
  const acc = accountOf(w, accountId);
  if (!p.name?.trim()) throw new GraphError(400, 100, "(#100) The parameter name is required");
  if (!OBJECTIVES.includes(p.objective ?? "")) throw new GraphError(400, 100, "(#100) Param objective must be one of the ODAX objectives", 1885183, "Choose a valid campaign objective.");
  if (p.special_ad_categories === undefined) throw new GraphError(400, 100, "(#100) The parameter special_ad_categories is required");
  const daily = checkBudget(p.daily_budget, acc.currency, "daily_budget");
  const lifetime = checkBudget(p.lifetime_budget, acc.currency, "lifetime_budget");
  if (daily && lifetime) throw new GraphError(400, 100, "(#100) Only one of daily_budget or lifetime_budget can be set");
  const today = todayInTimezone(acc.timezone_name);
  const status = statusParam(p.status, "PAUSED");
  const id = nextId(w, "1202100000");
  w.meta.campaigns.push({
    id,
    accountId,
    name: p.name.trim(),
    objective: p.objective!,
    status,
    buying_type: p.buying_type ?? "AUCTION",
    bid_strategy: daily || lifetime ? p.bid_strategy ?? "LOWEST_COST_WITHOUT_CAP" : null,
    daily_budget: daily,
    lifetime_budget: lifetime,
    special_ad_categories: parseJsonParam<string[]>(p.special_ad_categories, []),
    start_time: p.start_time ?? nowIso(),
    stop_time: p.stop_time ?? null,
    created_time: nowIso(),
    updated_time: nowIso(),
    createdDate: today,
    inactive: status === "ACTIVE" ? [] : [{ from: today, to: null }],
    perf: { q: 0.9 + Math.random() * 0.3, w: 1 },
  });
  saveWorld(opts.dir, w);
  return { id };
}

function createAdSet(w: SandboxWorld, opts: SandboxOptions, accountId: string, p: Params) {
  const acc = accountOf(w, accountId);
  const campaign = w.meta.campaigns.find((c) => c.id === p.campaign_id && c.accountId === accountId);
  if (!campaign) throw new GraphError(400, 100, "(#100) Param campaign_id must be a valid campaign in this ad account");
  if (!p.name?.trim()) throw new GraphError(400, 100, "(#100) The parameter name is required");
  if (!p.billing_event) throw new GraphError(400, 100, "(#100) The parameter billing_event is required");
  if (!p.optimization_goal) throw new GraphError(400, 100, "(#100) The parameter optimization_goal is required");
  const targeting = parseJsonParam<Record<string, unknown> | null>(p.targeting, null);
  if (!targeting || !targeting.geo_locations) throw new GraphError(400, 100, "(#100) Targeting spec must include geo_locations", 1487079, "Your audience needs at least one location.");
  const daily = checkBudget(p.daily_budget, acc.currency, "daily_budget");
  const lifetime = checkBudget(p.lifetime_budget, acc.currency, "lifetime_budget");
  const cbo = Boolean(campaign.daily_budget || campaign.lifetime_budget);
  if (cbo && (daily || lifetime)) throw new GraphError(400, 100, "(#100) Invalid parameter", 1885621, "This campaign uses campaign budget, so ad sets can't have their own budget.");
  if (!cbo && !daily && !lifetime) throw new GraphError(400, 100, "(#100) Invalid parameter", 1885621, "Set a daily or lifetime budget for this ad set (the campaign has no campaign budget).");
  if (lifetime && !p.end_time) throw new GraphError(400, 100, "(#100) end_time is required for lifetime budget", 1885272, "Ad sets with a lifetime budget need an end date.");
  if (campaign.objective === "OUTCOME_SALES" && p.optimization_goal === "OFFSITE_CONVERSIONS" && !p.promoted_object) {
    throw new GraphError(400, 100, "(#100) promoted_object is required", 1885024, "Choose a pixel and conversion event for this ad set.");
  }
  const today = todayInTimezone(acc.timezone_name);
  const status = statusParam(p.status, "PAUSED");
  const id = nextId(w, "1202200000");
  w.meta.adsets.push({
    id,
    accountId,
    campaignId: campaign.id,
    name: p.name.trim(),
    status,
    daily_budget: daily,
    lifetime_budget: lifetime,
    bid_strategy: p.bid_strategy ?? (cbo ? null : "LOWEST_COST_WITHOUT_CAP"),
    bid_amount: p.bid_amount ? Number(p.bid_amount) : null,
    billing_event: p.billing_event,
    optimization_goal: p.optimization_goal,
    destination_type: p.destination_type ?? null,
    targeting,
    promoted_object: parseJsonParam<Record<string, unknown> | null>(p.promoted_object, null),
    start_time: p.start_time ?? nowIso(),
    end_time: p.end_time ?? null,
    created_time: nowIso(),
    updated_time: nowIso(),
    createdDate: today,
    inactive: status === "ACTIVE" ? [] : [{ from: today, to: null }],
    perf: { q: 0.85 + Math.random() * 0.3, w: 1 },
  });
  saveWorld(opts.dir, w);
  return { id };
}

function createCreative(w: SandboxWorld, opts: SandboxOptions, accountId: string, p: Params) {
  accountOf(w, accountId);
  const spec = parseJsonParam<Record<string, unknown> | null>(p.object_story_spec, null);
  if (!spec && !p.object_story_id) throw new GraphError(400, 100, "(#100) object_story_spec or object_story_id is required");
  if (spec && !w.meta.pages.some((pg) => pg.id === spec.page_id)) throw new GraphError(400, 100, "(#100) Invalid page_id", 1487390, "Choose a Facebook Page you have access to.");
  const link = (spec?.link_data as Record<string, unknown> | undefined) ?? undefined;
  const video = (spec?.video_data as Record<string, unknown> | undefined) ?? undefined;
  const format: SMetaCreative["format"] = video ? "video" : Array.isArray(link?.child_attachments) ? "carousel" : "image";
  if (link?.image_hash && !w.meta.images[String(link.image_hash)]) throw new GraphError(400, 100, "(#100) Invalid image hash", 1487242, "The image hash was not found in this ad account. Upload the image first.");
  const id = nextId(w, "1202400000");
  w.meta.creatives.push({
    id,
    accountId,
    name: p.name ?? `Creative ${id}`,
    format,
    title: String(link?.name ?? video?.title ?? ""),
    body: String(link?.message ?? video?.message ?? ""),
    link_url: String(link?.link ?? (video?.call_to_action as { value?: { link?: string } } | undefined)?.value?.link ?? ""),
    call_to_action_type: String(((link?.call_to_action ?? video?.call_to_action) as { type?: string } | undefined)?.type ?? "LEARN_MORE"),
    image_hash: link?.image_hash ? String(link.image_hash) : null,
    video_id: video?.video_id ? String(video.video_id) : null,
    object_story_spec: spec ?? { object_story_id: p.object_story_id },
    url_tags: p.url_tags ?? null,
    created_time: nowIso(),
  });
  saveWorld(opts.dir, w);
  return { id };
}

function createAd(w: SandboxWorld, opts: SandboxOptions, accountId: string, p: Params) {
  const acc = accountOf(w, accountId);
  const adset = w.meta.adsets.find((s) => s.id === p.adset_id && s.accountId === accountId);
  if (!adset) throw new GraphError(400, 100, "(#100) Param adset_id must be a valid ad set in this ad account");
  if (!p.name?.trim()) throw new GraphError(400, 100, "(#100) The parameter name is required");
  const creativeRef = parseJsonParam<{ creative_id?: string } | null>(p.creative, null);
  const creative = w.meta.creatives.find((c) => c.id === creativeRef?.creative_id);
  if (!creative) throw new GraphError(400, 100, "(#100) Param creative must reference an existing creative_id");
  const today = todayInTimezone(acc.timezone_name);
  const status = statusParam(p.status, "PAUSED");
  const id = nextId(w, "1202300000");
  w.meta.ads.push({
    id,
    accountId,
    campaignId: adset.campaignId,
    adsetId: adset.id,
    creativeId: creative.id,
    name: p.name.trim(),
    status,
    review: "APPROVED",
    created_time: nowIso(),
    updated_time: nowIso(),
    createdDate: today,
    inactive: status === "ACTIVE" ? [] : [{ from: today, to: null }],
    perf: { q: 0.85 + Math.random() * 0.35, w: 1 },
  });
  saveWorld(opts.dir, w);
  return { id };
}

function updateCampaign(w: SandboxWorld, c: SMetaCampaign, p: Params) {
  const acc = accountOf(w, c.accountId);
  if (p.name !== undefined) c.name = p.name;
  if (p.daily_budget !== undefined) {
    if (!c.daily_budget && !c.lifetime_budget) throw new GraphError(400, 100, "(#100) Invalid parameter", 1885621, "This campaign doesn't use campaign budget — change the ad set budgets instead.");
    c.daily_budget = checkBudget(p.daily_budget, acc.currency, "daily_budget");
  }
  if (p.lifetime_budget !== undefined) c.lifetime_budget = checkBudget(p.lifetime_budget, acc.currency, "lifetime_budget");
  if (p.bid_strategy !== undefined) c.bid_strategy = p.bid_strategy;
  if (p.stop_time !== undefined) c.stop_time = p.stop_time || null;
  if (p.status !== undefined) applyStatusChange(c, statusParam(p.status, c.status), acc.timezone_name);
  c.updated_time = nowIso();
}

function updateAdSet(w: SandboxWorld, s: SMetaAdSet, p: Params) {
  const acc = accountOf(w, s.accountId);
  if (p.name !== undefined) s.name = p.name;
  if (p.daily_budget !== undefined) {
    const campaign = w.meta.campaigns.find((c) => c.id === s.campaignId);
    if (campaign?.daily_budget || campaign?.lifetime_budget) throw new GraphError(400, 100, "(#100) Invalid parameter", 1885621, "This ad set uses campaign budget — change the campaign budget instead.");
    s.daily_budget = checkBudget(p.daily_budget, acc.currency, "daily_budget");
  }
  if (p.lifetime_budget !== undefined) s.lifetime_budget = checkBudget(p.lifetime_budget, acc.currency, "lifetime_budget");
  if (p.targeting !== undefined) {
    const t = parseJsonParam<Record<string, unknown> | null>(p.targeting, null);
    if (!t?.geo_locations) throw new GraphError(400, 100, "(#100) Targeting spec must include geo_locations", 1487079, "Your audience needs at least one location.");
    s.targeting = t;
  }
  if (p.bid_amount !== undefined) s.bid_amount = p.bid_amount ? Number(p.bid_amount) : null;
  if (p.bid_strategy !== undefined) s.bid_strategy = p.bid_strategy;
  if (p.end_time !== undefined) s.end_time = p.end_time || null;
  if (p.optimization_goal !== undefined) s.optimization_goal = p.optimization_goal;
  if (p.status !== undefined) applyStatusChange(s, statusParam(p.status, s.status), acc.timezone_name);
  s.updated_time = nowIso();
}

function updateAd(w: SandboxWorld, a: SMetaAd, p: Params) {
  const acc = accountOf(w, a.accountId);
  if (p.name !== undefined) a.name = p.name;
  if (p.creative !== undefined) {
    const ref = parseJsonParam<{ creative_id?: string } | null>(p.creative, null);
    if (!w.meta.creatives.some((c) => c.id === ref?.creative_id)) throw new GraphError(400, 100, "(#100) Param creative must reference an existing creative_id");
    a.creativeId = ref!.creative_id!;
    a.review = "APPROVED";
  }
  if (p.status !== undefined) applyStatusChange(a, statusParam(p.status, a.status), acc.timezone_name);
  a.updated_time = nowIso();
}

function copyObject(w: SandboxWorld, opts: SandboxOptions, id: string, p: Params) {
  const rename = parseJsonParam<{ rename_suffix?: string } | null>(p.rename_options, null);
  const suffix = rename?.rename_suffix ?? " - Copy";
  const deep = p.deep_copy === "true";
  const cloneAd = (a: SMetaAd, adsetId: string, campaignId: string) => {
    const acc = accountOf(w, a.accountId);
    const today = todayInTimezone(acc.timezone_name);
    const nid = nextId(w, "1202300000");
    w.meta.ads.push({ ...structuredClone(a), id: nid, adsetId, campaignId, name: `${a.name}${suffix}`, status: "PAUSED", createdDate: today, inactive: [{ from: today, to: null }], created_time: nowIso(), updated_time: nowIso() });
    return nid;
  };
  const cloneAdSet = (s: SMetaAdSet, campaignId: string, withAds: boolean) => {
    const acc = accountOf(w, s.accountId);
    const today = todayInTimezone(acc.timezone_name);
    const nid = nextId(w, "1202200000");
    w.meta.adsets.push({ ...structuredClone(s), id: nid, campaignId, name: `${s.name}${suffix}`, status: "PAUSED", createdDate: today, inactive: [{ from: today, to: null }], created_time: nowIso(), updated_time: nowIso() });
    if (withAds) for (const a of w.meta.ads.filter((x) => x.adsetId === s.id && x.status !== "DELETED")) cloneAd(a, nid, campaignId);
    return nid;
  };
  const campaign = w.meta.campaigns.find((c) => c.id === id);
  if (campaign) {
    const acc = accountOf(w, campaign.accountId);
    const today = todayInTimezone(acc.timezone_name);
    const nid = nextId(w, "1202100000");
    w.meta.campaigns.push({ ...structuredClone(campaign), id: nid, name: `${campaign.name}${suffix}`, status: "PAUSED", createdDate: today, inactive: [{ from: today, to: null }], created_time: nowIso(), updated_time: nowIso() });
    if (deep) for (const s of w.meta.adsets.filter((x) => x.campaignId === campaign.id && x.status !== "DELETED")) cloneAdSet(s, nid, true);
    saveWorld(opts.dir, w);
    return { copied_campaign_id: nid, ad_object_ids: [{ ad_object_type: "campaign", source_id: id, copied_id: nid }] };
  }
  const adset = w.meta.adsets.find((s) => s.id === id);
  if (adset) {
    const nid = cloneAdSet(adset, p.campaign_id ?? adset.campaignId, deep);
    saveWorld(opts.dir, w);
    return { copied_adset_id: nid, ad_object_ids: [{ ad_object_type: "ad_set", source_id: id, copied_id: nid }] };
  }
  const ad = w.meta.ads.find((a) => a.id === id);
  if (ad) {
    const target = w.meta.adsets.find((s) => s.id === (p.adset_id ?? ad.adsetId))!;
    const nid = cloneAd(ad, target.id, target.campaignId);
    saveWorld(opts.dir, w);
    return { copied_ad_id: nid, ad_object_ids: [{ ad_object_type: "ad", source_id: id, copied_id: nid }] };
  }
  throw new GraphError(400, 100, `Object with ID '${id}' does not exist`, 33);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

function previewHtml(c: SMetaCreative, appUrl: string, w: SandboxWorld, format: string) {
  const page = w.meta.pages.find((p) => p.id === c.object_story_spec.page_id);
  const img = sandboxMediaUrl(appUrl, `creative-${c.id}`);
  return `<div style="font-family:system-ui;max-width:360px;border:1px solid #e5e7eb;border-radius:12px;overflow:hidden;background:#fff">
<div style="padding:10px 12px;font-weight:600;font-size:14px">${escapeHtml(page?.name ?? "Page")} <span style="color:#6b7280;font-weight:400">· Sponsored</span></div>
<div style="padding:0 12px 8px;font-size:13px;color:#111827">${escapeHtml(c.body)}</div>
<img src="${img}" alt="" style="width:100%;display:block;aspect-ratio:1/1;object-fit:cover"/>
<div style="display:flex;justify-content:space-between;align-items:center;padding:10px 12px;background:#f3f4f6">
<div><div style="font-size:11px;color:#6b7280">${escapeHtml(new URL(c.link_url || "https://example.com").hostname)}</div><div style="font-size:14px;font-weight:600">${escapeHtml(c.title)}</div></div>
<span style="background:#e5e7eb;border-radius:6px;padding:6px 10px;font-size:12px;font-weight:600">${escapeHtml(c.call_to_action_type.replace(/_/g, " "))}</span></div>
<div style="padding:6px 12px;font-size:10px;color:#9ca3af">Sandbox preview · ${escapeHtml(format)}</div></div>`;
}

/** Issues a one-time sandbox OAuth code (used by the sandbox consent page). */
export function issueMetaSandboxCode(opts: SandboxOptions): string {
  const w = loadWorld(opts.dir, opts.appUrl);
  const code = `sbxcode_${randomBytes(16).toString("hex")}`;
  w.meta.codes[code] = Date.now();
  saveWorld(opts.dir, w);
  return code;
}

export { isActiveOn };

/**
 * Sandbox simulator for the Google Ads API REST interface + Google OAuth endpoints
 * (only used when GOOGLE_ADS_PROVIDER_MODE=sandbox). Implements a GAQL subset (SELECT/FROM/WHERE/ORDER BY/LIMIT,
 * BETWEEN/DURING date ranges, segments.date/device/ad_network_type/conversion_action), the mutate services AdControl
 * uses (incl. partial failure, validateOnly, temporary ids in GoogleAdsService.Mutate) and Google-style errors.
 */
import { randomBytes } from "node:crypto";
import { addDays, eachDay, todayInTimezone } from "@adcontrol/shared";
import type { FetchLike } from "../../http/request-log";
import { jitter, rnd, splitFloat, splitInt } from "./random";
import {
  applyStatusChange,
  googleLeafDay,
  isActiveOn,
  loadWorld,
  nextId,
  sandboxMediaUrl,
  saveWorld,
  type GoogleDay,
  type SandboxWorld,
  type SGAdGroup,
  type SGAssetGroup,
  type SGCampaign,
  type SGCustomer,
} from "./world";
import type { SandboxOptions } from "./meta-sim";

class GError extends Error {
  constructor(
    public httpStatus: number,
    public status: string,
    public errors: { errorCode: Record<string, string>; message: string; location?: { fieldPathElements: { fieldName: string; index?: number }[] } }[],
  ) {
    super(errors[0]?.message ?? status);
  }
}

const fail = (httpStatus: number, status: string, type: string, code: string, message: string) => new GError(httpStatus, status, [{ errorCode: { [type]: code }, message }]);

function errorBody(apiVersion: string, e: GError) {
  return {
    error: {
      code: e.httpStatus,
      message: e.httpStatus === 400 ? "Request contains an invalid argument." : e.message,
      status: e.status,
      details: [{ "@type": `type.googleapis.com/google.ads.googleads.${apiVersion}.errors.GoogleAdsFailure`, errors: e.errors, requestId: randomBytes(8).toString("base64url") }],
    },
  };
}

const respond = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", "request-id": randomBytes(8).toString("base64url") } });

// ======================================================================================
// GAQL parsing
// ======================================================================================

interface Condition {
  field: string;
  op: string;
  value: unknown;
}
interface ParsedQuery {
  fields: string[];
  resource: string;
  conditions: Condition[];
  dateFrom: string | null;
  dateTo: string | null;
  orderBy: { field: string; desc: boolean }[];
  limit: number | null;
}

const camel = (s: string) => s.replace(/_([a-z0-9])/g, (_, c: string) => c.toUpperCase());
const camelPath = (field: string) => field.split(".").map(camel);

function parseValue(raw: string): unknown {
  const t = raw.trim();
  if (/^\(.*\)$/s.test(t)) {
    return t
      .slice(1, -1)
      .split(",")
      .map((x) => parseValue(x));
  }
  const q = /^'(.*)'$|^"(.*)"$/s.exec(t);
  if (q) return (q[1] ?? q[2])!.replace(/\\'/g, "'");
  if (/^-?\d+(\.\d+)?$/.test(t)) return Number(t);
  if (/^(true|false)$/i.test(t)) return t.toLowerCase() === "true";
  return t; // enum literal
}

function presetRange(preset: string, tz: string): [string, string] {
  const today = todayInTimezone(tz);
  switch (preset.toUpperCase()) {
    case "TODAY":
      return [today, today];
    case "YESTERDAY":
      return [addDays(today, -1), addDays(today, -1)];
    case "LAST_7_DAYS":
      return [addDays(today, -7), addDays(today, -1)];
    case "LAST_14_DAYS":
      return [addDays(today, -14), addDays(today, -1)];
    case "LAST_30_DAYS":
      return [addDays(today, -30), addDays(today, -1)];
    case "THIS_MONTH":
      return [`${today.slice(0, 7)}-01`, today];
    case "LAST_MONTH": {
      const first = `${today.slice(0, 7)}-01`;
      const lastPrev = addDays(first, -1);
      return [`${lastPrev.slice(0, 7)}-01`, lastPrev];
    }
    default:
      throw fail(400, "INVALID_ARGUMENT", "queryError", "INVALID_VALUE_WITH_DURING_OPERATOR", `Unsupported DURING value ${preset}`);
  }
}

export function parseGaql(query: string, tz: string): ParsedQuery {
  const q = query.replace(/\s+/g, " ").trim();
  const m = /^SELECT (.+?) FROM ([a-z_]+)(?: WHERE (.+?))?(?: ORDER BY (.+?))?(?: LIMIT (\d+))?(?: PARAMETERS .+)?$/i.exec(q);
  if (!m) throw fail(400, "INVALID_ARGUMENT", "queryError", "UNEXPECTED_END_OF_QUERY", "Error in query: unexpected input.");
  const fields = m[1]!.split(",").map((f) => f.trim());
  for (const f of fields) if (!/^[a-z_]+(\.[a-z_0-9]+)+$/.test(f)) throw fail(400, "INVALID_ARGUMENT", "queryError", "UNRECOGNIZED_FIELD", `Unrecognized field in the query: '${f}'.`);
  const conditions: Condition[] = [];
  let dateFrom: string | null = null;
  let dateTo: string | null = null;
  if (m[3]) {
    const parts = m[3].split(/ AND (?=[a-z_]+\.[a-z_.0-9]+ )/i);
    for (const part of parts) {
      const between = /^([a-z_.0-9]+) BETWEEN '([0-9-]+)' AND '([0-9-]+)'$/i.exec(part.trim());
      if (between) {
        if (between[1] === "segments.date") {
          dateFrom = between[2]!;
          dateTo = between[3]!;
        } else conditions.push({ field: between[1]!, op: "BETWEEN", value: [between[2], between[3]] });
        continue;
      }
      const during = /^([a-z_.0-9]+) DURING ([A-Z_0-9]+)$/i.exec(part.trim());
      if (during) {
        [dateFrom, dateTo] = presetRange(during[2]!, tz);
        continue;
      }
      const c = /^([a-z_.0-9]+) (=|!=|>=|<=|>|<|NOT IN|IN|NOT LIKE|LIKE|CONTAINS ANY|CONTAINS ALL|CONTAINS NONE|IS NOT NULL|IS NULL)(?: (.+))?$/i.exec(part.trim());
      if (!c) throw fail(400, "INVALID_ARGUMENT", "queryError", "INVALID_OPERATOR_IN_WHERE_CLAUSE", `Error in WHERE clause near '${part}'.`);
      const field = c[1]!;
      const op = c[2]!.toUpperCase();
      const value = c[3] !== undefined ? parseValue(c[3]) : null;
      if (field === "segments.date") {
        if (op === ">=" || op === ">") dateFrom = String(value);
        else if (op === "<=" || op === "<") dateTo = String(value);
        else if (op === "=") dateFrom = dateTo = String(value);
        continue;
      }
      conditions.push({ field, op, value });
    }
  }
  const orderBy = (m[4] ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((s) => {
      const [field, dir] = s.split(/\s+/);
      return { field: field!, desc: (dir ?? "ASC").toUpperCase() === "DESC" };
    });
  const hasMetrics = fields.some((f) => f.startsWith("metrics."));
  const hasDateSegment = fields.includes("segments.date");
  if (hasDateSegment && (!dateFrom || !dateTo)) {
    throw fail(400, "INVALID_ARGUMENT", "queryError", "EXPECTED_FILTERS_ON_DATE_RANGE", "Filters on date range are required when segments.date is selected.");
  }
  if (!hasMetrics && !hasDateSegment) {
    dateFrom = null;
    dateTo = null;
  }
  return { fields, resource: m[2]!, conditions, dateFrom, dateTo, orderBy, limit: m[5] ? Number(m[5]) : null };
}

function getPath(obj: unknown, field: string): unknown {
  let cur: unknown = obj;
  for (const k of camelPath(field)) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

function setPath(obj: Record<string, unknown>, field: string, value: unknown) {
  const keys = camelPath(field);
  let cur = obj;
  keys.forEach((k, i) => {
    if (i === keys.length - 1) cur[k] = value;
    else {
      if (typeof cur[k] !== "object" || cur[k] === null) cur[k] = {};
      cur = cur[k] as Record<string, unknown>;
    }
  });
}

function evalCondition(row: unknown, c: Condition): boolean {
  const v = getPath(row, c.field);
  const norm = (x: unknown) => (typeof x === "number" ? x : x === undefined || x === null ? x : String(x));
  const lhs = norm(v);
  switch (c.op) {
    case "=":
      return String(lhs) === String(c.value);
    case "!=":
      return String(lhs) !== String(c.value);
    case ">":
      return Number(lhs) > Number(c.value);
    case ">=":
      return Number(lhs) >= Number(c.value);
    case "<":
      return Number(lhs) < Number(c.value);
    case "<=":
      return Number(lhs) <= Number(c.value);
    case "IN":
      return (c.value as unknown[]).map(String).includes(String(lhs));
    case "NOT IN":
      return !(c.value as unknown[]).map(String).includes(String(lhs));
    case "LIKE":
    case "NOT LIKE": {
      const re = new RegExp(`^${String(c.value).replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/%/g, ".*")}$`, "i");
      const r = re.test(String(lhs ?? ""));
      return c.op === "LIKE" ? r : !r;
    }
    case "IS NULL":
      return lhs === undefined || lhs === null;
    case "IS NOT NULL":
      return lhs !== undefined && lhs !== null;
    case "CONTAINS ANY":
      return Array.isArray(v) && (c.value as unknown[]).some((x) => (v as unknown[]).map(String).includes(String(x)));
    case "CONTAINS ALL":
      return Array.isArray(v) && (c.value as unknown[]).every((x) => (v as unknown[]).map(String).includes(String(x)));
    case "CONTAINS NONE":
      return !Array.isArray(v) || !(c.value as unknown[]).some((x) => (v as unknown[]).map(String).includes(String(x)));
    default:
      return true;
  }
}

// ======================================================================================
// Resource → API shape
// ======================================================================================

const rn = {
  customer: (cid: string) => `customers/${cid}`,
  campaign: (cid: string, id: string) => `customers/${cid}/campaigns/${id}`,
  budget: (cid: string, id: string) => `customers/${cid}/campaignBudgets/${id}`,
  adGroup: (cid: string, id: string) => `customers/${cid}/adGroups/${id}`,
  adGroupAd: (cid: string, agId: string, adId: string) => `customers/${cid}/adGroupAds/${agId}~${adId}`,
  ad: (cid: string, id: string) => `customers/${cid}/ads/${id}`,
  agc: (cid: string, agId: string, critId: string) => `customers/${cid}/adGroupCriteria/${agId}~${critId}`,
  cc: (cid: string, campId: string, critId: string) => `customers/${cid}/campaignCriteria/${campId}~${critId}`,
  assetGroup: (cid: string, id: string) => `customers/${cid}/assetGroups/${id}`,
  asset: (cid: string, id: string) => `customers/${cid}/assets/${id}`,
  aga: (cid: string, agId: string, assetId: string, ft: string) => `customers/${cid}/assetGroupAssets/${agId}~${assetId}~${ft}`,
  userList: (cid: string, id: string) => `customers/${cid}/userLists/${id}`,
};

function customerObj(c: SGCustomer) {
  return { resourceName: rn.customer(c.id), id: c.id, descriptiveName: c.name, currencyCode: c.currency, timeZone: c.timeZone, manager: c.manager, testAccount: c.testAccount, status: c.status, autoTaggingEnabled: true };
}

function campaignPrimary(w: SandboxWorld, c: SGCampaign): { primaryStatus: string; reasons: string[]; serving: string } {
  if (c.status === "REMOVED") return { primaryStatus: "REMOVED", reasons: ["CAMPAIGN_REMOVED"], serving: "SUSPENDED" };
  if (c.status === "PAUSED") return { primaryStatus: "PAUSED", reasons: ["CAMPAIGN_PAUSED"], serving: "SERVING" };
  const cust = w.google.customers.find((x) => x.id === c.customerId)!;
  const today = todayInTimezone(cust.timeZone);
  if (c.endDate && c.endDate < today) return { primaryStatus: "ENDED", reasons: ["CAMPAIGN_ENDED"], serving: "ENDED" };
  if (c.startDate > today) return { primaryStatus: "PENDING", reasons: ["CAMPAIGN_PENDING"], serving: "PENDING" };
  if (Date.parse(today) - Date.parse(c.createdDate) < 7 * 86_400_000 && c.bidding !== "MANUAL_CPC") return { primaryStatus: "LEARNING", reasons: ["BIDDING_STRATEGY_LEARNING"], serving: "SERVING" };
  const budgetLimited = rnd(`${c.id}|bl|${addDays(today, -1)}`) > 0.55 && c.channel === "SEARCH";
  return budgetLimited ? { primaryStatus: "LIMITED", reasons: ["BUDGET_CONSTRAINED"], serving: "SERVING" } : { primaryStatus: "ELIGIBLE", reasons: [], serving: "SERVING" };
}

function campaignObj(w: SandboxWorld, c: SGCampaign) {
  const p = campaignPrimary(w, c);
  const budget = w.google.budgets.find((b) => b.id === c.budgetId);
  const biddingType = c.bidding;
  const obj: Record<string, unknown> = {
    resourceName: rn.campaign(c.customerId, c.id),
    id: c.id,
    name: c.name,
    status: c.status,
    servingStatus: p.serving,
    primaryStatus: p.primaryStatus,
    primaryStatusReasons: p.reasons,
    advertisingChannelType: c.channel,
    advertisingChannelSubType: c.subType ?? undefined,
    biddingStrategyType: biddingType,
    campaignBudget: budget ? rn.budget(c.customerId, budget.id) : undefined,
    networkSettings: c.networkSettings ?? undefined,
    startDate: c.startDate,
    endDate: c.endDate ?? "2037-12-30",
    startDateTime: `${c.startDate} 00:00:00`,
    endDateTime: c.endDate ? `${c.endDate} 23:59:59` : undefined,
    shoppingSetting: c.shoppingSetting ?? undefined,
    finalUrlSuffix: "utm_source=google&utm_medium=cpc",
    trackingUrlTemplate: undefined,
  };
  if (biddingType === "TARGET_CPA") obj.targetCpa = { targetCpaMicros: String(c.targetCpaMicros ?? 0) };
  if (biddingType === "MAXIMIZE_CONVERSIONS") obj.maximizeConversions = c.targetCpaMicros ? { targetCpaMicros: String(c.targetCpaMicros) } : {};
  if (biddingType === "MAXIMIZE_CONVERSION_VALUE") obj.maximizeConversionValue = c.targetRoas ? { targetRoas: c.targetRoas } : {};
  if (biddingType === "TARGET_ROAS") obj.targetRoas = { targetRoas: c.targetRoas };
  if (biddingType === "MANUAL_CPC") obj.manualCpc = { enhancedCpcEnabled: false };
  return obj;
}

function budgetObj(w: SandboxWorld, c: SGCampaign) {
  const b = w.google.budgets.find((x) => x.id === c.budgetId);
  if (!b) return undefined;
  return { resourceName: rn.budget(c.customerId, b.id), id: b.id, name: b.name, amountMicros: String(b.amountMicros), deliveryMethod: b.deliveryMethod, explicitlyShared: b.explicitlyShared, status: "ENABLED" };
}

function adGroupObj(w: SandboxWorld, g: SGAdGroup) {
  const c = w.google.campaigns.find((x) => x.id === g.campaignId)!;
  const primary = g.status === "PAUSED" ? "PAUSED" : c.status !== "ENABLED" ? "NOT_ELIGIBLE" : w.google.ads.some((a) => a.adGroupId === g.id && a.status === "ENABLED") ? "ELIGIBLE" : "NOT_ELIGIBLE";
  return {
    resourceName: rn.adGroup(g.customerId, g.id),
    id: g.id,
    name: g.name,
    status: g.status,
    type: g.type,
    campaign: rn.campaign(g.customerId, g.campaignId),
    cpcBidMicros: g.cpcBidMicros !== null ? String(g.cpcBidMicros) : undefined,
    primaryStatus: primary,
    primaryStatusReasons: primary === "PAUSED" ? ["AD_GROUP_PAUSED"] : primary === "NOT_ELIGIBLE" ? (c.status !== "ENABLED" ? ["CAMPAIGN_PAUSED"] : ["AD_GROUP_NO_ADS"]) : [],
  };
}

function adGroupAdObj(w: SandboxWorld, ad: (typeof w.google.ads)[number]) {
  const isRsa = ad.type === "RESPONSIVE_SEARCH_AD";
  return {
    resourceName: rn.adGroupAd(ad.customerId, ad.adGroupId, ad.id),
    status: ad.status,
    adStrength: ad.adStrength,
    primaryStatus: ad.status === "PAUSED" ? "PAUSED" : ad.approval === "DISAPPROVED" ? "NOT_ELIGIBLE" : ad.approval === "UNDER_REVIEW" ? "PENDING" : "ELIGIBLE",
    primaryStatusReasons: ad.status === "PAUSED" ? ["AD_GROUP_AD_PAUSED"] : ad.approval === "DISAPPROVED" ? ["AD_GROUP_AD_DISAPPROVED"] : ad.approval === "UNDER_REVIEW" ? ["AD_GROUP_AD_UNDER_REVIEW"] : [],
    policySummary: { approvalStatus: ad.approval, reviewStatus: ad.approval === "UNDER_REVIEW" ? "REVIEW_IN_PROGRESS" : "REVIEWED", policyTopicEntries: [] },
    ad: {
      resourceName: rn.ad(ad.customerId, ad.id),
      id: ad.id,
      type: ad.type,
      finalUrls: ad.finalUrls,
      ...(isRsa ? { responsiveSearchAd: { headlines: ad.headlines, descriptions: ad.descriptions, path1: ad.path1 ?? undefined, path2: ad.path2 ?? undefined } } : {}),
      ...(ad.type === "RESPONSIVE_DISPLAY_AD"
        ? { responsiveDisplayAd: { headlines: ad.headlines, longHeadline: { text: ad.headlines[0]?.text ?? "" }, descriptions: ad.descriptions, businessName: "Sandbox brand" } }
        : {}),
    },
  };
}

function criterionObj(w: SandboxWorld, k: (typeof w.google.criteria)[number]) {
  const qs = k.qualityScore;
  const bucket = (n: number | null) => (n === null ? "UNSPECIFIED" : n >= 8 ? "ABOVE_AVERAGE" : n >= 5 ? "AVERAGE" : "BELOW_AVERAGE");
  const g = w.google.adGroups.find((x) => x.id === k.adGroupId);
  return {
    resourceName: rn.agc(k.customerId, k.adGroupId, k.id),
    criterionId: k.id,
    status: k.status,
    negative: k.negative,
    type: "KEYWORD",
    keyword: { text: k.text, matchType: k.matchType },
    cpcBidMicros: k.cpcBidMicros !== null ? String(k.cpcBidMicros) : undefined,
    effectiveCpcBidMicros: String(k.cpcBidMicros ?? g?.cpcBidMicros ?? 10_000_000),
    approvalStatus: "APPROVED",
    systemServingStatus: qs !== null && qs <= 3 ? "RARELY_SERVED" : "ELIGIBLE",
    qualityInfo: qs === null || k.negative ? undefined : { qualityScore: qs, creativeQualityScore: bucket(qs + (rnd(`${k.id}cq`) > 0.5 ? 1 : -1)), postClickQualityScore: bucket(qs), searchPredictedCtr: bucket(qs - 1) },
  };
}

// ---------------------------------------------------------------- metric splitting helpers
function splitDay(d: GoogleDay, weights: number[], key: string): GoogleDay[] {
  const effW = weights.map((w, i) => w * jitter(`${key}|eff|${i}`, 0.35));
  const cost = splitInt(Math.round(d.costMicros / 10_000), weights).map((x) => x * 10_000);
  const imp = splitInt(d.impressions, weights);
  const clicks = splitInt(d.clicks, weights.map((w, i) => w * jitter(`${key}|ctr|${i}`, 0.25)));
  const conv = splitFloat(d.conversions, effW);
  const value = splitFloat(d.value, conv.map((c) => c + 1e-9));
  const allC = splitFloat(d.allConversions, effW);
  const allV = splitFloat(d.allValue, allC.map((c) => c + 1e-9));
  const elig = splitInt(d.eligibleImpressions, weights);
  return weights.map((_, i) => ({
    costMicros: cost[i]!,
    impressions: Math.max(imp[i]!, clicks[i]!),
    clicks: clicks[i]!,
    conversions: conv[i]!,
    value: value[i]!,
    allConversions: allC[i]!,
    allValue: allV[i]!,
    eligibleImpressions: elig[i]!,
    budgetLostShare: d.budgetLostShare,
  }));
}

function sumDays(days: GoogleDay[]): GoogleDay | null {
  if (!days.length) return null;
  const out: GoogleDay = { costMicros: 0, impressions: 0, clicks: 0, conversions: 0, value: 0, allConversions: 0, allValue: 0, eligibleImpressions: 0, budgetLostShare: 0 };
  let blWeighted = 0;
  for (const d of days) {
    out.costMicros += d.costMicros;
    out.impressions += d.impressions;
    out.clicks += d.clicks;
    out.conversions += d.conversions;
    out.value += d.value;
    out.allConversions += d.allConversions;
    out.allValue += d.allValue;
    out.eligibleImpressions += d.eligibleImpressions;
    blWeighted += d.budgetLostShare * d.eligibleImpressions;
  }
  out.conversions = Math.round(out.conversions * 100) / 100;
  out.value = Math.round(out.value * 100) / 100;
  out.allConversions = Math.round(out.allConversions * 100) / 100;
  out.allValue = Math.round(out.allValue * 100) / 100;
  out.budgetLostShare = out.eligibleImpressions ? blWeighted / out.eligibleImpressions : 0;
  return out;
}

function metricsObj(d: GoogleDay, channel: string | null) {
  const m: Record<string, unknown> = {
    costMicros: String(d.costMicros),
    impressions: String(d.impressions),
    clicks: String(d.clicks),
    ctr: d.impressions ? d.clicks / d.impressions : 0,
    averageCpc: d.clicks ? d.costMicros / d.clicks : 0,
    averageCpm: d.impressions ? (d.costMicros / d.impressions) * 1000 : 0,
    conversions: d.conversions,
    allConversions: d.allConversions,
    conversionsValue: d.value,
    allConversionsValue: d.allValue,
    costPerConversion: d.conversions ? d.costMicros / d.conversions : 0,
    conversionsFromInteractionsRate: d.clicks ? d.conversions / d.clicks : 0,
    valuePerConversion: d.conversions ? d.value / d.conversions : 0,
  };
  if (channel === "SEARCH" && d.eligibleImpressions) {
    const share = Math.min(1, d.impressions / d.eligibleImpressions);
    const bl = Math.min(1 - share, d.budgetLostShare);
    m.searchImpressionShare = Math.max(0.0999, Math.round(share * 10000) / 10000);
    m.searchBudgetLostImpressionShare = Math.round(bl * 10000) / 10000;
    m.searchRankLostImpressionShare = Math.round(Math.max(0, 1 - share - bl) * 10000) / 10000;
    m.searchTopImpressionShare = Math.round(share * 0.72 * 10000) / 10000;
    m.searchAbsoluteTopImpressionShare = Math.round(share * 0.38 * 10000) / 10000;
  }
  return m;
}

// ======================================================================================
// Row generation per resource
// ======================================================================================

interface BaseRow {
  row: Record<string, unknown>;
  /** daily metrics for this row on a date (null = no delivery) */
  day?: (date: string) => GoogleDay | null;
  channel?: string | null;
}

function leafDayCached(w: SandboxWorld, cache: Map<string, GoogleDay | null>, leaf: SGAdGroup | SGAssetGroup, date: string) {
  const k = `${leaf.id}|${date}`;
  if (!cache.has(k)) cache.set(k, googleLeafDay(w, leaf, date));
  return cache.get(k)!;
}

function baseRows(w: SandboxWorld, cid: string, resource: string, fields: string[]): BaseRow[] {
  const cache = new Map<string, GoogleDay | null>();
  const customer = w.google.customers.find((c) => c.id === cid)!;
  const campaigns = w.google.campaigns.filter((c) => c.customerId === cid);
  const campaignRow = (c: SGCampaign) => ({ campaign: campaignObj(w, c), campaignBudget: budgetObj(w, c), customer: customerObj(customer) });
  const campaignDay = (c: SGCampaign) => (date: string) => {
    const leaves = c.channel === "PERFORMANCE_MAX" ? w.google.assetGroups.filter((g) => g.campaignId === c.id) : w.google.adGroups.filter((g) => g.campaignId === c.id);
    return sumDays(leaves.map((l) => leafDayCached(w, cache, l, date)).filter((x): x is GoogleDay => x !== null));
  };
  const adGroupDay = (g: SGAdGroup) => (date: string) => leafDayCached(w, cache, g, date);
  const adShare = (g: SGAdGroup, adId: string) => (date: string) => {
    const d = leafDayCached(w, cache, g, date);
    if (!d) return null;
    const ads = w.google.ads.filter((a) => a.adGroupId === g.id && isActiveOn(a, date) && a.approval !== "DISAPPROVED");
    const idx = ads.findIndex((a) => a.id === adId);
    if (idx < 0) return null;
    return splitDay(d, ads.map((a) => a.perf.w), `${g.id}|ads|${date}`)[idx]!;
  };
  const kwShare = (g: SGAdGroup, kwId: string) => (date: string) => {
    const d = leafDayCached(w, cache, g, date);
    if (!d) return null;
    const kws = w.google.criteria.filter((k) => k.adGroupId === g.id && !k.negative && isActiveOn(k, date));
    const idx = kws.findIndex((k) => k.id === kwId);
    if (idx < 0) return null;
    return splitDay(d, kws.map((k) => k.perf.w), `${g.id}|kw|${date}`)[idx]!;
  };

  switch (resource) {
    case "customer":
      return [{ row: { customer: customerObj(customer) } }];
    case "customer_client": {
      const self = { customerClient: { resourceName: `customers/${cid}/customerClients/${cid}`, clientCustomer: rn.customer(cid), id: cid, descriptiveName: customer.name, currencyCode: customer.currency, timeZone: customer.timeZone, manager: customer.manager, level: "0", testAccount: customer.testAccount, status: customer.status, hidden: false } };
      const clients = customer.manager
        ? w.google.customers
            .filter((c) => c.managerId === cid)
            .map((c) => ({ customerClient: { resourceName: `customers/${cid}/customerClients/${c.id}`, clientCustomer: rn.customer(c.id), id: c.id, descriptiveName: c.name, currencyCode: c.currency, timeZone: c.timeZone, manager: c.manager, level: "1", testAccount: c.testAccount, status: c.status, hidden: false } }))
        : [];
      return [self, ...clients].map((row) => ({ row }));
    }
    case "campaign":
      return campaigns.map((c) => ({ row: campaignRow(c), day: campaignDay(c), channel: c.channel }));
    case "campaign_budget":
      return campaigns.map((c) => ({ row: { campaignBudget: budgetObj(w, c) } }));
    case "ad_group":
      return w.google.adGroups
        .filter((g) => g.customerId === cid)
        .map((g) => {
          const c = campaigns.find((x) => x.id === g.campaignId)!;
          return { row: { adGroup: adGroupObj(w, g), ...campaignRow(c) }, day: adGroupDay(g), channel: c.channel };
        });
    case "ad_group_ad":
      return w.google.ads
        .filter((a) => a.customerId === cid)
        .map((a) => {
          const g = w.google.adGroups.find((x) => x.id === a.adGroupId)!;
          const c = campaigns.find((x) => x.id === a.campaignId)!;
          return { row: { adGroupAd: adGroupAdObj(w, a), adGroup: adGroupObj(w, g), ...campaignRow(c) }, day: adShare(g, a.id), channel: c.channel };
        });
    case "ad_group_criterion":
    case "keyword_view":
      return w.google.criteria
        .filter((k) => k.customerId === cid)
        .filter((k) => resource === "ad_group_criterion" || !k.negative)
        .map((k) => {
          const g = w.google.adGroups.find((x) => x.id === k.adGroupId)!;
          const c = campaigns.find((x) => x.id === k.campaignId)!;
          return {
            row: { adGroupCriterion: criterionObj(w, k), adGroup: adGroupObj(w, g), ...campaignRow(c), ...(resource === "keyword_view" ? { keywordView: { resourceName: `customers/${cid}/keywordViews/${g.id}~${k.id}` } } : {}) },
            day: k.negative ? undefined : kwShare(g, k.id),
            channel: c.channel,
          };
        });
    case "campaign_criterion":
      return w.google.campaignCriteria
        .filter((cc) => cc.customerId === cid)
        .map((cc) => {
          const c = campaigns.find((x) => x.id === cc.campaignId)!;
          return {
            row: {
              campaignCriterion: {
                resourceName: rn.cc(cid, cc.campaignId, cc.id),
                criterionId: cc.id,
                type: cc.type,
                negative: cc.negative,
                status: cc.status,
                keyword: cc.keyword,
                location: cc.location ? { geoTargetConstant: cc.location } : undefined,
                language: cc.language ? { languageConstant: cc.language } : undefined,
                device: cc.device ? { type: cc.device } : undefined,
                bidModifier: cc.bidModifier ?? undefined,
              },
              ...campaignRow(c),
            },
          };
        });
    case "asset_group":
      return w.google.assetGroups
        .filter((g) => g.customerId === cid)
        .map((g) => {
          const c = campaigns.find((x) => x.id === g.campaignId)!;
          return {
            row: {
              assetGroup: {
                resourceName: rn.assetGroup(cid, g.id),
                id: g.id,
                name: g.name,
                status: g.status,
                campaign: rn.campaign(cid, g.campaignId),
                finalUrls: g.finalUrls,
                path1: g.path1 ?? undefined,
                path2: g.path2 ?? undefined,
                adStrength: g.adStrength,
                primaryStatus: g.status === "PAUSED" ? "PAUSED" : c.status !== "ENABLED" ? "NOT_ELIGIBLE" : "ELIGIBLE",
              },
              ...campaignRow(c),
            },
            day: (date: string) => leafDayCached(w, cache, g, date),
            channel: c.channel,
          };
        });
    case "asset_group_asset":
      return w.google.assetGroupAssets
        .filter((l) => l.customerId === cid)
        .map((l) => {
          const a = w.google.assets.find((x) => x.id === l.assetId)!;
          const g = w.google.assetGroups.find((x) => x.id === l.assetGroupId)!;
          const c = campaigns.find((x) => x.id === g.campaignId)!;
          const perf = rnd(`${a.id}|perf`);
          return {
            row: {
              assetGroupAsset: {
                resourceName: rn.aga(cid, g.id, a.id, l.fieldType),
                assetGroup: rn.assetGroup(cid, g.id),
                asset: rn.asset(cid, a.id),
                fieldType: l.fieldType,
                status: l.status,
                primaryStatus: "ELIGIBLE",
                performanceLabel: perf > 0.75 ? "BEST" : perf > 0.35 ? "GOOD" : perf > 0.15 ? "LOW" : "LEARNING",
              },
              asset: {
                resourceName: rn.asset(cid, a.id),
                id: a.id,
                name: a.name ?? undefined,
                type: a.type,
                textAsset: a.text !== undefined ? { text: a.text } : undefined,
                imageAsset: a.imageUrl ? { fullSize: { url: a.imageUrl, widthPixels: String(a.width ?? 0), heightPixels: String(a.height ?? 0) } } : undefined,
                youtubeVideoAsset: a.youtubeVideoId ? { youtubeVideoId: a.youtubeVideoId } : undefined,
              },
              ...campaignRow(c),
            },
          };
        });
    case "asset":
      return w.google.assets
        .filter((a) => a.customerId === cid)
        .map((a) => ({ row: { asset: { resourceName: rn.asset(cid, a.id), id: a.id, name: a.name ?? undefined, type: a.type, textAsset: a.text !== undefined ? { text: a.text } : undefined } } }));
    case "user_list":
      return w.google.userLists
        .filter((u) => u.customerId === cid)
        .map((u) => ({
          row: {
            userList: {
              resourceName: rn.userList(cid, u.id),
              id: u.id,
              name: u.name,
              type: u.type,
              membershipStatus: u.membershipStatus,
              sizeForDisplay: String(u.sizeForDisplay),
              sizeForSearch: String(u.sizeForSearch),
              description: u.description,
              eligibleForSearch: true,
              eligibleForDisplay: true,
            },
          },
        }));
    case "search_term_view": {
      const out: BaseRow[] = [];
      for (const k of w.google.criteria.filter((x) => x.customerId === cid && !x.negative)) {
        const g = w.google.adGroups.find((x) => x.id === k.adGroupId)!;
        const c = campaigns.find((x) => x.id === k.campaignId)!;
        const variants = searchTermVariants(k.text, k.matchType);
        const kwDay = kwShare(g, k.id);
        variants.forEach((term, i) => {
          out.push({
            row: {
              searchTermView: { resourceName: `customers/${cid}/searchTermViews/${c.id}~${g.id}~${Buffer.from(term).toString("base64url")}`, searchTerm: term, status: i === 0 ? "ADDED" : rnd(`${term}|ex`) > 0.85 ? "EXCLUDED" : "NONE" },
              adGroup: adGroupObj(w, g),
              ...campaignRow(c),
            },
            day: (date) => {
              const d = kwDay(date);
              if (!d) return null;
              return splitDay(d, variants.map((_, j) => (j === 0 ? 3 : 1 + rnd(`${variants[j]}|w`))), `${k.id}|st|${date}`)[i]!;
            },
            channel: c.channel,
          });
        });
      }
      return out;
    }
    case "geographic_view": {
      const out: BaseRow[] = [];
      for (const c of campaigns) {
        const countries: [string, number][] = customer.currency === "USD" ? [["2840", 0.92], ["2124", 0.05], ["2826", 0.03]] : [["2356", 0.95], ["2784", 0.03], ["2840", 0.02]];
        const cd = campaignDay(c);
        countries.forEach(([geo], i) => {
          out.push({
            row: { geographicView: { resourceName: `customers/${cid}/geographicViews/${geo}~LOCATION_OF_PRESENCE`, countryCriterionId: geo, locationType: "LOCATION_OF_PRESENCE" }, ...campaignRow(c) },
            day: (date) => {
              const d = cd(date);
              return d ? splitDay(d, countries.map(([, wt]) => wt), `${c.id}|geo|${date}`)[i]! : null;
            },
            channel: c.channel,
          });
        });
      }
      return out;
    }
    default:
      throw fail(400, "INVALID_ARGUMENT", "queryError", "INVALID_RESOURCE_NAME", `Sandbox does not support querying '${resource}'. Requested fields: ${fields.slice(0, 3).join(", ")}`);
  }
}

function searchTermVariants(text: string, match: string): string[] {
  if (match === "EXACT") return [text, `${text} near me`];
  if (match === "PHRASE") return [text, `buy ${text}`, `${text} online`];
  return [text, `best ${text}`, `${text} sale`, `${text.split(" ")[0]} store`];
}

const SEGMENT_SPLITS: Record<string, (channel: string | null) => [string, number][]> = {
  "segments.device": () => [["MOBILE", 0.68], ["DESKTOP", 0.27], ["TABLET", 0.05]],
  "segments.ad_network_type": (ch) =>
    ch === "SEARCH" ? [["SEARCH", 0.86], ["SEARCH_PARTNERS", 0.14]] : ch === "PERFORMANCE_MAX" ? [["MIXED", 1]] : ch === "DISPLAY" ? [["CONTENT", 1]] : ch === "DEMAND_GEN" ? [["YOUTUBE", 0.6], ["CONTENT", 0.4]] : [["SEARCH", 1]],
};

function runQuery(w: SandboxWorld, cid: string, query: string): Record<string, unknown>[] {
  const customer = w.google.customers.find((c) => c.id === cid)!;
  const pq = parseGaql(query, customer.timeZone);
  const base = baseRows(w, cid, pq.resource, pq.fields);
  const hasMetrics = pq.fields.some((f) => f.startsWith("metrics."));
  const segDate = pq.fields.includes("segments.date");
  const otherSegs = pq.fields.filter((f) => f.startsWith("segments.") && f !== "segments.date");
  const conversionSeg = otherSegs.some((f) => f.startsWith("segments.conversion_action"));
  const today = todayInTimezone(customer.timeZone);
  const from = pq.dateFrom ?? addDays(today, -29);
  const to = pq.dateTo ? (pq.dateTo > today ? today : pq.dateTo) : today;
  const days = hasMetrics || segDate ? eachDay({ from, to: to < from ? from : to }) : [];
  const out: Record<string, unknown>[] = [];

  for (const b of base) {
    if (!pq.conditions.every((c) => evalCondition(b.row, c))) continue;
    if (!hasMetrics && !segDate) {
      out.push(b.row);
      continue;
    }
    if (!b.day) {
      if (!hasMetrics) out.push(b.row);
      continue;
    }
    const perDate: [string | null, GoogleDay][] = [];
    if (segDate) {
      for (const d of days) {
        const m = b.day(d);
        if (m && m.impressions > 0) perDate.push([d, m]);
      }
    } else {
      const total = sumDays(days.map((d) => b.day!(d)).filter((x): x is GoogleDay => x !== null));
      if (total && total.impressions > 0) perDate.push([null, total]);
    }
    for (const [date, m] of perDate) {
      const segBase: Record<string, unknown> = date ? { date } : {};
      if (conversionSeg) {
        const campaignId = String(getPath(b.row, "campaign.id"));
        const actions: [string, string, string, number, boolean][] = [
          [`customers/${cid}/conversionActions/70${cid.slice(-3)}1`, "Purchase", "PURCHASE", 1, true],
          [`customers/${cid}/conversionActions/70${cid.slice(-3)}2`, "Add to cart", "ADD_TO_CART", 0, false],
          [`customers/${cid}/conversionActions/70${cid.slice(-3)}3`, "Begin checkout", "BEGIN_CHECKOUT", 0, false],
        ];
        const secondary = Math.max(0, m.allConversions - m.conversions);
        const secParts = splitFloat(secondary, [0.65, 0.35]);
        actions.forEach(([res, name, cat, , primary], i) => {
          const conv = primary ? m.conversions : 0;
          const allConv = primary ? m.conversions : secParts[i - 1]!;
          if (!conv && !allConv) return;
          out.push({
            ...b.row,
            segments: { ...segBase, conversionAction: res, conversionActionName: name, conversionActionCategory: cat },
            metrics: { conversions: conv, conversionsValue: primary ? m.value : 0, allConversions: allConv, allConversionsValue: primary ? m.value : 0 },
            _campaign: campaignId,
          });
        });
        continue;
      }
      const splitField = otherSegs.find((f) => SEGMENT_SPLITS[f]);
      if (splitField) {
        const buckets = SEGMENT_SPLITS[splitField]!(b.channel ?? null);
        const parts = splitDay(m, buckets.map(([, wt]) => wt), `${JSON.stringify(getPath(b.row, "campaign.id"))}|${splitField}|${date}`);
        buckets.forEach(([val], i) => {
          if (parts[i]!.impressions <= 0) return;
          const seg = { ...segBase };
          setPath(seg, splitField.replace(/^segments\./, ""), val);
          out.push({ ...b.row, segments: seg, metrics: metricsObj(parts[i]!, b.channel ?? null) });
        });
        continue;
      }
      out.push({ ...b.row, segments: segBase, metrics: metricsObj(m, b.channel ?? null) });
    }
  }

  // ORDER BY / LIMIT
  if (pq.orderBy.length) {
    out.sort((a, b2) => {
      for (const o of pq.orderBy) {
        const va = getPath(a, o.field);
        const vb = getPath(b2, o.field);
        const na = Number(va);
        const nb = Number(vb);
        const cmp = !Number.isNaN(na) && !Number.isNaN(nb) ? na - nb : String(va ?? "").localeCompare(String(vb ?? ""));
        if (cmp !== 0) return o.desc ? -cmp : cmp;
      }
      return 0;
    });
  }
  const limited = pq.limit ? out.slice(0, pq.limit) : out;
  // Projection: only selected fields (plus resource names of selected resources, as the API does).
  return limited.map((r) => {
    const proj: Record<string, unknown> = {};
    for (const f of pq.fields) {
      const v = getPath(r, f);
      if (v !== undefined) setPath(proj, f, v);
    }
    const resKey = camel(pq.resource);
    const resName = getPath(r, `${pq.resource}.resource_name`);
    if (resName !== undefined && proj[resKey] && typeof proj[resKey] === "object") (proj[resKey] as Record<string, unknown>).resourceName = resName;
    return proj;
  });
}

// ======================================================================================
// Mutations
// ======================================================================================

class OpError extends Error {
  constructor(
    public errorCode: Record<string, string>,
    message: string,
  ) {
    super(message);
  }
}

function idFrom(resourceName: string, expectedCollection: string, cid: string): string {
  const m = new RegExp(`^customers/(\\d+)/${expectedCollection}/([^/]+)$`).exec(resourceName ?? "");
  if (!m) throw new OpError({ requestError: "INVALID_RESOURCE_NAME" }, `Malformed resource name '${resourceName}'.`);
  if (m[1] !== cid) throw new OpError({ authorizationError: "USER_PERMISSION_DENIED" }, "Resource belongs to a different customer.");
  return m[2]!;
}

function maskPaths(mask: unknown): string[] {
  return String(mask ?? "")
    .split(",")
    .map((s) => s.trim())
    .filter(Boolean)
    .map((p) => p.replace(/_([a-z])/g, (_, c: string) => c.toUpperCase()));
}

function get(obj: unknown, path: string): unknown {
  let cur = obj;
  for (const k of path.split(".")) {
    if (cur === null || cur === undefined || typeof cur !== "object") return undefined;
    cur = (cur as Record<string, unknown>)[k];
  }
  return cur;
}

const ENABLE_VALUES = ["ENABLED", "PAUSED"];

function checkStatus(v: unknown): string {
  const s = String(v);
  if (!ENABLE_VALUES.includes(s)) throw new OpError({ fieldError: "INVALID_VALUE" }, `Invalid status '${s}'.`);
  return s;
}

function checkMicros(v: unknown, label: string): number {
  const n = Number(v);
  if (!Number.isFinite(n) || n <= 0) throw new OpError({ rangeError: "TOO_LOW" }, `${label} must be greater than 0.`);
  if (n % 10_000 !== 0) throw new OpError({ campaignBudgetError: "NON_MULTIPLE_OF_MINIMUM_CURRENCY_UNIT" }, `${label} must be a multiple of the minimum currency unit (10,000 micros).`);
  return n;
}

const KEYWORD_INVALID = /[!@%^*()=<>{};\\|]/;

function validateKeyword(text: string) {
  if (!text?.trim()) throw new OpError({ criterionError: "KEYWORD_TEXT_IS_EMPTY" }, "Keyword text is empty.");
  if (text.length > 80) throw new OpError({ criterionError: "KEYWORD_TEXT_TOO_LONG" }, `Keyword text '${text.slice(0, 20)}…' is longer than 80 characters.`);
  if (text.trim().split(/\s+/).length > 10) throw new OpError({ criterionError: "KEYWORD_HAS_TOO_MANY_WORDS" }, `Keyword '${text}' has more than 10 words.`);
  if (KEYWORD_INVALID.test(text)) throw new OpError({ criterionError: "KEYWORD_HAS_INVALID_CHARS" }, `Keyword '${text}' contains invalid characters.`);
}

function validateRsa(rsa: Record<string, unknown>) {
  const h = (rsa.headlines as { text: string }[] | undefined) ?? [];
  const d = (rsa.descriptions as { text: string }[] | undefined) ?? [];
  if (h.length < 3) throw new OpError({ adError: "TOO_FEW_HEADLINES" }, "Responsive search ads need at least 3 headlines.");
  if (h.length > 15) throw new OpError({ adError: "TOO_MANY_HEADLINES" }, "Responsive search ads can have at most 15 headlines.");
  if (d.length < 2) throw new OpError({ adError: "TOO_FEW_DESCRIPTIONS" }, "Responsive search ads need at least 2 descriptions.");
  if (d.length > 4) throw new OpError({ adError: "TOO_MANY_DESCRIPTIONS" }, "Responsive search ads can have at most 4 descriptions.");
  for (const x of h) if (x.text.length > 30) throw new OpError({ stringLengthError: "TOO_LONG" }, `Headline '${x.text}' exceeds 30 characters.`);
  for (const x of d) if (x.text.length > 90) throw new OpError({ stringLengthError: "TOO_LONG" }, `Description '${x.text.slice(0, 30)}…' exceeds 90 characters.`);
}

type TempMap = Map<string, string>;
const resolve = (temp: TempMap, name: unknown) => (typeof name === "string" ? temp.get(name) ?? name : (name as string));

interface OpResult {
  resourceName: string;
  resource?: Record<string, unknown>;
}

function applyBidding(c: SGCampaign, obj: Record<string, unknown>) {
  if (obj.manualCpc) {
    c.bidding = "MANUAL_CPC";
    c.targetCpaMicros = null;
    c.targetRoas = null;
  } else if (obj.targetSpend) {
    c.bidding = "MAXIMIZE_CLICKS";
    c.targetCpaMicros = null;
    c.targetRoas = null;
  } else if (obj.maximizeConversions) {
    c.bidding = "MAXIMIZE_CONVERSIONS";
    const t = get(obj, "maximizeConversions.targetCpaMicros");
    c.targetCpaMicros = t !== undefined ? Number(t) : null;
    c.targetRoas = null;
  } else if (obj.maximizeConversionValue) {
    c.bidding = "MAXIMIZE_CONVERSION_VALUE";
    const t = get(obj, "maximizeConversionValue.targetRoas");
    c.targetRoas = t !== undefined ? Number(t) : null;
    c.targetCpaMicros = null;
  } else if (obj.targetCpa) {
    c.bidding = "TARGET_CPA";
    c.targetCpaMicros = Number(get(obj, "targetCpa.targetCpaMicros"));
  } else if (obj.targetRoas) {
    c.bidding = "TARGET_ROAS";
    c.targetRoas = Number(get(obj, "targetRoas.targetRoas"));
  }
}

function applyOperation(w: SandboxWorld, cid: string, service: string, op: Record<string, unknown>, temp: TempMap): OpResult {
  const customer = w.google.customers.find((c) => c.id === cid)!;
  const tz = customer.timeZone;
  const today = todayInTimezone(tz);
  const create = op.create as Record<string, unknown> | undefined;
  const update = op.update as Record<string, unknown> | undefined;
  const remove = op.remove as string | undefined;
  const mask = maskPaths(op.updateMask);
  const tempOf = (obj: Record<string, unknown> | undefined) => (typeof obj?.resourceName === "string" && /\/-\d+$/.test(obj.resourceName) ? obj.resourceName : null);

  switch (service) {
    case "campaignBudgets": {
      if (create) {
        const id = nextId(w, "1100");
        w.google.budgets.push({ id, customerId: cid, name: String(create.name ?? `Budget ${id}`), amountMicros: checkMicros(create.amountMicros, "Budget amount"), deliveryMethod: String(create.deliveryMethod ?? "STANDARD"), explicitlyShared: Boolean(create.explicitlyShared) });
        const name = rn.budget(cid, id);
        const t = tempOf(create);
        if (t) temp.set(t, name);
        return { resourceName: name };
      }
      if (update) {
        const id = idFrom(String(update.resourceName), "campaignBudgets", cid);
        const b = w.google.budgets.find((x) => x.id === id && x.customerId === cid);
        if (!b) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign budget not found.");
        for (const p of mask) {
          if (p === "amountMicros") b.amountMicros = checkMicros(update.amountMicros, "Budget amount");
          else if (p === "name") b.name = String(update.name);
          else if (p === "deliveryMethod") b.deliveryMethod = String(update.deliveryMethod);
        }
        return { resourceName: rn.budget(cid, b.id), resource: { resourceName: rn.budget(cid, b.id), amountMicros: String(b.amountMicros), name: b.name } };
      }
      throw new OpError({ mutateError: "OPERATION_NOT_PERMITTED_FOR_REMOVED_RESOURCE" }, "Removing budgets is not supported in the sandbox.");
    }
    case "campaigns": {
      if (create) {
        const name = String(create.name ?? "").trim();
        if (!name) throw new OpError({ fieldError: "REQUIRED" }, "Campaign name is required.");
        if (w.google.campaigns.some((c) => c.customerId === cid && c.name === name && c.status !== "REMOVED")) throw new OpError({ campaignError: "DUPLICATE_CAMPAIGN_NAME" }, `A campaign named '${name}' already exists.`);
        if (!create.containsEuPoliticalAdvertising) throw new OpError({ fieldError: "REQUIRED" }, "contains_eu_political_advertising is required.");
        const budgetRn = resolve(temp, create.campaignBudget);
        const budgetId = idFrom(String(budgetRn), "campaignBudgets", cid);
        if (!w.google.budgets.some((b) => b.id === budgetId)) throw new OpError({ campaignError: "CAMPAIGN_BUDGET_NOT_FOUND" }, "Campaign budget not found.");
        const channel = String(create.advertisingChannelType ?? "");
        if (!["SEARCH", "DISPLAY", "SHOPPING", "PERFORMANCE_MAX", "DEMAND_GEN", "VIDEO"].includes(channel)) throw new OpError({ campaignError: "INVALID_ADVERTISING_CHANNEL_TYPE" }, `Unsupported channel ${channel}.`);
        if (channel === "SHOPPING" && !get(create, "shoppingSetting.merchantId")) throw new OpError({ campaignError: "SHOPPING_CAMPAIGN_MISSING_MERCHANT_ID" }, "Shopping campaigns require a Merchant Center account id.");
        const status = checkStatus(create.status ?? "PAUSED");
        const id = nextId(w, "2100");
        const c: SGCampaign = {
          id,
          customerId: cid,
          name,
          status,
          channel,
          subType: null,
          bidding: "MANUAL_CPC",
          targetCpaMicros: null,
          targetRoas: null,
          budgetId,
          startDate: String(create.startDate ?? today),
          endDate: create.endDate ? String(create.endDate) : null,
          networkSettings: (create.networkSettings as Record<string, boolean>) ?? null,
          shoppingSetting: (create.shoppingSetting as Record<string, unknown>) ?? null,
          createdDate: today,
          inactive: status === "ENABLED" ? [] : [{ from: today, to: null }],
          perf: { q: 0.85 + Math.random() * 0.3, w: 1 },
        };
        applyBidding(c, create);
        w.google.campaigns.push(c);
        const resName = rn.campaign(cid, id);
        const t = tempOf(create);
        if (t) temp.set(t, resName);
        return { resourceName: resName };
      }
      if (update) {
        const id = idFrom(String(update.resourceName), "campaigns", cid);
        const c = w.google.campaigns.find((x) => x.id === id && x.customerId === cid);
        if (!c || c.status === "REMOVED") throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign not found or removed.");
        let biddingTouched = false;
        for (const p of mask) {
          if (p === "status") applyStatusChange(c, checkStatus(update.status), tz);
          else if (p === "name") c.name = String(update.name);
          else if (p === "startDate" || p === "startDateTime") c.startDate = String(update.startDate ?? update.startDateTime).slice(0, 10);
          else if (p === "endDate" || p === "endDateTime") c.endDate = update.endDate || update.endDateTime ? String(update.endDate ?? update.endDateTime).slice(0, 10) : null;
          else if (p.startsWith("networkSettings")) c.networkSettings = { ...(c.networkSettings ?? {}), ...((update.networkSettings as Record<string, boolean>) ?? {}) };
          else if (/^(manualCpc|targetSpend|maximizeConversions|maximizeConversionValue|targetCpa|targetRoas)/.test(p)) biddingTouched = true;
        }
        if (biddingTouched) applyBidding(c, update);
        return { resourceName: rn.campaign(cid, c.id), resource: campaignObj(w, c) };
      }
      if (remove) {
        const id = idFrom(remove, "campaigns", cid);
        const c = w.google.campaigns.find((x) => x.id === id && x.customerId === cid);
        if (!c) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign not found.");
        if (c.status !== "REMOVED") c.inactive.push({ from: addDays(today, 1), to: null });
        c.status = "REMOVED";
        return { resourceName: remove };
      }
      break;
    }
    case "campaignCriteria": {
      if (create) {
        const campRn = String(resolve(temp, create.campaign));
        const campId = idFrom(campRn, "campaigns", cid);
        if (!w.google.campaigns.some((c) => c.id === campId)) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign not found.");
        const id = nextId(w, "400");
        const kw = create.keyword as { text: string; matchType: string } | undefined;
        if (kw) {
          validateKeyword(kw.text);
          if (w.google.campaignCriteria.some((x) => x.campaignId === campId && x.keyword?.text.toLowerCase() === kw.text.toLowerCase() && x.keyword.matchType === kw.matchType))
            throw new OpError({ criterionError: "CRITERION_ALREADY_EXISTS" }, `Negative keyword '${kw.text}' already exists on this campaign.`);
        }
        w.google.campaignCriteria.push({
          id,
          customerId: cid,
          campaignId: campId,
          type: kw ? "KEYWORD" : create.location ? "LOCATION" : create.language ? "LANGUAGE" : create.device ? "DEVICE" : "UNKNOWN",
          negative: Boolean(create.negative),
          status: "ENABLED",
          keyword: kw,
          location: (create.location as { geoTargetConstant?: string } | undefined)?.geoTargetConstant,
          language: (create.language as { languageConstant?: string } | undefined)?.languageConstant,
          bidModifier: create.bidModifier !== undefined ? Number(create.bidModifier) : null,
        });
        return { resourceName: rn.cc(cid, campId, id) };
      }
      if (remove) {
        const key = idFrom(remove, "campaignCriteria", cid);
        const [campId, critId] = key.split("~");
        const before = w.google.campaignCriteria.length;
        w.google.campaignCriteria = w.google.campaignCriteria.filter((x) => !(x.campaignId === campId && x.id === critId));
        if (before === w.google.campaignCriteria.length) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign criterion not found.");
        return { resourceName: remove };
      }
      break;
    }
    case "adGroups": {
      if (create) {
        const campId = idFrom(String(resolve(temp, create.campaign)), "campaigns", cid);
        const c = w.google.campaigns.find((x) => x.id === campId && x.customerId === cid);
        if (!c) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Campaign not found.");
        if (c.channel === "PERFORMANCE_MAX") throw new OpError({ adGroupError: "CANNOT_ADD_AD_GROUP_OF_TYPE_DSA_TO_CAMPAIGN_WITHOUT_DSA_SETTING" }, "Performance Max campaigns use asset groups, not ad groups.");
        const name = String(create.name ?? "").trim();
        if (!name) throw new OpError({ fieldError: "REQUIRED" }, "Ad group name is required.");
        if (w.google.adGroups.some((g) => g.campaignId === campId && g.name === name && g.status !== "REMOVED")) throw new OpError({ adGroupError: "DUPLICATE_ADGROUP_NAME" }, `An ad group named '${name}' already exists in this campaign.`);
        const status = checkStatus(create.status ?? "PAUSED");
        const id = nextId(w, "1310");
        w.google.adGroups.push({
          id,
          customerId: cid,
          campaignId: campId,
          name,
          status,
          type: String(create.type ?? (c.channel === "SEARCH" ? "SEARCH_STANDARD" : c.channel === "DISPLAY" ? "DISPLAY_STANDARD" : "UNSPECIFIED")),
          cpcBidMicros: create.cpcBidMicros ? Number(create.cpcBidMicros) : null,
          createdDate: today,
          inactive: status === "ENABLED" ? [] : [{ from: today, to: null }],
          perf: { q: 0.85 + Math.random() * 0.3, w: 1 },
        });
        const resName = rn.adGroup(cid, id);
        const t = tempOf(create);
        if (t) temp.set(t, resName);
        return { resourceName: resName };
      }
      if (update) {
        const id = idFrom(String(update.resourceName), "adGroups", cid);
        const g = w.google.adGroups.find((x) => x.id === id && x.customerId === cid);
        if (!g || g.status === "REMOVED") throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad group not found.");
        for (const p of mask) {
          if (p === "status") applyStatusChange(g, checkStatus(update.status), tz);
          else if (p === "name") g.name = String(update.name);
          else if (p === "cpcBidMicros") g.cpcBidMicros = update.cpcBidMicros ? checkMicros(update.cpcBidMicros, "Max CPC") : null;
        }
        return { resourceName: rn.adGroup(cid, g.id), resource: adGroupObj(w, g) };
      }
      if (remove) {
        const id = idFrom(remove, "adGroups", cid);
        const g = w.google.adGroups.find((x) => x.id === id);
        if (!g) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad group not found.");
        g.status = "REMOVED";
        g.inactive.push({ from: addDays(today, 1), to: null });
        return { resourceName: remove };
      }
      break;
    }
    case "adGroupAds": {
      if (create) {
        const agRn = String(resolve(temp, create.adGroup));
        const agId = idFrom(agRn, "adGroups", cid);
        const g = w.google.adGroups.find((x) => x.id === agId);
        if (!g) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad group not found.");
        const ad = (create.ad as Record<string, unknown>) ?? {};
        const rsa = ad.responsiveSearchAd as Record<string, unknown> | undefined;
        if (rsa) {
          validateRsa(rsa);
          if (!(ad.finalUrls as string[] | undefined)?.length) throw new OpError({ adError: "FINAL_URLS_MISSING" }, "Final URL is required.");
        }
        const status = checkStatus(create.status ?? "PAUSED");
        const id = nextId(w, "690");
        w.google.ads.push({
          id,
          customerId: cid,
          adGroupId: agId,
          campaignId: g.campaignId,
          status,
          type: rsa ? "RESPONSIVE_SEARCH_AD" : ad.shoppingProductAd ? "SHOPPING_PRODUCT_AD" : "UNKNOWN",
          finalUrls: (ad.finalUrls as string[]) ?? [],
          headlines: (rsa?.headlines as { text: string }[]) ?? [],
          descriptions: (rsa?.descriptions as { text: string }[]) ?? [],
          path1: (rsa?.path1 as string) ?? null,
          path2: (rsa?.path2 as string) ?? null,
          approval: "UNDER_REVIEW",
          adStrength: rsa ? ((rsa.headlines as unknown[]).length >= 10 ? "EXCELLENT" : (rsa.headlines as unknown[]).length >= 6 ? "GOOD" : "AVERAGE") : "UNSPECIFIED",
          createdDate: today,
          inactive: status === "ENABLED" ? [] : [{ from: today, to: null }],
          perf: { q: 0.9 + Math.random() * 0.2, w: 1 },
        });
        return { resourceName: rn.adGroupAd(cid, agId, id) };
      }
      if (update) {
        const key = idFrom(String(update.resourceName), "adGroupAds", cid);
        const [agId, adId] = key.split("~");
        const ad = w.google.ads.find((x) => x.adGroupId === agId && x.id === adId);
        if (!ad || ad.status === "REMOVED") throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad not found.");
        for (const p of mask) if (p === "status") applyStatusChange(ad, checkStatus(update.status), tz);
        return { resourceName: rn.adGroupAd(cid, ad.adGroupId, ad.id), resource: adGroupAdObj(w, ad) };
      }
      if (remove) {
        const key = idFrom(remove, "adGroupAds", cid);
        const [agId, adId] = key.split("~");
        const ad = w.google.ads.find((x) => x.adGroupId === agId && x.id === adId);
        if (!ad) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad not found.");
        ad.status = "REMOVED";
        ad.inactive.push({ from: addDays(today, 1), to: null });
        return { resourceName: remove };
      }
      break;
    }
    case "ads": {
      if (!update) throw new OpError({ mutateError: "OPERATION_NOT_PERMITTED_FOR_CONTEXT" }, "AdService only supports update.");
      const id = idFrom(String(update.resourceName), "ads", cid);
      const ad = w.google.ads.find((x) => x.id === id && x.customerId === cid);
      if (!ad) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad not found.");
      if (ad.type !== "RESPONSIVE_SEARCH_AD" && mask.some((p) => p.startsWith("responsiveSearchAd"))) throw new OpError({ adError: "CANNOT_MODIFY_AD" }, "Only responsive search ads can be edited in place.");
      const rsa = (update.responsiveSearchAd as Record<string, unknown>) ?? {};
      const next = { headlines: ad.headlines, descriptions: ad.descriptions };
      for (const p of mask) {
        if (p === "responsiveSearchAd.headlines") next.headlines = rsa.headlines as typeof ad.headlines;
        else if (p === "responsiveSearchAd.descriptions") next.descriptions = rsa.descriptions as typeof ad.descriptions;
        else if (p === "responsiveSearchAd.path1") ad.path1 = (rsa.path1 as string) || null;
        else if (p === "responsiveSearchAd.path2") ad.path2 = (rsa.path2 as string) || null;
        else if (p === "finalUrls") ad.finalUrls = update.finalUrls as string[];
      }
      validateRsa(next);
      ad.headlines = next.headlines;
      ad.descriptions = next.descriptions;
      ad.approval = "UNDER_REVIEW";
      return { resourceName: rn.ad(cid, ad.id) };
    }
    case "adGroupCriteria": {
      if (create) {
        const agId = idFrom(String(resolve(temp, create.adGroup)), "adGroups", cid);
        const g = w.google.adGroups.find((x) => x.id === agId);
        if (!g) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Ad group not found.");
        if (create.listingGroup) return { resourceName: rn.agc(cid, agId, nextId(w, "3900")) };
        const kw = create.keyword as { text: string; matchType: string } | undefined;
        if (!kw) throw new OpError({ criterionError: "CRITERION_TYPE_NOT_SUPPORTED" }, "Only keyword criteria are supported in the sandbox.");
        validateKeyword(kw.text);
        if (!["EXACT", "PHRASE", "BROAD"].includes(kw.matchType)) throw new OpError({ fieldError: "INVALID_VALUE" }, `Invalid match type ${kw.matchType}.`);
        const negative = Boolean(create.negative);
        if (w.google.criteria.some((k) => k.adGroupId === agId && k.status !== "REMOVED" && k.negative === negative && k.text.toLowerCase() === kw.text.toLowerCase().trim() && k.matchType === kw.matchType))
          throw new OpError({ criterionError: "CRITERION_ALREADY_EXISTS" }, `Keyword '${kw.text}' (${kw.matchType}) already exists in this ad group.`);
        const status = negative ? "ENABLED" : checkStatus(create.status ?? "ENABLED");
        const id = nextId(w, "3900");
        w.google.criteria.push({
          id,
          customerId: cid,
          adGroupId: agId,
          campaignId: g.campaignId,
          text: kw.text.trim(),
          matchType: kw.matchType,
          negative,
          status,
          cpcBidMicros: create.cpcBidMicros ? Number(create.cpcBidMicros) : null,
          qualityScore: null,
          createdDate: today,
          inactive: status === "ENABLED" ? [] : [{ from: today, to: null }],
          perf: { q: 0.8 + Math.random() * 0.3, w: 0.6 + Math.random() },
        });
        return { resourceName: rn.agc(cid, agId, id) };
      }
      if (update) {
        const key = idFrom(String(update.resourceName), "adGroupCriteria", cid);
        const [agId, critId] = key.split("~");
        const k = w.google.criteria.find((x) => x.adGroupId === agId && x.id === critId);
        if (!k || k.status === "REMOVED") throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Keyword not found.");
        for (const p of mask) {
          if (p === "status") applyStatusChange(k, checkStatus(update.status), tz);
          else if (p === "cpcBidMicros") k.cpcBidMicros = update.cpcBidMicros ? checkMicros(update.cpcBidMicros, "Max CPC") : null;
        }
        return { resourceName: rn.agc(cid, agId!, critId!), resource: criterionObj(w, k) };
      }
      if (remove) {
        const key = idFrom(remove, "adGroupCriteria", cid);
        const [agId, critId] = key.split("~");
        const k = w.google.criteria.find((x) => x.adGroupId === agId && x.id === critId);
        if (!k) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Keyword not found.");
        k.status = "REMOVED";
        k.inactive.push({ from: addDays(today, 1), to: null });
        return { resourceName: remove };
      }
      break;
    }
    case "assetGroups": {
      if (create) {
        const campId = idFrom(String(resolve(temp, create.campaign)), "campaigns", cid);
        const id = nextId(w, "6500");
        w.google.assetGroups.push({
          id,
          customerId: cid,
          campaignId: campId,
          name: String(create.name ?? `Asset group ${id}`),
          status: checkStatus(create.status ?? "ENABLED"),
          finalUrls: (create.finalUrls as string[]) ?? [],
          path1: null,
          path2: null,
          adStrength: "PENDING",
          createdDate: today,
          inactive: [],
          perf: { q: 0.9 + Math.random() * 0.2, w: 1 },
        });
        const resName = rn.assetGroup(cid, id);
        const t = tempOf(create);
        if (t) temp.set(t, resName);
        return { resourceName: resName };
      }
      if (update) {
        const id = idFrom(String(update.resourceName), "assetGroups", cid);
        const g = w.google.assetGroups.find((x) => x.id === id);
        if (!g) throw new OpError({ mutateError: "RESOURCE_NOT_FOUND" }, "Asset group not found.");
        for (const p of mask) {
          if (p === "status") applyStatusChange(g, checkStatus(update.status), tz);
          else if (p === "name") g.name = String(update.name);
          else if (p === "finalUrls") g.finalUrls = update.finalUrls as string[];
        }
        return { resourceName: rn.assetGroup(cid, g.id) };
      }
      break;
    }
    case "assets": {
      if (create) {
        const id = nextId(w, "7700");
        const text = get(create, "textAsset.text");
        const yt = get(create, "youtubeVideoAsset.youtubeVideoId");
        const img = get(create, "imageAsset.data");
        if (img !== undefined && !String(img).length) throw new OpError({ assetError: "IMAGE_DATA_MISSING" }, "Image asset data is empty.");
        w.google.assets.push({
          id,
          customerId: cid,
          name: (create.name as string) ?? null,
          type: text !== undefined ? "TEXT" : yt !== undefined ? "YOUTUBE_VIDEO" : "IMAGE",
          text: text !== undefined ? String(text) : undefined,
          youtubeVideoId: yt !== undefined ? String(yt) : undefined,
          imageUrl: img !== undefined ? sandboxMediaUrl("", `gasset-${id}`) : undefined,
          width: img !== undefined ? 1200 : undefined,
          height: img !== undefined ? 628 : undefined,
        });
        const resName = rn.asset(cid, id);
        const t = tempOf(create);
        if (t) temp.set(t, resName);
        return { resourceName: resName };
      }
      break;
    }
    case "assetGroupAssets": {
      if (create) {
        const agId = idFrom(String(resolve(temp, create.assetGroup)), "assetGroups", cid);
        const assetId = idFrom(String(resolve(temp, create.asset)), "assets", cid);
        const fieldType = String(create.fieldType);
        w.google.assetGroupAssets.push({ assetGroupId: agId, assetId, customerId: cid, fieldType, status: "ENABLED" });
        return { resourceName: rn.aga(cid, agId, assetId, fieldType) };
      }
      if (remove) {
        const key = idFrom(remove, "assetGroupAssets", cid);
        const [agId, assetId, ft] = key.split("~");
        w.google.assetGroupAssets = w.google.assetGroupAssets.filter((l) => !(l.assetGroupId === agId && l.assetId === assetId && l.fieldType === ft));
        return { resourceName: remove };
      }
      break;
    }
  }
  throw new OpError({ mutateError: "OPERATION_NOT_PERMITTED_FOR_CONTEXT" }, `Unsupported operation on ${service}.`);
}

const MUTATE_OP_SERVICE: Record<string, [string, string]> = {
  campaignBudgetOperation: ["campaignBudgets", "campaignBudgetResult"],
  campaignOperation: ["campaigns", "campaignResult"],
  campaignCriterionOperation: ["campaignCriteria", "campaignCriterionResult"],
  adGroupOperation: ["adGroups", "adGroupResult"],
  adGroupAdOperation: ["adGroupAds", "adGroupAdResult"],
  adGroupCriterionOperation: ["adGroupCriteria", "adGroupCriterionResult"],
  adOperation: ["ads", "adResult"],
  assetOperation: ["assets", "assetResult"],
  assetGroupOperation: ["assetGroups", "assetGroupResult"],
  assetGroupAssetOperation: ["assetGroupAssets", "assetGroupAssetResult"],
};

const RESOURCE_KEY: Record<string, string> = {
  campaignBudgets: "campaignBudget",
  campaigns: "campaign",
  campaignCriteria: "campaignCriterion",
  adGroups: "adGroup",
  adGroupAds: "adGroupAd",
  adGroupCriteria: "adGroupCriterion",
  ads: "ad",
  assets: "asset",
  assetGroups: "assetGroup",
  assetGroupAssets: "assetGroupAsset",
};

// ======================================================================================
// HTTP handler
// ======================================================================================

export function createGoogleSandboxFetch(opts: SandboxOptions): FetchLike {
  return async (input, init) => {
    const url = new URL(typeof input === "string" ? input : input.toString());
    const versionMatch = /^\/(v\d+)\//.exec(url.pathname);
    const apiVersion = versionMatch?.[1] ?? "v26";
    try {
      const w = loadWorld(opts.dir, opts.appUrl);
      const headers = new Headers(init?.headers);
      const method = (init?.method ?? "GET").toUpperCase();
      const bodyText = typeof init?.body === "string" ? init.body : "";

      // ---- OAuth ----
      if (url.hostname === "oauth2.googleapis.com") {
        const p = Object.fromEntries(new URLSearchParams(bodyText));
        if (url.pathname === "/revoke") {
          w.google.refreshTokens = w.google.refreshTokens.filter((t) => t !== p.token);
          saveWorld(opts.dir, w);
          return respond(200, {});
        }
        if (p.grant_type === "authorization_code") {
          if (!p.code || !w.google.codes[p.code]) return respond(400, { error: "invalid_grant", error_description: "Malformed auth code." });
          if (!p.code_verifier) return respond(400, { error: "invalid_request", error_description: "code_verifier is required (PKCE)." });
          delete w.google.codes[p.code];
          const refresh = `sbx_grt_${randomBytes(20).toString("hex")}`;
          w.google.refreshTokens.push(refresh);
          saveWorld(opts.dir, w);
          return respond(200, { access_token: `sbx_gat_${randomBytes(20).toString("hex")}`, expires_in: 3599, refresh_token: refresh, scope: "https://www.googleapis.com/auth/adwords openid https://www.googleapis.com/auth/userinfo.email", token_type: "Bearer" });
        }
        if (p.grant_type === "refresh_token") {
          if (!w.google.refreshTokens.includes(p.refresh_token ?? "")) return respond(400, { error: "invalid_grant", error_description: "Token has been expired or revoked." });
          return respond(200, { access_token: `sbx_gat_${randomBytes(20).toString("hex")}`, expires_in: 3599, scope: "https://www.googleapis.com/auth/adwords", token_type: "Bearer" });
        }
        return respond(400, { error: "unsupported_grant_type" });
      }
      if (url.hostname === "openidconnect.googleapis.com") {
        if (!headers.get("authorization")?.startsWith("Bearer sbx_gat_")) return respond(401, { error: "invalid_token" });
        return respond(200, { sub: w.google.user.sub, email: w.google.user.email, email_verified: true, name: w.google.user.name });
      }
      if (url.hostname !== "googleads.googleapis.com") throw fail(404, "NOT_FOUND", "requestError", "UNKNOWN", `Sandbox: unexpected host ${url.hostname}`);

      // ---- Google Ads API ----
      if (!headers.get("authorization")?.startsWith("Bearer sbx_gat_")) throw fail(401, "UNAUTHENTICATED", "authenticationError", "OAUTH_TOKEN_INVALID", "Request had invalid authentication credentials.");
      if (!headers.get("developer-token")) throw fail(401, "UNAUTHENTICATED", "authenticationError", "DEVELOPER_TOKEN_PARAMETER_MISSING", "Developer token is missing.");
      const path = url.pathname.replace(/^\/v\d+\//, "");
      if (path === "customers:listAccessibleCustomers" && method === "GET") {
        return respond(200, { resourceNames: w.google.customers.filter((c) => c.directAccess).map((c) => rn.customer(c.id)) });
      }
      const m = /^customers\/(\d{10})\/(googleAds:search|googleAds:searchStream|googleAds:mutate|([a-zA-Z]+):mutate)$/.exec(path);
      if (!m || method !== "POST") throw fail(404, "NOT_FOUND", "requestError", "UNKNOWN", `Sandbox: unsupported endpoint ${method} ${path}`);
      const cid = m[1]!;
      const customer = w.google.customers.find((c) => c.id === cid);
      if (!customer) throw fail(403, "PERMISSION_DENIED", "authorizationError", "USER_PERMISSION_DENIED", "User doesn't have permission to access customer.");
      const login = headers.get("login-customer-id");
      const allowed = customer.directAccess && (!login || login === cid) ? true : customer.managerId !== null && login === customer.managerId;
      if (!allowed) {
        throw fail(
          403,
          "PERMISSION_DENIED",
          "authorizationError",
          "USER_PERMISSION_DENIED",
          "User doesn't have permission to access customer. Note: If you're accessing a client customer, the manager's customer id must be set in the 'login-customer-id' header.",
        );
      }
      if (customer.manager && /googleAds:search/.test(m[2]!)) {
        // Managers have no campaigns; metrics queries return nothing but structure queries are allowed.
      }
      const body = bodyText ? (JSON.parse(bodyText) as Record<string, unknown>) : {};

      if (m[2] === "googleAds:search" || m[2] === "googleAds:searchStream") {
        const rows = runQuery(w, cid, String(body.query ?? ""));
        if (m[2] === "googleAds:searchStream") {
          const batches: unknown[] = [];
          for (let i = 0; i < Math.max(1, rows.length); i += 10_000) batches.push({ results: rows.slice(i, i + 10_000), requestId: randomBytes(6).toString("hex") });
          return respond(200, batches);
        }
        const offset = body.pageToken ? Number(Buffer.from(String(body.pageToken), "base64url").toString()) : 0;
        const page = rows.slice(offset, offset + 10_000);
        const res: Record<string, unknown> = { results: page };
        if (offset + 10_000 < rows.length) res.nextPageToken = Buffer.from(String(offset + 10_000)).toString("base64url");
        return respond(200, res);
      }

      // ---- mutate ----
      const validateOnly = Boolean(body.validateOnly);
      const partialFailure = Boolean(body.partialFailure);
      const working = structuredClone(w);
      const temp: TempMap = new Map();
      const errors: GError["errors"] = [];

      if (m[2] === "googleAds:mutate") {
        const ops = (body.mutateOperations as Record<string, Record<string, unknown>>[]) ?? [];
        const responses: Record<string, unknown>[] = [];
        ops.forEach((wrapper, index) => {
          const [key, op] = Object.entries(wrapper)[0] ?? [];
          const mapping = key ? MUTATE_OP_SERVICE[key] : undefined;
          try {
            if (!mapping || !op) throw new OpError({ mutateError: "OPERATION_NOT_PERMITTED_FOR_CONTEXT" }, `Unsupported mutate operation ${key}.`);
            const r = applyOperation(working, cid, mapping[0], op, temp);
            responses.push({ [mapping[1]]: { resourceName: r.resourceName } });
          } catch (e) {
            if (!(e instanceof OpError)) throw e;
            errors.push({ errorCode: e.errorCode, message: e.message, location: { fieldPathElements: [{ fieldName: "mutate_operations", index }] } });
            responses.push({});
          }
        });
        if (errors.length && !partialFailure) throw new GError(400, "INVALID_ARGUMENT", errors);
        if (!validateOnly) saveWorld(opts.dir, working);
        if (validateOnly) return respond(200, {});
        return respond(200, { mutateOperationResponses: responses, ...(errors.length ? { partialFailureError: errorBody(apiVersion, new GError(400, "INVALID_ARGUMENT", errors)).error } : {}) });
      }

      const service = m[3]!;
      const ops = (body.operations as Record<string, unknown>[]) ?? [];
      const results: Record<string, unknown>[] = [];
      ops.forEach((op, index) => {
        try {
          const r = applyOperation(working, cid, service, op, temp);
          const item: Record<string, unknown> = { resourceName: r.resourceName };
          if (body.responseContentType === "MUTABLE_RESOURCE" && r.resource && RESOURCE_KEY[service]) item[RESOURCE_KEY[service]!] = r.resource;
          results.push(item);
        } catch (e) {
          if (!(e instanceof OpError)) throw e;
          errors.push({ errorCode: e.errorCode, message: e.message, location: { fieldPathElements: [{ fieldName: "operations", index }] } });
          results.push({});
        }
      });
      if (errors.length && !partialFailure) throw new GError(400, "INVALID_ARGUMENT", errors);
      if (validateOnly) return respond(200, {});
      saveWorld(opts.dir, working);
      return respond(200, { results, ...(errors.length ? { partialFailureError: errorBody(apiVersion, new GError(400, "INVALID_ARGUMENT", errors)).error } : {}) });
    } catch (e) {
      if (e instanceof GError) return respond(e.httpStatus, errorBody(apiVersion, e));
      if (e instanceof OpError) return respond(400, errorBody(apiVersion, new GError(400, "INVALID_ARGUMENT", [{ errorCode: e.errorCode, message: e.message }])));
      return respond(500, { error: { code: 500, message: e instanceof Error ? e.message : "Sandbox internal error", status: "INTERNAL" } });
    }
  };
}

/** Issues a one-time sandbox OAuth authorization code (used by the sandbox consent page). */
export function issueGoogleSandboxCode(opts: SandboxOptions): string {
  const w = loadWorld(opts.dir, opts.appUrl);
  const code = `sbxgcode_${randomBytes(16).toString("hex")}`;
  w.google.codes[code] = Date.now();
  saveWorld(opts.dir, w);
  return code;
}

import { dailyInsights, googleCampaigns, googleKeywords, googleSearchTerms, metaCampaigns, adAccounts, googleAdGroups } from "@adcontrol/database";
import {
  addDays,
  detectAnomalies,
  eachDay,
  percentChange,
  withDerived,
  type BaseMetrics,
  type DateRange,
  type ExchangeRate,
  type MetricsWithDerived,
  type Platform,
  type RateLookup,
  aggregateImpressionShare,
} from "@adcontrol/shared";
import type { AnalyticsFilters } from "@adcontrol/validation";
import { and, eq, gte, inArray, isNull, lte, sql } from "drizzle-orm";
import type { AppContext } from "../context";
import { breakdownKeyPattern } from "../integrations/meta/meta.sync";
import { buildRateLookup } from "./fx.service";
import { resolveScope, type ResolvedScope, type ScopeAccount } from "./scope.service";

type Ctx = Pick<AppContext, "db" | "redis">;

export const ATTRIBUTION_NOTES = {
  meta: "Meta: purchases & purchase value reported by Meta using each ad account's attribution setting (default 7-day click / 1-day view), attributed to the impression date.",
  google: "Google Ads: primary conversion actions ('Conversions' column), data-driven or account attribution model, attributed to the interaction date. Conversions can still change for up to 30–90 days.",
  blended:
    "Blended totals add platform-reported conversions. Each platform attributes independently, so the same order can be counted by both; use store/analytics data for de-duplicated revenue.",
} as const;

export interface DailyCampaignRow {
  adAccountId: string;
  platform: Platform;
  campaignExternalId: string;
  date: string;
  currency: string;
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
  linkClicks: number;
  landingPageViews: number;
  addsToCart: number;
  initiateCheckouts: number;
  reach: number;
  isFinal: boolean;
}

export interface CampaignInfo {
  platform: Platform;
  adAccountId: string;
  externalId: string;
  id: string;
  name: string;
  objective: string | null;
  status: string;
  deliveryStatus: string | null;
}

/** Campaign-level daily rows (never account level → no double counting). */
export async function loadCampaignDaily(ctx: Pick<AppContext, "db">, accountIds: string[], range: DateRange, campaignExternalIds: string[] = []): Promise<DailyCampaignRow[]> {
  if (!accountIds.length) return [];
  const rows = await ctx.db
    .select({
      adAccountId: dailyInsights.adAccountId,
      platform: dailyInsights.platform,
      campaignExternalId: dailyInsights.entityExternalId,
      date: dailyInsights.date,
      currency: dailyInsights.currency,
      spend: sql<string>`sum(${dailyInsights.spend})`,
      impressions: sql<string>`sum(${dailyInsights.impressions})`,
      clicks: sql<string>`sum(${dailyInsights.clicks})`,
      conversions: sql<string>`sum(${dailyInsights.conversions})`,
      conversionValue: sql<string>`sum(${dailyInsights.conversionValue})`,
      linkClicks: sql<string>`coalesce(sum(${dailyInsights.linkClicks}),0)`,
      landingPageViews: sql<string>`coalesce(sum(${dailyInsights.landingPageViews}),0)`,
      addsToCart: sql<string>`coalesce(sum(${dailyInsights.addsToCart}),0)`,
      initiateCheckouts: sql<string>`coalesce(sum(${dailyInsights.initiateCheckouts}),0)`,
      reach: sql<string>`coalesce(sum(${dailyInsights.reach}),0)`,
      isFinal: sql<boolean>`bool_and(${dailyInsights.isFinal})`,
    })
    .from(dailyInsights)
    .where(
      and(
        inArray(dailyInsights.adAccountId, accountIds),
        eq(dailyInsights.level, "campaign"),
        eq(dailyInsights.breakdownKey, ""),
        gte(dailyInsights.date, range.from),
        lte(dailyInsights.date, range.to),
        campaignExternalIds.length ? inArray(dailyInsights.entityExternalId, campaignExternalIds) : undefined,
      ),
    )
    .groupBy(dailyInsights.adAccountId, dailyInsights.platform, dailyInsights.entityExternalId, dailyInsights.date, dailyInsights.currency);
  return rows.map((r) => ({
    ...r,
    spend: Number(r.spend),
    impressions: Number(r.impressions),
    clicks: Number(r.clicks),
    conversions: Number(r.conversions),
    conversionValue: Number(r.conversionValue),
    linkClicks: Number(r.linkClicks),
    landingPageViews: Number(r.landingPageViews),
    addsToCart: Number(r.addsToCart),
    initiateCheckouts: Number(r.initiateCheckouts),
    reach: Number(r.reach),
  }));
}

export async function loadCampaignInfo(ctx: Pick<AppContext, "db">, accountIds: string[]): Promise<Map<string, CampaignInfo>> {
  const map = new Map<string, CampaignInfo>();
  if (!accountIds.length) return map;
  const meta = await ctx.db
    .select({ id: metaCampaigns.id, adAccountId: metaCampaigns.adAccountId, externalId: metaCampaigns.externalId, name: metaCampaigns.name, objective: metaCampaigns.objective, status: metaCampaigns.status, delivery: metaCampaigns.effectiveStatus })
    .from(metaCampaigns)
    .where(inArray(metaCampaigns.adAccountId, accountIds));
  for (const c of meta) map.set(`${c.adAccountId}|${c.externalId}`, { platform: "meta", adAccountId: c.adAccountId, externalId: c.externalId, id: c.id, name: c.name, objective: c.objective, status: c.status, deliveryStatus: c.delivery });
  const google = await ctx.db
    .select({ id: googleCampaigns.id, adAccountId: googleCampaigns.adAccountId, externalId: googleCampaigns.externalId, name: googleCampaigns.name, objective: googleCampaigns.advertisingChannelType, status: googleCampaigns.status, delivery: googleCampaigns.primaryStatus })
    .from(googleCampaigns)
    .where(inArray(googleCampaigns.adAccountId, accountIds));
  for (const c of google) map.set(`${c.adAccountId}|${c.externalId}`, { platform: "google", adAccountId: c.adAccountId, externalId: c.externalId, id: c.id, name: c.name, objective: c.objective, status: c.status, deliveryStatus: c.delivery });
  return map;
}

// ------------------------------------------------------------------ conversion

export interface CurrencyDisclosure {
  reportingCurrency: string;
  ratesUsed: ExchangeRate[];
  missingCurrencies: string[];
  /** true when some spend/value could not be converted and is excluded from converted totals */
  incomplete: boolean;
  nativeCurrencies: string[];
}

class Converter {
  readonly used = new Map<string, ExchangeRate>();
  readonly missing = new Set<string>();
  constructor(
    private readonly lookup: RateLookup,
    private readonly target: string,
  ) {}
  convert(amount: number, currency: string, date: string): number | null {
    if (!amount) return 0;
    if (currency === this.target) return amount;
    const r = this.lookup.find(currency, this.target, date);
    if (!r) {
      this.missing.add(currency);
      return null;
    }
    this.used.set(`${r.base}:${r.quote}:${r.rateDate}`, r);
    return amount * r.rate;
  }
  disclosure(native: string[]): CurrencyDisclosure {
    // Keep the disclosure readable: most recent rate per pair + the oldest one (range).
    const byPair = new Map<string, ExchangeRate[]>();
    for (const r of this.used.values()) {
      const k = `${r.base}:${r.quote}`;
      byPair.set(k, [...(byPair.get(k) ?? []), r]);
    }
    const ratesUsed = [...byPair.values()].flatMap((list) => {
      const sorted = list.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
      return sorted.length > 1 ? [sorted[0]!, sorted[sorted.length - 1]!] : sorted;
    });
    return { reportingCurrency: this.target, ratesUsed, missingCurrencies: [...this.missing], incomplete: this.missing.size > 0, nativeCurrencies: native };
  }
}

export interface ConvertedRow extends DailyCampaignRow {
  spendConv: number;
  valueConv: number;
  convertible: boolean;
}

export async function convertRows(ctx: Ctx, rows: DailyCampaignRow[], target: string, to: string) {
  const currencies = [...new Set(rows.map((r) => r.currency))];
  const lookup = await buildRateLookup(ctx, currencies, target, to);
  const conv = new Converter(lookup, target);
  const out: ConvertedRow[] = rows.map((r) => {
    const s = conv.convert(r.spend, r.currency, r.date);
    const v = conv.convert(r.conversionValue, r.currency, r.date);
    return { ...r, spendConv: s ?? 0, valueConv: v ?? 0, convertible: s !== null && v !== null };
  });
  return { rows: out, disclosure: conv.disclosure(currencies) };
}

export function aggregate(rows: ConvertedRow[]): MetricsWithDerived & { linkClicks: number; landingPageViews: number; addsToCart: number; initiateCheckouts: number } {
  const base: BaseMetrics = { spend: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 };
  let linkClicks = 0,
    lpv = 0,
    atc = 0,
    ic = 0;
  for (const r of rows) {
    base.impressions += r.impressions;
    base.clicks += r.clicks;
    base.conversions += r.conversions;
    if (r.convertible) {
      base.spend += r.spendConv;
      base.conversionValue += r.valueConv;
    }
    linkClicks += r.linkClicks;
    lpv += r.landingPageViews;
    atc += r.addsToCart;
    ic += r.initiateCheckouts;
  }
  base.spend = round2(base.spend);
  base.conversionValue = round2(base.conversionValue);
  base.conversions = Math.round(base.conversions * 100) / 100;
  return { ...withDerived(base), linkClicks, landingPageViews: lpv, addsToCart: atc, initiateCheckouts: ic };
}

const round2 = (n: number) => Math.round(n * 100) / 100;

function changes(cur: MetricsWithDerived, prev: MetricsWithDerived | null) {
  if (!prev) return null;
  const keys = ["spend", "impressions", "clicks", "conversions", "conversionValue", "ctr", "cpc", "cpm", "cpa", "roas", "conversionRate"] as const;
  return Object.fromEntries(keys.map((k) => [k, percentChange(cur[k] as number | null, prev[k] as number | null)])) as Record<(typeof keys)[number], number | null>;
}

function filterByObjective(rows: DailyCampaignRow[], info: Map<string, CampaignInfo>, objective: string | null) {
  if (!objective) return rows;
  return rows.filter((r) => info.get(`${r.adAccountId}|${r.campaignExternalId}`)?.objective === objective);
}

export const OBJECTIVE_LABELS: Record<string, string> = {
  OUTCOME_SALES: "Sales",
  OUTCOME_LEADS: "Leads",
  OUTCOME_TRAFFIC: "Traffic",
  OUTCOME_AWARENESS: "Awareness",
  OUTCOME_ENGAGEMENT: "Engagement",
  OUTCOME_APP_PROMOTION: "App promotion",
  SEARCH: "Search",
  SHOPPING: "Shopping",
  PERFORMANCE_MAX: "Performance Max",
  DISPLAY: "Display",
  DEMAND_GEN: "Demand Gen",
  VIDEO: "Video",
  MULTI_CHANNEL: "App",
};

// ------------------------------------------------------------------ public API

export interface ScopeSummary {
  range: DateRange;
  previous: DateRange | null;
  reportingCurrency: string;
  timezone: string;
  accounts: number;
  platforms: Platform[];
}

export function scopeSummary(scope: ResolvedScope): ScopeSummary {
  return {
    range: scope.range,
    previous: scope.previous,
    reportingCurrency: scope.reportingCurrency,
    timezone: scope.timezone,
    accounts: scope.accounts.length,
    platforms: [...new Set(scope.accounts.map((a) => a.platform))],
  };
}

async function loadScoped(ctx: Ctx, scope: ResolvedScope, range: DateRange, info: Map<string, CampaignInfo>) {
  const rows = filterByObjective(await loadCampaignDaily(ctx, scope.accountIds, range, scope.campaignIds), info, scope.objective);
  return convertRows(ctx, rows, scope.reportingCurrency, range.to);
}

export async function getOverview(ctx: Ctx, filters: Partial<AnalyticsFilters>) {
  const scope = await resolveScope(ctx, filters);
  const info = await loadCampaignInfo(ctx, scope.accountIds);
  const cur = await loadScoped(ctx, scope, scope.range, info);
  const prev = scope.previous ? await loadScoped(ctx, scope, scope.previous, info) : null;
  const accById = new Map(scope.accounts.map((a) => [a.id, a]));

  const totals = aggregate(cur.rows);
  const prevTotals = prev ? aggregate(prev.rows) : null;

  // time series
  const days = eachDay(scope.range);
  const byDay = groupBy(cur.rows, (r) => r.date);
  const series = days.map((d) => {
    const list = byDay.get(d) ?? [];
    const m = aggregate(list);
    const meta = aggregate(list.filter((r) => r.platform === "meta"));
    const google = aggregate(list.filter((r) => r.platform === "google"));
    return {
      date: d,
      spend: m.spend,
      conversions: m.conversions,
      conversionValue: m.conversionValue,
      clicks: m.clicks,
      impressions: m.impressions,
      roas: m.roas,
      cpa: m.cpa,
      ctr: m.ctr,
      metaSpend: meta.spend,
      googleSpend: google.spend,
      metaConversions: meta.conversions,
      googleConversions: google.conversions,
      metaValue: meta.conversionValue,
      googleValue: google.conversionValue,
      isFinal: list.every((r) => r.isFinal),
    };
  });

  const byPlatform = (["meta", "google"] as Platform[])
    .map((p) => {
      const rows = cur.rows.filter((r) => r.platform === p);
      const prevRows = prev?.rows.filter((r) => r.platform === p) ?? null;
      const m = aggregate(rows);
      return { platform: p, metrics: m, change: prevRows ? changes(m, aggregate(prevRows)) : null, attribution: ATTRIBUTION_NOTES[p] };
    })
    .filter((x) => scope.accounts.some((a) => a.platform === x.platform));

  const brandKey = (r: DailyCampaignRow) => accById.get(r.adAccountId)?.brandId ?? "unassigned";
  const byBrand = [...groupBy(cur.rows, brandKey)].map(([brandId, rows]) => {
    const a = scope.accounts.find((x) => (x.brandId ?? "unassigned") === brandId);
    const prevRows = prev?.rows.filter((r) => brandKey(r) === brandId) ?? null;
    const m = aggregate(rows);
    return { brandId, brandName: a?.brandName ?? "Unassigned", color: a?.brandColor ?? "#94a3b8", metrics: m, change: prevRows ? changes(m, aggregate(prevRows)) : null };
  });

  const byAccount = [...groupBy(cur.rows, (r) => r.adAccountId)].map(([id, rows]) => {
    const a = accById.get(id)!;
    return { adAccountId: id, name: a.name, platform: a.platform, currency: a.currency, brandName: a.brandName, metrics: aggregate(rows), nativeSpend: round2(rows.reduce((s, r) => s + r.spend, 0)) };
  });

  const campaignAgg = [...groupBy(cur.rows, (r) => `${r.adAccountId}|${r.campaignExternalId}`)].map(([key, rows]) => {
    const ci = info.get(key);
    const a = accById.get(rows[0]!.adAccountId)!;
    return {
      key,
      id: ci?.id ?? null,
      platform: rows[0]!.platform,
      name: ci?.name ?? rows[0]!.campaignExternalId,
      externalId: rows[0]!.campaignExternalId,
      accountName: a.name,
      brandName: a.brandName,
      objective: ci?.objective ?? null,
      status: ci?.status ?? null,
      deliveryStatus: ci?.deliveryStatus ?? null,
      metrics: aggregate(rows),
    };
  });
  const withSpend = campaignAgg.filter((c) => c.metrics.spend > 0);
  const minSpend = totals.spend * 0.01;
  const ranked = withSpend.filter((c) => c.metrics.spend >= minSpend);
  const topCampaigns = [...ranked].sort((a, b) => (b.metrics.roas ?? -1) - (a.metrics.roas ?? -1) || b.metrics.spend - a.metrics.spend).slice(0, 8);
  const worstCampaigns = [...ranked].sort((a, b) => (a.metrics.roas ?? -1) - (b.metrics.roas ?? -1) || b.metrics.spend - a.metrics.spend).slice(0, 8);
  const topSpenders = [...withSpend].sort((a, b) => b.metrics.spend - a.metrics.spend).slice(0, 10);

  const byObjective = [...groupBy(cur.rows, (r) => info.get(`${r.adAccountId}|${r.campaignExternalId}`)?.objective ?? "UNKNOWN")].map(([objective, rows]) => ({
    objective,
    label: OBJECTIVE_LABELS[objective] ?? objective,
    platform: rows[0]!.platform,
    metrics: aggregate(rows),
  }));

  // Funnel (Meta exposes LPV/ATC/IC; Google conversions only)
  const funnel = {
    impressions: totals.impressions,
    clicks: totals.clicks,
    linkClicks: totals.linkClicks,
    landingPageViews: totals.landingPageViews,
    addsToCart: totals.addsToCart,
    initiateCheckouts: totals.initiateCheckouts,
    conversions: totals.conversions,
    note: "Landing page views, adds to cart and checkouts are Meta-reported events; Google contributes impressions, clicks and conversions.",
  };

  // anomalies on daily spend / CPA
  const spendSeries = series.map((s) => s.spend);
  const anomalies = [
    ...detectAnomalies(spendSeries).map((a) => ({ date: series[a.index]!.date, metric: "spend", z: a.z, value: spendSeries[a.index]! })),
    ...detectAnomalies(series.map((s) => s.cpa ?? 0)).map((a) => ({ date: series[a.index]!.date, metric: "cpa", z: a.z, value: series[a.index]!.cpa ?? 0 })),
  ].filter((a) => series.find((s) => s.date === a.date)?.spend);

  const freshness = await dataFreshness(ctx, scope.accountIds);
  return {
    scope: scopeSummary(scope),
    totals,
    previousTotals: prevTotals,
    change: changes(totals, prevTotals),
    series,
    byPlatform,
    byBrand: byBrand.sort((a, b) => b.metrics.spend - a.metrics.spend),
    byAccount: byAccount.sort((a, b) => b.metrics.spend - a.metrics.spend),
    byObjective: byObjective.sort((a, b) => b.metrics.spend - a.metrics.spend),
    topCampaigns,
    worstCampaigns,
    topSpenders,
    funnel,
    anomalies,
    currency: cur.disclosure,
    attribution: ATTRIBUTION_NOTES,
    freshness,
    hasPreliminaryData: cur.rows.some((r) => !r.isFinal),
  };
}

export async function dataFreshness(ctx: Pick<AppContext, "db">, accountIds: string[]) {
  if (!accountIds.length) return { oldestInsightsSync: null, newestInsightsSync: null, neverSynced: 0 };
  const rows = await ctx.db.select({ last: adAccounts.lastInsightsSyncAt }).from(adAccounts).where(inArray(adAccounts.id, accountIds));
  const dates = rows.map((r) => r.last).filter((d): d is Date => d !== null);
  return {
    oldestInsightsSync: dates.length ? new Date(Math.min(...dates.map((d) => d.getTime()))) : null,
    newestInsightsSync: dates.length ? new Date(Math.max(...dates.map((d) => d.getTime()))) : null,
    neverSynced: rows.length - dates.length,
  };
}

export function groupBy<T>(items: T[], key: (t: T) => string): Map<string, T[]> {
  const m = new Map<string, T[]>();
  for (const i of items) {
    const k = key(i);
    const list = m.get(k);
    if (list) list.push(i);
    else m.set(k, [i]);
  }
  return m;
}

// ------------------------------------------------------------------ dimension reports

export type ReportDimension = "date" | "week" | "month" | "platform" | "brand" | "account" | "campaign" | "objective";

function weekStart(d: string) {
  const dt = new Date(`${d}T00:00:00Z`);
  const dow = (dt.getUTCDay() + 6) % 7;
  return addDays(d, -dow);
}

export async function getDimensionReport(ctx: Ctx, filters: Partial<AnalyticsFilters>, dimensions: ReportDimension[]) {
  const scope = await resolveScope(ctx, filters);
  const info = await loadCampaignInfo(ctx, scope.accountIds);
  const cur = await loadScoped(ctx, scope, scope.range, info);
  const accById = new Map(scope.accounts.map((a) => [a.id, a]));
  const keyOf = (r: ConvertedRow, d: ReportDimension): string => {
    const ci = info.get(`${r.adAccountId}|${r.campaignExternalId}`);
    const a = accById.get(r.adAccountId);
    switch (d) {
      case "date":
        return r.date;
      case "week":
        return weekStart(r.date);
      case "month":
        return r.date.slice(0, 7);
      case "platform":
        return r.platform;
      case "brand":
        return a?.brandName ?? "Unassigned";
      case "account":
        return a?.name ?? r.adAccountId;
      case "campaign":
        return ci?.name ?? r.campaignExternalId;
      case "objective":
        return OBJECTIVE_LABELS[ci?.objective ?? ""] ?? ci?.objective ?? "Unknown";
    }
  };
  const groups = groupBy(cur.rows, (r) => dimensions.map((d) => keyOf(r, d)).join("\u0001"));
  const rows = [...groups].map(([k, list]) => {
    const parts = k.split("\u0001");
    return { dimensions: Object.fromEntries(dimensions.map((d, i) => [d, parts[i]])), metrics: aggregate(list) };
  });
  return { scope: scopeSummary(scope), rows, totals: aggregate(cur.rows), currency: cur.disclosure, attribution: ATTRIBUTION_NOTES };
}

/** Meta demographic / placement / geo breakdowns (campaign level). */
export async function getMetaBreakdown(ctx: Ctx, filters: Partial<AnalyticsFilters>, dims: string[]) {
  const scope = await resolveScope(ctx, { ...filters, platforms: ["meta"] });
  const accountIds = scope.accounts.filter((a) => a.platform === "meta").map((a) => a.id);
  if (!accountIds.length) return { scope: scopeSummary(scope), rows: [], currency: null, note: "No managed Meta accounts in scope" };
  const raw = await ctx.db
    .select({
      breakdowns: dailyInsights.breakdowns,
      date: dailyInsights.date,
      currency: dailyInsights.currency,
      spend: dailyInsights.spend,
      impressions: dailyInsights.impressions,
      clicks: dailyInsights.clicks,
      conversions: dailyInsights.conversions,
      conversionValue: dailyInsights.conversionValue,
      reach: dailyInsights.reach,
      entity: dailyInsights.entityExternalId,
    })
    .from(dailyInsights)
    .where(
      and(
        inArray(dailyInsights.adAccountId, accountIds),
        eq(dailyInsights.level, "campaign"),
        sql`${dailyInsights.breakdownKey} ~ ${breakdownKeyPattern(dims)}`,
        gte(dailyInsights.date, scope.range.from),
        lte(dailyInsights.date, scope.range.to),
        scope.campaignIds.length ? inArray(dailyInsights.entityExternalId, scope.campaignIds) : undefined,
      ),
    );
  const currencies = [...new Set(raw.map((r) => r.currency))];
  const lookup = await buildRateLookup(ctx, currencies, scope.reportingCurrency, scope.range.to);
  const conv = new Converter(lookup, scope.reportingCurrency);
  const groups = new Map<string, { b: Record<string, string>; m: BaseMetrics; reach: number }>();
  for (const r of raw) {
    const key = dims.map((d) => r.breakdowns[d] ?? "unknown").join(" · ");
    const g = groups.get(key) ?? { b: Object.fromEntries(dims.map((d) => [d, r.breakdowns[d] ?? "unknown"])), m: { spend: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 }, reach: 0 };
    const s = conv.convert(Number(r.spend), r.currency, r.date);
    const v = conv.convert(Number(r.conversionValue), r.currency, r.date);
    if (s !== null) g.m.spend += s;
    if (v !== null) g.m.conversionValue += v;
    g.m.impressions += r.impressions;
    g.m.clicks += r.clicks;
    g.m.conversions += Number(r.conversions);
    g.reach += r.reach ?? 0;
    groups.set(key, g);
  }
  const rows = [...groups].map(([label, g]) => ({ label, breakdowns: g.b, metrics: withDerived({ ...g.m, spend: round2(g.m.spend), conversionValue: round2(g.m.conversionValue) }) }));
  return {
    scope: scopeSummary(scope),
    rows: rows.sort((a, b) => b.metrics.spend - a.metrics.spend),
    currency: conv.disclosure(currencies),
    note: raw.length ? null : "No breakdown data synced for this range yet (breakdowns are refreshed by the daily reconciliation job).",
  };
}

export async function getSearchTerms(ctx: Ctx, filters: Partial<AnalyticsFilters>, opts: { limit?: number; minClicks?: number; search?: string } = {}) {
  const scope = await resolveScope(ctx, { ...filters, platforms: ["google"] });
  const accountIds = scope.accounts.filter((a) => a.platform === "google").map((a) => a.id);
  if (!accountIds.length) return { scope: scopeSummary(scope), rows: [] };
  const rows = await ctx.db
    .select({
      searchTerm: googleSearchTerms.searchTerm,
      status: sql<string>`max(${googleSearchTerms.status})`,
      adAccountId: googleSearchTerms.adAccountId,
      currency: googleSearchTerms.currency,
      campaignExternalId: googleSearchTerms.campaignExternalId,
      adGroupExternalId: googleSearchTerms.adGroupExternalId,
      campaignName: googleCampaigns.name,
      campaignId: googleCampaigns.id,
      adGroupName: googleAdGroups.name,
      adGroupId: googleAdGroups.id,
      cost: sql<string>`sum(${googleSearchTerms.costMicros})`,
      impressions: sql<string>`sum(${googleSearchTerms.impressions})`,
      clicks: sql<string>`sum(${googleSearchTerms.clicks})`,
      conversions: sql<string>`sum(${googleSearchTerms.conversions})`,
      conversionValue: sql<string>`sum(${googleSearchTerms.conversionValue})`,
    })
    .from(googleSearchTerms)
    .leftJoin(googleCampaigns, eq(googleCampaigns.id, googleSearchTerms.campaignId))
    .leftJoin(googleAdGroups, eq(googleAdGroups.id, googleSearchTerms.adGroupId))
    .where(
      and(
        inArray(googleSearchTerms.adAccountId, accountIds),
        gte(googleSearchTerms.date, scope.range.from),
        lte(googleSearchTerms.date, scope.range.to),
        opts.search ? sql`${googleSearchTerms.searchTerm} ilike ${`%${opts.search.replace(/[%_]/g, "")}%`}` : undefined,
      ),
    )
    .groupBy(googleSearchTerms.searchTerm, googleSearchTerms.adAccountId, googleSearchTerms.currency, googleSearchTerms.campaignExternalId, googleSearchTerms.adGroupExternalId, googleCampaigns.name, googleCampaigns.id, googleAdGroups.name, googleAdGroups.id)
    .orderBy(sql`sum(${googleSearchTerms.costMicros}) desc`)
    .limit(opts.limit ?? 500);
  return {
    scope: scopeSummary(scope),
    rows: rows
      .map((r) => ({
        ...r,
        metrics: withDerived({ spend: Number(r.cost) / 1_000_000, impressions: Number(r.impressions), clicks: Number(r.clicks), conversions: Number(r.conversions), conversionValue: Number(r.conversionValue) }),
      }))
      .filter((r) => r.metrics.clicks >= (opts.minClicks ?? 0)),
    note: "Search term costs are in each account's own currency (see the currency column).",
  };
}

export async function getKeywordPerformance(ctx: Ctx, filters: Partial<AnalyticsFilters>, opts: { campaignId?: string; adGroupId?: string } = {}) {
  const scope = await resolveScope(ctx, { ...filters, platforms: ["google"] });
  const accountIds = scope.accounts.filter((a) => a.platform === "google").map((a) => a.id);
  if (!accountIds.length) return { rows: [] };
  const kws = await ctx.db
    .select({
      id: googleKeywords.id,
      adAccountId: googleKeywords.adAccountId,
      campaignId: googleKeywords.campaignId,
      adGroupId: googleKeywords.adGroupId,
      criterionId: googleKeywords.criterionId,
      text: googleKeywords.text,
      matchType: googleKeywords.matchType,
      negative: googleKeywords.negative,
      level: googleKeywords.level,
      status: googleKeywords.status,
      qualityScore: googleKeywords.qualityScore,
      creativeQuality: googleKeywords.creativeQuality,
      postClickQuality: googleKeywords.postClickQuality,
      searchPredictedCtr: googleKeywords.searchPredictedCtr,
      cpcBidMicros: googleKeywords.cpcBidMicros,
      effectiveCpcBidMicros: googleKeywords.effectiveCpcBidMicros,
      systemServingStatus: googleKeywords.systemServingStatus,
      campaignName: googleCampaigns.name,
      adGroupName: googleAdGroups.name,
      adGroupExternalId: googleAdGroups.externalId,
      currency: adAccounts.currency,
    })
    .from(googleKeywords)
    .innerJoin(googleCampaigns, eq(googleCampaigns.id, googleKeywords.campaignId))
    .leftJoin(googleAdGroups, eq(googleAdGroups.id, googleKeywords.adGroupId))
    .innerJoin(adAccounts, eq(adAccounts.id, googleKeywords.adAccountId))
    .where(
      and(
        inArray(googleKeywords.adAccountId, accountIds),
        isNull(googleKeywords.deletedAt),
        opts.campaignId ? eq(googleKeywords.campaignId, opts.campaignId) : undefined,
        opts.adGroupId ? eq(googleKeywords.adGroupId, opts.adGroupId) : undefined,
      ),
    );
  const metrics = await ctx.db
    .select({
      entity: dailyInsights.entityExternalId,
      adAccountId: dailyInsights.adAccountId,
      spend: sql<string>`sum(${dailyInsights.spend})`,
      impressions: sql<string>`sum(${dailyInsights.impressions})`,
      clicks: sql<string>`sum(${dailyInsights.clicks})`,
      conversions: sql<string>`sum(${dailyInsights.conversions})`,
      conversionValue: sql<string>`sum(${dailyInsights.conversionValue})`,
    })
    .from(dailyInsights)
    .where(and(inArray(dailyInsights.adAccountId, accountIds), eq(dailyInsights.level, "keyword"), gte(dailyInsights.date, scope.range.from), lte(dailyInsights.date, scope.range.to)))
    .groupBy(dailyInsights.entityExternalId, dailyInsights.adAccountId);
  const mMap = new Map(metrics.map((m) => [`${m.adAccountId}|${m.entity}`, m]));
  return {
    range: scope.range,
    rows: kws.map((k) => {
      const m = mMap.get(`${k.adAccountId}|${k.adGroupExternalId}~${k.criterionId}`);
      return {
        ...k,
        metrics: withDerived({ spend: Number(m?.spend ?? 0), impressions: Number(m?.impressions ?? 0), clicks: Number(m?.clicks ?? 0), conversions: Number(m?.conversions ?? 0), conversionValue: Number(m?.conversionValue ?? 0) }),
      };
    }),
  };
}

export async function getImpressionShare(ctx: Ctx, filters: Partial<AnalyticsFilters>) {
  const scope = await resolveScope(ctx, { ...filters, platforms: ["google"] });
  const accountIds = scope.accounts.filter((a) => a.platform === "google").map((a) => a.id);
  if (!accountIds.length) return { rows: [] };
  const rows = await ctx.db
    .select({
      adAccountId: dailyInsights.adAccountId,
      entity: dailyInsights.entityExternalId,
      impressions: dailyInsights.impressions,
      is: dailyInsights.searchImpressionShare,
      budgetLost: dailyInsights.searchBudgetLostImpressionShare,
      rankLost: dailyInsights.searchRankLostImpressionShare,
      top: dailyInsights.searchTopImpressionShare,
      absTop: dailyInsights.searchAbsoluteTopImpressionShare,
    })
    .from(dailyInsights)
    .where(and(inArray(dailyInsights.adAccountId, accountIds), eq(dailyInsights.level, "campaign"), gte(dailyInsights.date, scope.range.from), lte(dailyInsights.date, scope.range.to), sql`${dailyInsights.searchImpressionShare} is not null`));
  const info = await loadCampaignInfo(ctx, accountIds);
  return {
    range: scope.range,
    note: "Impression share is impression-weighted across days (shares are not additive). Values below 10% are reported by Google as 0.0999.",
    rows: [...groupBy(rows, (r) => `${r.adAccountId}|${r.entity}`)].map(([key, list]) => ({
      campaignId: info.get(key)?.id ?? null,
      name: info.get(key)?.name ?? key,
      impressions: list.reduce((s, r) => s + r.impressions, 0),
      searchImpressionShare: aggregateImpressionShare(list.map((r) => ({ impressions: r.impressions, share: r.is }))),
      budgetLost: aggregateImpressionShare(list.map((r) => ({ impressions: r.impressions, share: r.budgetLost }))),
      rankLost: aggregateImpressionShare(list.map((r) => ({ impressions: r.impressions, share: r.rankLost }))),
      topImpressionShare: aggregateImpressionShare(list.map((r) => ({ impressions: r.impressions, share: r.top }))),
      absoluteTopImpressionShare: aggregateImpressionShare(list.map((r) => ({ impressions: r.impressions, share: r.absTop }))),
    })),
  };
}

/** Metrics per entity at any level for a range (native currency). Used by campaign tables and automation. */
export async function metricsByEntity(ctx: Pick<AppContext, "db">, accountIds: string[], level: "campaign" | "ad_set" | "ad_group" | "ad" | "keyword" | "asset_group", range: DateRange) {
  const map = new Map<string, MetricsWithDerived & { reach: number | null; frequency: number | null; searchImpressionShare: number | null; days: number }>();
  if (!accountIds.length) return map;
  const rows = await ctx.db
    .select({
      adAccountId: dailyInsights.adAccountId,
      entity: dailyInsights.entityExternalId,
      spend: sql<string>`sum(${dailyInsights.spend})`,
      impressions: sql<string>`sum(${dailyInsights.impressions})`,
      clicks: sql<string>`sum(${dailyInsights.clicks})`,
      conversions: sql<string>`sum(${dailyInsights.conversions})`,
      conversionValue: sql<string>`sum(${dailyInsights.conversionValue})`,
      reach: sql<string | null>`sum(${dailyInsights.reach})`,
      isWeighted: sql<string | null>`sum(${dailyInsights.searchImpressionShare} * ${dailyInsights.impressions}) / nullif(sum(case when ${dailyInsights.searchImpressionShare} is not null then ${dailyInsights.impressions} end), 0)`,
      days: sql<number>`count(distinct ${dailyInsights.date})::int`,
    })
    .from(dailyInsights)
    .where(and(inArray(dailyInsights.adAccountId, accountIds), eq(dailyInsights.level, level), eq(dailyInsights.breakdownKey, ""), gte(dailyInsights.date, range.from), lte(dailyInsights.date, range.to)))
    .groupBy(dailyInsights.adAccountId, dailyInsights.entityExternalId);
  for (const r of rows) {
    const base = { spend: Number(r.spend), impressions: Number(r.impressions), clicks: Number(r.clicks), conversions: Number(r.conversions), conversionValue: Number(r.conversionValue) };
    const reach = r.reach === null ? null : Number(r.reach);
    map.set(`${r.adAccountId}|${r.entity}`, {
      ...withDerived(base),
      // Summed daily reach overstates unique reach; frequency here is impressions / summed daily reach (approximation, labelled in UI).
      reach,
      frequency: reach ? base.impressions / reach : null,
      searchImpressionShare: r.isWeighted === null ? null : Number(r.isWeighted),
      days: r.days,
    });
  }
  return map;
}

/** Daily series for one entity (native currency). */
export async function entityDailySeries(ctx: Pick<AppContext, "db">, adAccountId: string, level: string, entityExternalId: string, range: DateRange) {
  const rows = await ctx.db
    .select({ date: dailyInsights.date, spend: dailyInsights.spend, impressions: dailyInsights.impressions, clicks: dailyInsights.clicks, conversions: dailyInsights.conversions, conversionValue: dailyInsights.conversionValue, isFinal: dailyInsights.isFinal })
    .from(dailyInsights)
    .where(
      and(
        eq(dailyInsights.adAccountId, adAccountId),
        eq(dailyInsights.level, level as never),
        eq(dailyInsights.entityExternalId, entityExternalId),
        eq(dailyInsights.breakdownKey, ""),
        gte(dailyInsights.date, range.from),
        lte(dailyInsights.date, range.to),
      ),
    )
    .orderBy(dailyInsights.date);
  const byDate = new Map(rows.map((r) => [r.date, r]));
  return eachDay(range).map((d) => {
    const r = byDate.get(d);
    const m = withDerived({ spend: Number(r?.spend ?? 0), impressions: r?.impressions ?? 0, clicks: r?.clicks ?? 0, conversions: Number(r?.conversions ?? 0), conversionValue: Number(r?.conversionValue ?? 0) });
    return { date: d, ...m, isFinal: r?.isFinal ?? true };
  });
}

export type { ScopeAccount };

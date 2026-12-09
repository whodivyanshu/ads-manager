import { adAccounts, advertisingConnections } from "@adcontrol/database";
import { type DateRange, type EntityLevel, type Platform } from "@adcontrol/shared";
import type { AnalyticsFilters } from "@adcontrol/validation";
import { and, eq, inArray, isNull } from "drizzle-orm";
import { createHash } from "node:crypto";
import type { AppContext } from "../context";
import { getImpressionShare, getKeywordPerformance, getSearchTerms, metricsByEntity } from "./analytics.service";
import { listCampaigns, listGoogleAds, listMetaAds, listMetaAdSets } from "./entities.service";
import { buildRateLookup, todayUtc } from "./fx.service";
import { resolveScope } from "./scope.service";

type Ctx = Pick<AppContext, "db" | "redis">;

export interface Recommendation {
  id: string;
  type: string;
  severity: "critical" | "high" | "medium" | "low";
  category: "performance" | "budget" | "delivery" | "keywords" | "creative" | "data_quality";
  title: string;
  description: string;
  platform: Platform | null;
  entity: { level: EntityLevel; id: string; name: string; adAccountId: string; accountName?: string } | null;
  evidence: Record<string, number | string | null>;
  suggestedAction: { changeType: "set_status" | "change_budget" | "add_negative_keywords" | "review"; label: string; payload?: Record<string, unknown> } | null;
  range: DateRange;
  currency: string | null;
}

const rid = (...parts: string[]) => createHash("sha1").update(parts.join("|")).digest("hex").slice(0, 16);
const r2 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);

/**
 * Deterministic, explainable recommendations computed from synced data only.
 * Every recommendation carries its evidence and date range; none is applied automatically.
 */
export async function getRecommendations(ctx: Ctx, filters: Partial<AnalyticsFilters> = {}): Promise<{ range: DateRange; reportingCurrency: string; items: Recommendation[] }> {
  const scope = await resolveScope(ctx, { preset: "last_14d", ...filters });
  const out: Recommendation[] = [];
  const range = scope.range;
  if (!scope.accountIds.length) return { range, reportingCurrency: scope.reportingCurrency, items: [] };

  const campaigns = await listCampaigns(ctx, { ...filters, preset: "custom", from: range.from, to: range.to }, { status: "all" });
  const prev = scope.previous ? await metricsByEntity(ctx, scope.accountIds, "campaign", scope.previous) : new Map();
  const lookup = await buildRateLookup(ctx, [...new Set(campaigns.rows.map((r) => r.currency))], scope.reportingCurrency, todayUtc());
  const toRep = (v: number, cur: string) => (cur === scope.reportingCurrency ? v : (lookup.find(cur, scope.reportingCurrency, range.to)?.rate ?? NaN) * v);

  // Account-level ROAS baselines (native currency per account → comparable within the account).
  const accountTotals = new Map<string, { spend: number; value: number; conv: number }>();
  for (const c of campaigns.rows) {
    const t = accountTotals.get(c.adAccountId) ?? { spend: 0, value: 0, conv: 0 };
    t.spend += c.metrics.spend;
    t.value += c.metrics.conversionValue;
    t.conv += c.metrics.conversions;
    accountTotals.set(c.adAccountId, t);
  }
  const totalSpendRep = campaigns.totals.spend || 1;

  for (const c of campaigns.rows) {
    if (c.configuredStatus !== "active") continue;
    const m = c.metrics;
    const entity = { level: "campaign" as const, id: c.id, name: c.name, adAccountId: c.adAccountId, accountName: c.accountName };
    const acct = accountTotals.get(c.adAccountId)!;
    const acctRoas = acct.spend ? acct.value / acct.spend : null;
    const acctCpa = acct.conv ? acct.spend / acct.conv : null;
    const spendRep = toRep(m.spend, c.currency);
    const share = Number.isFinite(spendRep) ? spendRep / totalSpendRep : 0;

    // 1. Spend without conversions (sales/leads style campaigns)
    const conversionFocused = !c.objective || ["OUTCOME_SALES", "OUTCOME_LEADS", "SEARCH", "SHOPPING", "PERFORMANCE_MAX"].includes(c.objective);
    if (conversionFocused && m.conversions === 0 && acctCpa && m.spend >= acctCpa * 1.5) {
      out.push({
        id: rid("noconv", c.id, range.from),
        type: "spend_without_conversions",
        severity: m.spend >= acctCpa * 3 ? "high" : "medium",
        category: "performance",
        title: `${c.name} spent ${r2(m.spend)} ${c.currency} with no conversions`,
        description: `That is ${r2(m.spend / acctCpa)}× the account's average CPA (${r2(acctCpa)} ${c.currency}) between ${range.from} and ${range.to}. Check tracking, targeting and creatives, or pause it.`,
        platform: c.platform,
        entity,
        evidence: { spend: r2(m.spend), conversions: 0, accountCpa: r2(acctCpa), clicks: m.clicks },
        suggestedAction: { changeType: "set_status", label: "Pause campaign", payload: { status: "paused" } },
        range,
        currency: c.currency,
      });
      continue;
    }
    // 2. ROAS well below the account baseline with meaningful spend share
    if (acctRoas && m.roas !== null && m.roas < acctRoas * 0.5 && share > 0.03 && m.spend > 0) {
      out.push({
        id: rid("lowroas", c.id, range.from),
        type: "low_roas",
        severity: share > 0.15 ? "high" : "medium",
        category: "performance",
        title: `${c.name}: ROAS ${r2(m.roas)} vs account ${r2(acctRoas)}`,
        description: `This campaign returns less than half of the account average while taking ${(share * 100).toFixed(1)}% of total spend. Consider reducing its budget or reworking targeting.`,
        platform: c.platform,
        entity,
        evidence: { roas: r2(m.roas), accountRoas: r2(acctRoas), spend: r2(m.spend), spendShare: r2(share * 100) },
        suggestedAction:
          c.budget?.editable && c.budget.amount
            ? { changeType: "change_budget", label: "Reduce budget 20%", payload: { amount: r2(c.budget.amount * 0.8), currentAmount: c.budget.amount, budgetType: c.budget.type, currency: c.currency } }
            : { changeType: "review", label: "Review ad set budgets" },
        range,
        currency: c.currency,
      });
    }
    // 3. CPA deterioration vs previous period
    const p = prev.get(`${c.adAccountId}|${c.externalId}`);
    if (p && m.cpa !== null && p.cpa !== null && p.cpa > 0 && m.conversions >= 5) {
      const change = (m.cpa - p.cpa) / p.cpa;
      if (change > 0.3) {
        out.push({
          id: rid("cpaup", c.id, range.from),
          type: "cpa_increase",
          severity: change > 0.6 ? "high" : "medium",
          category: "performance",
          title: `${c.name}: CPA up ${(change * 100).toFixed(0)}%`,
          description: `CPA rose from ${r2(p.cpa)} to ${r2(m.cpa)} ${c.currency} compared with the previous ${range.from}–${range.to} length period.`,
          platform: c.platform,
          entity,
          evidence: { cpa: r2(m.cpa), previousCpa: r2(p.cpa), conversions: r2(m.conversions) },
          suggestedAction: { changeType: "review", label: "Investigate" },
          range,
          currency: c.currency,
        });
      }
      if (p.ctr && m.ctr !== null && m.impressions > 5000) {
        const ctrChange = (m.ctr - p.ctr) / p.ctr;
        if (ctrChange < -0.25) {
          out.push({
            id: rid("ctrdown", c.id, range.from),
            type: "ctr_decline",
            severity: "low",
            category: "creative",
            title: `${c.name}: CTR down ${Math.abs(ctrChange * 100).toFixed(0)}%`,
            description: `CTR fell from ${(p.ctr * 100).toFixed(2)}% to ${(m.ctr * 100).toFixed(2)}%. ${c.platform === "meta" ? "This often signals creative fatigue – rotate in fresh creatives." : "Review ad copy and search term relevance."}`,
            platform: c.platform,
            entity,
            evidence: { ctr: r2(m.ctr * 100), previousCtr: r2(p.ctr * 100), impressions: m.impressions },
            suggestedAction: { changeType: "review", label: "Refresh creatives" },
            range,
            currency: null,
          });
        }
      }
    }
    // 4. Not delivering while enabled
    if (c.deliveryTone === "danger" || c.deliveryTone === "warning") {
      out.push({
        id: rid("delivery", c.id, c.deliveryStatus ?? ""),
        type: "delivery_issue",
        severity: c.deliveryTone === "danger" ? "high" : "medium",
        category: "delivery",
        title: `${c.name} is ${String(c.deliveryStatus ?? "not delivering").toLowerCase().replace(/_/g, " ")}`,
        description: c.deliveryReasons.length ? `Reasons reported by ${c.platform === "meta" ? "Meta" : "Google"}: ${c.deliveryReasons.join(", ")}` : "The campaign is enabled but the platform reports a delivery problem.",
        platform: c.platform,
        entity,
        evidence: { deliveryStatus: c.deliveryStatus },
        suggestedAction: { changeType: "review", label: "Open campaign" },
        range,
        currency: null,
      });
    }
  }

  // 5. Budget-limited Google search campaigns that perform well
  const is = await getImpressionShare(ctx, { ...filters, preset: "custom", from: range.from, to: range.to });
  for (const row of is.rows) {
    const c = campaigns.rows.find((x) => x.id === row.campaignId);
    if (!c || c.configuredStatus !== "active" || row.budgetLost === null || row.budgetLost < 0.2) continue;
    const acct = accountTotals.get(c.adAccountId)!;
    const acctRoas = acct.spend ? acct.value / acct.spend : null;
    if (c.metrics.roas === null || !acctRoas || c.metrics.roas < acctRoas) continue;
    out.push({
      id: rid("budgetlost", c.id, range.from),
      type: "budget_limited",
      severity: "medium",
      category: "budget",
      title: `${c.name} loses ${(row.budgetLost * 100).toFixed(0)}% of impressions to budget`,
      description: `ROAS ${r2(c.metrics.roas)} is above the account average (${r2(acctRoas)}). A bounded budget increase could capture more of the available searches.`,
      platform: "google",
      entity: { level: "campaign", id: c.id, name: c.name, adAccountId: c.adAccountId, accountName: c.accountName },
      evidence: { searchBudgetLostIS: r2(row.budgetLost * 100), searchIS: r2((row.searchImpressionShare ?? 0) * 100), roas: r2(c.metrics.roas) },
      suggestedAction: c.budget?.editable && c.budget.amount ? { changeType: "change_budget", label: "Increase budget 15%", payload: { amount: r2(c.budget.amount * 1.15), currentAmount: c.budget.amount, budgetType: "daily", currency: c.currency } } : null,
      range,
      currency: c.currency,
    });
  }

  // 6. Search terms wasting spend
  const terms = await getSearchTerms(ctx, { ...filters, preset: "custom", from: range.from, to: range.to }, { limit: 300 });
  const wasted = terms.rows.filter((t) => t.metrics.conversions === 0 && t.metrics.clicks >= 15 && t.status !== "EXCLUDED").slice(0, 15);
  if (wasted.length) {
    const byCampaign = new Map<string, typeof wasted>();
    for (const t of wasted) if (t.campaignId) byCampaign.set(t.campaignId, [...(byCampaign.get(t.campaignId) ?? []), t]);
    for (const [campaignId, list] of byCampaign) {
      const spend = list.reduce((s, t) => s + t.metrics.spend, 0);
      out.push({
        id: rid("negkw", campaignId, range.from, list.map((t) => t.searchTerm).join(",")),
        type: "negative_keyword_candidates",
        severity: "medium",
        category: "keywords",
        title: `${list.length} search term(s) with clicks but no conversions in ${list[0]!.campaignName}`,
        description: `They cost ${r2(spend)} ${list[0]!.currency}: ${list
          .slice(0, 6)
          .map((t) => `"${t.searchTerm}"`)
          .join(", ")}${list.length > 6 ? "…" : ""}. Review and add the irrelevant ones as negative keywords.`,
        platform: "google",
        entity: { level: "campaign", id: campaignId, name: list[0]!.campaignName ?? "", adAccountId: list[0]!.adAccountId },
        evidence: { terms: list.length, spend: r2(spend) },
        suggestedAction: { changeType: "add_negative_keywords", label: "Add as negatives", payload: { level: "campaign", campaignId, keywords: list.map((t) => ({ text: t.searchTerm.slice(0, 80), matchType: "EXACT" })) } },
        range,
        currency: list[0]!.currency,
      });
    }
  }

  // 7. Low quality score keywords with spend
  const kws = await getKeywordPerformance(ctx, { ...filters, preset: "custom", from: range.from, to: range.to });
  const lowQs = kws.rows.filter((k) => !k.negative && k.status === "ENABLED" && k.qualityScore !== null && k.qualityScore <= 4 && k.metrics.spend > 0).sort((a, b) => b.metrics.spend - a.metrics.spend);
  if (lowQs.length) {
    out.push({
      id: rid("lowqs", range.from, String(lowQs.length)),
      type: "low_quality_score",
      severity: "low",
      category: "keywords",
      title: `${lowQs.length} keyword(s) with Quality Score ≤ 4 are spending`,
      description: `Top: ${lowQs
        .slice(0, 5)
        .map((k) => `"${k.text}" (QS ${k.qualityScore}, ${k.campaignName})`)
        .join(", ")}. Improve ad relevance and landing pages or pause them.`,
      platform: "google",
      entity: null,
      evidence: { keywords: lowQs.length },
      suggestedAction: { changeType: "review", label: "Open keywords" },
      range,
      currency: null,
    });
  }

  // 8. Disapproved ads / ad sets in learning limited
  const metaIds = scope.accounts.filter((a) => a.platform === "meta").map((a) => a.id);
  const googleIds = scope.accounts.filter((a) => a.platform === "google").map((a) => a.id);
  const ads = [...(metaIds.length ? await listMetaAds(ctx, { accountIds: metaIds, range }) : []), ...(googleIds.length ? await listGoogleAds(ctx, { accountIds: googleIds, range }) : [])];
  for (const ad of ads.filter((a) => a.configuredStatus === "active" && (a.deliveryStatus === "DISAPPROVED" || a.extra.approvalStatus === "DISAPPROVED"))) {
    out.push({
      id: rid("disapproved", ad.id),
      type: "disapproved_ad",
      severity: "high",
      category: "delivery",
      title: `Ad disapproved: ${ad.name}`,
      description: `${ad.campaignName} › ${ad.parentName}. ${ad.deliveryReasons.join("; ") || "See the platform's policy feedback."}`,
      platform: ad.platform,
      entity: { level: "ad", id: ad.id, name: ad.name, adAccountId: ad.adAccountId, accountName: ad.accountName },
      evidence: { status: ad.deliveryStatus },
      suggestedAction: { changeType: "review", label: "Fix and resubmit" },
      range,
      currency: null,
    });
  }
  if (metaIds.length) {
    const sets = await listMetaAdSets(ctx, { accountIds: metaIds, range });
    for (const s of sets.filter((x) => x.configuredStatus === "active" && x.extra.learningStage === "FAIL")) {
      out.push({
        id: rid("learning", s.id),
        type: "learning_limited",
        severity: "low",
        category: "delivery",
        title: `Ad set "${s.name}" is learning limited`,
        description: "It is not getting enough optimisation events to exit the learning phase. Consolidate ad sets, broaden the audience or optimise for a higher-funnel event.",
        platform: "meta",
        entity: { level: "ad_set", id: s.id, name: s.name, adAccountId: s.adAccountId, accountName: s.accountName },
        evidence: { conversions: s.metrics.conversions },
        suggestedAction: { changeType: "review", label: "Review ad set" },
        range,
        currency: null,
      });
    }
  }

  // 9. Data quality: stale syncs, broken connections, missing FX rates
  const accts = await ctx.db
    .select({ id: adAccounts.id, name: adAccounts.name, platform: adAccounts.platform, last: adAccounts.lastInsightsSyncAt, syncStatus: adAccounts.syncStatus, connectionStatus: advertisingConnections.status })
    .from(adAccounts)
    .leftJoin(advertisingConnections, eq(advertisingConnections.id, adAccounts.connectionId))
    .where(and(inArray(adAccounts.id, scope.accountIds), isNull(adAccounts.deletedAt)));
  for (const a of accts) {
    if (a.connectionStatus && a.connectionStatus !== "active") {
      out.push({
        id: rid("conn", a.id, a.connectionStatus),
        type: "connection_problem",
        severity: "critical",
        category: "data_quality",
        title: `${a.name}: connection ${a.connectionStatus}`,
        description: "Reconnect the platform account in Settings → Connections. Data and changes are paused for this account.",
        platform: a.platform,
        entity: null,
        evidence: { connectionStatus: a.connectionStatus },
        suggestedAction: null,
        range,
        currency: null,
      });
    } else if (!a.last || Date.now() - a.last.getTime() > 24 * 3600_000) {
      out.push({
        id: rid("stale", a.id),
        type: "stale_data",
        severity: "medium",
        category: "data_quality",
        title: `${a.name}: performance data is ${a.last ? "more than 24h old" : "not synced yet"}`,
        description: "Numbers for this account may be incomplete. Check Sync status or trigger a sync.",
        platform: a.platform,
        entity: null,
        evidence: { lastSync: a.last?.toISOString() ?? null, syncStatus: a.syncStatus },
        suggestedAction: null,
        range,
        currency: null,
      });
    }
  }
  if (campaigns.currency.missingCurrencies.length) {
    out.push({
      id: rid("fx", campaigns.currency.missingCurrencies.join(",")),
      type: "missing_fx_rate",
      severity: "high",
      category: "data_quality",
      title: `Missing exchange rates: ${campaigns.currency.missingCurrencies.join(", ")} → ${scope.reportingCurrency}`,
      description: "Converted totals exclude amounts in these currencies. Refresh rates or add a manual rate in Settings → Currency.",
      platform: null,
      entity: null,
      evidence: {},
      suggestedAction: null,
      range,
      currency: null,
    });
  }

  const order = { critical: 0, high: 1, medium: 2, low: 3 };
  out.sort((a, b) => order[a.severity] - order[b.severity]);
  return { range, reportingCurrency: scope.reportingCurrency, items: out };
}

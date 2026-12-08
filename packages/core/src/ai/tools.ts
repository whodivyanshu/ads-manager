import { brands } from "@adcontrol/database";
import { DATE_PRESETS, PLATFORMS } from "@adcontrol/shared";
import { isNull } from "drizzle-orm";
import { z } from "zod";
import type { Actor, AppContext } from "../context";
import { createProposal } from "../automation/proposals.service";
import { listAccounts } from "../services/accounts.service";
import { getDimensionReport, getImpressionShare, getKeywordPerformance, getMetaBreakdown, getOverview, getSearchTerms, type ReportDimension } from "../services/analytics.service";
import { previewBudgetChange } from "../services/changes.service";
import { getCampaignDetail, getEntityRef, listCampaigns } from "../services/entities.service";
import { getRecommendations } from "../services/recommendations.service";
import type { ToolSpec } from "./providers/types";

const filters = {
  preset: z.enum(DATE_PRESETS).optional().describe("Date range preset. Use 'custom' with from/to for explicit dates. Default last_30d."),
  from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("Start date YYYY-MM-DD (with preset=custom)"),
  to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional().describe("End date YYYY-MM-DD (with preset=custom)"),
  brandIds: z.array(z.string()).optional().describe("Brand ids from list_accounts_and_brands, or 'unassigned'"),
  platforms: z.array(z.enum(PLATFORMS)).optional(),
  accountIds: z.array(z.string().uuid()).optional(),
  campaignIds: z.array(z.string()).optional(),
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/).optional().describe("ISO currency for converted totals; defaults to the workspace reporting currency"),
};

export interface ToolContext {
  ctx: AppContext;
  actor: Actor;
  conversationId: string;
  proposals: { id: string; summary: string }[];
}

interface ToolDef<S extends z.ZodType> {
  name: string;
  description: string;
  schema: S;
  run: (tc: ToolContext, args: z.infer<S>) => Promise<unknown>;
}

const def = <S extends z.ZodType>(d: ToolDef<S>) => d as unknown as ToolDef<z.ZodType>;

const r2 = (n: number | null | undefined) => (n === null || n === undefined ? null : Math.round(n * 100) / 100);
const compactMetrics = (m: { spend: number; impressions: number; clicks: number; conversions: number; conversionValue: number; ctr: number | null; cpc: number | null; cpa: number | null; roas: number | null; cpm?: number | null }) => ({
  spend: r2(m.spend),
  impressions: m.impressions,
  clicks: m.clicks,
  conversions: r2(m.conversions),
  conversionValue: r2(m.conversionValue),
  ctrPct: m.ctr === null ? null : r2(m.ctr * 100),
  cpc: r2(m.cpc),
  cpa: r2(m.cpa),
  roas: r2(m.roas),
});

export const AI_TOOLS = [
  def({
    name: "list_accounts_and_brands",
    description: "List brands and the managed Meta/Google ad accounts (currency, timezone, brand, last sync). Call this first when the user mentions a brand or account by name.",
    schema: z.object({}),
    run: async ({ ctx }) => {
      const accounts = await listAccounts(ctx, { managedOnly: true });
      const b = await ctx.db.select({ id: brands.id, name: brands.name }).from(brands).where(isNull(brands.deletedAt));
      return {
        brands: b,
        accounts: accounts.map((a) => ({ id: a.id, platform: a.platform, name: a.name, externalId: a.externalId, currency: a.currency, timezone: a.timezone, brand: a.brandName, lastInsightsSync: a.lastInsightsSyncAt, syncStatus: a.syncStatus })),
      };
    },
  }),
  def({
    name: "get_performance_overview",
    description:
      "Cross-platform KPIs for a period with comparison to the previous period: totals in the reporting currency, split by platform, brand and account, top and worst campaigns, anomalies, exchange rates used and data freshness.",
    schema: z.object(filters),
    run: async ({ ctx }, args) => {
      const o = await getOverview(ctx, { ...args, compare: true });
      return {
        scope: o.scope,
        totals: compactMetrics(o.totals),
        changeVsPreviousPct: o.change ? Object.fromEntries(Object.entries(o.change).map(([k, v]) => [k, v === null ? null : r2(v * 100)])) : null,
        byPlatform: o.byPlatform.map((p) => ({ platform: p.platform, ...compactMetrics(p.metrics) })),
        byBrand: o.byBrand.slice(0, 10).map((b) => ({ brand: b.brandName, ...compactMetrics(b.metrics) })),
        byAccount: o.byAccount.slice(0, 15).map((a) => ({ account: a.name, platform: a.platform, nativeCurrency: a.currency, nativeSpend: a.nativeSpend, ...compactMetrics(a.metrics) })),
        topCampaigns: o.topCampaigns.slice(0, 5).map((c) => ({ id: c.id, name: c.name, platform: c.platform, account: c.accountName, ...compactMetrics(c.metrics) })),
        worstCampaigns: o.worstCampaigns.slice(0, 5).map((c) => ({ id: c.id, name: c.name, platform: c.platform, account: c.accountName, ...compactMetrics(c.metrics) })),
        anomalies: o.anomalies,
        currency: o.currency,
        attribution: o.attribution,
        freshness: o.freshness,
        hasPreliminaryData: o.hasPreliminaryData,
        note: "Money in totals/byPlatform/byBrand/byAccount/top lists is converted to scope.reportingCurrency. nativeSpend is in the account's own currency.",
      };
    },
  }),
  def({
    name: "list_campaigns",
    description: "Campaigns with configured status, delivery status, budget and metrics for a period. Metrics and budgets are in each campaign's own account currency (field 'currency').",
    schema: z.object({
      ...filters,
      status: z.enum(["all", "active", "paused", "not_delivering", "with_issues"]).optional(),
      search: z.string().max(100).optional(),
      sort: z.enum(["spend", "roas", "cpa", "conversions", "ctr", "cpc", "name"]).optional(),
      direction: z.enum(["asc", "desc"]).optional(),
      limit: z.number().int().min(1).max(50).optional(),
    }),
    run: async ({ ctx }, a) => {
      const { status, search, sort, direction, limit, ...f } = a;
      const res = await listCampaigns(ctx, f, { status: status ?? "all", search, sort: sort ?? "spend", dir: direction ?? "desc" });
      return {
        range: res.scope.range,
        totalCampaigns: res.rows.length,
        totalsReportingCurrency: { currency: res.scope.reportingCurrency, ...compactMetrics(res.totals) },
        campaigns: res.rows.slice(0, limit ?? 25).map((c) => ({
          id: c.id,
          platform: c.platform,
          name: c.name,
          account: c.accountName,
          brand: c.brandName,
          objective: c.objectiveLabel,
          status: c.configuredStatus,
          delivery: c.deliveryStatus,
          budget: c.budget ? { amount: c.budget.amount ?? c.budget.childDailyTotal, type: c.budget.type, level: c.budget.level } : null,
          currency: c.currency,
          ...compactMetrics(c.metrics),
        })),
      };
    },
  }),
  def({
    name: "get_campaign_details",
    description: "Detail for one campaign (by AdControl id): settings, daily series, and children (ad sets/ad groups, ads, keywords) with metrics.",
    schema: z.object({ campaignId: z.string().uuid(), preset: filters.preset, from: filters.from, to: filters.to }),
    run: async ({ ctx }, a) => {
      const d = await getCampaignDetail(ctx, a.campaignId, { preset: a.preset, from: a.from, to: a.to });
      const kids = Object.fromEntries(
        Object.entries(d.children).map(([k, list]) => [
          k,
          (list as { id: string; name?: string; text?: string | null; status?: string; metrics?: Parameters<typeof compactMetrics>[0] | null }[])
            .slice()
            .sort((x, y) => (y.metrics?.spend ?? 0) - (x.metrics?.spend ?? 0))
            .slice(0, 15)
            .map((x) => ({ id: x.id, name: x.name ?? x.text, status: x.status, ...(x.metrics ? compactMetrics(x.metrics) : {}) })),
        ]),
      );
      return {
        range: d.range,
        campaign: d.row && { id: d.row.id, name: d.row.name, platform: d.row.platform, account: d.row.accountName, objective: d.row.objectiveLabel, status: d.row.configuredStatus, delivery: d.row.deliveryStatus, reasons: d.row.deliveryReasons, budget: d.row.budget, bidStrategy: d.row.bidStrategy, currency: d.row.currency, metrics: compactMetrics(d.row.metrics) },
        daily: d.series.map((s) => ({ date: s.date, spend: r2(s.spend), conversions: r2(s.conversions), value: r2(s.conversionValue), clicks: s.clicks, final: s.isFinal })),
        children: kids,
      };
    },
  }),
  def({
    name: "get_report_by_dimension",
    description: "Aggregate campaign-level performance by dimensions (date, week, month, platform, brand, account, campaign, objective). Money converted to the reporting currency.",
    schema: z.object({ ...filters, dimensions: z.array(z.enum(["date", "week", "month", "platform", "brand", "account", "campaign", "objective"])).min(1).max(3), limit: z.number().int().min(1).max(200).optional() }),
    run: async ({ ctx }, a) => {
      const { dimensions, limit, ...f } = a;
      const r = await getDimensionReport(ctx, f, dimensions as ReportDimension[]);
      return { scope: r.scope, totals: compactMetrics(r.totals), currency: r.currency, rows: r.rows.sort((x, y) => y.metrics.spend - x.metrics.spend).slice(0, limit ?? 60).map((x) => ({ ...x.dimensions, ...compactMetrics(x.metrics) })) };
    },
  }),
  def({
    name: "get_meta_breakdown",
    description: "Meta-only breakdown by audience/placement/geo dimension for campaigns in scope (age, gender, country, region, device_platform, publisher_platform, platform_position).",
    schema: z.object({ ...filters, dimension: z.enum(["age", "gender", "age,gender", "country", "region", "device_platform", "publisher_platform", "publisher_platform,platform_position", "impression_device"]) }),
    run: async ({ ctx }, a) => {
      const { dimension, ...f } = a;
      const r = await getMetaBreakdown(ctx, f, dimension.split(","));
      return { scope: r.scope, currency: r.currency, note: r.note, rows: r.rows.slice(0, 40).map((x) => ({ segment: x.label, ...compactMetrics(x.metrics) })) };
    },
  }),
  def({
    name: "get_search_terms",
    description: "Google Ads search terms with cost, clicks and conversions (in account currency). Use to find wasted spend and negative keyword candidates.",
    schema: z.object({ ...filters, minClicks: z.number().int().min(0).optional(), search: z.string().max(80).optional(), limit: z.number().int().min(1).max(100).optional() }),
    run: async ({ ctx }, a) => {
      const { minClicks, search, limit, ...f } = a;
      const r = await getSearchTerms(ctx, f, { minClicks, search, limit: 400 });
      return {
        range: r.scope.range,
        note: r.note,
        rows: r.rows.slice(0, limit ?? 40).map((t) => ({ term: t.searchTerm, status: t.status, campaign: t.campaignName, campaignId: t.campaignId, adGroup: t.adGroupName, adGroupId: t.adGroupId, currency: t.currency, ...compactMetrics(t.metrics) })),
      };
    },
  }),
  def({
    name: "get_keywords",
    description: "Google Ads keywords with quality score components, bids and metrics (account currency).",
    schema: z.object({ ...filters, campaignId: z.string().uuid().optional(), limit: z.number().int().min(1).max(100).optional() }),
    run: async ({ ctx }, a) => {
      const { campaignId, limit, ...f } = a;
      const r = await getKeywordPerformance(ctx, f, { campaignId });
      return {
        range: r.range,
        rows: r.rows
          .filter((k) => !k.negative)
          .sort((x, y) => y.metrics.spend - x.metrics.spend)
          .slice(0, limit ?? 40)
          .map((k) => ({ id: k.id, text: k.text, matchType: k.matchType, status: k.status, qualityScore: k.qualityScore, expectedCtr: k.searchPredictedCtr, adRelevance: k.creativeQuality, landingPage: k.postClickQuality, campaign: k.campaignName, adGroup: k.adGroupName, currency: k.currency, ...compactMetrics(k.metrics) })),
      };
    },
  }),
  def({
    name: "get_impression_share",
    description: "Google Search impression share, and share lost to budget and rank, per campaign (impression-weighted).",
    schema: z.object(filters),
    run: async ({ ctx }, a) => getImpressionShare(ctx, a),
  }),
  def({
    name: "get_recommendations",
    description: "Rule-based optimisation recommendations computed from synced data, each with evidence and an optional suggested action.",
    schema: z.object(filters),
    run: async ({ ctx }, a) => {
      const r = await getRecommendations(ctx, a);
      return { range: r.range, items: r.items.slice(0, 25).map((i) => ({ type: i.type, severity: i.severity, title: i.title, description: i.description, entity: i.entity, evidence: i.evidence, suggestedAction: i.suggestedAction })) };
    },
  }),
  def({
    name: "propose_status_change",
    description:
      "Create a PROPOSAL to pause or enable an entity. Nothing changes until a user approves it in AdControl. Only use ids returned by other tools and explain the evidence in 'rationale'.",
    schema: z.object({ level: z.enum(["campaign", "ad_set", "ad_group", "ad", "keyword"]), entityId: z.string().uuid(), status: z.enum(["active", "paused"]), rationale: z.string().min(10).max(1500) }),
    run: async (tc, a) => {
      const ref = await getEntityRef(tc.ctx, a.level, a.entityId);
      const p = await createProposal(tc.ctx, {
        source: "ai",
        platform: ref.platform,
        adAccountId: ref.adAccountId,
        level: ref.level,
        entityId: ref.id,
        entityExternalId: ref.externalId,
        entityName: ref.name,
        changeType: "set_status",
        payload: { status: a.status },
        previousValues: { status: ref.status },
        rationale: a.rationale,
        aiConversationId: tc.conversationId,
        createdBy: tc.actor.userId ?? null,
        ttlHours: 48,
      });
      tc.proposals.push({ id: p.id, summary: `${a.status === "paused" ? "Pause" : "Enable"} ${ref.name}` });
      return { proposalId: p.id, status: "pending_approval", message: "Proposal created. A user must approve it in AdControl before anything changes." };
    },
  }),
  def({
    name: "propose_budget_change",
    description:
      "Create a PROPOSAL to change a campaign/ad set budget (amount in the account currency). Safety limits are checked first; blocked changes are not proposed. Requires human approval.",
    schema: z.object({ level: z.enum(["campaign", "ad_set"]), entityId: z.string().uuid(), newAmount: z.number().positive(), rationale: z.string().min(10).max(1500) }),
    run: async (tc, a) => {
      const preview = await previewBudgetChange(tc.ctx, { ...tc.actor, type: "ai" }, { level: a.level, id: a.entityId, amount: a.newAmount, origin: "ai" });
      if (preview.current === null) return { error: "This entity has no budget of its own (e.g. budgets are on ad sets). Nothing proposed." };
      if (!preview.evaluation.allowed) return { error: "Blocked by safety rules – not proposed", checks: preview.evaluation.checks };
      const p = await createProposal(tc.ctx, {
        source: "ai",
        platform: preview.entity.platform,
        adAccountId: preview.entity.adAccountId,
        level: preview.entity.level,
        entityId: preview.entity.id,
        entityExternalId: preview.entity.externalId,
        entityName: preview.entity.name,
        changeType: "change_budget",
        payload: { amount: a.newAmount, budgetType: preview.budgetType, currency: preview.currency, from: preview.current },
        previousValues: { amount: preview.current, budgetType: preview.budgetType },
        rationale: a.rationale,
        aiConversationId: tc.conversationId,
        createdBy: tc.actor.userId ?? null,
        ttlHours: 24,
      });
      tc.proposals.push({ id: p.id, summary: `Budget ${preview.entity.name}: ${preview.current} → ${a.newAmount} ${preview.currency}` });
      return { proposalId: p.id, status: "pending_approval", from: preview.current, to: a.newAmount, currency: preview.currency, changePct: r2(preview.evaluation.changePercent), safetyChecks: preview.evaluation.checks };
    },
  }),
  def({
    name: "propose_negative_keywords",
    description: "Create a PROPOSAL to add negative keywords to a Google campaign or ad group. Requires human approval.",
    schema: z.object({
      campaignId: z.string().uuid().optional(),
      adGroupId: z.string().uuid().optional(),
      keywords: z.array(z.object({ text: z.string().min(1).max(80), matchType: z.enum(["EXACT", "PHRASE", "BROAD"]) })).min(1).max(50),
      rationale: z.string().min(10).max(1500),
    }),
    run: async (tc, a) => {
      if (!a.campaignId && !a.adGroupId) return { error: "Provide campaignId or adGroupId" };
      const ref = a.campaignId ? await getEntityRef(tc.ctx, "campaign", a.campaignId) : await getEntityRef(tc.ctx, "ad_group", a.adGroupId!);
      if (ref.platform !== "google") return { error: "Negative keywords are Google Ads only" };
      const p = await createProposal(tc.ctx, {
        source: "ai",
        platform: "google",
        adAccountId: ref.adAccountId,
        level: ref.level,
        entityId: ref.id,
        entityExternalId: ref.externalId,
        entityName: ref.name,
        changeType: "add_negative_keywords",
        payload: { level: a.campaignId ? "campaign" : "ad_group", campaignId: a.campaignId, adGroupId: a.adGroupId, keywords: a.keywords },
        rationale: a.rationale,
        aiConversationId: tc.conversationId,
        createdBy: tc.actor.userId ?? null,
        ttlHours: 72,
      });
      tc.proposals.push({ id: p.id, summary: `Add ${a.keywords.length} negative keyword(s) to ${ref.name}` });
      return { proposalId: p.id, status: "pending_approval" };
    },
  }),
];

export function toolSpecs(): ToolSpec[] {
  return AI_TOOLS.map((t) => {
    const schema = z.toJSONSchema(t.schema, { target: "draft-7", io: "input" }) as Record<string, unknown>;
    delete schema.$schema;
    return { name: t.name, description: t.description, parameters: { type: "object", properties: {}, ...schema } };
  });
}

const MAX_RESULT_CHARS = 24_000;

/** Executes a tool call from the model: validates arguments, runs the read/proposal function, returns JSON text. */
export async function executeAiTool(tc: ToolContext, name: string, rawArgs: unknown): Promise<{ content: string; isError?: boolean }> {
  const tool = AI_TOOLS.find((t) => t.name === name);
  if (!tool) return { content: JSON.stringify({ error: `Unknown tool ${name}` }), isError: true };
  const parsed = tool.schema.safeParse(rawArgs ?? {});
  if (!parsed.success) return { content: JSON.stringify({ error: "Invalid arguments", issues: parsed.error.issues.slice(0, 5) }), isError: true };
  try {
    const result = await tool.run(tc, parsed.data);
    let text = JSON.stringify(result);
    if (text.length > MAX_RESULT_CHARS) text = `${text.slice(0, MAX_RESULT_CHARS)}… [truncated – narrow the filters or lower the limit]`;
    return { content: text, isError: typeof result === "object" && result !== null && "error" in result };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    return { content: JSON.stringify({ error: message }), isError: true };
  }
}

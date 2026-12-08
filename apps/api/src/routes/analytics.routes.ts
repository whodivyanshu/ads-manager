import { analytics, changes, entities, META_BREAKDOWN_SETS, recommendations, scope, type AppContext } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import { bulkBudgetSchema, bulkStatusSchema, changeBudgetSchema, REPORT_DIMENSIONS, setStatusSchema } from "@adcontrol/validation";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actorOf, boolQuery, filtersOf, idParam, intQuery, ok, parse, query } from "../lib/http";

const CHANGEABLE_LEVELS = ["campaign", "ad_set", "ad_group", "ad", "keyword", "asset_group"] as const;
type ChangeLevel = (typeof CHANGEABLE_LEVELS)[number];

function levelParam(req: FastifyRequest): ChangeLevel {
  const level = (req.params as { level?: string }).level;
  if (!level || !(CHANGEABLE_LEVELS as readonly string[]).includes(level)) {
    throw new AppError(ERROR_CODES.VALIDATION, `Unknown level — use one of ${CHANGEABLE_LEVELS.join(", ")}`, 400);
  }
  return level as ChangeLevel;
}

export async function analyticsRoutes(app: FastifyInstance, ctx: AppContext) {
  // ------------------------------ analytics ------------------------------
  app.get("/analytics/overview", async (req) => ok(await analytics.getOverview(ctx, filtersOf(req))));

  app.get("/analytics/report", async (req) => {
    const dims = parse(z.object({ dimensions: z.string().default("date") }), req.query)
      .dimensions.split(",")
      .filter(Boolean);
    const valid = dims.filter((d): d is (typeof REPORT_DIMENSIONS)[number] => (REPORT_DIMENSIONS as readonly string[]).includes(d));
    if (!valid.length || valid.length !== dims.length || valid.length > 3) {
      throw new AppError(ERROR_CODES.VALIDATION, `dimensions must be 1–3 of ${REPORT_DIMENSIONS.join(", ")}`, 400);
    }
    return ok(await analytics.getDimensionReport(ctx, filtersOf(req), valid));
  });

  app.get("/analytics/meta-breakdown", async (req) => {
    const set = query(req).set ?? "age_gender";
    const dims = META_BREAKDOWN_SETS[set];
    if (!dims) throw new AppError(ERROR_CODES.VALIDATION, `set must be one of ${Object.keys(META_BREAKDOWN_SETS).join(", ")}`, 400);
    return ok({ set, dimensions: dims, ...(await analytics.getMetaBreakdown(ctx, filtersOf(req), dims)) });
  });

  app.get("/analytics/meta-breakdown/sets", async () => ok(META_BREAKDOWN_SETS));

  app.get("/analytics/search-terms", async (req) => {
    const q = query(req);
    return ok(await analytics.getSearchTerms(ctx, filtersOf(req), { limit: intQuery(q.limit, 200, 1, 2000), minClicks: intQuery(q.minClicks, 0, 0, 1_000_000), search: q.search?.slice(0, 200) }));
  });

  app.get("/analytics/keywords", async (req) => {
    const q = parse(z.object({ campaignId: z.uuid().optional(), adGroupId: z.uuid().optional() }), req.query);
    return ok(await analytics.getKeywordPerformance(ctx, filtersOf(req), q));
  });

  app.get("/analytics/impression-share", async (req) => ok(await analytics.getImpressionShare(ctx, filtersOf(req))));

  app.get("/recommendations", async (req) => ok(await recommendations.getRecommendations(ctx, filtersOf(req))));

  // ------------------------------ campaigns & entities ------------------------------
  const campaignListQuery = z.object({
    search: z.string().max(200).optional(),
    status: z.enum(["all", "active", "paused", "not_delivering", "with_issues"]).default("all"),
    includeRemoved: z.preprocess((v) => v === "1" || v === "true", z.boolean()).optional(),
    sort: z.string().max(40).optional(),
    dir: z.enum(["asc", "desc"]).optional(),
  });

  app.get("/campaigns", async (req) => ok(await entities.listCampaigns(ctx, filtersOf(req), parse(campaignListQuery, req.query))));

  app.get("/campaigns/:id", async (req) => ok(await entities.getCampaignDetail(ctx, idParam(req), filtersOf(req))));

  async function childOpts(req: FastifyRequest) {
    const f = filtersOf(req);
    const s = await scope.resolveScope(ctx, { ...f, brandIds: undefined, platforms: undefined, accountIds: undefined, campaignIds: undefined });
    const q = query(req);
    return {
      campaignId: idParam(req),
      parentId: q.parentId && /^[0-9a-f-]{36}$/i.test(q.parentId) ? q.parentId : undefined,
      range: s.range,
      includeRemoved: boolQuery(q.includeRemoved),
    };
  }

  app.get("/campaigns/:id/ad-sets", async (req) => ok(await entities.listMetaAdSets(ctx, await childOpts(req))));
  app.get("/campaigns/:id/meta-ads", async (req) => ok(await entities.listMetaAds(ctx, await childOpts(req))));
  app.get("/campaigns/:id/ad-groups", async (req) => ok(await entities.listGoogleAdGroups(ctx, await childOpts(req))));
  app.get("/campaigns/:id/google-ads", async (req) => ok(await entities.listGoogleAds(ctx, await childOpts(req))));
  app.get("/campaigns/:id/keywords", async (req) => ok(await entities.listGoogleKeywords(ctx, { ...(await childOpts(req)), negative: boolQuery(query(req).negative) })));
  app.get("/campaigns/:id/negatives", async (req) => {
    const opts = await childOpts(req);
    return ok({ campaign: await entities.listCampaignNegatives(ctx, opts.campaignId), adGroup: await entities.listGoogleKeywords(ctx, { ...opts, negative: true }) });
  });
  app.get("/campaigns/:id/asset-groups", async (req) => ok(await entities.listGoogleAssetGroups(ctx, await childOpts(req))));
  app.get("/campaigns/:id/criteria", async (req) => ok(await entities.listCampaignCriteria(ctx, idParam(req))));

  app.get("/entities/:level/:id", async (req) => ok(await entities.getEntityRef(ctx, levelParam(req), idParam(req))));

  app.get("/entities/:level/:id/series", async (req) => {
    const level = levelParam(req);
    const ref = await entities.getEntityRef(ctx, level, idParam(req));
    const s = await scope.resolveScope(ctx, { ...filtersOf(req), brandIds: undefined, platforms: undefined, accountIds: undefined, campaignIds: undefined });
    if (!ref.insightsEntityId || !ref.insightsLevel) return ok({ range: s.range, series: [], note: "No performance data is collected at this level" });
    return ok({ range: s.range, series: await analytics.entityDailySeries(ctx, ref.adAccountId, ref.insightsLevel, ref.insightsEntityId, s.range) });
  });

  // ------------------------------ changes (verified, audited, safety-checked) ------------------------------
  app.post("/entities/:level/:id/status", async (req) => {
    const input = parse(setStatusSchema, req.body);
    return ok(await changes.setEntityStatus(ctx, actorOf(req), { level: levelParam(req), id: idParam(req), status: input.status, reason: input.reason, origin: "manual" }));
  });

  app.post("/entities/:level/:id/budget/preview", async (req) => {
    const input = parse(changeBudgetSchema, req.body);
    return ok(await changes.previewBudgetChange(ctx, actorOf(req), { level: levelParam(req), id: idParam(req), amount: input.amount, budgetType: input.budgetType, origin: "manual" }));
  });

  app.post("/entities/:level/:id/budget", async (req) => {
    const input = parse(changeBudgetSchema, req.body);
    return ok(
      await changes.changeBudget(ctx, actorOf(req), {
        level: levelParam(req),
        id: idParam(req),
        amount: input.amount,
        budgetType: input.budgetType,
        confirm: input.confirm,
        reason: input.reason,
        origin: "manual",
      }),
    );
  });

  app.post("/bulk/status", async (req) => {
    const input = parse(bulkStatusSchema, req.body);
    const results = await changes.bulkSetStatus(ctx, actorOf(req), input);
    return ok(results);
  });

  app.post("/bulk/budget", async (req) => {
    const input = parse(bulkBudgetSchema, req.body);
    if (input.mode !== "set" && input.value > 1000) throw new AppError(ERROR_CODES.VALIDATION, "Percentage changes above 1000% are not allowed", 400);
    return ok(await changes.bulkChangeBudget(ctx, actorOf(req), input));
  });

}

import { googleManage, metaManage, type AppContext } from "@adcontrol/core";
import {
  googleAdGroupCreateSchema,
  googleAdGroupUpdateSchema,
  googleCampaignCreateSchema,
  googleCampaignUpdateSchema,
  googleKeywordsCreateSchema,
  googleKeywordUpdateSchema,
  googleNegativeKeywordsSchema,
  googleRsaSchema,
  googleRsaUpdateSchema,
  metaAdCreateSchema,
  metaAdSetCreateSchema,
  metaAdSetUpdateSchema,
  metaAdUpdateSchema,
  metaCampaignCreateSchema,
  metaCampaignUpdateSchema,
  metaCreativeSpecSchema,
} from "@adcontrol/validation";
import type { FastifyInstance, FastifyRequest } from "fastify";
import { z } from "zod";
import { actorOf, boolQuery, idParam, ok, parse, query } from "../lib/http";

/** `confirm` travels next to the entity payload so it never leaks into the provider request. */
const confirmOf = (req: FastifyRequest) => parse(z.object({ confirm: z.boolean().default(false) }), req.body).confirm;

export async function manageRoutes(app: FastifyInstance, ctx: AppContext) {
  // ================================ Meta ================================
  app.post("/meta/campaigns", async (req) => ok(await metaManage.createCampaign(ctx, actorOf(req), parse(metaCampaignCreateSchema, req.body), { origin: "manual", confirm: confirmOf(req) })));
  app.patch("/meta/campaigns/:id", async (req) => ok(await metaManage.updateCampaign(ctx, actorOf(req), idParam(req), parse(metaCampaignUpdateSchema, req.body))));

  app.post("/meta/ad-sets", async (req) => ok(await metaManage.createAdSet(ctx, actorOf(req), parse(metaAdSetCreateSchema, req.body), { origin: "manual", confirm: confirmOf(req) })));
  app.patch("/meta/ad-sets/:id", async (req) => ok(await metaManage.updateAdSet(ctx, actorOf(req), idParam(req), parse(metaAdSetUpdateSchema, req.body))));

  app.post("/meta/creatives", async (req) => {
    const input = parse(z.object({ adAccountId: z.uuid(), spec: metaCreativeSpecSchema }), req.body);
    return ok(await metaManage.createCreative(ctx, actorOf(req), input.adAccountId, input.spec));
  });
  app.get("/meta/creatives", async (req) => {
    const q = parse(z.object({ adAccountId: z.uuid().optional() }), req.query);
    return ok(await metaManage.listCreatives(ctx, q.adAccountId));
  });
  app.get("/meta/creatives/:id/preview", { config: { role: "analyst" } }, async (req) => {
    const format = query(req).adFormat;
    const adFormat = format && /^[A-Z_]{3,60}$/.test(format) ? format : undefined;
    return ok(await metaManage.creativePreview(ctx, idParam(req), adFormat));
  });

  app.post("/meta/ads", async (req) => ok(await metaManage.createAd(ctx, actorOf(req), parse(metaAdCreateSchema, req.body), { origin: "manual" })));
  app.patch("/meta/ads/:id", async (req) => ok(await metaManage.updateAd(ctx, actorOf(req), idParam(req), parse(metaAdUpdateSchema, req.body))));

  app.post("/meta/:level/:id/duplicate", async (req) => {
    const level = parse(z.object({ level: z.enum(["campaigns", "ad-sets", "ads"]) }), req.params).level;
    const opts = parse(
      z.object({
        deepCopy: z.boolean().default(true),
        renameSuffix: z.string().max(60).optional(),
        targetCampaignId: z.uuid().optional(),
        targetAdSetId: z.uuid().optional(),
      }),
      req.body,
    );
    const map = { campaigns: "campaign", "ad-sets": "ad_set", ads: "ad" } as const;
    return ok(await metaManage.duplicate(ctx, actorOf(req), map[level], idParam(req), opts));
  });

  // ================================ Google Ads ================================
  app.post("/google/campaigns", async (req) => {
    const validateOnly = boolQuery(query(req).validateOnly);
    return ok(await googleManage.createCampaign(ctx, actorOf(req), parse(googleCampaignCreateSchema, req.body), { origin: "manual", confirm: confirmOf(req), validateOnly }));
  });
  app.patch("/google/campaigns/:id", async (req) => ok(await googleManage.updateCampaign(ctx, actorOf(req), idParam(req), parse(googleCampaignUpdateSchema, req.body))));
  app.post("/google/campaigns/:id/duplicate", async (req) => {
    const input = parse(z.object({ name: z.string().trim().min(1).max(255).optional() }), req.body);
    return ok(await googleManage.duplicateCampaign(ctx, actorOf(req), idParam(req), input));
  });

  app.post("/google/ad-groups", async (req) => ok(await googleManage.createAdGroup(ctx, actorOf(req), parse(googleAdGroupCreateSchema, req.body), { origin: "manual" })));
  app.patch("/google/ad-groups/:id", async (req) => ok(await googleManage.updateAdGroup(ctx, actorOf(req), idParam(req), parse(googleAdGroupUpdateSchema, req.body))));

  app.post("/google/ads", async (req) => ok(await googleManage.createRsa(ctx, actorOf(req), parse(googleRsaSchema, req.body), { origin: "manual" })));
  app.patch("/google/ads/:id", async (req) => ok(await googleManage.updateRsa(ctx, actorOf(req), idParam(req), parse(googleRsaUpdateSchema, req.body))));
  app.delete("/google/ads/:id", async (req) => ok(await googleManage.removeAd(ctx, actorOf(req), idParam(req))));

  app.post("/google/keywords", async (req) => ok(await googleManage.addKeywords(ctx, actorOf(req), parse(googleKeywordsCreateSchema, req.body), { origin: "manual" })));
  app.patch("/google/keywords/:id", async (req) => ok(await googleManage.updateKeyword(ctx, actorOf(req), idParam(req), parse(googleKeywordUpdateSchema, req.body))));
  app.delete("/google/keywords/:id", async (req) => ok(await googleManage.removeKeyword(ctx, actorOf(req), idParam(req))));

  app.post("/google/negative-keywords", async (req) => ok(await googleManage.addNegativeKeywords(ctx, actorOf(req), parse(googleNegativeKeywordsSchema, req.body), { origin: "manual" })));
  app.delete("/google/campaign-negatives/:id", async (req) => ok(await googleManage.removeCampaignNegative(ctx, actorOf(req), idParam(req))));

  app.post("/google/search-terms/action", async (req) => {
    const input = parse(
      z
        .object({
          action: z.enum(["add_keyword", "add_negative"]),
          searchTerm: z.string().trim().min(1).max(80),
          adGroupId: z.uuid().optional(),
          campaignId: z.uuid().optional(),
          matchType: z.enum(["EXACT", "PHRASE", "BROAD"]).default("EXACT"),
          level: z.enum(["campaign", "ad_group"]).default("ad_group"),
        })
        .refine((v) => v.adGroupId || v.campaignId, { message: "adGroupId or campaignId is required", path: ["adGroupId"] }),
      req.body,
    );
    return ok(await googleManage.searchTermAction(ctx, actorOf(req), input));
  });
}

import { audit, fx, health, logs, notifications, providerReadiness, settings, sync, type AppContext, type AppSettingsShape } from "@adcontrol/core";
import { AppError, ERROR_CODES } from "@adcontrol/shared";
import { exchangeRateSchema, settingsUpdateSchema } from "@adcontrol/validation";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actorOf, boolQuery, idParam, intQuery, ok, parse, query } from "../lib/http";

const SETTING_MAP = {
  reportingCurrency: "reporting.currency",
  reportingTimezone: "reporting.timezone",
  maxDailyAccountSpend: "safety.maxDailyAccountSpend",
  maxCampaignDailyBudget: "safety.maxCampaignDailyBudget",
  maxBudgetIncreasePercent: "safety.maxBudgetIncreasePercent",
  confirmChangesAbovePercent: "safety.confirmChangesAbovePercent",
  confirmBudgetAbove: "safety.confirmBudgetAbove",
  aiProvider: "ai.provider",
  aiModel: "ai.model",
  notificationWebhookUrl: "notifications.webhookUrl",
} as const;

function isValidTimezone(tz: string) {
  try {
    new Intl.DateTimeFormat("en-US", { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

export async function systemRoutes(app: FastifyInstance, ctx: AppContext) {
  // ------------------------------ health ------------------------------
  app.get("/health/live", { config: { public: true, rateLimit: false } }, async () => ({ status: "ok", time: new Date().toISOString() }));

  app.get("/health/ready", { config: { public: true, rateLimit: false } }, async (req, reply) => {
    const r = await health.readiness(ctx);
    // Public endpoint: report pass/fail only; failure details are logged, not returned.
    for (const c of r.checks) if (!c.ok) req.log.warn({ check: c.name, detail: c.detail }, "readiness check failed");
    return reply.status(r.ok ? 200 : 503).send({ ok: r.ok, checks: r.checks.map((c) => ({ name: c.name, ok: c.ok, latencyMs: c.latencyMs })), time: r.time });
  });

  app.get("/system/status", { config: { role: "analyst" } }, async () => ok(await health.systemStatus(ctx)));

  // ------------------------------ settings ------------------------------
  app.get("/settings", async (req) => {
    const all = await settings.getAllSettings(ctx);
    // Webhook URLs often embed a secret token (e.g. Slack); only admins see them.
    const isAdmin = ["admin", "owner"].includes(req.auth?.user.role ?? "");
    const visible = isAdmin ? all : { ...all, "notifications.webhookUrl": all["notifications.webhookUrl"] ? "(configured)" : null };
    return ok({ settings: visible, providers: providerReadiness(ctx.env), environment: ctx.env.NODE_ENV });
  });

  app.patch("/settings", { config: { role: "admin" } }, async (req) => {
    const input = parse(settingsUpdateSchema, req.body);
    const before = await settings.getAllSettings(ctx);
    const values: Partial<AppSettingsShape> = {};
    for (const [field, key] of Object.entries(SETTING_MAP) as [keyof typeof SETTING_MAP, (typeof SETTING_MAP)[keyof typeof SETTING_MAP]][]) {
      const v = input[field];
      if (v !== undefined) (values as Record<string, unknown>)[key] = v;
    }
    if (input.reportingTimezone && !isValidTimezone(input.reportingTimezone)) throw new AppError(ERROR_CODES.VALIDATION, "Unknown time zone", 400);
    if (input.aiProvider === "offline" && ctx.env.NODE_ENV === "production") {
      throw new AppError(ERROR_CODES.VALIDATION, "The offline analyst is a development tool and cannot be selected in production", 422);
    }
    if (input.notificationWebhookUrl && ctx.env.NODE_ENV === "production" && !input.notificationWebhookUrl.startsWith("https://")) {
      throw new AppError(ERROR_CODES.VALIDATION, "Webhook URLs must use https", 400);
    }
    if (input.syncSchedules) values["sync.schedules"] = { ...before["sync.schedules"], ...input.syncSchedules };
    if (!Object.keys(values).length) return ok({ settings: before, changed: [] });
    await settings.setSettings(ctx, values, req.auth!.user.id);
    const changed = Object.keys(values) as (keyof AppSettingsShape)[];
    await audit.recordAudit(ctx, actorOf(req), {
      resourceType: "settings",
      action: "update",
      result: "success",
      previousValues: Object.fromEntries(changed.map((k) => [k, before[k]])),
      newValues: Object.fromEntries(changed.map((k) => [k, values[k]])),
    });
    return ok({ settings: await settings.getAllSettings(ctx), changed });
  });

  // ------------------------------ exchange rates ------------------------------
  app.get("/fx/rates", async () => ok(await fx.listLatestRates(ctx)));

  app.post("/fx/rates", { config: { role: "admin" } }, async (req) => {
    const input = parse(exchangeRateSchema, req.body);
    if (input.baseCurrency === input.quoteCurrency) throw new AppError(ERROR_CODES.VALIDATION, "Base and quote currency must differ", 400);
    return ok(await fx.upsertManualRate(ctx, actorOf(req), input));
  });

  app.delete("/fx/rates/:id", { config: { role: "admin" } }, async (req) => {
    await fx.deleteRate(ctx, actorOf(req), idParam(req));
    return ok({ deleted: true });
  });

  app.post("/fx/refresh", { config: { role: "admin" } }, async (req) => {
    const base = (await settings.getSetting(ctx, "reporting.currency")) ?? "INR";
    const result = await fx.refreshExchangeRates(ctx, { base });
    await audit.recordAudit(ctx, actorOf(req), { resourceType: "exchange_rates", action: "refresh", result: "success", newValues: { base } });
    return ok(result);
  });

  // ------------------------------ notifications ------------------------------
  app.get("/notifications", async (req) => {
    const q = query(req);
    return ok(await notifications.listNotifications(ctx, { unreadOnly: boolQuery(q.unreadOnly), limit: intQuery(q.limit, 50, 1, 200) }));
  });

  app.post("/notifications/read", { config: { role: "viewer" } }, async (req) => {
    const input = parse(z.object({ ids: z.union([z.literal("all"), z.array(z.uuid()).max(500)]) }), req.body);
    await notifications.markNotificationsRead(ctx, input.ids);
    return ok({ ok: true });
  });

  // ------------------------------ logs ------------------------------
  app.get("/audit-logs", { config: { role: "analyst" } }, async (req) => {
    const q = parse(
      z.object({
        platform: z.enum(["meta", "google"]).optional(),
        actorType: z.enum(["user", "automation", "ai", "system"]).optional(),
        result: z.enum(["success", "failure", "partial", "blocked"]).optional(),
        adAccountId: z.uuid().optional(),
        resourceId: z.uuid().optional(),
        search: z.string().max(200).optional(),
        hideSessions: z.preprocess((v) => v === "1" || v === "true", z.boolean()).optional(),
        from: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        to: z.string().regex(/^\d{4}-\d{2}-\d{2}$/).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return ok(await logs.queryAuditLogs(ctx, q));
  });

  app.get("/api-logs", { config: { role: "admin" } }, async (req) => {
    const q = parse(
      z.object({
        platform: z.enum(["meta", "google"]).optional(),
        errorsOnly: z.preprocess((v) => v === "1" || v === "true", z.boolean()).optional(),
        adAccountId: z.uuid().optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
        offset: z.coerce.number().int().min(0).default(0),
      }),
      req.query,
    );
    return ok(await logs.queryApiRequestLogs(ctx, q));
  });

  // ------------------------------ sync jobs ------------------------------
  app.get("/sync/jobs", async (req) => {
    const q = parse(z.object({ adAccountId: z.uuid().optional(), status: z.string().max(20).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }), req.query);
    return ok(await sync.listSyncJobs(ctx, q));
  });

  app.get("/sync/jobs/:id/logs", async (req) => ok(await sync.syncJobLogs(ctx, idParam(req))));
}

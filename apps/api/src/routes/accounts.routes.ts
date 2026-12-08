import {
  accounts,
  assertGoogleAppConfigured,
  assertMetaAppConfigured,
  brands,
  buildGoogleAuthorizeUrl,
  buildMetaAuthorizeUrl,
  connections,
  isProviderError,
  META_OPTIONAL_PERMISSIONS,
  META_REQUIRED_PERMISSIONS,
  metaManage,
  oauthState,
  providerReadiness,
  sandbox,
  sync,
  type AppContext,
  type sync as SyncNs,
} from "@adcontrol/core";
import { advertisingConnections } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound } from "@adcontrol/shared";
import { accountSyncSchema, accountUpdateSchema, brandCreateSchema, brandUpdateSchema, metaSystemTokenSchema } from "@adcontrol/validation";
import { eq } from "drizzle-orm";
import type { FastifyInstance, FastifyReply, FastifyRequest } from "fastify";
import { z } from "zod";
import { actorOf, boolQuery, idParam, ok, parse, query } from "../lib/http";

type SyncJobType = Parameters<typeof SyncNs.enqueueSync>[1]["jobType"];

const SCOPE_JOBS: Record<string, SyncJobType[]> = {
  full: ["structure", "creatives", "insights_recent"],
  structure: ["structure"],
  insights: ["insights_recent"],
  creatives: ["creatives"],
  reconciliation: ["reconciliation"],
};

function safeRedirectPath(p: string | null | undefined, fallback: string) {
  // Only same-app relative paths: never protocol-relative or absolute URLs (open redirect).
  if (!p || !p.startsWith("/") || p.startsWith("//") || p.includes("\\")) return fallback;
  return p;
}

function shortError(err: unknown): string {
  const msg = isProviderError(err) ? (err.userMessage ?? err.message) : err instanceof Error ? err.message : "Connection failed";
  return msg.replace(/\s+/g, " ").slice(0, 200);
}

function escapeHtml(s: string) {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export async function accountRoutes(app: FastifyInstance, ctx: AppContext) {
  const appUrl = ctx.env.APP_URL.replace(/\/$/, "");

  // ------------------------------ brands ------------------------------
  app.get("/brands", async () => ok(await brands.listBrands(ctx)));
  app.get("/brands/:id", async (req) => ok(await brands.getBrand(ctx, idParam(req))));
  app.post("/brands", async (req) => ok(await brands.createBrand(ctx, actorOf(req), parse(brandCreateSchema, req.body))));
  app.patch("/brands/:id", async (req) => ok(await brands.updateBrand(ctx, actorOf(req), idParam(req), parse(brandUpdateSchema, req.body))));
  app.delete("/brands/:id", async (req) => ok(await brands.deleteBrand(ctx, actorOf(req), idParam(req))));

  // ------------------------------ ad accounts ------------------------------
  app.get("/accounts", async (req) => {
    const q = query(req);
    const platform = q.platform === "meta" || q.platform === "google" ? q.platform : undefined;
    const [rows, counts] = await Promise.all([accounts.listAccounts(ctx, { platform, managedOnly: boolQuery(q.managedOnly) }), accounts.accountCounts(ctx)]);
    return ok(rows, { counts });
  });

  app.patch("/accounts/:id", async (req) => {
    const id = idParam(req);
    const updated = await accounts.updateAccount(ctx, actorOf(req), id, parse(accountUpdateSchema, req.body));
    let initialSync: { syncJobId: string; deduplicated: boolean } | null = null;
    if (updated.becameManaged) {
      initialSync = await sync.enqueueSync(ctx, { platform: updated.platform, adAccountId: id, jobType: "initial", trigger: "connect" });
    }
    return ok({ ...updated, initialSync });
  });

  app.post("/accounts/:id/sync", { config: { role: "analyst", rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const id = idParam(req);
    const input = parse(accountSyncSchema, req.body);
    const account = await connections.getAccountOrThrow(ctx, id);
    if (!account.isManaged) throw new AppError(ERROR_CODES.VALIDATION, "Enable management for this account before syncing it", 422);
    const to = new Date().toISOString().slice(0, 10);
    const from = input.days ? new Date(Date.now() - (input.days - 1) * 86400_000).toISOString().slice(0, 10) : undefined;
    const jobs = [];
    for (const jobType of SCOPE_JOBS[input.scope] ?? ["structure"]) {
      const withRange = jobType === "insights_recent" || jobType === "reconciliation";
      jobs.push({
        jobType,
        ...(await sync.enqueueSync(ctx, { platform: account.platform, adAccountId: id, jobType, trigger: "manual", ...(withRange && from ? { from, to } : {}) })),
      });
    }
    return ok({ jobs });
  });

  app.get("/accounts/:id/sync-history", async (req) => ok(await accounts.accountSyncHistory(ctx, idParam(req))));

  /** Pages, pixels and audiences for the Meta campaign/ad builders. */
  app.get("/accounts/:id/meta-assets", { config: { role: "analyst" } }, async (req) => ok(await metaManage.accountAssets(ctx, idParam(req))));

  // ------------------------------ connections ------------------------------
  app.get("/connections", async () =>
    ok({
      connections: await connections.listConnections(ctx),
      providers: providerReadiness(ctx.env),
      metaPermissions: { required: META_REQUIRED_PERMISSIONS, optional: META_OPTIONAL_PERMISSIONS },
    }),
  );

  app.post("/connections/meta/start", async (req) => {
    assertMetaAppConfigured(ctx.env);
    const body = parse(z.object({ redirectAfter: z.string().max(200).optional() }), req.body);
    const st = await oauthState.createOAuthState(ctx, { platform: "meta", userId: req.auth!.user.id, redirectAfter: safeRedirectPath(body.redirectAfter, "/connections") });
    return ok({ url: buildMetaAuthorizeUrl(ctx.env, st.state) });
  });

  app.post("/connections/google/start", async (req) => {
    assertGoogleAppConfigured(ctx.env);
    const body = parse(z.object({ redirectAfter: z.string().max(200).optional() }), req.body);
    const st = await oauthState.createOAuthState(ctx, { platform: "google", userId: req.auth!.user.id, redirectAfter: safeRedirectPath(body.redirectAfter, "/connections"), pkce: true });
    return ok({ url: buildGoogleAuthorizeUrl(ctx.env, st.state, st.codeChallenge!) });
  });

  async function oauthCallback(platform: "meta" | "google", req: FastifyRequest, reply: FastifyReply) {
    const q = query(req);
    if (!req.auth) return reply.redirect(`${appUrl}/login?next=${encodeURIComponent("/connections")}`);
    const fail = (msg: string, redirectAfter = "/connections") =>
      reply.redirect(`${appUrl}${redirectAfter}?${new URLSearchParams({ error: msg, platform }).toString()}`);
    if (q.error) {
      // The user declined or the provider refused; still consume the state so it cannot be replayed.
      await oauthState.consumeOAuthState(ctx, platform, q.state, req.auth.user.id).catch(() => null);
      return fail(q.error_description ?? q.error_reason ?? q.error);
    }
    let redirectAfter = "/connections";
    try {
      const st = await oauthState.consumeOAuthState(ctx, platform, q.state, req.auth.user.id);
      redirectAfter = safeRedirectPath(st.redirectAfter, "/connections");
      if (!q.code) throw new AppError(ERROR_CODES.VALIDATION, "Missing authorization code", 400);
      const actor = actorOf(req);
      const result =
        platform === "meta"
          ? await connections.completeMetaOAuth(ctx, req.auth.user.id, q.code, actor)
          : await connections.completeGoogleOAuth(ctx, req.auth.user.id, q.code, st.codeVerifier ?? "", actor);
      const params = new URLSearchParams({ connected: platform, connectionId: result.connection.id, accounts: String(result.discovered.accounts) });
      return reply.redirect(`${appUrl}${redirectAfter}?${params.toString()}`);
    } catch (err) {
      req.log.warn({ platform, err: shortError(err) }, "oauth callback failed");
      return fail(shortError(err), redirectAfter);
    }
  }

  app.get("/meta/callback", { config: { public: true } }, (req, reply) => oauthCallback("meta", req, reply));
  app.get("/google/callback", { config: { public: true } }, (req, reply) => oauthCallback("google", req, reply));

  app.post("/connections/meta/system-token", async (req) => {
    const input = parse(metaSystemTokenSchema, req.body);
    const r = await connections.connectMetaSystemUserToken(ctx, req.auth!.user.id, input.accessToken, input.displayName, actorOf(req));
    return ok({ connection: { id: r.connection.id, displayName: r.connection.displayName }, permissions: r.permissions, discovered: r.discovered });
  });

  async function connectionOrThrow(id: string) {
    const [conn] = await ctx.db.select().from(advertisingConnections).where(eq(advertisingConnections.id, id)).limit(1);
    if (!conn) throw notFound("Connection");
    return conn;
  }

  app.post("/connections/:id/discover", async (req) => {
    const conn = await connectionOrThrow(idParam(req));
    if (conn.status === "disconnected") throw new AppError(ERROR_CODES.VALIDATION, "This connection is disconnected — reconnect it first", 422);
    const r = conn.platform === "meta" ? await connections.discoverMetaAccounts(ctx, conn.id) : await connections.discoverGoogleAccounts(ctx, conn.id);
    return ok(r);
  });

  app.get("/connections/:id/diagnostics", { config: { role: "analyst" } }, async (req) => {
    const conn = await connectionOrThrow(idParam(req));
    const r = conn.platform === "meta" ? await connections.metaDiagnostics(ctx, conn.id) : await connections.googleDiagnostics(ctx, conn.id);
    return ok({ connection: { id: conn.id, platform: conn.platform, displayName: conn.displayName, status: conn.status }, ...r });
  });

  app.delete("/connections/:id", async (req) => {
    await connections.disconnectConnection(ctx, idParam(req), actorOf(req));
    return ok({ disconnected: true });
  });

  // ------------------------------ sandbox provider pages (development only) ------------------------------
  const sandboxEnabled = ctx.env.NODE_ENV !== "production" && (ctx.env.META_PROVIDER_MODE === "sandbox" || ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox");
  if (sandboxEnabled) {
    const consentPage = (platform: "meta" | "google", state: string) => {
      const enabled = platform === "meta" ? ctx.env.META_PROVIDER_MODE === "sandbox" : ctx.env.GOOGLE_ADS_PROVIDER_MODE === "sandbox";
      if (!enabled) throw new AppError(ERROR_CODES.NOT_FOUND, "Sandbox is not enabled for this provider", 404);
      const code = sandbox.issueSandboxCode(ctx.env, platform);
      const approve = `${appUrl}/api/${platform}/callback?${new URLSearchParams({ code, state }).toString()}`;
      const deny = `${appUrl}/api/${platform}/callback?${new URLSearchParams({ error: "access_denied", error_description: "You declined access in the sandbox consent screen", state }).toString()}`;
      const name = platform === "meta" ? "Meta (Facebook Login for Business)" : "Google Ads";
      return `<!doctype html><html><head><meta charset="utf-8"><title>Sandbox consent – ${name}</title><meta name="viewport" content="width=device-width,initial-scale=1">
<style>body{font-family:system-ui,sans-serif;background:#0f172a;color:#e2e8f0;display:grid;place-items:center;min-height:100vh;margin:0}
.card{background:#1e293b;border:1px solid #334155;border-radius:14px;padding:32px;max-width:440px}h1{font-size:20px;margin:0 0 8px}
.badge{display:inline-block;background:#f59e0b;color:#111827;font-weight:700;font-size:11px;padding:3px 8px;border-radius:999px;letter-spacing:.05em}
p{color:#94a3b8;line-height:1.5}a.btn{display:inline-block;margin-right:8px;padding:10px 16px;border-radius:8px;text-decoration:none;font-weight:600}
.ok{background:#6366f1;color:white}.no{background:#334155;color:#e2e8f0}</style></head>
<body><div class="card"><span class="badge">SANDBOX</span><h1>Connect ${escapeHtml(name)}</h1>
<p>This is AdControl's simulated provider. No real advertising account is involved and all data is synthetic. Use live mode with real app credentials to connect real accounts.</p>
<p>Requested access: ${platform === "meta" ? "ads_read, ads_management, business_management" : "Google Ads API (adwords), email"}</p>
<a class="btn ok" href="${escapeHtml(approve)}">Allow access</a><a class="btn no" href="${escapeHtml(deny)}">Cancel</a></div></body></html>`;
    };
    app.get("/sandbox/meta/oauth", { config: { public: true } }, async (req, reply) =>
      reply.type("text/html; charset=utf-8").send(consentPage("meta", String(query(req).state ?? ""))),
    );
    app.get("/sandbox/google/oauth", { config: { public: true } }, async (req, reply) =>
      reply.type("text/html; charset=utf-8").send(consentPage("google", String(query(req).state ?? ""))),
    );
    app.get("/sandbox/media/:key", { config: { public: true, rateLimit: false } }, async (req, reply) => {
      const key = String((req.params as { key: string }).key).replace(/\.svg$/, "");
      return reply
        .type("image/svg+xml")
        .header("cache-control", "public, max-age=86400")
        .header("content-security-policy", "default-src 'none'; style-src 'unsafe-inline'")
        .send(sandbox.renderSandboxMediaSvg(key));
    });
  }
}

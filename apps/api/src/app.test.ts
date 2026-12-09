/**
 * API integration tests. They run the real Fastify app against a throwaway Postgres database and the SANDBOX
 * providers only: no real Meta or Google Ads account is ever contacted, and nothing here is destructive outside
 * the test database (see tests/global-setup.ts).
 */
import { AAD, changes, createAppContext, decrypt, loadEnv, sandbox, sync, type AppContext } from "@adcontrol/core";
import { adAccounts, auditLogs, googleConnections, metaConnections } from "@adcontrol/database";
import { and, desc, eq } from "drizzle-orm";
import type { InjectOptions } from "fastify";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { resetTestState } from "../../../tests/db-reset";
import { buildApp } from "./app";

declare module "vitest" {
  export interface ProvidedContext {
    dbReady: boolean;
  }
}

const ORIGIN = "http://localhost:3000";
const OWNER = { name: "Test Owner", email: "owner@test.local", password: "Integration-Test-Pass-1" };
const VIEWER = { name: "Test Viewer", email: "viewer@test.local", password: "Integration-Test-Pass-2", role: "viewer" };

interface Session {
  cookie: string;
  csrf: string;
}

describe.skipIf(!inject("dbReady"))("API (sandbox providers)", () => {
  let ctx: AppContext;
  let app: Awaited<ReturnType<typeof buildApp>>;
  let owner: Session;

  async function call(method: InjectOptions["method"], url: string, opts: { body?: unknown; as?: Session | null; csrf?: string | null; origin?: string | null } = {}) {
    const headers: Record<string, string> = {};
    const session = opts.as === undefined ? owner : opts.as;
    if (session) headers.cookie = session.cookie;
    const csrf = opts.csrf === undefined ? session?.csrf : opts.csrf;
    if (csrf && method !== "GET") headers["x-csrf-token"] = csrf;
    const origin = opts.origin === undefined ? ORIGIN : opts.origin;
    if (origin) headers.origin = origin;
    const res = await app.inject({ method, url, headers, ...(opts.body !== undefined ? { payload: opts.body as InjectOptions["payload"] } : {}) });
    let json: { data?: any; error?: { code: string; message: string; details?: any } } = {};
    try {
      json = res.json();
    } catch {
      /* redirects and empty bodies */
    }
    return { res, status: res.statusCode, data: json.data, error: json.error };
  }

  function sessionFrom(res: Awaited<ReturnType<typeof call>>): Session {
    const c = res.res.cookies.find((k) => k.name === "adc_session");
    expect(c, "session cookie").toBeDefined();
    return { cookie: `adc_session=${c!.value}`, csrf: res.data.csrfToken };
  }

  beforeAll(async () => {
    await resetTestState();
    const env = loadEnv(process.env, { cache: false });
    ctx = createAppContext(env, { role: "test", sandboxFetch: sandbox.createSandboxFetch(env) });
    app = await buildApp(ctx, { rateLimit: false });
    await app.ready();
    const res = await call("POST", "/api/auth/setup", { body: OWNER, as: null });
    expect(res.status).toBe(200);
    owner = sessionFrom(res);
  });

  afterAll(async () => {
    await app?.close();
    await ctx?.close();
  });

  // ------------------------------------------------------------------ security

  describe("authentication, CSRF and roles", () => {
    it("serves the public liveness probe", async () => {
      const r = await call("GET", "/api/health/live", { as: null });
      expect(r.status).toBe(200);
    });

    it("sets an HttpOnly, SameSite session cookie and never returns the session token in the body", async () => {
      const r = await call("POST", "/api/auth/login", { body: { email: OWNER.email, password: OWNER.password }, as: null });
      expect(r.status).toBe(200);
      const c = r.res.cookies.find((k) => k.name === "adc_session")!;
      expect(c.httpOnly).toBe(true);
      expect(String(c.sameSite).toLowerCase()).toBe("lax");
      expect(c.path).toBe("/");
      expect(JSON.stringify(r.data)).not.toContain(c.value);
      expect(r.data.user.passwordHash).toBeUndefined();
    });

    it("allows first-run setup only once", async () => {
      const r = await call("POST", "/api/auth/setup", { body: { ...OWNER, email: "second@test.local" }, as: null });
      expect(r.status).toBe(409);
    });

    it("rejects wrong passwords", async () => {
      const r = await call("POST", "/api/auth/login", { body: { email: OWNER.email, password: "Wrong-Password-123" }, as: null });
      expect(r.status).toBe(401);
    });

    it("requires a session for API routes", async () => {
      const r = await call("GET", "/api/brands", { as: null });
      expect(r.status).toBe(401);
      expect(r.error?.code).toBe("UNAUTHENTICATED");
    });

    it("requires the CSRF token on writes", async () => {
      const r = await call("POST", "/api/brands", { body: { name: "No CSRF" }, csrf: null });
      expect(r.status).toBe(403);
      expect(r.error?.code).toBe("CSRF_INVALID");
    });

    it("rejects writes from a foreign Origin even with a valid token", async () => {
      const r = await call("POST", "/api/brands", { body: { name: "Evil" }, origin: "https://evil.example" });
      expect(r.status).toBe(403);
      expect(r.error?.code).toBe("CSRF_INVALID");
    });

    it("enforces roles and hides admin-only values from viewers", async () => {
      await call("PATCH", "/api/settings", { body: { notificationWebhookUrl: "https://hooks.example.com/secret-token" } });
      const created = await call("POST", "/api/users", { body: VIEWER });
      expect(created.status).toBe(200);
      const login = await call("POST", "/api/auth/login", { body: { email: VIEWER.email, password: VIEWER.password }, as: null });
      const viewer = sessionFrom(login);

      expect((await call("PATCH", "/api/settings", { body: { maxBudgetIncreasePercent: 500 }, as: viewer })).status).toBe(403);
      expect((await call("POST", "/api/brands", { body: { name: "Viewer brand" }, as: viewer })).status).toBe(403);
      expect((await call("GET", "/api/api-logs", { as: viewer })).status).toBe(403);
      const s = await call("GET", "/api/settings", { as: viewer });
      expect(s.status).toBe(200);
      expect(s.data.settings["notifications.webhookUrl"]).toBe("(configured)");
      await call("PATCH", "/api/settings", { body: { notificationWebhookUrl: null } });
    });

    it("validates input and returns structured errors with a request id", async () => {
      const r = await call("POST", "/api/brands", { body: { name: "" } });
      expect(r.status).toBe(400);
      expect(r.error?.code).toBe("VALIDATION_ERROR");
      expect(r.res.headers["x-request-id"]).toBeTruthy();
    });

    it("writes an audit entry for every mutation", async () => {
      const r = await call("POST", "/api/brands", { body: { name: "Audit Test Brand" } });
      expect(r.status).toBe(200);
      const [row] = await ctx.db.select().from(auditLogs).where(and(eq(auditLogs.resourceType, "brand"), eq(auditLogs.resourceId, r.data.id))).limit(1);
      expect(row).toMatchObject({ action: "create", result: "success" });
    });
  });

  // ------------------------------------------------------------------ Google Ads (sandbox)

  describe("Google Ads sandbox flow", () => {
    let accountId = "";
    let campaignId = "";

    it("connects through OAuth (state + PKCE) and stores tokens encrypted", async () => {
      const start = await call("POST", "/api/connections/google/start", { body: {} });
      expect(start.status).toBe(200);
      const state = new URL(start.data.url).searchParams.get("state")!;
      expect(state).toBeTruthy();

      const code = sandbox.issueSandboxCode(ctx.env, "google");
      const cb = await call("GET", `/api/google/callback?${new URLSearchParams({ code, state })}`);
      expect(cb.status).toBe(302);
      const location = new URL(cb.res.headers.location as string);
      expect(location.searchParams.get("connected")).toBe("google");

      // The state is single-use.
      const replay = await call("GET", `/api/google/callback?${new URLSearchParams({ code: sandbox.issueSandboxCode(ctx.env, "google"), state })}`);
      expect(new URL(replay.res.headers.location as string).searchParams.get("error")).toBeTruthy();

      const [conn] = await ctx.db.select().from(googleConnections).limit(1);
      expect(conn).toBeDefined();
      expect(conn!.refreshTokenEncrypted.startsWith("enc:v1:")).toBe(true);
      const refresh = decrypt(ctx.keyring, conn!.refreshTokenEncrypted, AAD.googleRefreshToken);
      expect(refresh.length).toBeGreaterThan(10);
      expect(conn!.refreshTokenEncrypted).not.toContain(refresh);

      // Tokens never reach the browser.
      const list = await call("GET", "/api/connections");
      expect(JSON.stringify(list.data)).not.toContain(refresh);
      expect(JSON.stringify(list.data)).not.toContain("enc:v1:");
    });

    it("discovers accounts under the MCC and manages one", async () => {
      const list = await call("GET", "/api/accounts?platform=google");
      expect(list.status).toBe(200);
      const account = (list.data as { id: string; externalId: string; loginCustomerId: string | null; isManaged: boolean }[]).find((a) => a.externalId === "2010000001");
      expect(account).toBeDefined();
      expect(account!.loginCustomerId).toBe("9990001111");
      expect(account!.isManaged).toBe(false);
      accountId = account!.id;

      const patch = await call("PATCH", `/api/accounts/${accountId}`, { body: { isManaged: true } });
      expect(patch.status).toBe(200);
      expect(patch.data.initialSync?.syncJobId).toBeTruthy();

      // Run a structure sync in-process (no worker in tests).
      const job = await sync.enqueueSync(ctx, { platform: "google", adAccountId: accountId, jobType: "structure", trigger: "manual" });
      await sync.runSyncJob(ctx, { syncJobId: job.syncJobId, platform: "google", adAccountId: accountId, jobType: "structure", trigger: "manual" }, { attempt: 1, maxAttempts: 1 });
      const [acc] = await ctx.db.select().from(adAccounts).where(eq(adAccounts.id, accountId));
      expect(acc!.isManaged).toBe(true);
    });

    it("creates new campaigns PAUSED and verifies them by reading back", async () => {
      const r = await call("POST", "/api/google/campaigns", {
        body: {
          adAccountId: accountId,
          name: "Integration Test – Search",
          dailyBudget: 1000,
          channelType: "SEARCH",
          bidding: { strategy: "MAXIMIZE_CLICKS" },
          locationIds: ["2356"],
          languageIds: ["1000"],
        },
      });
      expect(r.status, JSON.stringify(r.error)).toBe(200);
      expect(r.data.status).toBe("PAUSED");
      expect(r.data.verified).toBe(true);
      expect(r.data.id).toBeTruthy();
      campaignId = r.data.id;
    });

    it("applies a small budget change, verifies it and audits previous/new values", async () => {
      const r = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 1100 } });
      expect(r.status, JSON.stringify(r.error)).toBe(200);
      expect(r.data.verified).toBe(true);
      expect(r.data.previous.amount).toBe(1000);
      expect(r.data.current.amount).toBe(1100);

      const [row] = await ctx.db.select().from(auditLogs).where(eq(auditLogs.id, r.data.auditId));
      expect(row).toMatchObject({ action: "campaign.budget.update", result: "success" });
      expect(row!.previousValues).toMatchObject({ amount: 1000, currency: "INR" });
      expect(row!.newValues).toMatchObject({ amount: 1100, verified: true });
    });

    it("requires explicit confirmation above the change threshold", async () => {
      const r = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 1500 } });
      expect(r.status).toBe(409);
      expect(r.error?.code).toBe("CONFIRMATION_REQUIRED");

      const confirmed = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 1500, confirm: true } });
      expect(confirmed.status).toBe(200);
      expect(confirmed.data.current.amount).toBe(1500);
    });

    it("blocks budgets above the hard cap, even when confirmed, and audits the block", async () => {
      expect((await call("PATCH", "/api/settings", { body: { maxCampaignDailyBudget: 2000 } })).status).toBe(200);
      const r = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 1700, confirm: true } });
      expect(r.status).toBe(200);
      const blocked = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 2500, confirm: true } });
      expect(blocked.status).toBe(422);
      expect(blocked.error?.code).toBe("SAFETY_BLOCKED");

      const [row] = await ctx.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.action, "campaign.budget.update"), eq(auditLogs.result, "blocked")))
        .orderBy(desc(auditLogs.createdAt))
        .limit(1);
      expect(row?.newValues).toMatchObject({ amount: 2500 });
      await call("PATCH", "/api/settings", { body: { maxCampaignDailyBudget: null } });
    });

    it("blocks automated and AI changes while the kill switch is on, but not manual ones", async () => {
      expect((await call("POST", "/api/automations/kill-switch", { body: { active: true, reason: "integration test" } })).status).toBe(200);
      try {
        await expect(changes.setEntityStatus(ctx, { type: "automation", label: "test rule" }, { level: "campaign", id: campaignId, status: "active" })).rejects.toMatchObject({
          code: "AUTOMATION_KILL_SWITCH_ACTIVE",
        });
        await expect(changes.changeBudget(ctx, { type: "ai", label: "assistant" }, { level: "campaign", id: campaignId, amount: 1750 })).rejects.toMatchObject({
          code: "SAFETY_BLOCKED",
        });
        const manual = await call("POST", `/api/entities/campaign/${campaignId}/budget`, { body: { amount: 1750 } });
        expect(manual.status).toBe(200);
      } finally {
        await call("POST", "/api/automations/kill-switch", { body: { active: false } });
      }
    });

    it("never lets AI-originated budget changes past soft limits (blocked, not confirmable)", async () => {
      await expect(
        changes.changeBudget(ctx, { type: "ai", label: "assistant" }, { level: "campaign", id: campaignId, amount: 5000, confirm: true }),
      ).rejects.toMatchObject({ code: "SAFETY_BLOCKED" });
    });
  });

  // ------------------------------------------------------------------ Meta (sandbox)

  describe("Meta sandbox flow", () => {
    let accountId = "";
    let cboCampaignId = "";
    let adsetModeCampaignId = "";

    it("connects through Facebook Login, checks permissions and stores the token encrypted", async () => {
      const start = await call("POST", "/api/connections/meta/start", { body: {} });
      expect(start.status).toBe(200);
      const state = new URL(start.data.url).searchParams.get("state")!;
      const cb = await call("GET", `/api/meta/callback?${new URLSearchParams({ code: sandbox.issueSandboxCode(ctx.env, "meta"), state })}`);
      expect(cb.status).toBe(302);
      expect(new URL(cb.res.headers.location as string).searchParams.get("connected")).toBe("meta");

      const [conn] = await ctx.db.select().from(metaConnections).limit(1);
      expect(conn!.accessTokenEncrypted.startsWith("enc:v1:")).toBe(true);
      expect(conn!.grantedPermissions).toEqual(expect.arrayContaining(["ads_read", "ads_management", "business_management"]));
      const token = decrypt(ctx.keyring, conn!.accessTokenEncrypted, AAD.metaAccessToken);
      const list = await call("GET", "/api/connections");
      expect(JSON.stringify(list.data)).not.toContain(token);
    });

    it("manages a discovered ad account and syncs its structure", async () => {
      const list = await call("GET", "/api/accounts?platform=meta");
      const account = (list.data as { id: string; externalId: string; currency: string }[]).find((a) => a.externalId.endsWith("1010000001"));
      expect(account?.currency).toBe("INR");
      accountId = account!.id;
      expect((await call("PATCH", `/api/accounts/${accountId}`, { body: { isManaged: true } })).status).toBe(200);
      const job = await sync.enqueueSync(ctx, { platform: "meta", adAccountId: accountId, jobType: "structure", trigger: "manual" });
      await sync.runSyncJob(ctx, { syncJobId: job.syncJobId, platform: "meta", adAccountId: accountId, jobType: "structure", trigger: "manual" }, { attempt: 1, maxAttempts: 1 });
      const campaigns = await call("GET", `/api/campaigns?accountIds=${accountId}`);
      expect(campaigns.status).toBe(200);
    });

    it("creates campaigns PAUSED by default, with the budget where Meta expects it", async () => {
      const cbo = await call("POST", "/api/meta/campaigns", {
        body: { adAccountId: accountId, name: "Integration Test – CBO", objective: "OUTCOME_SALES", budgetMode: "campaign", dailyBudget: 2000 },
      });
      expect(cbo.status, JSON.stringify(cbo.error)).toBe(200);
      expect(cbo.data.status).toBe("PAUSED");
      cboCampaignId = cbo.data.id;

      const abo = await call("POST", "/api/meta/campaigns", {
        body: { adAccountId: accountId, name: "Integration Test – ad set budgets", objective: "OUTCOME_TRAFFIC", budgetMode: "adset" },
      });
      expect(abo.status, JSON.stringify(abo.error)).toBe(200);
      adsetModeCampaignId = abo.data.id;

      // A campaign-level budget in ad set budget mode is a validation error, not a silent no-op.
      const invalid = await call("POST", "/api/meta/campaigns", {
        body: { adAccountId: accountId, name: "Invalid", objective: "OUTCOME_SALES", budgetMode: "adset", dailyBudget: 500 },
      });
      expect(invalid.status).toBe(400);
      expect(invalid.error?.code).toBe("VALIDATION_ERROR");
    });

    it("changes a campaign budget (Meta stores minor units) and verifies it", async () => {
      const r = await call("POST", `/api/entities/campaign/${cboCampaignId}/budget`, { body: { amount: 2200 } });
      expect(r.status, JSON.stringify(r.error)).toBe(200);
      expect(r.data.previous.amount).toBe(2000);
      expect(r.data.current.amount).toBe(2200);
      expect(r.data.verified).toBe(true);
    });

    it("refuses a campaign budget change when budgets live on the ad sets", async () => {
      const r = await call("POST", `/api/entities/campaign/${adsetModeCampaignId}/budget`, { body: { amount: 1000 } });
      expect(r.status).toBe(422);
      expect(r.error?.message).toMatch(/ad set budgets/);
    });

    it("pauses and re-enables a campaign, auditing each change", async () => {
      const on = await call("POST", `/api/entities/campaign/${cboCampaignId}/status`, { body: { status: "active" } });
      expect(on.status, JSON.stringify(on.error)).toBe(200);
      const off = await call("POST", `/api/entities/campaign/${cboCampaignId}/status`, { body: { status: "paused" } });
      expect(off.status, JSON.stringify(off.error)).toBe(200);
      const rows = await ctx.db
        .select()
        .from(auditLogs)
        .where(and(eq(auditLogs.resourceId, cboCampaignId), eq(auditLogs.result, "success")));
      expect(rows.length).toBeGreaterThanOrEqual(3);
    });
  });
});

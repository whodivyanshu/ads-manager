/**
 * Sync worker + failure-scenario integration tests. Runs the real services against the throwaway test database and
 * the SANDBOX providers (no real accounts). Failures are injected by wrapping the sandbox HTTP layer.
 */
import {
  AAD,
  accounts,
  analytics,
  auth,
  automationEngine,
  changes,
  connections,
  createAppContext,
  createKeyring,
  decrypt,
  fx,
  googleManage,
  loadEnv,
  oauthState,
  proposals,
  sandbox,
  sync,
  type Actor,
  type AppContext,
} from "@adcontrol/core";
import { actionProposals, adAccounts, advertisingConnections, dailyInsights, googleCampaigns, googleConnections, metaConnections, notifications, syncJobs } from "@adcontrol/database";
import { addDays, todayInTimezone } from "@adcontrol/shared";
import { and, eq, sql } from "drizzle-orm";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { afterAll, beforeAll, describe, expect, inject, it } from "vitest";
import { resetTestState } from "../../../tests/db-reset";

declare module "vitest" {
  export interface ProvidedContext {
    dbReady: boolean;
  }
}

describe.skipIf(!inject("dbReady"))("sync engine and failure scenarios (sandbox providers)", () => {
  let ctx: AppContext;
  let actor: Actor;
  let inrAccountId = "";
  let usdAccountId = "";
  let connectionId = "";
  const today = todayInTimezone("Asia/Kolkata");
  const from = addDays(today, -10);

  async function runJob(c: AppContext, adAccountId: string, jobType: "structure" | "insights_recent", attempt = 1, maxAttempts = 1) {
    const job = await sync.enqueueSync(c, { platform: "google", adAccountId, jobType, trigger: "manual", ...(jobType === "insights_recent" ? { from, to: today } : {}) });
    await c.redis.del(`adcontrol:lock:sync-account:${adAccountId}`);
    const payload = { syncJobId: job.syncJobId, platform: "google" as const, adAccountId, jobType, trigger: "manual" as const, ...(jobType === "insights_recent" ? { from, to: today } : {}) };
    return { job, stats: await sync.runSyncJob(c, payload, { attempt, maxAttempts }) };
  }

  beforeAll(async () => {
    await resetTestState();
    const env = loadEnv(process.env, { cache: false });
    ctx = createAppContext(env, { role: "test", sandboxFetch: sandbox.createSandboxFetch(env) });
    const user = await auth.createUser(ctx, { email: "sync-owner@test.local", name: "Sync Owner", password: "Sync-Test-Password-1", role: "owner" });
    actor = { type: "user", userId: user.id, label: user.email };

    const st = await oauthState.createOAuthState(ctx, { platform: "google", userId: user.id, pkce: true });
    const consumed = await oauthState.consumeOAuthState(ctx, "google", st.state, user.id);
    const res = await connections.completeGoogleOAuth(ctx, user.id, sandbox.issueSandboxCode(env, "google"), consumed.codeVerifier ?? "", actor);
    connectionId = res.connection.id;

    const list = await accounts.listAccounts(ctx, { platform: "google" });
    inrAccountId = list.find((a) => a.externalId === "2010000001")!.id;
    usdAccountId = list.find((a) => a.externalId === "2020000001")!.id;
    await accounts.updateAccount(ctx, actor, inrAccountId, { isManaged: true });
    await accounts.updateAccount(ctx, actor, usdAccountId, { isManaged: true });
  });

  afterAll(async () => {
    await ctx?.close();
  });

  it("applied every migration in the journal", async () => {
    const journal = JSON.parse(readFileSync(fileURLToPath(new URL("../../../packages/database/migrations/meta/_journal.json", import.meta.url)), "utf8")) as { entries: unknown[] };
    const [row] = await ctx.db.execute<{ n: number }>(sql`select count(*)::int as n from drizzle.__drizzle_migrations`);
    expect(row!.n).toBe(journal.entries.length);
    const tables = await ctx.db.execute<{ t: string }>(sql`select tablename as t from pg_tables where schemaname = 'public'`);
    const names = tables.map((r) => r.t);
    for (const t of ["users", "ad_accounts", "daily_insights", "audit_logs", "sync_jobs", "action_proposals", "currency_exchange_rates"]) expect(names).toContain(t);
  });

  it("re-encrypts stored tokens after a key rotation and the old key can then be dropped", async () => {
    const [before] = await ctx.db.select().from(googleConnections).where(eq(googleConnections.connectionId, connectionId));
    expect(before!.refreshTokenEncrypted.startsWith("enc:v1:test:")).toBe(true);
    const refreshToken = decrypt(ctx.keyring, before!.refreshTokenEncrypted, AAD.googleRefreshToken);

    const newKey = Buffer.alloc(32, 9).toString("base64");
    const rotatedEnv = loadEnv({ ...process.env, ENCRYPTION_KEY: newKey, ENCRYPTION_KEY_ID: "k2", ENCRYPTION_PREVIOUS_KEYS: `test:${process.env.ENCRYPTION_KEY}` }, { cache: false });
    const rotated = createAppContext(rotatedEnv, { role: "test", sandboxFetch: sandbox.createSandboxFetch(rotatedEnv) });
    try {
      const first = await connections.reencryptStoredTokens(rotated);
      expect(first.reencrypted).toBeGreaterThanOrEqual(1);
      expect((await connections.reencryptStoredTokens(rotated)).reencrypted).toBe(0);
    } finally {
      await rotated.close();
    }

    const [after] = await ctx.db.select().from(googleConnections).where(eq(googleConnections.connectionId, connectionId));
    expect(after!.refreshTokenEncrypted.startsWith("enc:v1:k2:")).toBe(true);
    expect(after!.refreshTokenEncrypted).not.toContain(refreshToken);
    // Only the new key is needed now.
    expect(decrypt(createKeyring("k2", newKey), after!.refreshTokenEncrypted, AAD.googleRefreshToken)).toBe(refreshToken);

    // Restore the original key so the rest of the suite (which uses ctx) can still read the tokens.
    await ctx.db.update(googleConnections).set({ refreshTokenEncrypted: before!.refreshTokenEncrypted, accessTokenEncrypted: before!.accessTokenEncrypted }).where(eq(googleConnections.id, before!.id));
  });

  it("warns once a day before a Meta token or its data access expires", async () => {
    const user = await auth.createUser(ctx, { email: "meta-owner@test.local", name: "Meta Owner", password: "Meta-Test-Password-1", role: "owner" });
    const res = await connections.completeMetaOAuth(ctx, user.id, sandbox.issueSandboxCode(ctx.env, "meta"), actor);
    const metaConnectionId = res.connection.id;
    const count = async () =>
      (await ctx.db.select().from(notifications).where(eq(notifications.type, "connection.expiring"))).length;

    await ctx.db.update(metaConnections).set({ tokenExpiresAt: null, dataAccessExpiresAt: null }).where(eq(metaConnections.connectionId, metaConnectionId));
    expect(await connections.warnIfMetaTokenExpiring(ctx, metaConnectionId)).toBe("ok");
    expect(await count()).toBe(0);

    await ctx.db
      .update(metaConnections)
      .set({ dataAccessExpiresAt: new Date(Date.now() + 2 * 86_400_000) })
      .where(eq(metaConnections.connectionId, metaConnectionId));
    expect(await connections.warnIfMetaTokenExpiring(ctx, metaConnectionId)).toBe("expiring");
    expect(await connections.warnIfMetaTokenExpiring(ctx, metaConnectionId)).toBe("expiring");
    const rows = await ctx.db.select().from(notifications).where(eq(notifications.type, "connection.expiring"));
    expect(rows).toHaveLength(1);
    expect(rows[0]!.severity).toBe("warning");
    expect(rows[0]!.link).toBe("/connections");
  });

  it("collapses duplicate sync requests for the same account and job type", async () => {
    const a = await sync.enqueueSync(ctx, { platform: "google", adAccountId: inrAccountId, jobType: "creatives", trigger: "manual" });
    const b = await sync.enqueueSync(ctx, { platform: "google", adAccountId: inrAccountId, jobType: "creatives", trigger: "manual" });
    expect(a.deduplicated).toBe(false);
    expect(b.deduplicated).toBe(true);
    expect(b.syncJobId).toBe(a.syncJobId);
  });

  it("syncs structure and insights, keeping native currency and campaign-level totals (no double counting)", async () => {
    for (const id of [inrAccountId, usdAccountId]) {
      await runJob(ctx, id, "structure");
      await runJob(ctx, id, "insights_recent");
    }
    const camps = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.adAccountId, inrAccountId));
    expect(camps.length).toBeGreaterThan(0);

    const range = { from: addDays(today, -7), to: addDays(today, -1) };
    const overview = await analytics.getOverview(ctx, { preset: "last_7d", accountIds: [inrAccountId] });
    const [campaignSum] = await ctx.db.execute<{ spend: string }>(
      sql`select coalesce(sum(spend),0)::text as spend from daily_insights where ad_account_id = ${inrAccountId} and level = 'campaign' and breakdown_key = '' and date between ${range.from} and ${range.to}`,
    );
    const [allLevels] = await ctx.db.execute<{ spend: string }>(
      sql`select coalesce(sum(spend),0)::text as spend from daily_insights where ad_account_id = ${inrAccountId} and date between ${range.from} and ${range.to}`,
    );
    expect(Number(campaignSum!.spend)).toBeGreaterThan(0);
    expect(overview.totals.spend).toBeCloseTo(Number(campaignSum!.spend), 1);
    // Lower levels exist too, and are not added on top of the campaign rows.
    expect(Number(allLevels!.spend)).toBeGreaterThan(overview.totals.spend);

    const [row] = await ctx.db.select({ currency: dailyInsights.currency }).from(dailyInsights).where(eq(dailyInsights.adAccountId, usdAccountId)).limit(1);
    expect(row!.currency).toBe("USD");
  });

  it("refuses ad groups, RSAs and keywords where Google does not support them, before calling the API", async () => {
    const [camp] = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.adAccountId, inrAccountId)).limit(1);
    expect(camp).toBeDefined();
    const original = camp!.advertisingChannelType;
    const calls: string[] = [];
    const c2 = createAppContext(ctx.env, {
      role: "test",
      sandboxFetch: (platform) => {
        const inner = sandbox.createSandboxFetch(ctx.env)(platform);
        return (input, init) => {
          calls.push(String(input));
          return inner(input, init);
        };
      },
    });
    try {
      await ctx.db.update(googleCampaigns).set({ advertisingChannelType: "DEMAND_GEN" }).where(eq(googleCampaigns.id, camp!.id));
      await expect(googleManage.createAdGroup(c2, actor, { campaignId: camp!.id, name: "DG group", status: "PAUSED", type: "SEARCH_STANDARD" })).rejects.toMatchObject({ code: "NOT_SUPPORTED" });
      expect(calls).toHaveLength(0);
    } finally {
      await ctx.db.update(googleCampaigns).set({ advertisingChannelType: original }).where(eq(googleCampaigns.id, camp!.id));
      await c2.close();
    }
  });

  it("never sums unconverted currencies, and discloses the rate it used", async () => {
    const mixed = await analytics.getOverview(ctx, { preset: "last_7d", accountIds: [inrAccountId, usdAccountId] });
    const inrOnly = await analytics.getOverview(ctx, { preset: "last_7d", accountIds: [inrAccountId] });
    expect(mixed.currency.incomplete).toBe(true);
    expect(mixed.currency.missingCurrencies).toEqual(["USD"]);
    expect(mixed.totals.spend).toBeCloseTo(inrOnly.totals.spend, 1); // USD rows excluded, not added as if INR

    await fx.upsertManualRate(ctx, actor, { baseCurrency: "USD", quoteCurrency: "INR", rate: 85, rateDate: addDays(today, -30) });
    const usdOnly = await analytics.getOverview(ctx, { preset: "last_7d", accountIds: [usdAccountId], reportingCurrency: "USD" });
    const converted = await analytics.getOverview(ctx, { preset: "last_7d", accountIds: [inrAccountId, usdAccountId] });
    expect(converted.currency.incomplete).toBe(false);
    expect(converted.currency.ratesUsed[0]).toMatchObject({ base: "USD", quote: "INR", rate: 85 });
    expect(converted.totals.spend).toBeCloseTo(inrOnly.totals.spend + usdOnly.totals.spend * 85, 0);
  });

  it("does not stack duplicate pending proposals and refuses stale ones", async () => {
    const [camp] = await ctx.db.select().from(googleCampaigns).where(and(eq(googleCampaigns.adAccountId, inrAccountId), eq(googleCampaigns.status, "ENABLED"))).limit(1);
    const input = {
      source: "ai" as const,
      platform: "google" as const,
      adAccountId: inrAccountId,
      level: "campaign" as const,
      entityId: camp!.id,
      entityExternalId: camp!.externalId,
      entityName: camp!.name,
      changeType: "set_status" as const,
      payload: { status: "paused" },
    };
    const first = await proposals.createProposal(ctx, input);
    const second = await proposals.createProposal(ctx, input);
    expect(second).toEqual({ id: first.id, deduplicated: true });

    await ctx.db.update(actionProposals).set({ expiresAt: new Date(Date.now() - 60_000) }).where(eq(actionProposals.id, first.id));
    await expect(proposals.decideProposal(ctx, actor, first.id, { decision: "approve" })).rejects.toBeTruthy();
    const [p] = await ctx.db.select().from(actionProposals).where(eq(actionProposals.id, first.id));
    expect(p!.status).toBe("expired");
    const [c] = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.id, camp!.id));
    expect(c!.status).toBe("ENABLED"); // nothing was applied
  });

  it("only evaluates automation rule conditions that are computable", () => {
    expect(automationEngine.compare(null, "lt", 1)).toBe(false);
  });

  it("marks the connection as needing reconnection when the provider revokes access", async () => {
    const env = loadEnv(process.env, { cache: false });
    const inner = sandbox.createSandboxFetch(env)("google");
    const revoked = createAppContext(env, {
      role: "test",
      sandboxFetch: sandbox.createSandboxFetch(env),
      fetchOverrides: {
        google: async (input, init) => {
          const url = new URL(String(input));
          if (url.hostname === "oauth2.googleapis.com") {
            return new Response(JSON.stringify({ error: "invalid_grant", error_description: "Token has been expired or revoked." }), { status: 400 });
          }
          if (url.hostname === "googleads.googleapis.com") {
            const body = { error: { code: 401, message: "revoked", status: "UNAUTHENTICATED", details: [{ "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure", errors: [{ errorCode: { authenticationError: "OAUTH_TOKEN_REVOKED" }, message: "OAuth token revoked." }] }] } };
            return new Response(JSON.stringify(body), { status: 401 });
          }
          return inner(input, init);
        },
      },
    });
    try {
      await expect(runJob(revoked, inrAccountId, "structure", 1, 3)).rejects.toThrow(/revoked/i);
      const [conn] = await ctx.db.select().from(advertisingConnections).where(eq(advertisingConnections.id, connectionId));
      expect(["revoked", "expired"]).toContain(conn!.status);
      const [acc] = await ctx.db.select().from(adAccounts).where(eq(adAccounts.id, inrAccountId));
      expect(acc!.syncStatus).toBe("failed"); // auth errors are not retried even on attempt 1 of 3
      const [n] = await ctx.db.select().from(notifications).where(eq(notifications.type, "sync.failed")).limit(1);
      expect(n?.severity).toBe("critical");
      // Changes are refused while the connection is broken (no silent partial writes).
      const [camp] = await ctx.db.select().from(googleCampaigns).where(eq(googleCampaigns.adAccountId, inrAccountId)).limit(1);
      await expect(changes.setEntityStatus(revoked, actor, { level: "campaign", id: camp!.id, status: "paused" })).rejects.toBeTruthy();
    } finally {
      await revoked.close();
    }
  });

  it("keeps a rate-limited sync retryable instead of failing it", async () => {
    // Reconnect first (the previous test revoked the connection).
    await ctx.db.update(advertisingConnections).set({ status: "active" }).where(eq(advertisingConnections.id, connectionId));
    const env = loadEnv(process.env, { cache: false });
    const inner = sandbox.createSandboxFetch(env)("google");
    const limited = createAppContext(env, {
      role: "test",
      sandboxFetch: sandbox.createSandboxFetch(env),
      fetchOverrides: {
        google: async (input, init) => {
          if (new URL(String(input)).hostname === "googleads.googleapis.com") {
            const body = {
              error: {
                code: 429,
                message: "Too many requests",
                status: "RESOURCE_EXHAUSTED",
                details: [
                  { "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure", errors: [{ errorCode: { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }, message: "Too many requests." }] },
                  { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "0.01s" },
                ],
              },
            };
            return new Response(JSON.stringify(body), { status: 429 });
          }
          return inner(input, init);
        },
      },
    });
    try {
      let jobId = "";
      await expect(
        (async () => {
          const job = await sync.enqueueSync(limited, { platform: "google", adAccountId: usdAccountId, jobType: "structure", trigger: "manual" });
          jobId = job.syncJobId;
          await limited.redis.del(`adcontrol:lock:sync-account:${usdAccountId}`);
          await sync.runSyncJob(limited, { syncJobId: job.syncJobId, platform: "google", adAccountId: usdAccountId, jobType: "structure", trigger: "manual" }, { attempt: 1, maxAttempts: 3 });
        })(),
      ).rejects.toMatchObject({ kind: "rate_limit" });
      const [job] = await ctx.db.select().from(syncJobs).where(eq(syncJobs.id, jobId));
      expect(job!.status).toBe("retrying");
    } finally {
      await limited.close();
    }
  });
});

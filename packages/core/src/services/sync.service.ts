import { adAccounts, advertisingConnections, syncJobs, syncLogs } from "@adcontrol/database";
import { META_ACCOUNT_STATUS } from "@adcontrol/provider-types";
import { addDays, todayInTimezone, type Platform } from "@adcontrol/shared";
import { UnrecoverableError } from "bullmq";
import { and, desc, eq, gte, inArray, isNull, lt, sql } from "drizzle-orm";
import type { AppContext } from "../context";
import { AccountLockedError, ProviderError } from "../errors";
import { GOOGLE_QUERIES } from "../integrations/google/google.queries";
import { syncGoogleAudiences, syncGoogleInsights, syncGoogleStructure } from "../integrations/google/google.sync";
import { getMetaAdAccount } from "../integrations/meta/meta.resources";
import { syncMetaAudiences, syncMetaCreatives, syncMetaInsights, syncMetaStructure } from "../integrations/meta/meta.sync";
import { QUEUE_NAMES, type SyncJobPayload, type SyncJobType } from "../queues/definitions";
import type { SyncStats } from "../sync/db-helpers";
import {
  discoverGoogleAccounts,
  discoverMetaAccounts,
  getAccountOrThrow,
  googleClientForAccount,
  markConnectionFailed,
  metaClientForAccount,
  warnIfMetaTokenExpiring,
} from "./connections.service";
import { notify } from "./notifications.service";
import { getAllSettings } from "./settings.service";

const INITIAL_DAYS = 90;
const INITIAL_BREAKDOWN_DAYS = 30;

export interface EnqueueSyncInput {
  platform: Platform;
  adAccountId?: string;
  connectionId?: string;
  jobType: SyncJobType;
  from?: string;
  to?: string;
  trigger: SyncJobPayload["trigger"];
  delayMs?: number;
}

/**
 * Creates a sync_jobs record and enqueues it. Duplicate requests for the same account + job type
 * while one is still queued/running are collapsed (BullMQ deduplication + DB check).
 */
export async function enqueueSync(ctx: Pick<AppContext, "db" | "queues" | "logger">, input: EnqueueSyncInput): Promise<{ syncJobId: string; deduplicated: boolean }> {
  const scopeKey = input.adAccountId ?? input.connectionId ?? "global";
  const [existing] = await ctx.db
    .select({ id: syncJobs.id })
    .from(syncJobs)
    .where(
      and(
        input.adAccountId ? eq(syncJobs.adAccountId, input.adAccountId) : input.connectionId ? eq(syncJobs.connectionId, input.connectionId) : undefined,
        eq(syncJobs.jobType, input.jobType),
        inArray(syncJobs.status, ["queued", "running", "retrying"]),
        gte(syncJobs.createdAt, new Date(Date.now() - 2 * 3600_000)),
      ),
    )
    .limit(1);
  if (existing && !input.from) return { syncJobId: existing.id, deduplicated: true };
  const [job] = await ctx.db
    .insert(syncJobs)
    .values({
      platform: input.platform,
      adAccountId: input.adAccountId ?? null,
      connectionId: input.connectionId ?? null,
      jobType: input.jobType,
      status: "queued",
      trigger: input.trigger,
      params: { from: input.from, to: input.to },
    })
    .returning({ id: syncJobs.id });
  const payload: SyncJobPayload = {
    syncJobId: job!.id,
    platform: input.platform,
    adAccountId: input.adAccountId,
    connectionId: input.connectionId,
    jobType: input.jobType,
    from: input.from,
    to: input.to,
    trigger: input.trigger,
  };
  const queue = input.platform === "meta" ? QUEUE_NAMES.metaSync : QUEUE_NAMES.googleSync;
  const priority = input.trigger === "manual" || input.trigger === "mutation" ? 1 : input.jobType.startsWith("insights") ? 5 : 10;
  const qjob = await ctx.queues.add(queue, input.jobType, payload, {
    dedupeId: input.from ? undefined : `${input.platform}:${scopeKey}:${input.jobType}`,
    priority,
    delay: input.delayMs,
  });
  await ctx.db.update(syncJobs).set({ queueJobId: qjob.id ?? null }).where(eq(syncJobs.id, job!.id));
  if (input.adAccountId) await ctx.db.update(adAccounts).set({ syncStatus: "queued" }).where(and(eq(adAccounts.id, input.adAccountId), sql`${adAccounts.syncStatus} <> 'running'`));
  return { syncJobId: job!.id, deduplicated: false };
}

async function log(ctx: Pick<AppContext, "db">, syncJobId: string, level: string, message: string, context?: Record<string, unknown>) {
  await ctx.db.insert(syncLogs).values({ syncJobId, level, message: message.slice(0, 2000), context: context ?? null });
}

function insightsRange(jobType: SyncJobType, tz: string, reconciliationDays: number, explicit?: { from?: string; to?: string }) {
  const today = todayInTimezone(tz);
  if (explicit?.from && explicit.to) return { from: explicit.from, to: explicit.to };
  switch (jobType) {
    case "insights_today":
      return { from: today, to: today };
    case "insights_yesterday":
      return { from: addDays(today, -1), to: today };
    case "insights_recent":
      return { from: addDays(today, -7), to: today };
    case "reconciliation":
      return { from: addDays(today, -reconciliationDays), to: addDays(today, -1) };
    default:
      return { from: addDays(today, -INITIAL_DAYS), to: today };
  }
}

/** Executes one sync job (called by the platform sync workers). Throws to let BullMQ retry. */
export async function runSyncJob(ctx: AppContext, payload: SyncJobPayload, meta: { attempt: number; maxAttempts: number; canWaitForLock?: boolean }): Promise<SyncStats> {
  const started = Date.now();
  const [record] = await ctx.db
    .update(syncJobs)
    .set({ status: "running", startedAt: new Date(), attempts: meta.attempt })
    .where(eq(syncJobs.id, payload.syncJobId))
    .returning({ id: syncJobs.id });
  // The job record or its account was deleted after enqueueing: nothing to do, never retry.
  if (!record) throw new UnrecoverableError(`Sync job ${payload.syncJobId} no longer exists`);
  if (payload.adAccountId) {
    const [acc] = await ctx.db.select({ id: adAccounts.id, managed: adAccounts.isManaged, deletedAt: adAccounts.deletedAt }).from(adAccounts).where(eq(adAccounts.id, payload.adAccountId)).limit(1);
    if (!acc || acc.deletedAt || (!acc.managed && payload.jobType !== "account_status")) {
      await ctx.db.update(syncJobs).set({ status: "cancelled", error: "Account is no longer managed", finishedAt: new Date() }).where(eq(syncJobs.id, payload.syncJobId));
      throw new UnrecoverableError("Account is no longer managed");
    }
  }
  const lockKey = payload.adAccountId ? `adcontrol:lock:sync-account:${payload.adAccountId}` : null;
  if (lockKey) {
    const ok = await ctx.redis.set(lockKey, payload.syncJobId, "PX", 30 * 60_000, "NX");
    if (!ok) {
      // Waiting for the lock must not burn retry attempts: syncs enqueued together (structure, insights,
      // creatives, ...) hold it back to back for minutes, far longer than the exponential backoff window.
      if (meta.canWaitForLock) {
        await ctx.db.update(syncJobs).set({ status: "queued", error: "Waiting for another sync on this account to finish" }).where(eq(syncJobs.id, payload.syncJobId));
        throw new AccountLockedError();
      }
      const finalAttempt = meta.attempt >= meta.maxAttempts;
      const message = "Account is locked by another running sync";
      await ctx.db
        .update(syncJobs)
        .set({ status: finalAttempt ? "failed" : "retrying", error: message, finishedAt: finalAttempt ? new Date() : null })
        .where(eq(syncJobs.id, payload.syncJobId));
      throw new Error(finalAttempt ? message : `${message}; will retry`);
    }
  }
  try {
    const stats = await executeSync(ctx, payload);
    await ctx.db
      .update(syncJobs)
      .set({ status: "succeeded", stats: { ...stats, durationMs: Date.now() - started }, error: null, finishedAt: new Date() })
      .where(eq(syncJobs.id, payload.syncJobId));
    if (payload.adAccountId) await ctx.db.update(adAccounts).set({ syncStatus: "succeeded", syncError: null }).where(eq(adAccounts.id, payload.adAccountId));
    await log(ctx, payload.syncJobId, "info", `Completed ${payload.jobType} in ${Date.now() - started} ms`, stats as Record<string, unknown>);
    return stats;
  } catch (e) {
    const err = e instanceof ProviderError ? e : null;
    const message = e instanceof Error ? e.message : String(e);
    const finalAttempt = meta.attempt >= meta.maxAttempts || (err !== null && !err.retryable);
    await log(ctx, payload.syncJobId, "error", message, err ? (err.toJSON() as Record<string, unknown>) : undefined);
    await ctx.db
      .update(syncJobs)
      .set({ status: finalAttempt ? "failed" : "retrying", error: message.slice(0, 2000), finishedAt: finalAttempt ? new Date() : null })
      .where(eq(syncJobs.id, payload.syncJobId));
    if (payload.adAccountId) {
      await ctx.db.update(adAccounts).set({ syncStatus: finalAttempt ? "failed" : "running", syncError: message.slice(0, 1000) }).where(eq(adAccounts.id, payload.adAccountId));
    }
    const connectionId = payload.connectionId ?? (payload.adAccountId ? (await getAccountOrThrow(ctx, payload.adAccountId).catch(() => null))?.connectionId : null);
    if (err?.kind === "auth" && connectionId) await markConnectionFailed(ctx, connectionId, err);
    if (finalAttempt) {
      await notify(ctx, {
        type: "sync.failed",
        severity: err?.kind === "auth" || err?.kind === "permission" ? "critical" : "warning",
        title: `Sync failed: ${payload.jobType.replace(/_/g, " ")}`,
        body: message,
        link: payload.adAccountId ? `/connections?account=${payload.adAccountId}` : "/connections",
        dedupeKey: `sync-failed:${payload.adAccountId ?? payload.connectionId}:${payload.jobType}`,
        dedupeWindowMinutes: 360,
      });
      if (err && !err.retryable) throw new UnrecoverableError(message);
    }
    throw e;
  } finally {
    if (lockKey) {
      const holder = await ctx.redis.get(lockKey);
      if (holder === payload.syncJobId) await ctx.redis.del(lockKey);
    }
  }
}

async function executeSync(ctx: AppContext, p: SyncJobPayload): Promise<SyncStats> {
  if (p.jobType === "discovery") {
    if (!p.connectionId) throw new UnrecoverableError("discovery requires a connection");
    const res = p.platform === "meta" ? await discoverMetaAccounts(ctx, p.connectionId) : await discoverGoogleAccounts(ctx, p.connectionId);
    await ctx.db.update(advertisingConnections).set({ lastValidatedAt: new Date(), status: "active", lastError: null }).where(eq(advertisingConnections.id, p.connectionId));
    return res as unknown as SyncStats;
  }
  if (!p.adAccountId) throw new UnrecoverableError("account sync requires adAccountId");
  const account = await getAccountOrThrow(ctx, p.adAccountId);
  if (!account.isManaged && p.trigger === "schedule") return { skipped: "account not managed" };
  await ctx.db.update(adAccounts).set({ syncStatus: "running" }).where(eq(adAccounts.id, account.id));
  const settings = await getAllSettings(ctx);
  const reconciliationDays = settings["sync.schedules"].reconciliationDays;

  if (p.platform === "meta") {
    const client = await metaClientForAccount(ctx, account);
    switch (p.jobType) {
      case "initial": {
        const structure = await syncMetaStructure(ctx, account, client, { includeCreatives: true });
        const audiences = await syncMetaAudiences(ctx, account, client).catch((e) => ({ audiencesError: String(e instanceof Error ? e.message : e) }));
        const range = insightsRange("initial", account.timezone, reconciliationDays);
        const insights = await syncMetaInsights(ctx, account, client, { ...range, levels: ["account", "campaign", "adset", "ad"] });
        const bd = await syncMetaInsights(ctx, account, client, { from: addDays(range.to, -INITIAL_BREAKDOWN_DAYS), to: range.to, levels: [], breakdowns: true });
        return { ...structure, ...audiences, ...prefix("insights", insights), ...prefix("breakdowns", bd) };
      }
      case "structure":
        return syncMetaStructure(ctx, account, client);
      case "creatives": {
        const c = await syncMetaCreatives(ctx, account, client);
        const a = await syncMetaAudiences(ctx, account, client).catch(() => ({}));
        return { ...c, ...a };
      }
      case "insights_today":
      case "insights_yesterday":
      case "insights_recent": {
        const range = insightsRange(p.jobType, account.timezone, reconciliationDays, p);
        return syncMetaInsights(ctx, account, client, { ...range, levels: ["account", "campaign", "adset", "ad"] });
      }
      case "reconciliation": {
        const range = insightsRange("reconciliation", account.timezone, reconciliationDays, p);
        const main = await syncMetaInsights(ctx, account, client, { ...range, levels: ["account", "campaign", "adset", "ad"] });
        const bd = await syncMetaInsights(ctx, account, client, { ...range, levels: [], breakdowns: true });
        return { ...main, ...prefix("breakdowns", bd) };
      }
      case "account_status": {
        const a = await getMetaAdAccount(client, account.externalId);
        const status = META_ACCOUNT_STATUS[a.account_status] ?? String(a.account_status);
        await ctx.db.update(adAccounts).set({ name: a.name, status, currency: a.currency, timezone: a.timezone_name, raw: a as unknown as Record<string, unknown>, lastSyncedAt: new Date() }).where(eq(adAccounts.id, account.id));
        if (status !== "ACTIVE" && account.status === "ACTIVE") {
          await notify(ctx, { type: "account.status", severity: "critical", title: `Meta account ${account.name} is ${status}`, link: `/connections?account=${account.id}`, dedupeKey: `acct-status:${account.id}:${status}`, dedupeWindowMinutes: 1440 });
        }
        const token = account.connectionId ? await warnIfMetaTokenExpiring(ctx, account.connectionId) : "ok";
        return { status, token };
      }
    }
  } else {
    const client = await googleClientForAccount(ctx, account);
    switch (p.jobType) {
      case "initial": {
        const structure = await syncGoogleStructure(ctx, account, client);
        const audiences = await syncGoogleAudiences(ctx, account, client).catch((e) => ({ audiencesError: String(e instanceof Error ? e.message : e) }));
        const range = insightsRange("initial", account.timezone, reconciliationDays);
        const insights = await syncGoogleInsights(ctx, account, client, { ...range, searchTerms: false });
        const st = await syncGoogleInsights(ctx, account, client, { from: addDays(range.to, -INITIAL_BREAKDOWN_DAYS), to: range.to, levels: [], conversionActions: false, searchTerms: true });
        return { ...structure, ...audiences, ...prefix("insights", insights), ...prefix("searchTerms", st) };
      }
      case "structure":
        return syncGoogleStructure(ctx, account, client);
      case "creatives":
        return syncGoogleAudiences(ctx, account, client);
      case "insights_today":
      case "insights_yesterday":
      case "insights_recent": {
        const range = insightsRange(p.jobType, account.timezone, reconciliationDays, p);
        return syncGoogleInsights(ctx, account, client, { ...range, searchTerms: p.jobType !== "insights_today" });
      }
      case "reconciliation": {
        const range = insightsRange("reconciliation", account.timezone, reconciliationDays, p);
        return syncGoogleInsights(ctx, account, client, { ...range, searchTerms: true });
      }
      case "account_status": {
        const rows = await client.search(account.externalId, GOOGLE_QUERIES.customer(), { operation: "customer.status" });
        const c = rows[0]?.customer;
        if (c) {
          await ctx.db
            .update(adAccounts)
            .set({ name: c.descriptiveName ?? account.name, status: c.status ?? null, currency: c.currencyCode ?? account.currency, timezone: c.timeZone ?? account.timezone, lastSyncedAt: new Date() })
            .where(eq(adAccounts.id, account.id));
        }
        return { status: c?.status ?? "unknown" };
      }
    }
  }
  throw new UnrecoverableError(`Unsupported sync job type ${p.jobType}`);
}

function prefix(p: string, stats: SyncStats): SyncStats {
  return Object.fromEntries(Object.entries(stats).map(([k, v]) => [`${p}.${k}`, v]));
}

// ------------------------------------------------------------------ scheduling

const LAST_RUN_KEY = (accountId: string, type: SyncJobType) => `adcontrol:sync:last:${accountId}:${type}`;

/** Called periodically by the maintenance worker: enqueues every sync that is due according to settings. */
export async function scheduleDueSyncs(ctx: AppContext): Promise<{ enqueued: number }> {
  const settings = await getAllSettings(ctx);
  const s = settings["sync.schedules"];
  const intervals: [SyncJobType, number][] = [
    ["structure", s.structureMinutes * 60_000],
    ["creatives", s.creativesHours * 3600_000],
    ["insights_yesterday", s.insightsYesterdayHours * 3600_000],
    ["insights_recent", s.insightsRecentHours * 3600_000],
    ["reconciliation", 24 * 3600_000],
    ["account_status", s.accountStatusHours * 3600_000],
  ];
  const accounts = await ctx.db
    .select({ id: adAccounts.id, platform: adAccounts.platform, connectionStatus: advertisingConnections.status, lastInsightsSyncAt: adAccounts.lastInsightsSyncAt })
    .from(adAccounts)
    .innerJoin(advertisingConnections, eq(advertisingConnections.id, adAccounts.connectionId))
    .where(and(eq(adAccounts.isManaged, true), isNull(adAccounts.deletedAt), eq(advertisingConnections.status, "active")));
  let enqueued = 0;
  const now = Date.now();
  for (const acc of accounts) {
    // Accounts that were never synced get the initial backfill first.
    if (!acc.lastInsightsSyncAt) {
      const r = await enqueueSync(ctx, { platform: acc.platform, adAccountId: acc.id, jobType: "initial", trigger: "schedule" });
      if (!r.deduplicated) enqueued++;
      continue;
    }
    for (const [type, interval] of intervals) {
      const last = Number((await ctx.redis.get(LAST_RUN_KEY(acc.id, type))) ?? 0);
      if (now - last < interval) continue;
      await ctx.redis.set(LAST_RUN_KEY(acc.id, type), String(now), "PX", interval * 3);
      // Spread jobs a little to avoid bursts against provider rate limits.
      const r = await enqueueSync(ctx, { platform: acc.platform, adAccountId: acc.id, jobType: type, trigger: "schedule", delayMs: Math.floor(Math.random() * 30_000) });
      if (!r.deduplicated) enqueued++;
    }
  }
  return { enqueued };
}

/** Marks jobs stuck in running state (worker crash) as failed so the UI does not show them forever. */
export async function failStaleSyncJobs(ctx: Pick<AppContext, "db">) {
  const res = await ctx.db
    .update(syncJobs)
    .set({ status: "failed", error: "Job did not finish (worker restarted or timed out)", finishedAt: new Date() })
    .where(and(inArray(syncJobs.status, ["running", "queued", "retrying"]), lt(syncJobs.createdAt, new Date(Date.now() - 6 * 3600_000))))
    .returning({ id: syncJobs.id });
  return res.length;
}

export async function listSyncJobs(ctx: Pick<AppContext, "db">, opts: { adAccountId?: string; status?: string; limit?: number } = {}) {
  return ctx.db
    .select({
      id: syncJobs.id,
      platform: syncJobs.platform,
      adAccountId: syncJobs.adAccountId,
      accountName: adAccounts.name,
      connectionId: syncJobs.connectionId,
      jobType: syncJobs.jobType,
      status: syncJobs.status,
      trigger: syncJobs.trigger,
      attempts: syncJobs.attempts,
      stats: syncJobs.stats,
      error: syncJobs.error,
      createdAt: syncJobs.createdAt,
      startedAt: syncJobs.startedAt,
      finishedAt: syncJobs.finishedAt,
    })
    .from(syncJobs)
    .leftJoin(adAccounts, eq(adAccounts.id, syncJobs.adAccountId))
    .where(and(opts.adAccountId ? eq(syncJobs.adAccountId, opts.adAccountId) : undefined, opts.status ? eq(syncJobs.status, opts.status) : undefined))
    .orderBy(desc(syncJobs.createdAt))
    .limit(opts.limit ?? 100);
}

export async function syncJobLogs(ctx: Pick<AppContext, "db">, syncJobId: string) {
  return ctx.db.select().from(syncLogs).where(eq(syncLogs.syncJobId, syncJobId)).orderBy(syncLogs.createdAt);
}

/** After a successful mutation, refresh the account structure soon so local state converges with the platform. */
export async function scheduleRefreshAfterMutation(ctx: Pick<AppContext, "db" | "queues" | "logger">, platform: Platform, adAccountId: string) {
  try {
    await enqueueSync(ctx, { platform, adAccountId, jobType: "structure", trigger: "mutation", delayMs: 5_000 });
  } catch (e) {
    ctx.logger.warn({ err: e instanceof Error ? e.message : e }, "could not enqueue post-mutation refresh");
  }
}

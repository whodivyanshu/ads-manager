/**
 * AdControl background workers (BullMQ):
 *  - meta-sync / google-sync   provider synchronisation jobs (retry with exponential backoff, per-account lock)
 *  - maintenance               every minute: schedule due syncs; hourly: stale job cleanup; daily: log pruning
 *  - automation                every minute: evaluate due automation rules, expire stale proposals
 *  - reporting                 exchange-rate refresh every 6 hours; hourly: scheduled saved reports
 *  - notifications             outbound webhook delivery
 *  - dead-letter               jobs that exhausted their retries are copied here for inspection
 */
import {
  AccountLockedError,
  automationEngine,
  reports,
  createAppContext,
  fx,
  loadEnv,
  logs,
  notifications,
  proposals,
  QUEUE_NAMES,
  sandbox,
  settings,
  sync,
  type AppContext,
  type DeadLetterPayload,
  type NotificationJobPayload,
  type SyncJobPayload,
} from "@adcontrol/core";
import * as Sentry from "@sentry/node";
import { DelayedError, UnrecoverableError, Worker, type Job } from "bullmq";
import { Redis } from "ioredis";
import { hostname } from "node:os";

const PREFIX = "adcontrol";
const HEARTBEAT_KEY = "adcontrol:worker:heartbeat";

type Ctx = AppContext;

async function maintenance(ctx: Ctx, job: Job) {
  switch (job.name) {
    case "schedule-syncs":
      return sync.scheduleDueSyncs(ctx);
    case "cleanup": {
      const stale = await sync.failStaleSyncJobs(ctx);
      return { staleJobs: stale };
    }
    case "prune-logs":
      return logs.pruneLogs(ctx, { apiRequestDays: 30 });
    default:
      throw new UnrecoverableError(`Unknown maintenance job ${job.name}`);
  }
}

async function automation(ctx: Ctx, job: Job) {
  switch (job.name) {
    case "evaluate-due": {
      const r = await automationEngine.evaluateDueRules(ctx);
      const expired = await proposals.expireProposals(ctx);
      return { ...r, expiredProposals: expired };
    }
    case "evaluate-rule": {
      const ruleId = (job.data as { ruleId?: string }).ruleId;
      if (!ruleId) throw new UnrecoverableError("ruleId missing");
      return automationEngine.evaluateRule(ctx, ruleId, { dryRun: false });
    }
    default:
      throw new UnrecoverableError(`Unknown automation job ${job.name}`);
  }
}

async function reporting(ctx: Ctx, job: Job) {
  if (job.name === "fx-rates") {
    const base = await settings.getSetting(ctx, "reporting.currency");
    return fx.refreshExchangeRates(ctx, { base });
  }
  if (job.name === "scheduled-reports") return reports.runDueScheduledReports(ctx);
  throw new UnrecoverableError(`Unknown reporting job ${job.name}`);
}

async function main() {
  const env = loadEnv();
  if (env.SENTRY_DSN) Sentry.init({ dsn: env.SENTRY_DSN, environment: env.NODE_ENV, sendDefaultPii: false, tracesSampleRate: 0 });

  const usesSandbox = env.META_PROVIDER_MODE === "sandbox" || env.GOOGLE_ADS_PROVIDER_MODE === "sandbox";
  const ctx = createAppContext(env, { role: "worker", sandboxFetch: usesSandbox ? sandbox.createSandboxFetch(env) : undefined });
  const log = ctx.logger;
  if (usesSandbox) log.warn("SANDBOX provider mode: Meta/Google responses are simulated");

  const connection = () => new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true });
  const workers: Worker[] = [];

  const register = <T>(queue: string, processor: (job: Job<T>, token?: string) => Promise<unknown>, concurrency: number, extra: Partial<ConstructorParameters<typeof Worker>[2]> = {}) => {
    const w = new Worker<T>(queue, processor, { connection: connection(), prefix: PREFIX, concurrency, ...extra });
    w.on("failed", async (job, err) => {
      if (!job) return;
      const final = err instanceof UnrecoverableError || job.attemptsMade >= (job.opts.attempts ?? 1);
      log[final ? "error" : "warn"]({ queue, job: job.name, id: job.id, attempt: job.attemptsMade, err: err.message }, final ? "job failed permanently" : "job failed, will retry");
      if (!final) return;
      Sentry.captureException(err, { tags: { queue, job: job.name } });
      const dlq: DeadLetterPayload = { queue, jobName: job.name, jobId: job.id, data: job.data, failedReason: err.message.slice(0, 2000), attemptsMade: job.attemptsMade };
      await ctx.queues.add(QUEUE_NAMES.deadLetter, `${queue}:${job.name}`, dlq, { attempts: 1, removeOnComplete: false, removeOnFail: false }).catch(() => undefined);
    });
    w.on("error", (err) => log.error({ queue, err: err.message }, "worker error"));
    workers.push(w);
    return w;
  };

  // A job waiting for the per-account lock is re-delayed (no attempt used) for up to this long.
  const LOCK_WAIT_MAX_MS = 45 * 60_000;
  const syncProcessor = async (job: Job<SyncJobPayload>, token?: string) => {
    const t0 = Date.now();
    let stats;
    try {
      stats = await sync.runSyncJob(ctx, job.data, {
        attempt: job.attemptsMade + 1,
        maxAttempts: job.opts.attempts ?? 1,
        canWaitForLock: Date.now() - job.timestamp < LOCK_WAIT_MAX_MS,
      });
    } catch (err) {
      if (!(err instanceof AccountLockedError)) throw err;
      await job.moveToDelayed(Date.now() + 20_000 + Math.floor(Math.random() * 20_000), token);
      throw new DelayedError();
    }
    log.info({ queue: job.queueName, type: job.data.jobType, account: job.data.adAccountId, ms: Date.now() - t0 }, "sync completed");
    return stats;
  };
  // Long-running provider jobs: generous lock so a slow async report does not get its lock stolen.
  register<SyncJobPayload>(QUEUE_NAMES.metaSync, syncProcessor, env.WORKER_CONCURRENCY, { lockDuration: 10 * 60_000 });
  register<SyncJobPayload>(QUEUE_NAMES.googleSync, syncProcessor, env.WORKER_CONCURRENCY, { lockDuration: 10 * 60_000 });
  register(QUEUE_NAMES.maintenance, (job) => maintenance(ctx, job), 1);
  register(QUEUE_NAMES.automation, (job) => automation(ctx, job), 1, { lockDuration: 5 * 60_000 });
  register(QUEUE_NAMES.reporting, (job) => reporting(ctx, job), 1);
  register<NotificationJobPayload>(QUEUE_NAMES.notifications, (job) => notifications.deliverNotificationWebhook(ctx, job.data.notificationId), 4);
  // Dead-letter jobs are stored for inspection only; nothing consumes them automatically.

  // Repeatable schedules (idempotent upserts — safe with several worker replicas).
  const q = ctx.queues;
  await q.get(QUEUE_NAMES.maintenance).upsertJobScheduler("schedule-syncs", { every: 60_000 }, { name: "schedule-syncs", opts: { attempts: 1 } });
  await q.get(QUEUE_NAMES.maintenance).upsertJobScheduler("cleanup", { every: 3600_000 }, { name: "cleanup", opts: { attempts: 1 } });
  await q.get(QUEUE_NAMES.maintenance).upsertJobScheduler("prune-logs", { pattern: "17 3 * * *" }, { name: "prune-logs", opts: { attempts: 2 } });
  await q.get(QUEUE_NAMES.automation).upsertJobScheduler("evaluate-due", { every: 60_000 }, { name: "evaluate-due", opts: { attempts: 1 } });
  await q.get(QUEUE_NAMES.reporting).upsertJobScheduler("scheduled-reports", { pattern: "41 * * * *" }, { name: "scheduled-reports", opts: { attempts: 1 } });
  await q.get(QUEUE_NAMES.reporting).upsertJobScheduler("fx-rates", { pattern: "23 */6 * * *" }, { name: "fx-rates", opts: { attempts: 3 } });

  const beat = () => ctx.redis.set(HEARTBEAT_KEY, String(Date.now()), "EX", 300).catch(() => undefined);
  await beat();
  const heartbeat = setInterval(beat, 30_000);
  log.info({ host: hostname(), concurrency: env.WORKER_CONCURRENCY, queues: workers.map((w) => w.name) }, "workers started");

  let closing = false;
  const shutdown = async (signal: string) => {
    if (closing) return;
    closing = true;
    log.info({ signal }, "shutting down workers (finishing active jobs)");
    clearInterval(heartbeat);
    const timer = setTimeout(() => process.exit(1), 60_000);
    try {
      await Promise.all(workers.map((w) => w.close()));
      await ctx.close();
      await Sentry.close(2000);
    } finally {
      clearTimeout(timer);
      process.exit(0);
    }
  };
  process.on("SIGTERM", () => void shutdown("SIGTERM"));
  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("unhandledRejection", (err) => {
    log.error({ err }, "unhandled rejection");
    Sentry.captureException(err);
  });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : err);
  process.exit(1);
});

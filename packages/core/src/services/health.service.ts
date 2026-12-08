import { sql } from "drizzle-orm";
import { providerReadiness } from "../config/env";
import type { AppContext } from "../context";

export interface HealthCheck {
  name: string;
  ok: boolean;
  latencyMs?: number;
  detail?: string;
}

async function timed(name: string, fn: () => Promise<string | void>): Promise<HealthCheck> {
  const t0 = Date.now();
  try {
    const detail = await Promise.race([fn(), new Promise<never>((_, rej) => setTimeout(() => rej(new Error("timeout")), 3000))]);
    return { name, ok: true, latencyMs: Date.now() - t0, detail: detail || undefined };
  } catch (err) {
    return { name, ok: false, latencyMs: Date.now() - t0, detail: err instanceof Error ? err.message : String(err) };
  }
}

/** Liveness is process-level; readiness checks dependencies. No secrets are included. */
export async function readiness(ctx: Pick<AppContext, "db" | "redis" | "queues" | "storage" | "env">) {
  const checks = await Promise.all([
    timed("database", async () => {
      await ctx.db.execute(sql`select 1`);
    }),
    timed("redis", async () => {
      const pong = await ctx.redis.ping();
      if (pong !== "PONG") throw new Error(pong);
    }),
    timed("storage", async () => {
      await ctx.storage.exists("healthcheck/does-not-exist");
      return ctx.storage.driver;
    }),
  ]);
  return { ok: checks.every((c) => c.ok), checks, time: new Date().toISOString() };
}

export async function systemStatus(ctx: Pick<AppContext, "db" | "redis" | "queues" | "storage" | "env">) {
  const ready = await readiness(ctx);
  let queues: Record<string, unknown> = {};
  try {
    queues = await ctx.queues.counts();
  } catch (err) {
    queues = { error: err instanceof Error ? err.message : String(err) };
  }
  let workerHeartbeat: string | null = null;
  try {
    workerHeartbeat = await ctx.redis.get("adcontrol:worker:heartbeat");
  } catch {
    /* ignore */
  }
  return {
    ...ready,
    version: process.env.APP_VERSION ?? "dev",
    environment: ctx.env.NODE_ENV,
    providers: providerReadiness(ctx.env),
    queues,
    worker: { lastHeartbeat: workerHeartbeat, healthy: workerHeartbeat ? Date.now() - Number(workerHeartbeat) < 120_000 : false },
  };
}

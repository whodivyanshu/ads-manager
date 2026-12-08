import { createDatabase, type Database } from "@adcontrol/database";
import { Redis } from "ioredis";
import type { Env } from "./config/env";
import { createKeyring, type EncryptionKeyring } from "./crypto/encryption";
import { DbRequestLogger } from "./http/db-request-logger";
import type { FetchLike, ProviderRequestLogger } from "./http/request-log";
import { createLogger, type Logger } from "./logging/logger";
import { QueueClient } from "./queues/client";
import { createObjectStorage, type ObjectStorage } from "./storage/object-storage";
import type { Platform } from "@adcontrol/shared";

export interface Actor {
  type: "user" | "automation" | "ai" | "system";
  userId?: string | null;
  label?: string;
  ip?: string | null;
  automationExecutionId?: string;
  proposalId?: string;
}

export const SYSTEM_ACTOR: Actor = { type: "system", label: "system" };

export interface AppContext {
  env: Env;
  db: Database;
  redis: Redis;
  logger: Logger;
  keyring: EncryptionKeyring;
  queues: QueueClient;
  storage: ObjectStorage;
  requestLogger: ProviderRequestLogger & { flush?: () => Promise<void> };
  /** fetch implementation for a provider (real fetch in live mode, simulator in sandbox mode). */
  fetchFor: (platform: Platform) => FetchLike;
  close: () => Promise<void>;
}

export interface CreateContextOptions {
  role: "api" | "worker" | "cli" | "test";
  fetchOverrides?: Partial<Record<Platform, FetchLike>>;
  sandboxFetch?: (platform: Platform) => FetchLike;
}

export function createAppContext(env: Env, opts: CreateContextOptions): AppContext {
  const logger = createLogger({ level: env.LOG_LEVEL, name: `adcontrol-${opts.role}` });
  const { db, close: closeDb } = createDatabase(env.DATABASE_URL, { max: env.DATABASE_POOL_MAX });
  const redis = new Redis(env.REDIS_URL, { maxRetriesPerRequest: null, enableReadyCheck: true, lazyConnect: false });
  redis.on("error", (err) => logger.error({ err: err.message }, "redis error"));
  const keyring = createKeyring(env.ENCRYPTION_KEY_ID, env.ENCRYPTION_KEY, env.ENCRYPTION_PREVIOUS_KEYS);
  const queues = new QueueClient(redis);
  const storage = createObjectStorage(env);
  const requestLogger = new DbRequestLogger(db, redis, logger);

  const fetchFor = (platform: Platform): FetchLike => {
    const override = opts.fetchOverrides?.[platform];
    if (override) return override;
    const mode = platform === "meta" ? env.META_PROVIDER_MODE : env.GOOGLE_ADS_PROVIDER_MODE;
    if (mode === "sandbox") {
      if (!opts.sandboxFetch) throw new Error("Sandbox mode enabled but no sandbox fetch registered");
      return opts.sandboxFetch(platform);
    }
    return (input, init) => fetch(input, init);
  };

  return {
    env,
    db,
    redis,
    logger,
    keyring,
    queues,
    storage,
    requestLogger,
    fetchFor,
    close: async () => {
      await requestLogger.flush();
      await queues.close();
      redis.disconnect();
      await closeDb();
    },
  };
}

import { apiRequestLogs, type Database } from "@adcontrol/database";
import type { Redis } from "ioredis";
import type { Logger } from "../logging/logger";
import type { ProviderRequestLogEntry, ProviderRequestLogger } from "./request-log";

/**
 * Buffers provider request logs and writes them in batches to api_request_logs.
 * Also counts Google Ads operations per day in Redis for quota monitoring.
 */
export class DbRequestLogger implements ProviderRequestLogger {
  private buffer: ProviderRequestLogEntry[] = [];
  private timer: NodeJS.Timeout | null = null;

  constructor(
    private readonly db: Database,
    private readonly redis: Redis | null,
    private readonly logger: Logger,
    private readonly flushEveryMs = 2000,
  ) {}

  log(entry: ProviderRequestLogEntry): void {
    this.buffer.push(entry);
    if (this.redis && entry.platform === "google") {
      const day = new Date().toISOString().slice(0, 10);
      const key = `adcontrol:quota:google:requests:${day}`;
      this.redis.multi().incr(key).expire(key, 3 * 86400).exec().catch(() => {});
    }
    if (this.buffer.length >= 50) void this.flush();
    else if (!this.timer) this.timer = setTimeout(() => void this.flush(), this.flushEveryMs);
  }

  async flush(): Promise<void> {
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    const batch = this.buffer.splice(0, this.buffer.length);
    if (batch.length === 0) return;
    try {
      await this.db.insert(apiRequestLogs).values(
        batch.map((e) => ({
          platform: e.platform,
          adAccountId: e.adAccountId ?? null,
          connectionId: e.connectionId ?? null,
          method: e.method,
          path: e.path.slice(0, 2000),
          operation: e.operation ?? null,
          statusCode: e.statusCode ?? null,
          durationMs: Math.round(e.durationMs),
          providerRequestId: e.providerRequestId ?? null,
          errorCode: e.errorCode ?? null,
          errorMessage: e.errorMessage?.slice(0, 2000) ?? null,
          attempt: e.attempt,
          usage: e.usage ?? null,
        })),
      );
    } catch (err) {
      this.logger.warn({ err }, "failed to persist provider request logs");
    }
  }
}

import { Queue, type JobsOptions } from "bullmq";
import type { Redis } from "ioredis";
import { QUEUE_NAMES, type QueueName } from "./definitions";

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: "exponential", delay: 10_000 },
  removeOnComplete: { age: 24 * 3600, count: 2000 },
  removeOnFail: { age: 7 * 24 * 3600, count: 5000 },
};

export class QueueClient {
  private readonly queues = new Map<QueueName, Queue>();

  constructor(private readonly connection: Redis, private readonly prefix = "adcontrol") {}

  get(name: QueueName): Queue {
    let q = this.queues.get(name);
    if (!q) {
      q = new Queue(name, { connection: this.connection, prefix: this.prefix, defaultJobOptions: DEFAULT_JOB_OPTIONS });
      this.queues.set(name, q);
    }
    return q;
  }

  async add<T>(name: QueueName, jobName: string, data: T, opts: JobsOptions & { dedupeId?: string } = {}) {
    const { dedupeId, ...rest } = opts;
    return this.get(name).add(jobName, data, {
      ...rest,
      ...(dedupeId ? { deduplication: { id: dedupeId } } : {}),
    });
  }

  all(): Queue[] {
    return Object.values(QUEUE_NAMES).map((n) => this.get(n));
  }

  async counts() {
    const out: Record<string, Record<string, number>> = {};
    for (const name of Object.values(QUEUE_NAMES)) {
      out[name] = await this.get(name).getJobCounts("waiting", "active", "completed", "failed", "delayed");
    }
    return out;
  }

  async close() {
    await Promise.all([...this.queues.values()].map((q) => q.close()));
  }
}

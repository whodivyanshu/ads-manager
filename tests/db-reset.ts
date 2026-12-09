/**
 * Integration suites share one throwaway database. Each suite starts from an empty schema (all rows truncated,
 * migrations kept) and an empty Redis DB, so suites never depend on each other's data or order.
 */
import postgres from "postgres";
import { Redis } from "ioredis";

export async function resetTestState(): Promise<void> {
  const url = process.env.DATABASE_URL ?? "";
  const dbName = decodeURIComponent(new URL(url).pathname.slice(1));
  if (!/test/i.test(dbName)) throw new Error(`Refusing to truncate "${dbName}": not a test database`);
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    const tables = await sql<{ tablename: string }[]>`select tablename from pg_tables where schemaname = 'public'`;
    if (tables.length) await sql.unsafe(`TRUNCATE TABLE ${tables.map((t) => `"${t.tablename}"`).join(", ")} RESTART IDENTITY CASCADE`);
  } finally {
    await sql.end({ timeout: 5 });
  }
  const redisUrl = process.env.REDIS_URL ?? "";
  if (!/\/(1[0-5]|[2-9])$/.test(redisUrl)) throw new Error(`Refusing to flush ${redisUrl}: use a dedicated Redis DB for tests`);
  const redis = new Redis(redisUrl, { lazyConnect: true, maxRetriesPerRequest: 1 });
  try {
    await redis.connect();
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }
}

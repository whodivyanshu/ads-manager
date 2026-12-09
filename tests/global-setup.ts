/**
 * Creates a fresh test database (dropping any previous one), applies migrations and flushes the test Redis DB.
 * When Postgres or Redis is not reachable, integration suites are skipped (unit tests still run).
 */
import type { TestProject } from "vitest/node";
import postgres from "postgres";
import { Redis } from "ioredis";
import { runMigrations } from "../packages/database/src/migrate";

declare module "vitest" {
  export interface ProvidedContext {
    dbReady: boolean;
  }
}

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://adcontrol:adcontrol@localhost:5432/adcontrol_test";
const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

async function prepareDatabase(): Promise<void> {
  const url = new URL(TEST_DATABASE_URL);
  const dbName = decodeURIComponent(url.pathname.replace(/^\//, ""));
  if (!/^[a-z0-9_]*test[a-z0-9_]*$/i.test(dbName)) {
    throw new Error(`Refusing to reset "${dbName}": the test database name must contain "test"`);
  }
  const admin = new URL(TEST_DATABASE_URL);
  admin.pathname = "/postgres";
  const sql = postgres(admin.toString(), { max: 1, onnotice: () => {}, connect_timeout: 5 });
  try {
    await sql.unsafe(`DROP DATABASE IF EXISTS "${dbName}" WITH (FORCE)`);
    await sql.unsafe(`CREATE DATABASE "${dbName}"`);
  } finally {
    await sql.end({ timeout: 5 });
  }
  await runMigrations(TEST_DATABASE_URL);
}

async function flushRedis(): Promise<void> {
  const redis = new Redis(TEST_REDIS_URL, { lazyConnect: true, maxRetriesPerRequest: 1, connectTimeout: 3000 });
  try {
    await redis.connect();
    await redis.flushdb();
  } finally {
    redis.disconnect();
  }
}

export default async function setup(project: TestProject) {
  let ready = false;
  try {
    await prepareDatabase();
    await flushRedis();
    ready = true;
  } catch (err) {
    console.warn(`\n[tests] Integration tests will be skipped: ${err instanceof Error ? err.message : String(err)}\n`);
  }
  project.provide("dbReady", ready);
}

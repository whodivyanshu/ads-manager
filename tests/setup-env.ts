/**
 * Runs in every test worker before test files are imported.
 * Tests only ever use the sandbox providers and a dedicated database / Redis DB, never real ad accounts.
 */
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL ?? "postgres://adcontrol:adcontrol@localhost:5432/adcontrol_test";
export const TEST_REDIS_URL = process.env.TEST_REDIS_URL ?? "redis://localhost:6379/15";

const scratch = mkdtempSync(join(tmpdir(), "adcontrol-test-"));

Object.assign(process.env, {
  NODE_ENV: "test",
  APP_URL: "http://localhost:3000",
  LOG_LEVEL: "silent",
  DATABASE_URL: TEST_DATABASE_URL,
  DATABASE_POOL_MAX: "4",
  REDIS_URL: TEST_REDIS_URL,
  // Fixed, test-only key (32 bytes of 0x07). Never used outside the test suite.
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"),
  ENCRYPTION_KEY_ID: "test",
  COOKIE_SECURE: "false",
  META_PROVIDER_MODE: "sandbox",
  GOOGLE_ADS_PROVIDER_MODE: "sandbox",
  SANDBOX_STATE_DIR: join(scratch, "sandbox"),
  STORAGE_DRIVER: "local",
  STORAGE_LOCAL_DIR: join(scratch, "storage"),
});
// AI provider keys from the developer's shell must never leak into tests.
for (const k of ["ANTHROPIC_API_KEY", "OPENAI_API_KEY", "GEMINI_API_KEY", "SENTRY_DSN", "ENCRYPTION_PREVIOUS_KEYS"]) delete process.env[k];

import { describe, expect, it } from "vitest";
import { loadEnv, providerReadiness } from "./env";

const base = {
  DATABASE_URL: "postgres://x@localhost/db",
  ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64"),
};

describe("environment validation", () => {
  it("refuses sandbox providers in production", () => {
    expect(() => loadEnv({ ...base, NODE_ENV: "production", COOKIE_SECURE: "true", META_PROVIDER_MODE: "sandbox" }, { cache: false })).toThrow(/Sandbox/);
  });

  it("requires secure cookies in production", () => {
    expect(() => loadEnv({ ...base, NODE_ENV: "production" }, { cache: false })).toThrow(/COOKIE_SECURE/);
  });

  it("requires a 32-byte encryption key", () => {
    expect(() => loadEnv({ ...base, ENCRYPTION_KEY: Buffer.alloc(8).toString("base64") }, { cache: false })).toThrow(/ENCRYPTION_KEY/);
  });

  it("reports which live provider credentials are missing", () => {
    const env = loadEnv({ ...base, NODE_ENV: "development", GOOGLE_OAUTH_CLIENT_ID: "id" }, { cache: false });
    const [meta, google] = providerReadiness(env);
    expect(meta).toMatchObject({ platform: "meta", configured: false, missing: ["META_APP_ID", "META_APP_SECRET"] });
    expect(google?.missing).toEqual(["GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"]);
  });
});

describe("blank values", () => {
  it("treats KEY= as unset", () => {
    const env = loadEnv({ ...base, NODE_ENV: "development", ANTHROPIC_MODEL: "", S3_ENDPOINT: "  ", GOOGLE_ADS_LOGIN_CUSTOMER_ID: "", LOG_LEVEL: "" }, { cache: false });
    expect(env.ANTHROPIC_MODEL).toBeUndefined();
    expect(env.S3_ENDPOINT).toBeUndefined();
    expect(env.GOOGLE_ADS_LOGIN_CUSTOMER_ID).toBeUndefined();
    expect(env.LOG_LEVEL).toBe("info");
  });

  it("still requires the mandatory values", () => {
    expect(() => loadEnv({ ...base, DATABASE_URL: "" }, { cache: false })).toThrow(/DATABASE_URL/);
  });
});

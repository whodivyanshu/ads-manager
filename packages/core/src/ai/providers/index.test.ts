import { describe, expect, it } from "vitest";
import { loadEnv } from "../../config/env";
import { aiProviderStatus, createAiProvider } from "./index";

const base = { DATABASE_URL: "postgres://x@localhost/db", ENCRYPTION_KEY: Buffer.alloc(32, 9).toString("base64") };

describe("AI provider configuration", () => {
  it("needs both an API key and a model id", () => {
    const env = loadEnv({ ...base, NODE_ENV: "development", ANTHROPIC_API_KEY: "test-key" }, { cache: false });
    const anthropic = aiProviderStatus(env).find((p) => p.id === "anthropic");
    expect(anthropic).toMatchObject({ configured: false, hasKey: true, missing: ["ANTHROPIC_MODEL"] });
    expect(createAiProvider(env, "anthropic")).toBeNull();
  });

  it("accepts a workspace model override only for the selected provider", () => {
    const env = loadEnv({ ...base, NODE_ENV: "development", ANTHROPIC_API_KEY: "k", OPENAI_API_KEY: "k" }, { cache: false });
    const status = aiProviderStatus(env, { provider: "anthropic", model: "workspace-model" });
    expect(status.find((p) => p.id === "anthropic")).toMatchObject({ configured: true, defaultModel: "workspace-model" });
    expect(status.find((p) => p.id === "openai")).toMatchObject({ configured: false, missing: ["OPENAI_MODEL"] });
  });

  it("never offers the offline analyst in production", () => {
    const env = loadEnv({ ...base, NODE_ENV: "production", COOKIE_SECURE: "true" }, { cache: false });
    expect(aiProviderStatus(env).find((p) => p.id === "offline")?.configured).toBe(false);
    expect(createAiProvider(env, "offline")).toBeNull();
  });
});

import type { Env } from "../../config/env";
import type { FetchLike } from "../../http/request-log";
import type { Platform } from "@adcontrol/shared";
import { createGoogleSandboxFetch, issueGoogleSandboxCode } from "./google-sim";
import { createMetaSandboxFetch, issueMetaSandboxCode, type SandboxOptions } from "./meta-sim";

export { renderSandboxMediaSvg } from "./media";
export { loadWorld, resetWorldCache } from "./world";
export type { SandboxOptions };

export function sandboxOptions(env: Env): SandboxOptions {
  if (env.NODE_ENV === "production") throw new Error("Sandbox providers are disabled in production");
  return { dir: env.SANDBOX_STATE_DIR, appUrl: env.APP_URL };
}

/** Returns the sandbox fetch factory used by createAppContext when a provider runs in sandbox mode. */
export function createSandboxFetch(env: Env): (platform: Platform) => FetchLike {
  const opts = sandboxOptions(env);
  const meta = createMetaSandboxFetch(opts);
  const google = createGoogleSandboxFetch(opts);
  return (platform) => (platform === "meta" ? meta : google);
}

export function issueSandboxCode(env: Env, platform: Platform): string {
  const opts = sandboxOptions(env);
  return platform === "meta" ? issueMetaSandboxCode(opts) : issueGoogleSandboxCode(opts);
}

import type { MetaDebugTokenData, MetaPermission } from "@adcontrol/provider-types";
import type { Env } from "../../config/env";
import { metaRedirectUri } from "../../config/env";
import { ProviderError } from "../../errors";
import type { FetchLike } from "../../http/request-log";
import { META_GRAPH_BASE_URL, MetaGraphClient } from "./meta.client";

/**
 * Meta permissions AdControl uses:
 *  - ads_read            read campaigns / insights
 *  - ads_management      create & edit campaigns, ad sets, ads, creatives, upload media
 *  - business_management read Business Portfolios and their ad accounts
 * Optional (only for specific features): pages_show_list / pages_read_engagement (Page identity picker),
 * instagram_basic (Instagram identity), pages_manage_ads (ads from Page posts).
 * Apps need Advanced Access + App Review for ads_management/ads_read on accounts not owned by the app's business.
 */
export const META_REQUIRED_PERMISSIONS = ["ads_read", "ads_management", "business_management"] as const;
export const META_OPTIONAL_PERMISSIONS = ["pages_show_list", "pages_read_engagement", "instagram_basic", "pages_manage_ads"] as const;

export function assertMetaAppConfigured(env: Env) {
  if (env.META_PROVIDER_MODE === "sandbox") return;
  if (!env.META_APP_ID || !env.META_APP_SECRET) {
    throw new ProviderError({ platform: "meta", kind: "configuration", message: "META_APP_ID and META_APP_SECRET must be configured to connect Meta" });
  }
}

export function buildMetaAuthorizeUrl(env: Env, state: string): string {
  assertMetaAppConfigured(env);
  if (env.META_PROVIDER_MODE === "sandbox") {
    return `${env.APP_URL.replace(/\/$/, "")}/api/sandbox/meta/oauth?state=${encodeURIComponent(state)}`;
  }
  const url = new URL(`https://www.facebook.com/${env.META_GRAPH_API_VERSION}/dialog/oauth`);
  url.searchParams.set("client_id", env.META_APP_ID!);
  url.searchParams.set("redirect_uri", metaRedirectUri(env));
  url.searchParams.set("state", state);
  url.searchParams.set("response_type", "code");
  if (env.META_LOGIN_CONFIG_ID) url.searchParams.set("config_id", env.META_LOGIN_CONFIG_ID);
  else url.searchParams.set("scope", env.META_OAUTH_SCOPES);
  return url.toString();
}

async function graphJson<T>(fetchImpl: FetchLike, url: URL): Promise<T> {
  const res = await fetchImpl(url.toString(), { signal: AbortSignal.timeout(30_000) });
  const body = (await res.json().catch(() => ({}))) as T & { error?: { message: string; code: number; fbtrace_id?: string } };
  if (!res.ok || body.error) {
    throw new ProviderError({
      platform: "meta",
      kind: res.status >= 500 ? "transient" : "auth",
      message: body.error?.message ?? `Meta OAuth request failed (HTTP ${res.status})`,
      code: body.error?.code,
      requestId: body.error?.fbtrace_id,
      httpStatus: res.status,
    });
  }
  return body;
}

export async function exchangeMetaCode(env: Env, fetchImpl: FetchLike, code: string): Promise<{ access_token: string; token_type?: string; expires_in?: number }> {
  const url = new URL(`${META_GRAPH_BASE_URL}/${env.META_GRAPH_API_VERSION}/oauth/access_token`);
  url.searchParams.set("client_id", env.META_APP_ID ?? "sandbox");
  url.searchParams.set("client_secret", env.META_APP_SECRET ?? "sandbox");
  url.searchParams.set("redirect_uri", metaRedirectUri(env));
  url.searchParams.set("code", code);
  return graphJson(fetchImpl, url);
}

/** Exchanges a short-lived user token for a long-lived (~60 day) token. */
export async function exchangeForLongLivedMetaToken(env: Env, fetchImpl: FetchLike, shortToken: string): Promise<{ access_token: string; expires_in?: number }> {
  const url = new URL(`${META_GRAPH_BASE_URL}/${env.META_GRAPH_API_VERSION}/oauth/access_token`);
  url.searchParams.set("grant_type", "fb_exchange_token");
  url.searchParams.set("client_id", env.META_APP_ID ?? "sandbox");
  url.searchParams.set("client_secret", env.META_APP_SECRET ?? "sandbox");
  url.searchParams.set("fb_exchange_token", shortToken);
  return graphJson(fetchImpl, url);
}

/** Inspects a token with the app access token (expiry, validity, granted scopes). */
export async function debugMetaToken(env: Env, fetchImpl: FetchLike, token: string): Promise<MetaDebugTokenData> {
  const url = new URL(`${META_GRAPH_BASE_URL}/${env.META_GRAPH_API_VERSION}/debug_token`);
  url.searchParams.set("input_token", token);
  url.searchParams.set("access_token", `${env.META_APP_ID ?? "sandbox"}|${env.META_APP_SECRET ?? "sandbox"}`);
  const body = await graphJson<{ data: MetaDebugTokenData }>(fetchImpl, url);
  return body.data;
}

export async function fetchMetaPermissions(client: MetaGraphClient): Promise<MetaPermission[]> {
  const res = await client.get<{ data: MetaPermission[] }>("me/permissions", {}, "permissions");
  return res.data ?? [];
}

export async function fetchMetaMe(client: MetaGraphClient): Promise<{ id: string; name: string }> {
  return client.get("me", { fields: "id,name" }, "me");
}

export interface MetaPermissionDiagnostics {
  granted: string[];
  declined: string[];
  missingRequired: string[];
  missingOptional: string[];
}

export function diagnosePermissions(perms: MetaPermission[]): MetaPermissionDiagnostics {
  const granted = perms.filter((p) => p.status === "granted").map((p) => p.permission);
  const declined = perms.filter((p) => p.status !== "granted").map((p) => p.permission);
  return {
    granted,
    declined,
    missingRequired: META_REQUIRED_PERMISSIONS.filter((p) => !granted.includes(p)),
    missingOptional: META_OPTIONAL_PERMISSIONS.filter((p) => !granted.includes(p)),
  };
}

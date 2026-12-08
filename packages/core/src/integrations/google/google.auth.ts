import type { Env } from "../../config/env";
import { googleRedirectUri } from "../../config/env";
import { ProviderError } from "../../errors";
import type { FetchLike } from "../../http/request-log";

export const GOOGLE_ADS_SCOPE = "https://www.googleapis.com/auth/adwords";
export const GOOGLE_OAUTH_SCOPES = [GOOGLE_ADS_SCOPE, "openid", "email"];
export const GOOGLE_TOKEN_URL = "https://oauth2.googleapis.com/token";
export const GOOGLE_REVOKE_URL = "https://oauth2.googleapis.com/revoke";
export const GOOGLE_USERINFO_URL = "https://openidconnect.googleapis.com/v1/userinfo";

export function assertGoogleAppConfigured(env: Env) {
  if (env.GOOGLE_ADS_PROVIDER_MODE === "sandbox") return;
  const missing = (["GOOGLE_OAUTH_CLIENT_ID", "GOOGLE_OAUTH_CLIENT_SECRET", "GOOGLE_ADS_DEVELOPER_TOKEN"] as const).filter((k) => !env[k]);
  if (missing.length) throw new ProviderError({ platform: "google", kind: "configuration", message: `Missing Google Ads configuration: ${missing.join(", ")}` });
}

export function buildGoogleAuthorizeUrl(env: Env, state: string, codeChallenge: string): string {
  assertGoogleAppConfigured(env);
  if (env.GOOGLE_ADS_PROVIDER_MODE === "sandbox") {
    return `${env.APP_URL.replace(/\/$/, "")}/api/sandbox/google/oauth?state=${encodeURIComponent(state)}`;
  }
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.searchParams.set("client_id", env.GOOGLE_OAUTH_CLIENT_ID!);
  url.searchParams.set("redirect_uri", googleRedirectUri(env));
  url.searchParams.set("response_type", "code");
  url.searchParams.set("scope", GOOGLE_OAUTH_SCOPES.join(" "));
  url.searchParams.set("access_type", "offline");
  // prompt=consent guarantees a refresh token is returned even on re-authorisation.
  url.searchParams.set("prompt", "consent");
  url.searchParams.set("include_granted_scopes", "true");
  url.searchParams.set("state", state);
  url.searchParams.set("code_challenge", codeChallenge);
  url.searchParams.set("code_challenge_method", "S256");
  return url.toString();
}

export interface GoogleTokenResponse {
  access_token: string;
  expires_in: number;
  refresh_token?: string;
  scope?: string;
  token_type?: string;
  id_token?: string;
}

async function tokenRequest(fetchImpl: FetchLike, params: Record<string, string>): Promise<GoogleTokenResponse> {
  const res = await fetchImpl(GOOGLE_TOKEN_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams(params).toString(),
    signal: AbortSignal.timeout(30_000),
  });
  const body = (await res.json().catch(() => ({}))) as GoogleTokenResponse & { error?: string; error_description?: string };
  if (!res.ok || body.error) {
    const revoked = body.error === "invalid_grant";
    throw new ProviderError({
      platform: "google",
      kind: revoked ? "auth" : res.status >= 500 ? "transient" : "validation",
      message: revoked ? "Google refresh token is invalid, expired or revoked — reconnect the Google account" : body.error_description ?? body.error ?? `Token request failed (${res.status})`,
      code: body.error,
      httpStatus: res.status,
    });
  }
  return body;
}

export function exchangeGoogleCode(env: Env, fetchImpl: FetchLike, code: string, codeVerifier: string) {
  return tokenRequest(fetchImpl, {
    grant_type: "authorization_code",
    code,
    client_id: env.GOOGLE_OAUTH_CLIENT_ID ?? "sandbox",
    client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET ?? "sandbox",
    redirect_uri: googleRedirectUri(env),
    code_verifier: codeVerifier,
  });
}

export function refreshGoogleAccessToken(env: Env, fetchImpl: FetchLike, refreshToken: string) {
  return tokenRequest(fetchImpl, {
    grant_type: "refresh_token",
    refresh_token: refreshToken,
    client_id: env.GOOGLE_OAUTH_CLIENT_ID ?? "sandbox",
    client_secret: env.GOOGLE_OAUTH_CLIENT_SECRET ?? "sandbox",
  });
}

export async function revokeGoogleToken(fetchImpl: FetchLike, token: string) {
  await fetchImpl(GOOGLE_REVOKE_URL, {
    method: "POST",
    headers: { "content-type": "application/x-www-form-urlencoded" },
    body: new URLSearchParams({ token }).toString(),
  }).catch(() => undefined);
}

export async function fetchGoogleUserInfo(fetchImpl: FetchLike, accessToken: string): Promise<{ sub: string; email?: string; name?: string }> {
  const res = await fetchImpl(GOOGLE_USERINFO_URL, { headers: { authorization: `Bearer ${accessToken}` }, signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new ProviderError({ platform: "google", kind: "auth", message: `Could not read Google user info (HTTP ${res.status})`, httpStatus: res.status });
  return (await res.json()) as { sub: string; email?: string; name?: string };
}

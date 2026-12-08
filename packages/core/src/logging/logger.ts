import pino, { type Logger } from "pino";

export type { Logger };

/** Keys whose values must never appear in logs. */
export const REDACT_PATHS = [
  "password",
  "*.password",
  "passwordHash",
  "*.passwordHash",
  "accessToken",
  "*.accessToken",
  "access_token",
  "*.access_token",
  "refreshToken",
  "*.refreshToken",
  "refresh_token",
  "*.refresh_token",
  "client_secret",
  "*.client_secret",
  "appSecret",
  "*.appSecret",
  "developerToken",
  "*.developerToken",
  "authorization",
  "*.authorization",
  "headers.authorization",
  "headers.cookie",
  "req.headers.authorization",
  "req.headers.cookie",
  "req.headers['x-csrf-token']",
  "res.headers['set-cookie']",
  "apiKey",
  "*.apiKey",
];

export function createLogger(opts: { level?: string; name?: string; pretty?: boolean } = {}): Logger {
  return pino({
    name: opts.name ?? "adcontrol",
    level: opts.level ?? "info",
    redact: { paths: REDACT_PATHS, censor: "[redacted]" },
    base: undefined,
    timestamp: pino.stdTimeFunctions.isoTime,
  });
}

const SECRET_QUERY_PARAMS = [
  "access_token",
  "appsecret_proof",
  "client_secret",
  "code",
  "fb_exchange_token",
  "input_token",
  "refresh_token",
  "token",
  "key",
];

/** Removes credentials from URLs before they are logged or stored. */
export function sanitizeUrl(url: string): string {
  try {
    const u = new URL(url);
    for (const p of SECRET_QUERY_PARAMS) if (u.searchParams.has(p)) u.searchParams.set(p, "[redacted]");
    return `${u.pathname}${u.search}`;
  } catch {
    return url.replace(/(access_token|client_secret|refresh_token|appsecret_proof|code)=[^&]+/g, "$1=[redacted]");
  }
}

/** Removes obvious secrets from an error message before persisting it. */
export function scrubSecrets(text: string): string {
  return text
    .replace(/(access_token|client_secret|refresh_token|appsecret_proof)=[^&\s"]+/gi, "$1=[redacted]")
    .replace(/Bearer\s+[A-Za-z0-9._\-]+/g, "Bearer [redacted]")
    .replace(/EAA[A-Za-z0-9]{20,}/g, "[redacted-meta-token]")
    .replace(/ya29\.[A-Za-z0-9._\-]+/g, "[redacted-google-token]")
    .replace(/1\/\/[A-Za-z0-9._\-]{20,}/g, "[redacted-google-refresh-token]");
}

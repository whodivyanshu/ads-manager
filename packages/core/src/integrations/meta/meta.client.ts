import type { MetaErrorBody, MetaListResponse } from "@adcontrol/provider-types";
import { ProviderError, type ProviderErrorKind } from "../../errors";
import { hmacSha256Hex } from "../../crypto/tokens";
import { sanitizeUrl, scrubSecrets } from "../../logging/logger";
import { backoffDelay, defaultSleep } from "../../http/retry";
import { noopRequestLogger, type FetchLike, type ProviderRequestLogger } from "../../http/request-log";

export const META_GRAPH_BASE_URL = "https://graph.facebook.com";

export interface MetaClientConfig {
  accessToken: string;
  /** When set, every call carries appsecret_proof (recommended by Meta for server-side calls). */
  appSecret?: string;
  apiVersion: string;
  fetch: FetchLike;
  requestLogger?: ProviderRequestLogger;
  adAccountId?: string | null;
  connectionId?: string | null;
  maxRetries?: number;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export interface MetaUsage {
  appUsagePct?: number;
  accountUsagePct?: number;
  businessUseCasePct?: number;
  estimatedTimeToRegainAccessMinutes?: number;
  raw: Record<string, unknown>;
}

type Params = Record<string, unknown>;

function encodeValue(v: unknown): string {
  if (v === null || v === undefined) return "";
  if (typeof v === "object") return JSON.stringify(v);
  return String(v);
}

function toSearchParams(params: Params): URLSearchParams {
  const sp = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined) continue;
    sp.set(k, encodeValue(v));
  }
  return sp;
}

function parseJsonHeader(value: string | null): unknown {
  if (!value) return undefined;
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
}

/** Reads Meta's rate-limit headers (x-app-usage, x-ad-account-usage, x-business-use-case-usage). */
export function parseMetaUsage(headers: Headers): MetaUsage | undefined {
  const app = parseJsonHeader(headers.get("x-app-usage")) as Record<string, number> | undefined;
  const account = parseJsonHeader(headers.get("x-ad-account-usage")) as Record<string, number> | undefined;
  const buc = parseJsonHeader(headers.get("x-business-use-case-usage")) as Record<string, Record<string, number>[]> | undefined;
  if (!app && !account && !buc) return undefined;
  let bucPct = 0;
  let regain = 0;
  if (buc) {
    for (const entries of Object.values(buc)) {
      for (const e of entries ?? []) {
        bucPct = Math.max(bucPct, e.call_count ?? 0, e.total_cputime ?? 0, e.total_time ?? 0);
        regain = Math.max(regain, e.estimated_time_to_regain_access ?? 0);
      }
    }
  }
  return {
    appUsagePct: app ? Math.max(app.call_count ?? 0, app.total_cputime ?? 0, app.total_time ?? 0) : undefined,
    accountUsagePct: account?.acc_id_util_pct,
    businessUseCasePct: buc ? bucPct : undefined,
    estimatedTimeToRegainAccessMinutes: buc ? regain : undefined,
    raw: { app, account, buc },
  };
}

const RATE_LIMIT_CODES = new Set([4, 17, 32, 613, 80000, 80001, 80002, 80003, 80004, 80005, 80006, 80008, 80009, 80014]);
const PERMISSION_CODES = new Set([10, 3, 294, 298]);

/** Maps a Graph API error body to an AdControl ProviderError. */
export function classifyMetaError(body: MetaErrorBody | undefined, httpStatus: number, usage?: MetaUsage): ProviderError {
  const err = body?.error;
  const code = err?.code ?? httpStatus;
  const subcode = err?.error_subcode;
  let kind: ProviderErrorKind = "unknown";
  if (code === 190 || code === 102 || code === 463 || code === 467) kind = "auth";
  else if (PERMISSION_CODES.has(code) || (code >= 200 && code < 300)) kind = "permission";
  else if (RATE_LIMIT_CODES.has(code)) kind = "rate_limit";
  else if (code === 1 || code === 2 || err?.is_transient || httpStatus >= 500) kind = "transient";
  else if (code === 100 && subcode === 33) kind = "not_found";
  else if (code === 100 || code === 2635 || httpStatus === 400) kind = "validation";
  else if (httpStatus === 404 || code === 803) kind = "not_found";

  const regainMs = usage?.estimatedTimeToRegainAccessMinutes ? usage.estimatedTimeToRegainAccessMinutes * 60_000 : undefined;
  return new ProviderError({
    platform: "meta",
    kind,
    message: scrubSecrets(err?.message ?? `Meta API request failed with HTTP ${httpStatus}`),
    userMessage: err?.error_user_msg ?? err?.error_user_title,
    httpStatus,
    code,
    subcode,
    requestId: err?.fbtrace_id,
    retryAfterMs: kind === "rate_limit" ? regainMs ?? 60_000 : undefined,
    details: err ? { type: err.type, title: err.error_user_title } : undefined,
  });
}

export class MetaGraphClient {
  private readonly baseUrl: string;
  private readonly logger: ProviderRequestLogger;
  private readonly sleep: (ms: number) => Promise<void>;
  private readonly appsecretProof?: string;
  lastUsage?: MetaUsage;

  constructor(private readonly cfg: MetaClientConfig) {
    this.baseUrl = cfg.baseUrl ?? META_GRAPH_BASE_URL;
    this.logger = cfg.requestLogger ?? noopRequestLogger;
    this.sleep = cfg.sleep ?? defaultSleep;
    this.appsecretProof = cfg.appSecret ? hmacSha256Hex(cfg.appSecret, cfg.accessToken) : undefined;
  }

  get apiVersion() {
    return this.cfg.apiVersion;
  }

  url(path: string): string {
    if (/^https?:\/\//.test(path)) return path;
    return `${this.baseUrl}/${this.cfg.apiVersion}/${path.replace(/^\//, "")}`;
  }

  async get<T>(path: string, params: Params = {}, operation?: string): Promise<T> {
    return this.request<T>("GET", path, params, operation);
  }

  /** Follows cursor pagination (paging.next) until exhausted or maxPages reached. */
  async getAll<T>(path: string, params: Params = {}, opts: { maxPages?: number; operation?: string } = {}): Promise<T[]> {
    const out: T[] = [];
    let next: string | undefined;
    let page = 0;
    const maxPages = opts.maxPages ?? 200;
    let res = await this.request<MetaListResponse<T>>("GET", path, params, opts.operation);
    for (;;) {
      out.push(...(res.data ?? []));
      next = res.paging?.next;
      page++;
      if (!next || page >= maxPages) break;
      // paging.next already contains every query parameter (including the token) – request it as-is.
      res = await this.request<MetaListResponse<T>>("GET", next, {}, opts.operation);
    }
    return out;
  }

  async post<T>(path: string, params: Params = {}, operation?: string): Promise<T> {
    return this.request<T>("POST", path, params, operation);
  }

  async delete<T>(path: string, params: Params = {}, operation?: string): Promise<T> {
    return this.request<T>("DELETE", path, params, operation);
  }

  async postMultipart<T>(path: string, form: FormData, operation?: string): Promise<T> {
    form.set("access_token", this.cfg.accessToken);
    if (this.appsecretProof) form.set("appsecret_proof", this.appsecretProof);
    // Uploads create objects (images/videos): never repeat one whose outcome is unknown.
    return this.send<T>("POST", this.url(path), { method: "POST", body: form }, operation, false);
  }

  private async request<T>(method: "GET" | "POST" | "DELETE", path: string, params: Params, operation?: string): Promise<T> {
    const isAbsolute = /^https?:\/\//.test(path);
    const url = new URL(this.url(path));
    const auth: Params = isAbsolute ? {} : { access_token: this.cfg.accessToken, ...(this.appsecretProof ? { appsecret_proof: this.appsecretProof } : {}) };
    let init: RequestInit;
    if (method === "GET" || method === "DELETE") {
      for (const [k, v] of toSearchParams({ ...params, ...auth })) url.searchParams.set(k, v);
      init = { method };
    } else {
      init = {
        method,
        headers: { "content-type": "application/x-www-form-urlencoded" },
        body: toSearchParams({ ...params, ...auth }).toString(),
      };
    }
    // A POST straight to an object id sets absolute field values (repeating it is harmless); a POST to an edge
    // (act_…/campaigns, …/adsets, …/copies, …) creates something, so it must not be repeated blindly.
    const idempotent = method !== "POST" || (!isAbsolute && /^\/?\d+$/.test(path.split("?")[0]!));
    return this.send<T>(method, url.toString(), init, operation, idempotent);
  }

  private async send<T>(method: string, url: string, init: RequestInit, operation: string | undefined, idempotent: boolean): Promise<T> {
    const maxRetries = this.cfg.maxRetries ?? 4;
    let attempt = 0;
    for (;;) {
      attempt++;
      const started = performance.now();
      let status: number | undefined;
      let usage: MetaUsage | undefined;
      try {
        const res = await this.cfg.fetch(url, { ...init, signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 60_000) });
        status = res.status;
        usage = parseMetaUsage(res.headers);
        if (usage) this.lastUsage = usage;
        const text = await res.text();
        let body: unknown;
        try {
          body = text ? JSON.parse(text) : {};
        } catch {
          body = { error: { message: `Non-JSON response (HTTP ${res.status})`, code: res.status } };
        }
        const errorBody = (body as MetaErrorBody)?.error ? (body as MetaErrorBody) : undefined;
        if (!res.ok || errorBody) throw classifyMetaError(errorBody, res.status, usage);
        this.logger.log({
          platform: "meta",
          adAccountId: this.cfg.adAccountId,
          connectionId: this.cfg.connectionId,
          method,
          path: sanitizeUrl(url),
          operation,
          statusCode: res.status,
          durationMs: performance.now() - started,
          providerRequestId: res.headers.get("x-fb-trace-id") ?? undefined,
          attempt,
          usage: usage?.raw,
        });
        // Proactive slow-down when close to the limits.
        const pct = Math.max(usage?.appUsagePct ?? 0, usage?.accountUsagePct ?? 0, usage?.businessUseCasePct ?? 0);
        if (pct >= 90) await this.sleep(Math.min(30_000, (pct - 85) * 2_000));
        return body as T;
      } catch (e) {
        let error =
          e instanceof ProviderError
            ? e
            : new ProviderError({
                platform: "meta",
                kind: "transient",
                message: e instanceof Error ? scrubSecrets(e.message) : "Network error",
              });
        // A create that timed out or hit a server error may still have been applied by Meta.
        const outcomeUnknown = !idempotent && error.kind === "transient" && (status === undefined || status >= 500);
        if (outcomeUnknown) error = withUnknownOutcome(error);
        this.logger.log({
          platform: "meta",
          adAccountId: this.cfg.adAccountId,
          connectionId: this.cfg.connectionId,
          method,
          path: sanitizeUrl(url),
          operation,
          statusCode: status,
          durationMs: performance.now() - started,
          providerRequestId: error.requestId,
          errorCode: `${error.kind}:${error.code ?? ""}${error.subcode ? `/${error.subcode}` : ""}`,
          errorMessage: error.message,
          attempt,
          usage: usage?.raw,
        });
        // Reads and absolute updates are retried on any retryable failure. Creates only when Meta rejected the call
        // outright (rate limited), never after a timeout or server error, which could create a duplicate.
        const retryable = error.retryable && (idempotent || error.kind === "rate_limit");
        if (!retryable || attempt > maxRetries) throw error;
        const hinted = error.retryAfterMs && error.retryAfterMs <= 120_000 ? error.retryAfterMs : undefined;
        if (error.kind === "rate_limit" && error.retryAfterMs && error.retryAfterMs > 120_000) throw error; // let the queue reschedule
        await this.sleep(hinted ?? backoffDelay(attempt - 1, 1000, 30_000));
      }
    }
  }
}

function withUnknownOutcome(error: ProviderError): ProviderError {
  return new ProviderError({
    platform: error.platform,
    kind: error.kind,
    message: `${error.message} – no reliable response from Meta, so this create may or may not have been applied. Refresh the account before retrying to avoid a duplicate.`,
    httpStatus: error.httpStatus,
    code: error.code,
    subcode: error.subcode,
    requestId: error.requestId,
    userMessage: error.userMessage,
    details: { ...(typeof error.details === "object" && error.details ? error.details : {}), outcomeUnknown: true },
  });
}

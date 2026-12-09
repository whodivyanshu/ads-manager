import type { GoogleAdsErrorResponse, GoogleAdsFailureError, GoogleAdsRow, GoogleMutateResponse, GoogleSearchResponse } from "@adcontrol/provider-types";
import { ProviderError, type ProviderErrorKind } from "../../errors";
import { backoffDelay, defaultSleep } from "../../http/retry";
import { noopRequestLogger, type FetchLike, type ProviderRequestLogger } from "../../http/request-log";
import { scrubSecrets } from "../../logging/logger";

export const GOOGLE_ADS_BASE_URL = "https://googleads.googleapis.com";

export interface GoogleAdsClientConfig {
  apiVersion: string; // e.g. "v26"
  /** Optional since Google sunset developer tokens (2026-09-09); access levels come from the OAuth client's Cloud project. */
  developerToken?: string | null;
  getAccessToken: () => Promise<string>;
  loginCustomerId?: string | null;
  fetch: FetchLike;
  requestLogger?: ProviderRequestLogger;
  adAccountId?: string | null;
  connectionId?: string | null;
  maxRetries?: number;
  baseUrl?: string;
  sleep?: (ms: number) => Promise<void>;
  timeoutMs?: number;
}

export type GoogleMutateService =
  | "campaigns"
  | "campaignBudgets"
  | "adGroups"
  | "adGroupAds"
  | "ads"
  | "adGroupCriteria"
  | "campaignCriteria"
  | "assets"
  | "assetGroups"
  | "assetGroupAssets"
  | "assetGroupListingGroupFilters"
  | "assetGroupSignals"
  | "campaignAssets";

export interface MutateOptions {
  partialFailure?: boolean;
  validateOnly?: boolean;
  responseContentType?: "RESOURCE_NAME_ONLY" | "MUTABLE_RESOURCE";
  operation?: string;
}

const isRecord = (v: unknown): v is Record<string, unknown> => typeof v === "object" && v !== null;
/** True when any operation creates a resource (mutating with `create` is not idempotent). */
const hasCreate = (operations: Record<string, unknown>[]) => operations.some((op) => isRecord(op) && "create" in op);

export const normalizeCustomerId = (id: string) => id.replace(/-/g, "").trim();

export function isValidCustomerId(id: string): boolean {
  return /^\d{10}$/.test(normalizeCustomerId(id));
}

const AUTH_CODES = new Set([
  "OAUTH_TOKEN_EXPIRED",
  "OAUTH_TOKEN_REVOKED",
  "OAUTH_TOKEN_INVALID",
  "OAUTH_TOKEN_DISABLED",
  "NOT_ADS_USER",
  "AUTHENTICATION_ERROR",
  "GOOGLE_ACCOUNT_DELETED",
  "GOOGLE_ACCOUNT_COOKIE_INVALID",
]);
const CONFIG_CODES = new Set(["DEVELOPER_TOKEN_NOT_APPROVED", "DEVELOPER_TOKEN_PROHIBITED", "DEVELOPER_TOKEN_NOT_ON_ALLOWLIST", "DEVELOPER_TOKEN_INVALID", "MISSING_LOGIN_CUSTOMER_ID"]);

function firstFailure(body: GoogleAdsErrorResponse | undefined): { errors: GoogleAdsFailureError[]; requestId?: string; retryDelay?: string } {
  const details = body?.error?.details ?? [];
  const failure = details.find((d) => d["@type"]?.includes("GoogleAdsFailure"));
  const retry = details.find((d) => d["@type"]?.includes("RetryInfo"));
  return { errors: failure?.errors ?? [], requestId: failure?.requestId, retryDelay: retry?.retryDelay ?? (failure as { retryDelay?: string })?.retryDelay };
}

function parseDuration(d?: string): number | undefined {
  if (!d) return undefined;
  const m = /^(\d+(?:\.\d+)?)s$/.exec(d);
  return m ? Math.round(Number(m[1]) * 1000) : undefined;
}

export function errorCodeValue(e: GoogleAdsFailureError): string {
  return Object.values(e.errorCode ?? {})[0] ?? "UNKNOWN";
}

/** Maps a Google Ads API error response to a ProviderError. */
export function classifyGoogleError(body: GoogleAdsErrorResponse | undefined, httpStatus: number, headerRequestId?: string | null): ProviderError {
  const status = body?.error?.status ?? "";
  const { errors, requestId, retryDelay } = firstFailure(body);
  const codes = errors.map(errorCodeValue);
  const codeTypes = errors.map((e) => Object.keys(e.errorCode ?? {})[0] ?? "");
  let kind: ProviderErrorKind = "unknown";
  if (codes.some((c) => CONFIG_CODES.has(c))) kind = "configuration";
  else if (status === "UNAUTHENTICATED" || httpStatus === 401 || codes.some((c) => AUTH_CODES.has(c))) kind = "auth";
  else if (codeTypes.includes("quotaError") || status === "RESOURCE_EXHAUSTED" || httpStatus === 429) {
    kind = codes.includes("RESOURCE_EXHAUSTED") && !retryDelay ? "quota" : "rate_limit";
  } else if (status === "PERMISSION_DENIED" || httpStatus === 403 || codeTypes.includes("authorizationError")) kind = "permission";
  else if (status === "NOT_FOUND" || httpStatus === 404) kind = "not_found";
  else if (status === "UNAVAILABLE" || status === "INTERNAL" || status === "DEADLINE_EXCEEDED" || httpStatus >= 500 || codes.includes("TRANSIENT_ERROR"))
    kind = "transient";
  else if (status === "INVALID_ARGUMENT" || httpStatus === 400) kind = "validation";

  const detailMessages = errors.map((e) => `${errorCodeValue(e)}: ${e.message}`);
  return new ProviderError({
    platform: "google",
    kind,
    message: scrubSecrets(detailMessages.length ? detailMessages.join("; ") : body?.error?.message ?? `Google Ads API request failed (HTTP ${httpStatus})`),
    httpStatus,
    code: codes[0] ?? status,
    requestId: requestId ?? headerRequestId ?? undefined,
    retryAfterMs: parseDuration(retryDelay) ?? (kind === "rate_limit" ? 30_000 : undefined),
    details: errors.map((e) => ({ code: e.errorCode, message: e.message, trigger: e.trigger?.stringValue, location: e.location })),
  });
}

/** Per-operation failure details for a partial-failure mutate. */
export function partialFailureIndexes(res: GoogleMutateResponse): { index: number; message: string; code: string }[] {
  const failure = res.partialFailureError;
  if (!failure) return [];
  const { errors } = firstFailure({ error: failure });
  return errors.map((e) => ({
    index: e.location?.fieldPathElements?.find((f) => f.fieldName === "operations" || f.fieldName === "mutate_operations")?.index ?? -1,
    message: e.message,
    code: errorCodeValue(e),
  }));
}

export class GoogleAdsClient {
  private readonly baseUrl: string;
  private readonly logger: ProviderRequestLogger;
  private readonly sleep: (ms: number) => Promise<void>;

  constructor(private readonly cfg: GoogleAdsClientConfig) {
    this.baseUrl = cfg.baseUrl ?? GOOGLE_ADS_BASE_URL;
    this.logger = cfg.requestLogger ?? noopRequestLogger;
    this.sleep = cfg.sleep ?? defaultSleep;
  }

  get apiVersion() {
    return this.cfg.apiVersion;
  }

  withLoginCustomerId(loginCustomerId: string | null | undefined): GoogleAdsClient {
    return new GoogleAdsClient({ ...this.cfg, loginCustomerId: loginCustomerId ?? null });
  }

  /** GoogleAdsService.Search with automatic pagination (page size is fixed at 10,000 rows by the API). */
  async search<T = GoogleAdsRow>(customerId: string, query: string, opts: { operation?: string; maxPages?: number } = {}): Promise<T[]> {
    const cid = normalizeCustomerId(customerId);
    const out: T[] = [];
    let pageToken: string | undefined;
    let pages = 0;
    do {
      const res = await this.request<GoogleSearchResponse<T>>("POST", `customers/${cid}/googleAds:search`, { query, ...(pageToken ? { pageToken } : {}) }, opts.operation ?? "search", true);
      out.push(...(res.results ?? []));
      pageToken = res.nextPageToken;
      pages++;
    } while (pageToken && pages < (opts.maxPages ?? 500));
    return out;
  }

  /** GoogleAdsService.SearchStream – single request, all rows (best for large reports). */
  async searchStream<T = GoogleAdsRow>(customerId: string, query: string, opts: { operation?: string } = {}): Promise<T[]> {
    const cid = normalizeCustomerId(customerId);
    const batches = await this.request<GoogleSearchResponse<T>[] | GoogleSearchResponse<T>>(
      "POST",
      `customers/${cid}/googleAds:searchStream`,
      { query },
      opts.operation ?? "searchStream",
      true,
    );
    const list = Array.isArray(batches) ? batches : [batches];
    return list.flatMap((b) => b.results ?? []);
  }

  async mutate(customerId: string, service: GoogleMutateService, operations: Record<string, unknown>[], opts: MutateOptions = {}): Promise<GoogleMutateResponse> {
    const cid = normalizeCustomerId(customerId);
    return this.request<GoogleMutateResponse>(
      "POST",
      `customers/${cid}/${service}:mutate`,
      {
        operations,
        partialFailure: opts.partialFailure ?? false,
        validateOnly: opts.validateOnly ?? false,
        responseContentType: opts.responseContentType ?? "MUTABLE_RESOURCE",
      },
      opts.operation ?? `${service}.mutate`,
      !hasCreate(operations),
    );
  }

  /** GoogleAdsService.Mutate – atomic multi-resource mutate with temporary (negative) resource ids. */
  async mutateAll(customerId: string, mutateOperations: Record<string, unknown>[], opts: MutateOptions = {}): Promise<GoogleMutateResponse> {
    const cid = normalizeCustomerId(customerId);
    return this.request<GoogleMutateResponse>(
      "POST",
      `customers/${cid}/googleAds:mutate`,
      {
        mutateOperations,
        partialFailure: opts.partialFailure ?? false,
        validateOnly: opts.validateOnly ?? false,
        responseContentType: opts.responseContentType ?? "RESOURCE_NAME_ONLY",
      },
      opts.operation ?? "googleAds.mutate",
      !mutateOperations.some((op) => hasCreate(Object.values(op).filter(isRecord))),
    );
  }

  async listAccessibleCustomers(): Promise<string[]> {
    const res = await this.request<{ resourceNames?: string[] }>("GET", "customers:listAccessibleCustomers", undefined, "customers.listAccessible", true, true);
    return (res.resourceNames ?? []).map((r) => r.split("/")[1]!).filter(Boolean);
  }

  private async request<T>(method: "GET" | "POST", path: string, body: unknown, operation: string, idempotent: boolean, skipLoginCustomer = false): Promise<T> {
    const url = `${this.baseUrl}/${this.cfg.apiVersion}/${path}`;
    const maxRetries = this.cfg.maxRetries ?? 4;
    let attempt = 0;
    for (;;) {
      attempt++;
      const started = performance.now();
      let status: number | undefined;
      let sent = false;
      try {
        const token = await this.cfg.getAccessToken();
        const headers: Record<string, string> = {
          authorization: `Bearer ${token}`,
          "content-type": "application/json",
        };
        if (this.cfg.developerToken) headers["developer-token"] = this.cfg.developerToken;
        if (this.cfg.loginCustomerId && !skipLoginCustomer) headers["login-customer-id"] = normalizeCustomerId(this.cfg.loginCustomerId);
        sent = true;
        const res = await this.cfg.fetch(url, {
          method,
          headers,
          body: body === undefined ? undefined : JSON.stringify(body),
          signal: AbortSignal.timeout(this.cfg.timeoutMs ?? 120_000),
        });
        status = res.status;
        const headerRequestId = res.headers.get("request-id");
        const text = await res.text();
        let parsed: unknown;
        try {
          parsed = text ? JSON.parse(text) : {};
        } catch {
          parsed = { error: { code: res.status, message: `Non-JSON response (HTTP ${res.status})`, status: "UNKNOWN" } };
        }
        // searchStream returns an array; an error inside a stream arrives as [{error: ...}]
        const errorBody = Array.isArray(parsed) ? (parsed.find((p) => (p as GoogleAdsErrorResponse)?.error) as GoogleAdsErrorResponse | undefined) : (parsed as GoogleAdsErrorResponse);
        if (!res.ok || errorBody?.error) throw classifyGoogleError(errorBody, res.status, headerRequestId);
        this.logger.log({
          platform: "google",
          adAccountId: this.cfg.adAccountId,
          connectionId: this.cfg.connectionId,
          method,
          path: `/${this.cfg.apiVersion}/${path}`,
          operation,
          statusCode: res.status,
          durationMs: performance.now() - started,
          providerRequestId: headerRequestId ?? (parsed as { requestId?: string })?.requestId,
          attempt,
          errorMessage: (parsed as GoogleMutateResponse)?.partialFailureError?.message,
        });
        return parsed as T;
      } catch (e) {
        let error =
          e instanceof ProviderError ? e : new ProviderError({ platform: "google", kind: "transient", message: e instanceof Error ? scrubSecrets(e.message) : "Network error" });
        // A create that timed out or hit a server error may still have been applied (mutates are atomic, but the
        // response can be lost).
        if (!idempotent && sent && error.kind === "transient" && (status === undefined || status >= 500)) {
          error = new ProviderError({
            platform: "google",
            kind: error.kind,
            message: `${error.message} – no reliable response from Google Ads, so this create may or may not have been applied. Refresh the account before retrying to avoid a duplicate.`,
            httpStatus: error.httpStatus,
            code: error.code,
            requestId: error.requestId,
            details: { outcomeUnknown: true, errors: error.details },
          });
        }
        this.logger.log({
          platform: "google",
          adAccountId: this.cfg.adAccountId,
          connectionId: this.cfg.connectionId,
          method,
          path: `/${this.cfg.apiVersion}/${path}`,
          operation,
          statusCode: status,
          durationMs: performance.now() - started,
          providerRequestId: error.requestId,
          errorCode: `${error.kind}:${error.code ?? ""}`,
          errorMessage: error.message,
          attempt,
        });
        // Reads and updates (absolute values) are retried on retryable failures. Creates only when Google rejected the
        // call outright (rate limited) or it never left this process; never after a timeout or 5xx (duplicate risk).
        const retryable = error.retryable && (idempotent || error.kind === "rate_limit" || !sent);
        if (!retryable || attempt > maxRetries) throw error;
        if (error.retryAfterMs && error.retryAfterMs > 120_000) throw error;
        await this.sleep(error.retryAfterMs ?? backoffDelay(attempt - 1, 1000, 30_000));
      }
    }
  }
}

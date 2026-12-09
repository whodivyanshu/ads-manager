import type { Platform } from "@adcontrol/shared";

export type ProviderErrorKind =
  | "auth" // token invalid / expired / revoked → reconnect
  | "permission" // missing permission / access level
  | "rate_limit" // throttled, retry later
  | "quota" // daily quota exhausted
  | "validation" // invalid request parameters
  | "not_found"
  | "transient" // temporary provider / network failure
  | "partial_failure"
  | "configuration" // missing app credentials / developer token
  | "unknown";

export class ProviderError extends Error {
  readonly platform: Platform;
  readonly kind: ProviderErrorKind;
  readonly httpStatus?: number;
  readonly code?: string | number;
  readonly subcode?: string | number;
  readonly requestId?: string;
  readonly retryAfterMs?: number;
  readonly userMessage?: string;
  readonly details?: unknown;

  constructor(init: {
    platform: Platform;
    kind: ProviderErrorKind;
    message: string;
    httpStatus?: number;
    code?: string | number;
    subcode?: string | number;
    requestId?: string;
    retryAfterMs?: number;
    userMessage?: string;
    details?: unknown;
  }) {
    super(init.message);
    this.name = "ProviderError";
    this.platform = init.platform;
    this.kind = init.kind;
    this.httpStatus = init.httpStatus;
    this.code = init.code;
    this.subcode = init.subcode;
    this.requestId = init.requestId;
    this.retryAfterMs = init.retryAfterMs;
    this.userMessage = init.userMessage;
    this.details = init.details;
  }

  get retryable(): boolean {
    return this.kind === "rate_limit" || this.kind === "transient";
  }

  toJSON() {
    return {
      platform: this.platform,
      kind: this.kind,
      message: this.message,
      userMessage: this.userMessage,
      code: this.code,
      subcode: this.subcode,
      requestId: this.requestId,
      httpStatus: this.httpStatus,
    };
  }
}

export function isProviderError(e: unknown): e is ProviderError {
  return e instanceof ProviderError;
}

/**
 * Thrown by runSyncJob when another sync holds the per-account lock and the caller allowed waiting.
 * The worker re-delays the job instead of spending a retry attempt on it.
 */
export class AccountLockedError extends Error {
  constructor(message = "Another sync for this account is running") {
    super(message);
    this.name = "AccountLockedError";
  }
}

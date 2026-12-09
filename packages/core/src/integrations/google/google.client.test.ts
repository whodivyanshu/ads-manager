import { describe, expect, it } from "vitest";
import { classifyGoogleError, isValidCustomerId, normalizeCustomerId, partialFailureIndexes } from "./google.client";

const failure = (errorCode: Record<string, string>, message = "boom", extra: Record<string, unknown> = {}) => ({
  "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
  errors: [{ errorCode, message, ...extra }],
  requestId: "req-123",
});

describe("classifyGoogleError", () => {
  it("detects expired/revoked OAuth as auth errors", () => {
    const e = classifyGoogleError({ error: { code: 401, message: "x", status: "UNAUTHENTICATED", details: [failure({ authenticationError: "OAUTH_TOKEN_REVOKED" })] } }, 401);
    expect(e.kind).toBe("auth");
    expect(e.requestId).toBe("req-123");
    expect(e.retryable).toBe(false);
  });

  it("detects developer-token problems as configuration errors", () => {
    const e = classifyGoogleError({ error: { code: 403, message: "x", status: "PERMISSION_DENIED", details: [failure({ authorizationError: "DEVELOPER_TOKEN_NOT_APPROVED" })] } }, 403);
    expect(e.kind).toBe("configuration");
  });

  it("treats quota errors with a retry delay as rate limits and honours the delay", () => {
    const e = classifyGoogleError(
      {
        error: {
          code: 429,
          message: "x",
          status: "RESOURCE_EXHAUSTED",
          details: [failure({ quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }), { "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "12s" }],
        },
      },
      429,
    );
    expect(e.kind).toBe("rate_limit");
    expect(e.retryAfterMs).toBe(12_000);
    expect(e.retryable).toBe(true);
  });

  it("classifies daily quota exhaustion without retry info as quota", () => {
    const e = classifyGoogleError({ error: { code: 429, message: "x", status: "RESOURCE_EXHAUSTED", details: [failure({ quotaError: "RESOURCE_EXHAUSTED" })] } }, 429);
    expect(e.kind).toBe("quota");
  });

  it("classifies 5xx as transient and 400 as validation", () => {
    expect(classifyGoogleError(undefined, 503).kind).toBe("transient");
    expect(classifyGoogleError({ error: { code: 400, message: "bad", status: "INVALID_ARGUMENT", details: [failure({ fieldError: "REQUIRED" })] } }, 400).kind).toBe("validation");
  });

  it("scrubs tokens from error messages", () => {
    const e = classifyGoogleError({ error: { code: 400, message: "x", status: "INVALID_ARGUMENT", details: [failure({ fieldError: "X" }, "Bearer ya29.secret-token failed")] } }, 400);
    expect(e.message).not.toContain("ya29.secret-token");
  });
});

describe("partialFailureIndexes", () => {
  it("maps each failed operation to its index", () => {
    const res = {
      results: [{ resourceName: "customers/1/adGroupCriteria/1~1" }, { resourceName: "" }],
      partialFailureError: {
        code: 3,
        message: "partial",
        status: "INVALID_ARGUMENT",
        details: [
          failure({ criterionError: "KEYWORD_HAS_INVALID_CHARS" }, "bad keyword", { location: { fieldPathElements: [{ fieldName: "operations", index: 1 }, { fieldName: "create" }] } }),
        ],
      },
    };
    expect(partialFailureIndexes(res)).toEqual([{ index: 1, message: "bad keyword", code: "KEYWORD_HAS_INVALID_CHARS" }]);
    expect(partialFailureIndexes({ results: [] })).toEqual([]);
  });
});

describe("customer ids", () => {
  it("normalises dashed ids", () => {
    expect(normalizeCustomerId("123-456-7890")).toBe("1234567890");
    expect(isValidCustomerId("123-456-7890")).toBe(true);
    expect(isValidCustomerId("12345")).toBe(false);
  });
});

/**
 * Provider adapter behaviour against scripted HTTP responses (no network, no real accounts):
 * retries, rate limits, timeouts, expired tokens, partial failure and duplicate-mutation protection.
 */
import { describe, expect, it } from "vitest";
import { ProviderError } from "../errors";
import type { FetchLike } from "../http/request-log";
import { GoogleAdsClient, partialFailureIndexes } from "./google/google.client";
import { MetaGraphClient } from "./meta/meta.client";

type Step = { status: number; body: unknown; headers?: Record<string, string> } | Error;

function scripted(steps: Step[]) {
  const calls: { url: string; method: string; body: string }[] = [];
  const fetch: FetchLike = async (input, init) => {
    calls.push({ url: String(input), method: init?.method ?? "GET", body: typeof init?.body === "string" ? init.body : "" });
    const step = steps[Math.min(calls.length - 1, steps.length - 1)]!;
    if (step instanceof Error) throw step;
    return new Response(JSON.stringify(step.body), { status: step.status, headers: { "content-type": "application/json", ...(step.headers ?? {}) } });
  };
  return { fetch, calls };
}

const timeout = () => Object.assign(new Error("The operation was aborted due to timeout"), { name: "TimeoutError" });
const sleeps: number[] = [];
const sleep = async (ms: number) => void sleeps.push(ms);

const gFailure = (httpStatus: number, status: string, errorCode: Record<string, string>, extra: unknown[] = []) => ({
  status: httpStatus,
  body: { error: { code: httpStatus, message: status, status, details: [{ "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure", errors: [{ errorCode, message: status }], requestId: "rid" }, ...extra] } },
});

function google(fetch: FetchLike) {
  return new GoogleAdsClient({ apiVersion: "v26", developerToken: "dev", getAccessToken: async () => "token", fetch, sleep, maxRetries: 3 });
}

describe("Google Ads client", () => {
  it("retries reads on transient server errors", async () => {
    const { fetch, calls } = scripted([gFailure(503, "UNAVAILABLE", { internalError: "TRANSIENT_ERROR" }), { status: 200, body: { results: [{ campaign: { id: "1" } }] } }]);
    const rows = await google(fetch).search("1234567890", "SELECT campaign.id FROM campaign");
    expect(rows).toHaveLength(1);
    expect(calls).toHaveLength(2);
  });

  it("waits for the server-provided delay when rate limited", async () => {
    sleeps.length = 0;
    const { fetch } = scripted([
      gFailure(429, "RESOURCE_EXHAUSTED", { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }, [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "7s" }]),
      { status: 200, body: { results: [] } },
    ]);
    await google(fetch).search("1234567890", "SELECT campaign.id FROM campaign");
    expect(sleeps).toEqual([7000]);
  });

  it("does not retry an exhausted daily quota", async () => {
    const { fetch, calls } = scripted([gFailure(429, "RESOURCE_EXHAUSTED", { quotaError: "RESOURCE_EXHAUSTED" })]);
    await expect(google(fetch).search("1234567890", "SELECT campaign.id FROM campaign")).rejects.toMatchObject({ kind: "quota" });
    expect(calls).toHaveLength(1);
  });

  it("surfaces expired/revoked credentials as auth errors without retrying", async () => {
    const { fetch, calls } = scripted([gFailure(401, "UNAUTHENTICATED", { authenticationError: "OAUTH_TOKEN_REVOKED" })]);
    await expect(google(fetch).search("1234567890", "SELECT campaign.id FROM campaign")).rejects.toMatchObject({ kind: "auth" });
    expect(calls).toHaveLength(1);
  });

  it("surfaces missing permissions", async () => {
    const { fetch } = scripted([gFailure(403, "PERMISSION_DENIED", { authorizationError: "USER_PERMISSION_DENIED" })]);
    await expect(google(fetch).search("1234567890", "SELECT campaign.id FROM campaign")).rejects.toMatchObject({ kind: "permission" });
  });

  it("never repeats a create after a timeout (duplicate protection) and says the outcome is unknown", async () => {
    const { fetch, calls } = scripted([timeout(), { status: 200, body: { results: [{ resourceName: "customers/1/campaigns/2" }] } }]);
    const err = await google(fetch)
      .mutate("1234567890", "campaigns", [{ create: { name: "New" } }])
      .catch((e: unknown) => e);
    expect(err).toBeInstanceOf(ProviderError);
    expect((err as ProviderError).message).toMatch(/may or may not have been applied/);
    expect(calls).toHaveLength(1);
  });

  it("never repeats an atomic multi-resource create after a server error", async () => {
    const { fetch, calls } = scripted([gFailure(500, "INTERNAL", { internalError: "INTERNAL_ERROR" }), { status: 200, body: {} }]);
    await expect(google(fetch).mutateAll("1234567890", [{ campaignBudgetOperation: { create: { amountMicros: "1000000" } } }])).rejects.toBeInstanceOf(ProviderError);
    expect(calls).toHaveLength(1);
  });

  it("retries updates (absolute values) after a timeout", async () => {
    const { fetch, calls } = scripted([timeout(), { status: 200, body: { results: [{ resourceName: "customers/1/campaignBudgets/3" }] } }]);
    await google(fetch).mutate("1234567890", "campaignBudgets", [{ update: { resourceName: "customers/1/campaignBudgets/3", amountMicros: "2000000" }, updateMask: "amount_micros" }]);
    expect(calls).toHaveLength(2);
  });

  it("retries a rate-limited create (the request was rejected, not applied)", async () => {
    const { fetch, calls } = scripted([
      gFailure(429, "RESOURCE_EXHAUSTED", { quotaError: "RESOURCE_TEMPORARILY_EXHAUSTED" }, [{ "@type": "type.googleapis.com/google.rpc.RetryInfo", retryDelay: "1s" }]),
      { status: 200, body: { results: [{ resourceName: "customers/1/campaigns/2" }] } },
    ]);
    await google(fetch).mutate("1234567890", "campaigns", [{ create: { name: "New" } }]);
    expect(calls).toHaveLength(2);
  });

  it("reports partial failures per operation", async () => {
    const { fetch } = scripted([
      {
        status: 200,
        body: {
          results: [{ resourceName: "customers/1/adGroupCriteria/5~1" }, {}],
          partialFailureError: {
            code: 3,
            message: "partial",
            status: "INVALID_ARGUMENT",
            details: [
              {
                "@type": "type.googleapis.com/google.ads.googleads.v26.errors.GoogleAdsFailure",
                errors: [{ errorCode: { policyViolationError: "POLICY_ERROR" }, message: "Policy", location: { fieldPathElements: [{ fieldName: "operations", index: 1 }] } }],
              },
            ],
          },
        },
      },
    ]);
    const res = await google(fetch).mutate("1234567890", "adGroupCriteria", [{ create: { text: "a" } }, { create: { text: "b" } }], { partialFailure: true });
    expect(partialFailureIndexes(res)).toEqual([{ index: 1, message: "Policy", code: "POLICY_ERROR" }]);
  });

  it("sends the developer token and login-customer-id headers", async () => {
    let seen: Headers | null = null;
    const fetch: FetchLike = async (_u, init) => {
      seen = new Headers(init?.headers);
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };
    await google(fetch).withLoginCustomerId("999-000-1111").search("1234567890", "SELECT campaign.id FROM campaign");
    expect(seen!.get("developer-token")).toBe("dev");
    expect(seen!.get("login-customer-id")).toBe("9990001111");
  });

  it("omits the developer-token header when no token is configured (tokens were sunset by Google)", async () => {
    let seen: Headers | null = null;
    const fetch: FetchLike = async (_u, init) => {
      seen = new Headers(init?.headers);
      return new Response(JSON.stringify({ results: [] }), { status: 200 });
    };
    const client = new GoogleAdsClient({ apiVersion: "v26", developerToken: null, getAccessToken: async () => "token", fetch, sleep, maxRetries: 3 });
    await client.search("1234567890", "SELECT campaign.id FROM campaign");
    expect(seen!.has("developer-token")).toBe(false);
    expect(seen!.get("authorization")).toBe("Bearer token");
  });
});

function meta(fetch: FetchLike) {
  return new MetaGraphClient({ accessToken: "EAABtesttokentesttokentesttoken", apiVersion: "v27.0", fetch, sleep, maxRetries: 3 });
}
const metaError = (status: number, code: number, extra: Record<string, unknown> = {}) => ({ status, body: { error: { message: "err", type: "OAuthException", code, fbtrace_id: "trace", ...extra } } });

describe("Meta Graph client", () => {
  it("retries reads after a timeout", async () => {
    const { fetch, calls } = scripted([timeout(), { status: 200, body: { id: "1", name: "x" } }]);
    await expect(meta(fetch).get("act_1")).resolves.toMatchObject({ id: "1" });
    expect(calls).toHaveLength(2);
  });

  it("never repeats a create after a server error or timeout", async () => {
    for (const first of [metaError(500, 2, { is_transient: true }), timeout()]) {
      const { fetch, calls } = scripted([first, { status: 200, body: { id: "123" } }]);
      const err = await meta(fetch)
        .post("act_1/campaigns", { name: "New", status: "PAUSED" })
        .catch((e: unknown) => e);
      expect((err as ProviderError).message).toMatch(/may or may not have been applied/);
      expect(calls).toHaveLength(1);
    }
  });

  it("retries an update of an existing object (absolute values)", async () => {
    const { fetch, calls } = scripted([metaError(500, 2, { is_transient: true }), { status: 200, body: { success: true } }]);
    await meta(fetch).post("120000000000001", { daily_budget: 150000 });
    expect(calls).toHaveLength(2);
  });

  it("flags expired tokens as auth errors and keeps tokens out of messages and logs", async () => {
    const logged: string[] = [];
    const { fetch } = scripted([metaError(400, 190, { error_subcode: 463 })]);
    const client = new MetaGraphClient({ accessToken: "EAABsecretsecretsecretsecret99", apiVersion: "v27.0", fetch, sleep, requestLogger: { log: (e) => void logged.push(JSON.stringify(e)) } });
    await expect(client.get("me")).rejects.toMatchObject({ kind: "auth" });
    expect(logged.join(" ")).not.toContain("EAABsecretsecret");
  });

  it("does not retry missing permissions", async () => {
    const { fetch, calls } = scripted([metaError(403, 200)]);
    await expect(meta(fetch).get("act_1/campaigns")).rejects.toMatchObject({ kind: "permission" });
    expect(calls).toHaveLength(1);
  });
});

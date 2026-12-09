import { describe, expect, it } from "vitest";
import { diagnosePermissions } from "./meta.auth";
import { classifyMetaError, parseMetaUsage } from "./meta.client";
import { breakdownKey, parseMetaInsightRow } from "./meta.insights";

describe("classifyMetaError", () => {
  it("maps Graph error codes to kinds", () => {
    expect(classifyMetaError({ error: { message: "expired", type: "OAuthException", code: 190, fbtrace_id: "t1" } }, 400).kind).toBe("auth");
    expect(classifyMetaError({ error: { message: "perm", type: "OAuthException", code: 200 } }, 403).kind).toBe("permission");
    expect(classifyMetaError({ error: { message: "slow down", type: "OAuthException", code: 80004 } }, 400).kind).toBe("rate_limit");
    expect(classifyMetaError({ error: { message: "temp", type: "x", code: 2, is_transient: true } }, 500).kind).toBe("transient");
    expect(classifyMetaError({ error: { message: "missing", type: "x", code: 100, error_subcode: 33 } }, 400).kind).toBe("not_found");
    expect(classifyMetaError({ error: { message: "bad param", type: "x", code: 100 } }, 400).kind).toBe("validation");
  });

  it("uses the business-use-case regain time for rate limits", () => {
    const usage = parseMetaUsage(
      new Headers({ "x-business-use-case-usage": JSON.stringify({ "123": [{ call_count: 100, total_cputime: 10, total_time: 20, type: "ads_management", estimated_time_to_regain_access: 5 }] }) }),
    );
    const e = classifyMetaError({ error: { message: "limit", type: "x", code: 80004 } }, 400, usage);
    expect(e.retryAfterMs).toBe(5 * 60_000);
    expect(e.retryable).toBe(true);
  });

  it("keeps the trace id and the user-facing message, and scrubs tokens", () => {
    const e = classifyMetaError({ error: { message: "bad access_token=EAABsecretsecretsecretsecret1234", type: "x", code: 100, error_user_msg: "Budget too low", fbtrace_id: "trace" } }, 400);
    expect(e.requestId).toBe("trace");
    expect(e.userMessage).toBe("Budget too low");
    expect(e.message).not.toContain("EAABsecret");
  });
});

describe("parseMetaUsage", () => {
  it("reads app, account and BUC usage headers", () => {
    const u = parseMetaUsage(
      new Headers({
        "x-app-usage": JSON.stringify({ call_count: 12, total_cputime: 30, total_time: 5 }),
        "x-ad-account-usage": JSON.stringify({ acc_id_util_pct: 7 }),
      }),
    );
    expect(u?.appUsagePct).toBe(30);
    expect(u?.accountUsagePct).toBe(7);
    expect(parseMetaUsage(new Headers())).toBeUndefined();
  });
});

describe("parseMetaInsightRow", () => {
  it("picks one purchase action type (no double counting of omni + pixel purchases)", () => {
    const row = parseMetaInsightRow({
      date_start: "2026-01-01",
      date_stop: "2026-01-01",
      spend: "100.5",
      impressions: "1000",
      clicks: "20",
      actions: [
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "3" },
        { action_type: "omni_purchase", value: "3" },
        { action_type: "landing_page_view", value: "15" },
      ],
      action_values: [
        { action_type: "offsite_conversion.fb_pixel_purchase", value: "300" },
        { action_type: "omni_purchase", value: "300" },
      ],
      age: "25-34",
    } as never);
    expect(row.purchases).toBe(3);
    expect(row.purchaseValue).toBe(300);
    expect(row.purchaseActionType).toBe("omni_purchase");
    expect(row.spend).toBe(100.5);
    expect(row.landingPageViews).toBe(15);
    expect(row.breakdowns).toEqual({ age: "25-34" });
    expect(row.reach).toBeNull();
  });

  it("builds stable breakdown keys", () => {
    expect(breakdownKey({ gender: "female", age: "18-24" })).toBe(breakdownKey({ age: "18-24", gender: "female" }));
  });
});

describe("diagnosePermissions", () => {
  it("reports missing required permissions", () => {
    const d = diagnosePermissions([
      { permission: "ads_read", status: "granted" },
      { permission: "ads_management", status: "declined" },
    ]);
    expect(d.missingRequired).toEqual(["ads_management", "business_management"]);
    expect(d.declined).toEqual(["ads_management"]);
  });
});

import { describe, expect, it } from "vitest";
import { withDerived } from "@adcontrol/shared";
import { compare, metricValue, type Candidate } from "./engine";

describe("rule comparisons", () => {
  it("applies operators", () => {
    expect(compare(5, "gt", 4)).toBe(true);
    expect(compare(4, "gt", 4)).toBe(false);
    expect(compare(4, "gte", 4)).toBe(true);
    expect(compare(3, "lt", 4)).toBe(true);
    expect(compare(4, "lte", 4)).toBe(true);
    expect(compare(0.1 + 0.2, "eq", 0.3)).toBe(true);
    expect(compare(1, "neq", 2)).toBe(true);
    expect(compare(1, "bogus", 2)).toBe(false);
  });

  it("never matches a metric that is not computable", () => {
    expect(compare(null, "lt", 1)).toBe(false);
    expect(compare(null, "gt", -1)).toBe(false);
    expect(compare(Number.NaN, "neq", 0)).toBe(false);
  });
});

describe("metricValue", () => {
  const candidate = (spend: number, conversions: number): Candidate =>
    ({
      id: "1",
      platform: "meta",
      level: "campaign",
      adAccountId: "a",
      accountName: "A",
      externalId: "x",
      insightsEntityId: "x",
      name: "C",
      configuredStatus: "ACTIVE",
      deliveryStatus: "ACTIVE",
      deliveryTone: "success",
      approvalDisapproved: false,
      currency: "INR",
      budget: null,
      metrics: withDerived({ spend, impressions: 10_000, clicks: 200, conversions, conversionValue: conversions * 1000 }),
    }) as Candidate;

  it("returns percentages for ratio metrics and null CPA without conversions", () => {
    const c = candidate(1000, 0);
    expect(metricValue(c, "ctr", undefined, (v) => v)).toBeCloseTo(2);
    expect(metricValue(c, "cpa", undefined, (v) => v)).toBeNull();
  });

  it("computes period-over-period change", () => {
    const prev = withDerived({ spend: 1000, impressions: 10_000, clicks: 100, conversions: 10, conversionValue: 10_000 });
    expect(metricValue(candidate(1000, 5), "cpa_change_pct", prev, (v) => v)).toBeCloseTo(100);
  });
});

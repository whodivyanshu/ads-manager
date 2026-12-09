import { describe, expect, it } from "vitest";
import { aggregateImpressionShare, deriveMetrics, detectAnomalies, linearSlope, percentChange, safeDivide, sumMetrics } from "./metrics";

describe("safeDivide", () => {
  it("never produces Infinity or NaN", () => {
    expect(safeDivide(10, 0)).toBeNull();
    expect(safeDivide(0, 0)).toBeNull();
    expect(safeDivide(null, 5)).toBeNull();
    expect(safeDivide(5, undefined)).toBeNull();
    expect(safeDivide(Number.NaN, 5)).toBeNull();
    expect(safeDivide(10, 4)).toBe(2.5);
  });
});

describe("deriveMetrics", () => {
  it("computes ratios from base metrics", () => {
    const d = deriveMetrics({ spend: 1000, impressions: 50_000, clicks: 500, conversions: 10, conversionValue: 4000 });
    expect(d.ctr).toBeCloseTo(0.01);
    expect(d.cpc).toBe(2);
    expect(d.cpm).toBe(20);
    expect(d.cpa).toBe(100);
    expect(d.roas).toBe(4);
    expect(d.conversionRate).toBeCloseTo(0.02);
    expect(d.aov).toBe(400);
  });

  it("returns null (not 0) when a ratio is not computable", () => {
    const d = deriveMetrics({ spend: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 });
    expect(d).toEqual({ ctr: null, cpc: null, cpm: null, cpa: null, roas: null, conversionRate: null, aov: null });
  });

  it("derives totals from summed base metrics instead of averaging ratios", () => {
    const total = sumMetrics([
      { spend: 100, impressions: 1000, clicks: 10, conversions: 1, conversionValue: 500 },
      { spend: 900, impressions: 1000, clicks: 90, conversions: 9, conversionValue: 900 },
    ]);
    expect(deriveMetrics(total).roas).toBeCloseTo(1400 / 1000);
  });
});

describe("percentChange", () => {
  it("handles zero and missing baselines", () => {
    expect(percentChange(150, 100)).toBe(0.5);
    expect(percentChange(50, 100)).toBe(-0.5);
    expect(percentChange(10, 0)).toBeNull();
    expect(percentChange(null, 5)).toBeNull();
  });
});

describe("aggregateImpressionShare", () => {
  it("weights by eligible impressions rather than averaging shares", () => {
    // day 1: 100 impressions at 50% share (200 eligible); day 2: 900 at 90% (1000 eligible)
    const share = aggregateImpressionShare([
      { impressions: 100, share: 0.5 },
      { impressions: 900, share: 0.9 },
    ]);
    expect(share).toBeCloseTo(1000 / 1200);
  });

  it("skips rows without a share", () => {
    expect(aggregateImpressionShare([{ impressions: 100, share: null }])).toBeNull();
  });
});

describe("series helpers", () => {
  it("flags outliers", () => {
    const anomalies = detectAnomalies([10, 11, 9, 10, 10, 11, 9, 60], 2.5);
    expect(anomalies.map((a) => a.index)).toEqual([7]);
    expect(detectAnomalies([1, 2, 3])).toEqual([]);
  });

  it("computes a least-squares slope", () => {
    expect(linearSlope([1, 2, 3, 4])).toBeCloseTo(1);
    expect(linearSlope([5])).toBeNull();
  });
});

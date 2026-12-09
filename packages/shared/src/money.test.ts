import { describe, expect, it } from "vitest";
import { formatMoney, formatPercent, metaCurrencyOffset, metaMinorToUnits, microsToUnits, unitsToMetaMinor, unitsToMicros } from "./money";

describe("Google micros", () => {
  it("converts micros to units", () => {
    expect(microsToUnits("1500000")).toBe(1.5);
    expect(microsToUnits(250_000_000n)).toBe(250);
    expect(microsToUnits(0)).toBe(0);
  });

  it("treats missing or invalid micros as unknown, not zero", () => {
    expect(microsToUnits(null)).toBeNull();
    expect(microsToUnits(undefined)).toBeNull();
    expect(microsToUnits("")).toBeNull();
    expect(microsToUnits("abc")).toBeNull();
  });

  it("rounds units to the 10,000-micro budget granularity Google requires", () => {
    expect(unitsToMicros(1500)).toBe(1_500_000_000);
    expect(unitsToMicros(12.345)).toBe(12_350_000);
    expect(unitsToMicros(0.004)).toBe(0);
    expect(() => unitsToMicros(Number.NaN)).toThrow();
    expect(() => unitsToMicros(Number.POSITIVE_INFINITY)).toThrow();
  });
});

describe("Meta minor units", () => {
  it("uses offset 100 for most currencies and 1 for zero-decimal currencies", () => {
    expect(metaCurrencyOffset("INR")).toBe(100);
    expect(metaCurrencyOffset("usd")).toBe(100);
    expect(metaCurrencyOffset("JPY")).toBe(1);
    expect(metaCurrencyOffset("KRW")).toBe(1);
  });

  it("round-trips budgets", () => {
    expect(unitsToMetaMinor(1500, "INR")).toBe(150000);
    expect(metaMinorToUnits("150000", "INR")).toBe(1500);
    expect(unitsToMetaMinor(5000, "JPY")).toBe(5000);
    expect(metaMinorToUnits(5000, "JPY")).toBe(5000);
    expect(unitsToMetaMinor(10.005, "USD")).toBe(1001);
  });

  it("returns null for missing values and rejects invalid amounts", () => {
    expect(metaMinorToUnits(null, "INR")).toBeNull();
    expect(metaMinorToUnits("", "INR")).toBeNull();
    expect(() => unitsToMetaMinor(Number.NaN, "INR")).toThrow();
  });
});

describe("formatting", () => {
  it("renders unknown values as an em dash, never as 0", () => {
    expect(formatMoney(null, "INR")).toBe("—");
    expect(formatMoney(Number.NaN, "INR")).toBe("—");
    expect(formatPercent(undefined)).toBe("—");
  });

  it("formats money in the given currency", () => {
    expect(formatMoney(1234.5, "USD")).toContain("1,235");
    expect(formatMoney(12.5, "INR")).toContain("12.50");
    expect(formatPercent(0.1234)).toBe("12.34%");
  });
});

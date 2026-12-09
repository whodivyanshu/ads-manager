import { describe, expect, it } from "vitest";
import { convertAmounts, InMemoryRateLookup, type ExchangeRate } from "./currency";

const rate = (base: string, quote: string, value: number, rateDate: string): ExchangeRate => ({ base, quote, rate: value, rateDate, source: "test" });

describe("InMemoryRateLookup", () => {
  const lookup = new InMemoryRateLookup([
    rate("USD", "INR", 83, "2026-01-01"),
    rate("USD", "INR", 84, "2026-02-01"),
    rate("EUR", "USD", 1.1, "2026-01-15"),
  ]);

  it("returns identity for the same currency", () => {
    expect(lookup.find("INR", "INR", "2026-03-01")?.rate).toBe(1);
  });

  it("uses the latest rate on or before the date", () => {
    expect(lookup.find("USD", "INR", "2026-01-20")?.rate).toBe(83);
    expect(lookup.find("USD", "INR", "2026-02-01")?.rate).toBe(84);
    expect(lookup.find("USD", "INR", "2026-06-30")?.rateDate).toBe("2026-02-01");
  });

  it("inverts a stored pair when needed", () => {
    const r = lookup.find("INR", "USD", "2026-02-10");
    expect(r?.rate).toBeCloseTo(1 / 84, 10);
    expect(r?.source).toContain("inverted");
  });

  it("triangulates through USD and reports the older rate date", () => {
    const r = lookup.find("EUR", "INR", "2026-02-10");
    expect(r?.rate).toBeCloseTo(1.1 * 84, 10);
    expect(r?.rateDate).toBe("2026-01-15");
    expect(r?.source).toContain("triangulated");
  });

  it("returns null when no path exists", () => {
    expect(lookup.find("GBP", "AED", "2026-02-10")).toBeNull();
  });
});

describe("convertAmounts", () => {
  const lookup = new InMemoryRateLookup([rate("USD", "INR", 80, "2026-01-01")]);

  it("converts each amount before summing and lists the rates used", () => {
    const r = convertAmounts(
      [
        { currency: "INR", amount: 1000, date: "2026-01-05" },
        { currency: "USD", amount: 10, date: "2026-01-05" },
      ],
      "INR",
      lookup,
    );
    expect(r.amount).toBe(1800);
    expect(r.missing).toEqual([]);
    expect(r.ratesUsed).toHaveLength(1);
    expect(r.ratesUsed[0]).toMatchObject({ base: "USD", quote: "INR", rate: 80, rateDate: "2026-01-01" });
  });

  it("never returns a total that silently mixes unconverted currencies", () => {
    const r = convertAmounts(
      [
        { currency: "INR", amount: 1000, date: "2026-01-05" },
        { currency: "GBP", amount: 10, date: "2026-01-05" },
      ],
      "INR",
      lookup,
    );
    expect(r.amount).toBeNull();
    expect(r.missing).toEqual(["GBP"]);
  });

  it("ignores zero amounts even without a rate", () => {
    const r = convertAmounts([{ currency: "GBP", amount: 0, date: "2026-01-05" }], "INR", lookup);
    expect(r.amount).toBe(0);
  });
});

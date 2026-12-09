import { describe, expect, it } from "vitest";
import { addDays, daysBetween, eachDay, isIsoDate, previousPeriod, resolveDateRange, todayInTimezone } from "./dates";

describe("dates", () => {
  it("validates ISO dates strictly", () => {
    expect(isIsoDate("2026-02-28")).toBe(true);
    expect(isIsoDate("2026-02-30")).toBe(false);
    expect(isIsoDate("2026-2-3")).toBe(false);
    expect(isIsoDate("2026-02-28T00:00:00Z")).toBe(false);
  });

  it("computes 'today' in the account timezone, not the server timezone", () => {
    const now = new Date("2026-03-10T20:00:00Z");
    expect(todayInTimezone("UTC", now)).toBe("2026-03-10");
    expect(todayInTimezone("Asia/Kolkata", now)).toBe("2026-03-11");
    expect(todayInTimezone("America/New_York", new Date("2026-03-10T03:00:00Z"))).toBe("2026-03-09");
  });

  it("does date arithmetic across month and leap boundaries", () => {
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
    expect(addDays("2026-03-01", -1)).toBe("2026-02-28");
    expect(daysBetween("2026-01-01", "2026-12-31")).toBe(364);
    expect(eachDay({ from: "2026-01-30", to: "2026-02-02" })).toEqual(["2026-01-30", "2026-01-31", "2026-02-01", "2026-02-02"]);
  });

  it("resolves presets (excluding today for last_N_days)", () => {
    const now = new Date("2026-03-15T12:00:00Z");
    expect(resolveDateRange("last_7d", "UTC", undefined, now)).toEqual({ from: "2026-03-08", to: "2026-03-14" });
    expect(resolveDateRange("this_month", "UTC", undefined, now)).toEqual({ from: "2026-03-01", to: "2026-03-15" });
    expect(resolveDateRange("last_month", "UTC", undefined, now)).toEqual({ from: "2026-02-01", to: "2026-02-28" });
    expect(resolveDateRange("yesterday", "UTC", undefined, now)).toEqual({ from: "2026-03-14", to: "2026-03-14" });
  });

  it("validates custom ranges", () => {
    expect(resolveDateRange("custom", "UTC", { from: "2026-01-01", to: "2026-01-31" })).toEqual({ from: "2026-01-01", to: "2026-01-31" });
    expect(() => resolveDateRange("custom", "UTC", { from: "2026-02-01", to: "2026-01-01" })).toThrow();
    expect(() => resolveDateRange("custom", "UTC", { from: "bad" })).toThrow();
  });

  it("builds the comparison period of equal length", () => {
    expect(previousPeriod({ from: "2026-03-08", to: "2026-03-14" })).toEqual({ from: "2026-03-01", to: "2026-03-07" });
  });
});

import { describe, expect, it } from "vitest";
import { toCsv } from "./reports.service";

describe("toCsv", () => {
  it("escapes quotes, commas and newlines (RFC 4180)", () => {
    const csv = toCsv(["campaign", "spend"], [{ campaign: 'Sale, "Big"\nDay', spend: 10.123456 }]);
    expect(csv).toBe('campaign,spend\r\n"Sale, ""Big""\nDay",10.1235\r\n');
  });

  it("neutralises spreadsheet formulas in text cells but keeps negative numbers", () => {
    const csv = toCsv(["campaign", "delta"], [{ campaign: '=HYPERLINK("http://evil")', delta: -5 }, { campaign: "@SUM(A1)", delta: 1 }]);
    expect(csv).toContain(`"'=HYPERLINK(""http://evil"")"`);
    expect(csv).toContain("'@SUM(A1)");
    expect(csv).toContain(",-5\r\n");
  });

  it("exports ratios as percentages with a clear header and adds a preface", () => {
    const csv = toCsv(["ctr"], [{ ctr: 0.0123 }], { title: "Weekly", currency: "INR", range: { from: "2026-01-01", to: "2026-01-07" } });
    expect(csv).toBe("# Weekly\r\n# Range: 2026-01-01 to 2026-01-07\r\n# Money columns in INR\r\nctr_pct\r\n1.23\r\n");
  });
});

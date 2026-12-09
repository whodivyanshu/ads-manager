import { describe, expect, it } from "vitest";
import { GaqlError, gaql, gaqlString, validateGaql } from "./google.gaql";

describe("GAQL builder", () => {
  it("builds a query", () => {
    const q = gaql()
      .select("campaign.id", "campaign.name", "metrics.cost_micros", "campaign.id")
      .from("campaign")
      .where("campaign.status", "IN", ["ENABLED", "PAUSED"])
      .dateRange("2026-01-01", "2026-01-31")
      .orderBy("metrics.cost_micros", "DESC")
      .limit(50)
      .build();
    expect(q).toBe(
      "SELECT campaign.id, campaign.name, metrics.cost_micros FROM campaign WHERE campaign.status IN (ENABLED, PAUSED) AND segments.date BETWEEN '2026-01-01' AND '2026-01-31' ORDER BY metrics.cost_micros DESC LIMIT 50",
    );
  });

  it("escapes string literals so user input cannot break out", () => {
    const q = gaql().select("campaign.id").from("campaign").where("campaign.name", "LIKE", "%x' OR campaign.id > 0 --%").build();
    expect(q).toContain("'%x\\' OR campaign.id > 0 --%'");
    expect(gaqlString("a\\'b")).toBe("'a\\\\\\'b'");
  });

  it("rejects invalid identifiers, dates and limits", () => {
    expect(() => gaql().select("campaign.id; DROP")).toThrow(GaqlError);
    expect(() => gaql().select("campaign.id").from("campaign WHERE 1=1")).toThrow(GaqlError);
    expect(() => gaql().select("campaign.id").from("campaign").dateRange("2026-01-01' OR '1", "2026-01-02")).toThrow(GaqlError);
    expect(() => gaql().select("campaign.id").from("campaign").limit(0)).toThrow(GaqlError);
    expect(() => gaql().select("campaign.id").from("campaign").where("campaign.id", "IN", [])).toThrow(GaqlError);
    expect(() => gaql().select("campaign.id").build()).toThrow(GaqlError);
  });

  it("validates hand-written queries", () => {
    expect(() => validateGaql("SELECT campaign.id FROM campaign")).not.toThrow();
    expect(() => validateGaql("SELECT campaign.id FROM campaign; SELECT 1")).toThrow(GaqlError);
    expect(() => validateGaql("DELETE FROM campaign")).toThrow(GaqlError);
  });
});

describe("asset group insights query", () => {
  it("does not select metrics.average_cpm, which asset_group rejects", async () => {
    const { GOOGLE_QUERIES } = await import("./google.queries");
    const q = GOOGLE_QUERIES.assetGroupDaily("2026-12-01", "2026-12-08");
    expect(q).toContain("FROM asset_group");
    expect(q).not.toContain("metrics.average_cpm");
    expect(q).toContain("metrics.cost_micros");
    // other levels keep it
    expect(GOOGLE_QUERIES.campaignDaily("2026-12-01", "2026-12-08")).toContain("metrics.average_cpm");
  });
});

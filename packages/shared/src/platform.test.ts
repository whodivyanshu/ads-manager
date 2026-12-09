import { describe, expect, it } from "vitest";
import { humanizeEnum } from "./platform";

describe("humanizeEnum", () => {
  it("title-cases provider enums and keeps ad-metric abbreviations upper-case", () => {
    expect(humanizeEnum("TARGET_CPA")).toBe("Target CPA");
    expect(humanizeEnum("MANUAL_CPC")).toBe("Manual CPC");
    expect(humanizeEnum("MAXIMIZE_CONVERSION_VALUE")).toBe("Maximize Conversion Value");
    expect(humanizeEnum("LOWEST_COST_WITHOUT_CAP")).toBe("Lowest Cost Without Cap");
    expect(humanizeEnum(null)).toBe("—");
  });
});

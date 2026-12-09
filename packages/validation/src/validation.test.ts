import { describe, expect, it } from "vitest";
import { passwordSchema, loginSchema } from "./auth";
import { automationRuleSchema } from "./automation";
import { bulkBudgetSchema, changeBudgetSchema } from "./common";
import { googleCampaignCreateSchema, googleKeywordsCreateSchema } from "./google";
import { metaCampaignCreateSchema } from "./meta";
import { reportConfigSchema } from "./reports";
import { settingsUpdateSchema } from "./settings";

const uuid = "4b9f1c1e-8f7a-4c1e-9d55-2f0a6b2c9e11";

describe("entity creation defaults", () => {
  it("creates Meta campaigns PAUSED by default", () => {
    const v = metaCampaignCreateSchema.parse({ adAccountId: uuid, name: "Test", objective: "OUTCOME_SALES" });
    expect(v.status).toBe("PAUSED");
  });

  it("creates Google campaigns and keywords PAUSED by default", () => {
    const c = googleCampaignCreateSchema.parse({ adAccountId: uuid, name: "Search", dailyBudget: 500, channelType: "SEARCH", bidding: { strategy: "MAXIMIZE_CLICKS" } });
    expect(c.status).toBe("PAUSED");
    const k = googleKeywordsCreateSchema.parse({ adGroupId: uuid, keywords: [{ text: "leather jacket", matchType: "PHRASE" }] });
    expect(k.status).toBe("PAUSED");
  });

  it("validates Meta budget mode rules", () => {
    expect(metaCampaignCreateSchema.safeParse({ adAccountId: uuid, name: "X", objective: "OUTCOME_SALES", budgetMode: "campaign" }).success).toBe(false);
    expect(metaCampaignCreateSchema.safeParse({ adAccountId: uuid, name: "X", objective: "OUTCOME_SALES", dailyBudget: 100 }).success).toBe(false);
  });

  it("validates Google bidding per campaign type", () => {
    const pmax = { adAccountId: uuid, name: "P", dailyBudget: 500, channelType: "PERFORMANCE_MAX", bidding: { strategy: "MAXIMIZE_CLICKS" } };
    expect(googleCampaignCreateSchema.safeParse(pmax).success).toBe(false);
    expect(googleCampaignCreateSchema.safeParse({ adAccountId: uuid, name: "T", dailyBudget: 500, channelType: "SEARCH", bidding: { strategy: "TARGET_CPA" } }).success).toBe(false);
  });

  it("rejects keywords with characters Google does not allow", () => {
    expect(googleKeywordsCreateSchema.safeParse({ adGroupId: uuid, keywords: [{ text: "buy <now>", matchType: "EXACT" }] }).success).toBe(false);
  });
});

describe("budget safety inputs", () => {
  it("requires positive budgets and defaults confirm to false", () => {
    expect(changeBudgetSchema.safeParse({ amount: 0 }).success).toBe(false);
    expect(changeBudgetSchema.safeParse({ amount: -5 }).success).toBe(false);
    expect(changeBudgetSchema.parse({ amount: 100 })).toMatchObject({ budgetType: "daily", confirm: false });
  });

  it("limits bulk operations", () => {
    expect(bulkBudgetSchema.safeParse({ level: "campaign", ids: [], mode: "set", value: 10 }).success).toBe(false);
  });
});

describe("automation rules", () => {
  const rule = {
    name: "Scale winners",
    level: "campaign",
    conditions: [{ metric: "roas", operator: "gt", value: 3 }],
    action: { type: "increase_budget", percent: 10, maxBudget: 5000 },
  };

  it("defaults to suggest mode and disabled", () => {
    const v = automationRuleSchema.parse(rule);
    expect(v.mode).toBe("suggest");
    expect(v.enabled).toBe(false);
  });

  it("never allows an unbounded budget increase", () => {
    expect(automationRuleSchema.safeParse({ ...rule, action: { type: "increase_budget", percent: 10 } }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...rule, action: { type: "increase_budget", percent: 150, maxBudget: 5000 } }).success).toBe(false);
  });

  it("rejects platform/level mismatches", () => {
    expect(automationRuleSchema.safeParse({ ...rule, level: "ad_set", platform: "google", action: { type: "pause" } }).success).toBe(false);
    expect(automationRuleSchema.safeParse({ ...rule, level: "keyword", platform: "meta", action: { type: "pause" } }).success).toBe(false);
  });
});

describe("auth, settings and reports", () => {
  it("enforces a strong password policy", () => {
    expect(passwordSchema.safeParse("short1A").success).toBe(false);
    expect(passwordSchema.safeParse("alllowercase123").success).toBe(false);
    expect(passwordSchema.safeParse("Sandbox-Password-123").success).toBe(true);
  });

  it("normalises login emails", () => {
    expect(loginSchema.parse({ email: "Owner@Example.com", password: "x" }).email).toBe("owner@example.com");
  });

  it("validates settings", () => {
    expect(settingsUpdateSchema.safeParse({ reportingCurrency: "inr" }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ notificationWebhookUrl: "not a url" }).success).toBe(false);
    expect(settingsUpdateSchema.safeParse({ maxBudgetIncreasePercent: 0 }).success).toBe(false);
  });

  it("bounds report configurations", () => {
    expect(reportConfigSchema.safeParse({ dimensions: [], metrics: ["spend"] }).success).toBe(false);
    expect(reportConfigSchema.parse({ dimensions: ["date"], metrics: ["spend"] })).toMatchObject({ preset: "last_30d", limit: 500 });
  });
});

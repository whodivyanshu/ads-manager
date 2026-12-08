import { z } from "zod";

export const AI_PROVIDERS = ["anthropic", "openai", "gemini", "offline"] as const;
export type AiProviderId = (typeof AI_PROVIDERS)[number];

export const settingsUpdateSchema = z.object({
  reportingCurrency: z.string().regex(/^[A-Z]{3}$/).optional(),
  reportingTimezone: z.string().max(64).optional(),
  maxDailyAccountSpend: z.number().positive().nullable().optional(),
  maxCampaignDailyBudget: z.number().positive().nullable().optional(),
  maxBudgetIncreasePercent: z.number().min(1).max(1000).optional(),
  confirmChangesAbovePercent: z.number().min(0).max(1000).optional(),
  confirmBudgetAbove: z.number().positive().nullable().optional(),
  aiProvider: z.enum(AI_PROVIDERS).optional(),
  aiModel: z.string().max(100).nullable().optional(),
  notificationWebhookUrl: z.url().nullable().optional(),
  syncSchedules: z
    .object({
      structureMinutes: z.number().int().min(5).max(1440),
      creativesHours: z.number().int().min(1).max(168),
      insightsRecentHours: z.number().int().min(1).max(48),
      insightsYesterdayHours: z.number().int().min(1).max(24),
      reconciliationDays: z.number().int().min(7).max(90),
      accountStatusHours: z.number().int().min(1).max(168),
    })
    .partial()
    .optional(),
});
export type SettingsUpdateInput = z.infer<typeof settingsUpdateSchema>;

export const killSwitchSchema = z.object({ active: z.boolean(), reason: z.string().max(500).optional() });

export const exchangeRateSchema = z.object({
  baseCurrency: z.string().regex(/^[A-Z]{3}$/),
  quoteCurrency: z.string().regex(/^[A-Z]{3}$/),
  rate: z.number().positive(),
  rateDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
});

export const metaSystemTokenSchema = z.object({
  accessToken: z.string().min(20).max(1000),
  displayName: z.string().max(120).optional(),
});

export const aiChatSchema = z.object({
  conversationId: z.uuid().optional(),
  message: z.string().trim().min(1).max(8000),
  provider: z.enum(AI_PROVIDERS).optional(),
  model: z.string().max(100).optional(),
  context: z
    .object({
      preset: z.string().optional(),
      from: z.string().optional(),
      to: z.string().optional(),
      brandIds: z.array(z.string()).optional(),
      platforms: z.array(z.string()).optional(),
    })
    .optional(),
});
export type AiChatInput = z.infer<typeof aiChatSchema>;

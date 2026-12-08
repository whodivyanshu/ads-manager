import { appSettings } from "@adcontrol/database";
import { inArray } from "drizzle-orm";
import type { AppContext } from "../context";

export interface SyncSchedules {
  structureMinutes: number;
  creativesHours: number;
  insightsRecentHours: number;
  insightsYesterdayHours: number;
  reconciliationDays: number;
  accountStatusHours: number;
}

export interface AppSettingsShape {
  "reporting.currency": string;
  "reporting.timezone": string;
  "automation.killSwitch": boolean;
  "automation.killSwitchReason": string | null;
  "safety.maxDailyAccountSpend": number | null;
  "safety.maxCampaignDailyBudget": number | null;
  "safety.maxBudgetIncreasePercent": number;
  "safety.confirmChangesAbovePercent": number;
  "safety.confirmBudgetAbove": number | null;
  "ai.provider": "anthropic" | "openai" | "gemini" | "offline";
  "ai.model": string | null;
  "sync.schedules": SyncSchedules;
  "notifications.webhookUrl": string | null;
}

export const SETTINGS_DEFAULTS: AppSettingsShape = {
  "reporting.currency": "INR",
  "reporting.timezone": "Asia/Kolkata",
  "automation.killSwitch": false,
  "automation.killSwitchReason": null,
  "safety.maxDailyAccountSpend": null,
  "safety.maxCampaignDailyBudget": null,
  "safety.maxBudgetIncreasePercent": 50,
  "safety.confirmChangesAbovePercent": 20,
  "safety.confirmBudgetAbove": null,
  "ai.provider": "anthropic",
  "ai.model": null,
  "sync.schedules": {
    structureMinutes: 15,
    creativesHours: 6,
    insightsRecentHours: 6,
    insightsYesterdayHours: 3,
    reconciliationDays: 28,
    accountStatusHours: 24,
  },
  "notifications.webhookUrl": null,
};

export type SettingKey = keyof AppSettingsShape;

const CACHE_KEY = "adcontrol:settings:v1";

export async function getAllSettings(ctx: Pick<AppContext, "db" | "redis">): Promise<AppSettingsShape> {
  try {
    const cached = await ctx.redis.get(CACHE_KEY);
    if (cached) return { ...SETTINGS_DEFAULTS, ...(JSON.parse(cached) as Partial<AppSettingsShape>) };
  } catch {
    /* cache is best effort */
  }
  const rows = await ctx.db.select().from(appSettings);
  const stored: Record<string, unknown> = {};
  for (const r of rows) stored[r.key] = (r.value as { v?: unknown })?.v ?? r.value;
  try {
    await ctx.redis.set(CACHE_KEY, JSON.stringify(stored), "EX", 60);
  } catch {
    /* ignore */
  }
  return { ...SETTINGS_DEFAULTS, ...(stored as Partial<AppSettingsShape>) };
}

export async function getSetting<K extends SettingKey>(ctx: Pick<AppContext, "db" | "redis">, key: K): Promise<AppSettingsShape[K]> {
  const all = await getAllSettings(ctx);
  return all[key];
}

/** Values are wrapped as {v: value} so JSON null can be stored in a NOT NULL jsonb column. */
export async function setSettings(ctx: Pick<AppContext, "db" | "redis">, values: Partial<AppSettingsShape>, userId?: string | null) {
  const entries = Object.entries(values).filter(([, v]) => v !== undefined);
  if (entries.length === 0) return;
  await ctx.db.transaction(async (tx) => {
    for (const [key, value] of entries) {
      await tx
        .insert(appSettings)
        .values({ key, value: { v: value }, updatedBy: userId ?? null })
        .onConflictDoUpdate({ target: appSettings.key, set: { value: { v: value }, updatedBy: userId ?? null, updatedAt: new Date() } });
    }
  });
  await ctx.redis.del(CACHE_KEY).catch(() => 0);
}

export async function deleteSettings(ctx: Pick<AppContext, "db" | "redis">, keys: SettingKey[]) {
  await ctx.db.delete(appSettings).where(inArray(appSettings.key, keys));
  await ctx.redis.del(CACHE_KEY).catch(() => 0);
}

export async function isKillSwitchActive(ctx: Pick<AppContext, "db" | "redis">): Promise<boolean> {
  return Boolean(await getSetting(ctx, "automation.killSwitch"));
}

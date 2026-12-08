/**
 * Idempotent seed: creates the initial brands and default application settings.
 * It never creates advertising data or metrics — those only come from provider synchronisation.
 */
import { sql } from "drizzle-orm";
import { createDatabase } from "./client";
import { appSettings, brands } from "./schema";

const INITIAL_BRANDS = [
  { name: "Balloon Clothing", slug: "balloon-clothing", color: "#ec4899" },
  { name: "Wintage Leather", slug: "wintage-leather", color: "#b45309" },
  { name: "DayOnes", slug: "dayones", color: "#0ea5e9" },
];

export const DEFAULT_SETTINGS: Record<string, unknown> = {
  "reporting.currency": "INR",
  "reporting.timezone": "Asia/Kolkata",
  "automation.killSwitch": false,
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

export async function seed(url: string) {
  const { db, close } = createDatabase(url, { max: 1 });
  try {
    for (const b of INITIAL_BRANDS) {
      await db.insert(brands).values(b).onConflictDoNothing({ target: brands.slug });
    }
    for (const [key, value] of Object.entries(DEFAULT_SETTINGS)) {
      if (value === null) continue; // absent key = default (null)
      await db.insert(appSettings).values({ key, value }).onConflictDoNothing({ target: appSettings.key });
    }
    const [{ count }] = (await db.execute(sql`select count(*)::int as count from brands`)) as unknown as [{ count: number }];
    console.log(`✔ seed complete (${count} brands)`);
  } finally {
    await close();
  }
}

if (process.argv[1]?.endsWith("seed.ts")) {
  const url = process.env.DATABASE_URL;
  if (!url) {
    console.error("DATABASE_URL is not set");
    process.exit(1);
  }
  seed(url).catch((e) => {
    console.error(e);
    process.exit(1);
  });
}

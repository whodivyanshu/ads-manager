import { adAccounts, brandAdAccounts, brands, googleCampaigns, metaCampaigns } from "@adcontrol/database";
import { previousPeriod, resolveDateRange, type DateRange, type Platform } from "@adcontrol/shared";
import type { AnalyticsFilters } from "@adcontrol/validation";
import { and, eq, inArray, isNull } from "drizzle-orm";
import type { AppContext } from "../context";
import { getAllSettings } from "./settings.service";

export interface ScopeAccount {
  id: string;
  platform: Platform;
  name: string;
  externalId: string;
  currency: string;
  timezone: string;
  brandId: string | null;
  brandName: string | null;
  brandColor: string | null;
}

export interface ResolvedScope {
  range: DateRange;
  previous: DateRange | null;
  reportingCurrency: string;
  timezone: string;
  accounts: ScopeAccount[];
  accountIds: string[];
  campaignIds: string[];
  objective: string | null;
}

/** Turns UI/API/AI filters into concrete managed accounts + date ranges. Only managed, non-deleted accounts are reported on. */
export async function resolveScope(ctx: Pick<AppContext, "db" | "redis">, filters: Partial<AnalyticsFilters>): Promise<ResolvedScope> {
  const settings = await getAllSettings(ctx);
  const timezone = settings["reporting.timezone"];
  const range = resolveDateRange((filters.preset ?? "last_30d") as never, timezone, { from: filters.from, to: filters.to });
  const rows = await ctx.db
    .select({
      id: adAccounts.id,
      platform: adAccounts.platform,
      name: adAccounts.name,
      externalId: adAccounts.externalId,
      currency: adAccounts.currency,
      timezone: adAccounts.timezone,
      brandId: brandAdAccounts.brandId,
      brandName: brands.name,
      brandColor: brands.color,
    })
    .from(adAccounts)
    .leftJoin(brandAdAccounts, eq(brandAdAccounts.adAccountId, adAccounts.id))
    .leftJoin(brands, and(eq(brands.id, brandAdAccounts.brandId), isNull(brands.deletedAt)))
    .where(
      and(
        eq(adAccounts.isManaged, true),
        isNull(adAccounts.deletedAt),
        filters.platforms?.length ? inArray(adAccounts.platform, filters.platforms) : undefined,
        filters.accountIds?.length ? inArray(adAccounts.id, filters.accountIds) : undefined,
      ),
    );
  let accounts = rows as ScopeAccount[];
  if (filters.brandIds?.length) {
    const wantUnassigned = filters.brandIds.includes("unassigned");
    const ids = filters.brandIds.filter((b) => b !== "unassigned");
    accounts = accounts.filter((a) => (a.brandId ? ids.includes(a.brandId) : wantUnassigned));
  }
  // campaignIds may be internal UUIDs (UI) or provider ids (API/AI) – normalise to provider ids.
  const campaignIds = await toExternalCampaignIds(ctx, filters.campaignIds ?? []);
  return {
    range,
    previous: filters.compare === false ? null : previousPeriod(range),
    reportingCurrency: filters.reportingCurrency ?? settings["reporting.currency"],
    timezone,
    accounts,
    accountIds: accounts.map((a) => a.id),
    campaignIds,
    objective: filters.objective ?? null,
  };
}

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

async function toExternalCampaignIds(ctx: Pick<AppContext, "db">, ids: string[]): Promise<string[]> {
  if (!ids.length) return [];
  const uuids = ids.filter((i) => UUID_RE.test(i));
  const out = ids.filter((i) => !UUID_RE.test(i));
  if (uuids.length) {
    const m = await ctx.db.select({ e: metaCampaigns.externalId }).from(metaCampaigns).where(inArray(metaCampaigns.id, uuids));
    const g = await ctx.db.select({ e: googleCampaigns.externalId }).from(googleCampaigns).where(inArray(googleCampaigns.id, uuids));
    out.push(...m.map((r) => r.e), ...g.map((r) => r.e));
    // Unknown UUIDs must not widen the scope to "all campaigns".
    if (!m.length && !g.length) out.push("__none__");
  }
  return out;
}

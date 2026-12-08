import { adAccounts, advertisingConnections, brandAdAccounts, brands, googleManagerAccounts, metaBusinesses, syncJobs } from "@adcontrol/database";
import { notFound, type Platform } from "@adcontrol/shared";
import type { AccountUpdateInput } from "@adcontrol/validation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "./audit.service";
import { assignAccountToBrand } from "./brands.service";

export async function listAccounts(ctx: Pick<AppContext, "db">, opts: { platform?: Platform; managedOnly?: boolean } = {}) {
  return ctx.db
    .select({
      id: adAccounts.id,
      platform: adAccounts.platform,
      externalId: adAccounts.externalId,
      name: adAccounts.name,
      currency: adAccounts.currency,
      timezone: adAccounts.timezone,
      status: adAccounts.status,
      isManaged: adAccounts.isManaged,
      isTestAccount: adAccounts.isTestAccount,
      syncStatus: adAccounts.syncStatus,
      syncError: adAccounts.syncError,
      lastStructureSyncAt: adAccounts.lastStructureSyncAt,
      lastInsightsSyncAt: adAccounts.lastInsightsSyncAt,
      lastSyncedAt: adAccounts.lastSyncedAt,
      loginCustomerId: adAccounts.loginCustomerId,
      connectionId: adAccounts.connectionId,
      connectionStatus: advertisingConnections.status,
      connectionName: advertisingConnections.displayName,
      brandId: brandAdAccounts.brandId,
      brandName: brands.name,
      brandColor: brands.color,
      businessName: metaBusinesses.name,
      managerName: googleManagerAccounts.descriptiveName,
      managerCustomerId: googleManagerAccounts.customerId,
    })
    .from(adAccounts)
    .leftJoin(advertisingConnections, eq(advertisingConnections.id, adAccounts.connectionId))
    .leftJoin(brandAdAccounts, eq(brandAdAccounts.adAccountId, adAccounts.id))
    .leftJoin(brands, and(eq(brands.id, brandAdAccounts.brandId), isNull(brands.deletedAt)))
    .leftJoin(metaBusinesses, eq(metaBusinesses.id, adAccounts.metaBusinessId))
    .leftJoin(googleManagerAccounts, eq(googleManagerAccounts.id, adAccounts.googleManagerAccountId))
    .where(
      and(
        isNull(adAccounts.deletedAt),
        opts.platform ? eq(adAccounts.platform, opts.platform) : undefined,
        opts.managedOnly ? eq(adAccounts.isManaged, true) : undefined,
      ),
    )
    .orderBy(adAccounts.platform, adAccounts.name);
}

export async function updateAccount(ctx: AppContext, actor: Actor, id: string, input: AccountUpdateInput) {
  const [acc] = await ctx.db.select().from(adAccounts).where(and(eq(adAccounts.id, id), isNull(adAccounts.deletedAt))).limit(1);
  if (!acc) throw notFound("Ad account");
  if (input.brandId !== undefined) await assignAccountToBrand(ctx, actor, id, input.brandId);
  const patch: Partial<typeof adAccounts.$inferInsert> = {};
  if (input.isManaged !== undefined) patch.isManaged = input.isManaged;
  if (input.loginCustomerId !== undefined && acc.platform === "google") patch.loginCustomerId = input.loginCustomerId;
  if (Object.keys(patch).length) {
    await ctx.db.update(adAccounts).set(patch).where(eq(adAccounts.id, id));
    await recordAudit(ctx, actor, {
      platform: acc.platform,
      adAccountId: id,
      resourceType: "ad_account",
      resourceId: id,
      externalResourceId: acc.externalId,
      resourceName: acc.name,
      action: "update",
      result: "success",
      previousValues: { isManaged: acc.isManaged, loginCustomerId: acc.loginCustomerId },
      newValues: patch,
    });
  }
  return { ...acc, ...patch, becameManaged: !acc.isManaged && patch.isManaged === true };
}

export async function accountSyncHistory(ctx: Pick<AppContext, "db">, adAccountId: string, limit = 30) {
  return ctx.db.select().from(syncJobs).where(eq(syncJobs.adAccountId, adAccountId)).orderBy(desc(syncJobs.createdAt)).limit(limit);
}

export async function accountCounts(ctx: Pick<AppContext, "db">) {
  const [row] = await ctx.db
    .select({
      total: sql<number>`count(*)::int`,
      managed: sql<number>`count(*) filter (where ${adAccounts.isManaged})::int`,
      unassigned: sql<number>`count(*) filter (where ${adAccounts.isManaged} and ${brandAdAccounts.id} is null)::int`,
      failing: sql<number>`count(*) filter (where ${adAccounts.isManaged} and ${adAccounts.syncStatus} = 'failed')::int`,
    })
    .from(adAccounts)
    .leftJoin(brandAdAccounts, eq(brandAdAccounts.adAccountId, adAccounts.id))
    .where(isNull(adAccounts.deletedAt));
  return row!;
}

import { adAccounts, brandAdAccounts, brands } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound } from "@adcontrol/shared";
import type { BrandCreateInput, BrandUpdateInput } from "@adcontrol/validation";
import { and, asc, eq, isNull, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "./audit.service";

const slugify = (name: string) =>
  name
    .toLowerCase()
    .normalize("NFKD")
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 80) || "brand";

export async function listBrands(ctx: Pick<AppContext, "db">) {
  const rows = await ctx.db
    .select({
      id: brands.id,
      name: brands.name,
      slug: brands.slug,
      color: brands.color,
      websiteUrl: brands.websiteUrl,
      reportingCurrency: brands.reportingCurrency,
      timezone: brands.timezone,
      notes: brands.notes,
      createdAt: brands.createdAt,
      accountCount: sql<number>`count(${brandAdAccounts.id})::int`,
      metaAccounts: sql<number>`count(${brandAdAccounts.id}) filter (where ${adAccounts.platform} = 'meta')::int`,
      googleAccounts: sql<number>`count(${brandAdAccounts.id}) filter (where ${adAccounts.platform} = 'google')::int`,
    })
    .from(brands)
    .leftJoin(brandAdAccounts, eq(brandAdAccounts.brandId, brands.id))
    .leftJoin(adAccounts, and(eq(adAccounts.id, brandAdAccounts.adAccountId), isNull(adAccounts.deletedAt)))
    .where(isNull(brands.deletedAt))
    .groupBy(brands.id)
    .orderBy(asc(brands.name));
  return rows;
}

export async function getBrand(ctx: Pick<AppContext, "db">, id: string) {
  const [row] = await ctx.db.select().from(brands).where(and(eq(brands.id, id), isNull(brands.deletedAt))).limit(1);
  if (!row) throw notFound("Brand");
  const accounts = await ctx.db
    .select({ id: adAccounts.id, name: adAccounts.name, platform: adAccounts.platform, externalId: adAccounts.externalId, currency: adAccounts.currency, isManaged: adAccounts.isManaged, status: adAccounts.status })
    .from(brandAdAccounts)
    .innerJoin(adAccounts, eq(adAccounts.id, brandAdAccounts.adAccountId))
    .where(and(eq(brandAdAccounts.brandId, id), isNull(adAccounts.deletedAt)));
  return { ...row, accounts };
}

export async function createBrand(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, input: BrandCreateInput) {
  let slug = slugify(input.name);
  const existing = await ctx.db.select({ slug: brands.slug }).from(brands).where(sql`${brands.slug} like ${`${slug}%`}`);
  if (existing.some((e) => e.slug === slug)) slug = `${slug}-${existing.length + 1}`;
  const [row] = await ctx.db
    .insert(brands)
    .values({ name: input.name, slug, color: input.color, websiteUrl: input.websiteUrl ?? null, reportingCurrency: input.reportingCurrency ?? null, timezone: input.timezone ?? null, notes: input.notes ?? null })
    .returning();
  await recordAudit(ctx, actor, { resourceType: "brand", resourceId: row!.id, resourceName: row!.name, action: "create", result: "success", newValues: input });
  return row!;
}

export async function updateBrand(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, id: string, input: BrandUpdateInput) {
  const [prev] = await ctx.db.select().from(brands).where(and(eq(brands.id, id), isNull(brands.deletedAt))).limit(1);
  if (!prev) throw notFound("Brand");
  const [row] = await ctx.db.update(brands).set(input).where(eq(brands.id, id)).returning();
  await recordAudit(ctx, actor, {
    resourceType: "brand",
    resourceId: id,
    resourceName: row!.name,
    action: "update",
    result: "success",
    previousValues: Object.fromEntries(Object.keys(input).map((k) => [k, (prev as Record<string, unknown>)[k]])),
    newValues: input,
  });
  return row!;
}

export async function deleteBrand(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, id: string) {
  const [row] = await ctx.db.update(brands).set({ deletedAt: new Date() }).where(and(eq(brands.id, id), isNull(brands.deletedAt))).returning();
  if (!row) throw notFound("Brand");
  // Accounts become unassigned (never deleted).
  await ctx.db.delete(brandAdAccounts).where(eq(brandAdAccounts.brandId, id));
  await recordAudit(ctx, actor, { resourceType: "brand", resourceId: id, resourceName: row.name, action: "delete", result: "success" });
}

/** Assigns an ad account to a brand (or unassigns with brandId=null). An account belongs to at most one brand. */
export async function assignAccountToBrand(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, adAccountId: string, brandId: string | null) {
  const [acc] = await ctx.db.select().from(adAccounts).where(and(eq(adAccounts.id, adAccountId), isNull(adAccounts.deletedAt))).limit(1);
  if (!acc) throw notFound("Ad account");
  const [prev] = await ctx.db.select().from(brandAdAccounts).where(eq(brandAdAccounts.adAccountId, adAccountId)).limit(1);
  if (brandId) {
    const [b] = await ctx.db.select({ id: brands.id }).from(brands).where(and(eq(brands.id, brandId), isNull(brands.deletedAt))).limit(1);
    if (!b) throw new AppError(ERROR_CODES.VALIDATION, "Brand not found", 400);
    await ctx.db
      .insert(brandAdAccounts)
      .values({ brandId, adAccountId })
      .onConflictDoUpdate({ target: brandAdAccounts.adAccountId, set: { brandId, updatedAt: new Date() } });
  } else {
    await ctx.db.delete(brandAdAccounts).where(eq(brandAdAccounts.adAccountId, adAccountId));
  }
  await recordAudit(ctx, actor, {
    platform: acc.platform,
    adAccountId,
    resourceType: "ad_account",
    resourceId: adAccountId,
    externalResourceId: acc.externalId,
    resourceName: acc.name,
    action: "assign_brand",
    result: "success",
    previousValues: { brandId: prev?.brandId ?? null },
    newValues: { brandId },
  });
}

import { adAccounts, mediaAssetPlatformUploads, mediaAssets, mediaAssetTags, metaCreatives, googleAssets } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound } from "@adcontrol/shared";
import { createHash, randomUUID } from "node:crypto";
import { and, desc, eq, ilike, inArray, isNull, or, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { uploadMetaImage, uploadMetaVideo } from "../integrations/meta/meta.resources";
import { imageDimensions, sniffMediaType, videoDurationSeconds } from "../media/sniff";
import { recordAudit } from "./audit.service";
import { getAccountOrThrow, googleClientForAccount, metaClientForAccount } from "./connections.service";

const ALLOWED = new Set(["image/jpeg", "image/png", "image/gif", "image/webp", "video/mp4", "video/quicktime"]);

export interface UploadInput {
  buffer: Buffer;
  filename: string;
  declaredMime?: string;
  name?: string;
  brandId?: string | null;
  tags?: string[];
  notes?: string | null;
}

function cleanTags(tags: string[] | undefined) {
  return [...new Set((tags ?? []).map((t) => t.trim().toLowerCase().replace(/\s+/g, "-")).filter((t) => t && t.length <= 64))].slice(0, 30);
}

export async function uploadMediaAsset(ctx: Pick<AppContext, "db" | "storage" | "logger" | "env">, actor: Actor, input: UploadInput) {
  const maxBytes = ctx.env.MAX_UPLOAD_MB * 1024 * 1024;
  if (input.buffer.length === 0) throw new AppError(ERROR_CODES.VALIDATION, "Empty file", 400);
  if (input.buffer.length > maxBytes) throw new AppError(ERROR_CODES.VALIDATION, `File exceeds the ${ctx.env.MAX_UPLOAD_MB} MB limit`, 413);
  // Trust the bytes, not the client-declared type.
  const sniffed = sniffMediaType(input.buffer);
  if (!sniffed || !ALLOWED.has(sniffed.mime)) throw new AppError(ERROR_CODES.VALIDATION, "Unsupported file type. Upload JPEG, PNG, GIF, WebP, MP4 or MOV.", 415);
  const sha256 = createHash("sha256").update(input.buffer).digest("hex");
  const [existing] = await ctx.db
    .select()
    .from(mediaAssets)
    .where(and(eq(mediaAssets.sha256, sha256), isNull(mediaAssets.deletedAt)))
    .limit(1);
  if (existing) return { asset: existing, duplicate: true };

  const dims = sniffed.kind === "image" ? imageDimensions(input.buffer) : null;
  const duration = sniffed.kind === "video" ? videoDurationSeconds(input.buffer) : null;
  const now = new Date();
  const key = `media/${now.getUTCFullYear()}/${String(now.getUTCMonth() + 1).padStart(2, "0")}/${randomUUID()}.${sniffed.ext}`;
  await ctx.storage.put(key, input.buffer, sniffed.mime);
  const safeName = (input.name ?? input.filename).replace(/[\u0000-\u001f]/g, "").slice(0, 255) || "Untitled";
  const [asset] = await ctx.db
    .insert(mediaAssets)
    .values({
      brandId: input.brandId ?? null,
      kind: sniffed.kind,
      name: safeName,
      originalFilename: input.filename.slice(0, 255),
      mimeType: sniffed.mime,
      sizeBytes: input.buffer.length,
      width: dims?.width ?? null,
      height: dims?.height ?? null,
      durationSeconds: duration,
      storageKey: key,
      sha256,
      notes: input.notes ?? null,
      uploadedBy: actor.userId ?? null,
    })
    .returning();
  const tags = cleanTags(input.tags);
  if (tags.length) await ctx.db.insert(mediaAssetTags).values(tags.map((tag) => ({ mediaAssetId: asset!.id, tag }))).onConflictDoNothing();
  await recordAudit(ctx, actor, { resourceType: "media_asset", resourceId: asset!.id, resourceName: asset!.name, action: "media.upload", newValues: { kind: asset!.kind, sizeBytes: asset!.sizeBytes, sha256 }, result: "success" });
  return { asset: asset!, duplicate: false };
}

export async function listMediaAssets(ctx: Pick<AppContext, "db">, opts: { kind?: string; brandId?: string; tag?: string; search?: string; limit?: number; offset?: number } = {}) {
  const where = [isNull(mediaAssets.deletedAt)];
  if (opts.kind) where.push(eq(mediaAssets.kind, opts.kind));
  if (opts.brandId === "unassigned") where.push(isNull(mediaAssets.brandId));
  else if (opts.brandId) where.push(eq(mediaAssets.brandId, opts.brandId));
  if (opts.search) {
    const q = `%${opts.search.replace(/[%_]/g, "")}%`;
    where.push(or(ilike(mediaAssets.name, q), ilike(mediaAssets.originalFilename, q))!);
  }
  if (opts.tag) where.push(sql`exists (select 1 from ${mediaAssetTags} t where t.media_asset_id = ${mediaAssets.id} and t.tag = ${opts.tag})`);
  const rows = await ctx.db
    .select()
    .from(mediaAssets)
    .where(and(...where))
    .orderBy(desc(mediaAssets.createdAt))
    .limit(Math.min(opts.limit ?? 60, 200))
    .offset(opts.offset ?? 0);
  const [{ total } = { total: 0 }] = await ctx.db
    .select({ total: sql<number>`count(*)::int` })
    .from(mediaAssets)
    .where(and(...where));
  const ids = rows.map((r) => r.id);
  const tags = ids.length ? await ctx.db.select().from(mediaAssetTags).where(inArray(mediaAssetTags.mediaAssetId, ids)) : [];
  const uploads = ids.length ? await ctx.db.select().from(mediaAssetPlatformUploads).where(inArray(mediaAssetPlatformUploads.mediaAssetId, ids)) : [];
  const usage = ids.length
    ? await ctx.db
        .select({ id: metaCreatives.mediaAssetId, n: sql<number>`count(*)::int` })
        .from(metaCreatives)
        .where(inArray(metaCreatives.mediaAssetId, ids))
        .groupBy(metaCreatives.mediaAssetId)
    : [];
  return {
    total,
    items: rows.map((r) => ({
      ...r,
      tags: tags.filter((t) => t.mediaAssetId === r.id).map((t) => t.tag),
      platformUploads: uploads.filter((u) => u.mediaAssetId === r.id).map((u) => ({ platform: u.platform, adAccountId: u.adAccountId, externalId: u.externalId, status: u.status })),
      usedInCreatives: usage.find((u) => u.id === r.id)?.n ?? 0,
    })),
  };
}

export async function getMediaAsset(ctx: Pick<AppContext, "db">, id: string) {
  const [asset] = await ctx.db.select().from(mediaAssets).where(and(eq(mediaAssets.id, id), isNull(mediaAssets.deletedAt)));
  if (!asset) throw notFound("Media asset");
  const tags = await ctx.db.select().from(mediaAssetTags).where(eq(mediaAssetTags.mediaAssetId, id));
  const uploads = await ctx.db
    .select({ u: mediaAssetPlatformUploads, accountName: adAccounts.name })
    .from(mediaAssetPlatformUploads)
    .leftJoin(adAccounts, eq(adAccounts.id, mediaAssetPlatformUploads.adAccountId))
    .where(eq(mediaAssetPlatformUploads.mediaAssetId, id));
  const creatives = await ctx.db.select({ id: metaCreatives.id, name: metaCreatives.name, externalId: metaCreatives.externalId }).from(metaCreatives).where(eq(metaCreatives.mediaAssetId, id));
  return { ...asset, tags: tags.map((t) => t.tag), platformUploads: uploads.map((x) => ({ ...x.u, accountName: x.accountName })), creatives };
}

export async function updateMediaAsset(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, id: string, input: { name?: string; brandId?: string | null; notes?: string | null; tags?: string[] }) {
  const before = await getMediaAsset(ctx, id);
  const set: Record<string, unknown> = {};
  if (input.name !== undefined) set.name = input.name.slice(0, 255);
  if (input.brandId !== undefined) set.brandId = input.brandId;
  if (input.notes !== undefined) set.notes = input.notes;
  if (Object.keys(set).length) await ctx.db.update(mediaAssets).set(set).where(eq(mediaAssets.id, id));
  if (input.tags) {
    await ctx.db.delete(mediaAssetTags).where(eq(mediaAssetTags.mediaAssetId, id));
    const tags = cleanTags(input.tags);
    if (tags.length) await ctx.db.insert(mediaAssetTags).values(tags.map((tag) => ({ mediaAssetId: id, tag }))).onConflictDoNothing();
  }
  await recordAudit(ctx, actor, { resourceType: "media_asset", resourceId: id, resourceName: before.name, action: "media.update", previousValues: { name: before.name, brandId: before.brandId, tags: before.tags }, newValues: input, result: "success" });
  return getMediaAsset(ctx, id);
}

export async function deleteMediaAsset(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, id: string) {
  const asset = await getMediaAsset(ctx, id);
  // Soft delete: the file stays in storage because live ads may reference the platform copies.
  await ctx.db.update(mediaAssets).set({ deletedAt: new Date() }).where(eq(mediaAssets.id, id));
  await recordAudit(ctx, actor, { resourceType: "media_asset", resourceId: id, resourceName: asset.name, action: "media.delete", result: "success" });
}

export async function listAllTags(ctx: Pick<AppContext, "db">) {
  return ctx.db
    .select({ tag: mediaAssetTags.tag, count: sql<number>`count(*)::int` })
    .from(mediaAssetTags)
    .innerJoin(mediaAssets, and(eq(mediaAssets.id, mediaAssetTags.mediaAssetId), isNull(mediaAssets.deletedAt)))
    .groupBy(mediaAssetTags.tag)
    .orderBy(desc(sql`count(*)`));
}

// ------------------------------------------------------------------ platform uploads

async function recordUpload(ctx: Pick<AppContext, "db">, values: typeof mediaAssetPlatformUploads.$inferInsert) {
  await ctx.db
    .insert(mediaAssetPlatformUploads)
    .values(values)
    .onConflictDoUpdate({
      target: [mediaAssetPlatformUploads.mediaAssetId, mediaAssetPlatformUploads.adAccountId],
      set: { externalId: values.externalId, externalUrl: values.externalUrl, status: values.status, error: values.error ?? null, raw: values.raw ?? null },
    });
}

/** Uploads a library asset to a Meta ad account once (image hash / video id are cached per account). */
export async function ensureMetaMediaUpload(ctx: AppContext, actor: Actor, mediaAssetId: string, adAccountId: string): Promise<{ kind: "image" | "video"; imageHash?: string; videoId?: string; url?: string }> {
  const asset = await getMediaAsset(ctx, mediaAssetId);
  const cached = asset.platformUploads.find((u) => u.adAccountId === adAccountId && u.status === "uploaded" && u.externalId);
  if (cached) return asset.kind === "image" ? { kind: "image", imageHash: cached.externalId!, url: cached.externalUrl ?? undefined } : { kind: "video", videoId: cached.externalId! };
  const account = await getAccountOrThrow(ctx, adAccountId);
  const client = await metaClientForAccount(ctx, account);
  const bytes = await ctx.storage.getBuffer(asset.storageKey);
  try {
    if (asset.kind === "image") {
      const img = await uploadMetaImage(client, account.externalId, bytes, asset.originalFilename);
      await recordUpload(ctx, { mediaAssetId, platform: "meta", adAccountId, externalId: img.hash, externalUrl: img.url ?? null, status: "uploaded", raw: img as unknown as Record<string, unknown> });
      await recordAudit(ctx, actor, { platform: "meta", adAccountId, resourceType: "media_asset", resourceId: mediaAssetId, externalResourceId: img.hash, resourceName: asset.name, action: "media.platform_upload", result: "success" });
      return { kind: "image", imageHash: img.hash, url: img.url };
    }
    const vid = await uploadMetaVideo(client, account.externalId, bytes, asset.originalFilename, asset.name);
    await recordUpload(ctx, { mediaAssetId, platform: "meta", adAccountId, externalId: vid.id, status: "uploaded" });
    await recordAudit(ctx, actor, { platform: "meta", adAccountId, resourceType: "media_asset", resourceId: mediaAssetId, externalResourceId: vid.id, resourceName: asset.name, action: "media.platform_upload", result: "success" });
    return { kind: "video", videoId: vid.id };
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordUpload(ctx, { mediaAssetId, platform: "meta", adAccountId, status: "failed", error: message.slice(0, 1000) });
    await recordAudit(ctx, actor, { platform: "meta", adAccountId, resourceType: "media_asset", resourceId: mediaAssetId, resourceName: asset.name, action: "media.platform_upload", result: "failure", error: message });
    throw err;
  }
}

/** Creates a Google Ads image asset from a library image (cached per account). Returns the asset resource name. */
export async function ensureGoogleImageAsset(ctx: AppContext, actor: Actor, mediaAssetId: string, adAccountId: string): Promise<string> {
  const asset = await getMediaAsset(ctx, mediaAssetId);
  if (asset.kind !== "image") throw new AppError(ERROR_CODES.VALIDATION, "Google image assets must be images", 422);
  const cached = asset.platformUploads.find((u) => u.adAccountId === adAccountId && u.status === "uploaded" && u.externalId);
  if (cached?.externalId) return cached.externalId;
  const account = await getAccountOrThrow(ctx, adAccountId);
  const client = await googleClientForAccount(ctx, account);
  const bytes = await ctx.storage.getBuffer(asset.storageKey);
  try {
    const res = await client.mutate(account.externalId, "assets", [{ create: { name: `${asset.name} ${asset.sha256.slice(0, 8)}`.slice(0, 128), type: "IMAGE", imageAsset: { data: bytes.toString("base64") } } }], { operation: "asset.create.image" });
    const rn = res.results?.[0]?.resourceName;
    if (!rn) throw new Error("Google Ads did not return an asset resource name");
    await recordUpload(ctx, { mediaAssetId, platform: "google", adAccountId, externalId: rn, status: "uploaded" });
    await ctx.db
      .insert(googleAssets)
      .values({ adAccountId, externalId: rn.split("/").pop()!, resourceName: rn, name: asset.name, type: "IMAGE", imageWidth: asset.width, imageHeight: asset.height, mediaAssetId })
      .onConflictDoNothing();
    await recordAudit(ctx, actor, { platform: "google", adAccountId, resourceType: "media_asset", resourceId: mediaAssetId, externalResourceId: rn, resourceName: asset.name, action: "media.platform_upload", result: "success" });
    return rn;
  } catch (err) {
    const message = err instanceof Error ? err.message : String(err);
    await recordUpload(ctx, { mediaAssetId, platform: "google", adAccountId, status: "failed", error: message.slice(0, 1000) });
    await recordAudit(ctx, actor, { platform: "google", adAccountId, resourceType: "media_asset", resourceId: mediaAssetId, resourceName: asset.name, action: "media.platform_upload", result: "failure", error: message });
    throw err;
  }
}

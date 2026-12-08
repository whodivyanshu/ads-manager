import { bigint, doublePrecision, index, integer, jsonb, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, platformEnum, softDelete, timestamps } from "./_common";
import { adAccounts } from "./accounts";
import { users } from "./auth";
import { brands } from "./brands";

/** Original creative files kept in S3-compatible object storage. */
export const mediaAssets = pgTable(
  "media_assets",
  {
    id: id(),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    kind: text("kind").notNull(), // image | video
    name: text("name").notNull(),
    originalFilename: text("original_filename").notNull(),
    mimeType: text("mime_type").notNull(),
    sizeBytes: bigint("size_bytes", { mode: "number" }).notNull(),
    width: integer("width"),
    height: integer("height"),
    durationSeconds: doublePrecision("duration_seconds"),
    storageKey: text("storage_key").notNull(),
    thumbnailKey: text("thumbnail_key"),
    sha256: text("sha256").notNull(),
    notes: text("notes"),
    uploadedBy: uuid("uploaded_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index("media_assets_brand_idx").on(t.brandId), index("media_assets_sha_idx").on(t.sha256), index("media_assets_kind_idx").on(t.kind)],
);

export const mediaAssetTags = pgTable(
  "media_asset_tags",
  {
    id: id(),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    tag: text("tag").notNull(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("media_asset_tags_unique").on(t.mediaAssetId, t.tag), index("media_asset_tags_tag_idx").on(t.tag)],
);

/** Where a media asset has been uploaded: Meta image hash / video id, Google asset resource name. */
export const mediaAssetPlatformUploads = pgTable(
  "media_asset_platform_uploads",
  {
    id: id(),
    mediaAssetId: uuid("media_asset_id")
      .notNull()
      .references(() => mediaAssets.id, { onDelete: "cascade" }),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    externalId: text("external_id"),
    externalUrl: text("external_url"),
    status: text("status").notNull().default("pending"),
    error: text("error"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("media_asset_platform_uploads_unique").on(t.mediaAssetId, t.adAccountId)],
);

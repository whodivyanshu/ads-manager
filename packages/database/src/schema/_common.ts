import { pgEnum, timestamp, uuid } from "drizzle-orm/pg-core";

export const id = () => uuid("id").primaryKey().defaultRandom();

export const timestamps = () => ({
  createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  updatedAt: timestamp("updated_at", { withTimezone: true })
    .notNull()
    .defaultNow()
    .$onUpdate(() => new Date()),
});

export const softDelete = () => ({
  deletedAt: timestamp("deleted_at", { withTimezone: true }),
});

export const syncedAt = () => ({
  lastSyncedAt: timestamp("last_synced_at", { withTimezone: true }),
});

export const platformEnum = pgEnum("platform", ["meta", "google"]);
export const connectionStatusEnum = pgEnum("connection_status", ["active", "expired", "revoked", "error", "disconnected"]);
export const syncStatusEnum = pgEnum("sync_status", ["never", "queued", "running", "succeeded", "partial", "failed"]);
export const entityLevelEnum = pgEnum("entity_level", [
  "account",
  "campaign",
  "ad_set",
  "ad_group",
  "ad",
  "keyword",
  "asset_group",
]);
export const actorTypeEnum = pgEnum("actor_type", ["user", "automation", "ai", "system"]);
export const userRoleEnum = pgEnum("user_role", ["owner", "admin", "analyst", "viewer"]);

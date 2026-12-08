import { index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { connectionStatusEnum, id, platformEnum, timestamps } from "./_common";
import { users } from "./auth";

/** A provider credential grant (one Facebook user / system user, or one Google user). */
export const advertisingConnections = pgTable(
  "advertising_connections",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    displayName: text("display_name").notNull(),
    externalUserId: text("external_user_id"),
    status: connectionStatusEnum("status").notNull().default("active"),
    /** How the credential was obtained: oauth | system_user_token */
    authMethod: text("auth_method").notNull().default("oauth"),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    lastValidatedAt: timestamp("last_validated_at", { withTimezone: true }),
    lastError: text("last_error"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("advertising_connections_platform_external_unique").on(t.platform, t.externalUserId),
    index("advertising_connections_status_idx").on(t.status),
  ],
);

/** Meta credential material. Tokens are encrypted with AES-256-GCM (see packages/core/src/crypto). */
export const metaConnections = pgTable(
  "meta_connections",
  {
    id: id(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => advertisingConnections.id, { onDelete: "cascade" }),
    facebookUserId: text("facebook_user_id"),
    accessTokenEncrypted: text("access_token_encrypted").notNull(),
    tokenType: text("token_type").notNull().default("user"),
    tokenExpiresAt: timestamp("token_expires_at", { withTimezone: true }),
    dataAccessExpiresAt: timestamp("data_access_expires_at", { withTimezone: true }),
    grantedPermissions: jsonb("granted_permissions").$type<string[]>().notNull().default([]),
    declinedPermissions: jsonb("declined_permissions").$type<string[]>().notNull().default([]),
    ...timestamps(),
  },
  (t) => [uniqueIndex("meta_connections_connection_unique").on(t.connectionId)],
);

export const googleConnections = pgTable(
  "google_connections",
  {
    id: id(),
    connectionId: uuid("connection_id")
      .notNull()
      .references(() => advertisingConnections.id, { onDelete: "cascade" }),
    googleEmail: text("google_email"),
    refreshTokenEncrypted: text("refresh_token_encrypted").notNull(),
    accessTokenEncrypted: text("access_token_encrypted"),
    accessTokenExpiresAt: timestamp("access_token_expires_at", { withTimezone: true }),
    scopes: jsonb("scopes").$type<string[]>().notNull().default([]),
    /** Default login-customer-id (manager account) used for requests made through this connection. */
    loginCustomerId: text("login_customer_id"),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_connections_connection_unique").on(t.connectionId)],
);

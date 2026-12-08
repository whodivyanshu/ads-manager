import { boolean, index, jsonb, pgTable, text, timestamp, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, platformEnum, softDelete, syncedAt, syncStatusEnum, timestamps } from "./_common";
import { advertisingConnections } from "./connections";

export const metaBusinesses = pgTable(
  "meta_businesses",
  {
    id: id(),
    connectionId: uuid("connection_id").references(() => advertisingConnections.id, { onDelete: "set null" }),
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    verificationStatus: text("verification_status"),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("meta_businesses_external_unique").on(t.externalId)],
);

export const googleManagerAccounts = pgTable(
  "google_manager_accounts",
  {
    id: id(),
    connectionId: uuid("connection_id").references(() => advertisingConnections.id, { onDelete: "set null" }),
    customerId: text("customer_id").notNull(),
    descriptiveName: text("descriptive_name"),
    currency: text("currency"),
    timezone: text("timezone"),
    isTestAccount: boolean("is_test_account").notNull().default(false),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    ...syncedAt(),
    ...timestamps(),
  },
  (t) => [uniqueIndex("google_manager_accounts_customer_unique").on(t.customerId)],
);

/**
 * Unified advertising account (Meta ad account or Google Ads customer account).
 * Platform-specific hierarchy is preserved via meta_business_id / google_manager_account_id.
 */
export const adAccounts = pgTable(
  "ad_accounts",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    connectionId: uuid("connection_id").references(() => advertisingConnections.id, { onDelete: "set null" }),
    /** Meta: "act_<id>", Google: 10-digit customer id without dashes. */
    externalId: text("external_id").notNull(),
    name: text("name").notNull(),
    currency: text("currency").notNull(),
    timezone: text("timezone").notNull(),
    /** Raw platform account status (Meta account_status name, Google customer.status). */
    status: text("status"),
    metaBusinessId: uuid("meta_business_id").references(() => metaBusinesses.id, { onDelete: "set null" }),
    googleManagerAccountId: uuid("google_manager_account_id").references(() => googleManagerAccounts.id, { onDelete: "set null" }),
    /** Google: login-customer-id to use for this account (manager through which access is granted). */
    loginCustomerId: text("login_customer_id"),
    isTestAccount: boolean("is_test_account").notNull().default(false),
    /** Only managed accounts are synchronised and shown in reports. */
    isManaged: boolean("is_managed").notNull().default(false),
    syncStatus: syncStatusEnum("sync_status").notNull().default("never"),
    syncError: text("sync_error"),
    lastStructureSyncAt: timestamp("last_structure_sync_at", { withTimezone: true }),
    lastInsightsSyncAt: timestamp("last_insights_sync_at", { withTimezone: true }),
    raw: jsonb("raw").$type<Record<string, unknown>>(),
    ...syncedAt(),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [
    uniqueIndex("ad_accounts_platform_external_unique").on(t.platform, t.externalId),
    index("ad_accounts_connection_idx").on(t.connectionId),
    index("ad_accounts_managed_idx").on(t.isManaged),
  ],
);

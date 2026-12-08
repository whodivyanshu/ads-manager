import { index, pgTable, text, uniqueIndex, uuid } from "drizzle-orm/pg-core";
import { id, softDelete, timestamps } from "./_common";
import { adAccounts } from "./accounts";

export const brands = pgTable(
  "brands",
  {
    id: id(),
    name: text("name").notNull(),
    slug: text("slug").notNull(),
    color: text("color").notNull().default("#6366f1"),
    websiteUrl: text("website_url"),
    /** Preferred reporting currency for brand-level reports (accounts keep their native currency). */
    reportingCurrency: text("reporting_currency"),
    timezone: text("timezone"),
    notes: text("notes"),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [uniqueIndex("brands_slug_unique").on(t.slug)],
);

/**
 * Brand ↔ ad account association. An ad account belongs to at most one brand (unique ad_account_id)
 * so brand-level totals never double count. Accounts with no row here are "unassigned".
 */
export const brandAdAccounts = pgTable(
  "brand_ad_accounts",
  {
    id: id(),
    brandId: uuid("brand_id")
      .notNull()
      .references(() => brands.id, { onDelete: "cascade" }),
    adAccountId: uuid("ad_account_id")
      .notNull()
      .references(() => adAccounts.id, { onDelete: "cascade" }),
    ...timestamps(),
  },
  (t) => [uniqueIndex("brand_ad_accounts_account_unique").on(t.adAccountId), index("brand_ad_accounts_brand_idx").on(t.brandId)],
);

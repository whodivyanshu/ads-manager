import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { id, softDelete, timestamps } from "./_common";
import { users } from "./auth";

export const savedReports = pgTable(
  "saved_reports",
  {
    id: id(),
    name: text("name").notNull(),
    description: text("description"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    /** Optional cron-like schedule label (daily|weekly|monthly) for scheduled delivery. */
    schedule: text("schedule"),
    lastRunAt: timestamp("last_run_at", { withTimezone: true }),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index("saved_reports_created_by_idx").on(t.createdBy)],
);

/** Versioned report definitions (dimensions, metrics, filters, date range, currency). */
export const reportConfigurations = pgTable(
  "report_configurations",
  {
    id: id(),
    savedReportId: uuid("saved_report_id")
      .notNull()
      .references(() => savedReports.id, { onDelete: "cascade" }),
    version: integer("version").notNull().default(1),
    config: jsonb("config").$type<Record<string, unknown>>().notNull(),
    ...timestamps(),
  },
  (t) => [index("report_configurations_report_idx").on(t.savedReportId, t.version)],
);

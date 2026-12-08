import { index, integer, jsonb, pgTable, text, timestamp, uuid } from "drizzle-orm/pg-core";
import { actorTypeEnum, id, platformEnum, timestamps } from "./_common";
import { adAccounts } from "./accounts";
import { users } from "./auth";
import { advertisingConnections } from "./connections";

export const syncJobs = pgTable(
  "sync_jobs",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "cascade" }),
    connectionId: uuid("connection_id").references(() => advertisingConnections.id, { onDelete: "cascade" }),
    /** initial | structure | creatives | insights_recent | insights_yesterday | reconciliation | account_status | discovery */
    jobType: text("job_type").notNull(),
    status: text("status").notNull().default("queued"),
    queueJobId: text("queue_job_id"),
    attempts: integer("attempts").notNull().default(0),
    trigger: text("trigger").notNull().default("schedule"),
    params: jsonb("params").$type<Record<string, unknown>>().notNull().default({}),
    stats: jsonb("stats").$type<Record<string, unknown>>().notNull().default({}),
    error: text("error"),
    startedAt: timestamp("started_at", { withTimezone: true }),
    finishedAt: timestamp("finished_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [index("sync_jobs_account_idx").on(t.adAccountId, t.createdAt), index("sync_jobs_status_idx").on(t.status)],
);

export const syncLogs = pgTable(
  "sync_logs",
  {
    id: id(),
    syncJobId: uuid("sync_job_id")
      .notNull()
      .references(() => syncJobs.id, { onDelete: "cascade" }),
    level: text("level").notNull().default("info"),
    message: text("message").notNull(),
    context: jsonb("context").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("sync_logs_job_idx").on(t.syncJobId)],
);

/** Provider API call log. Never contains tokens/secrets (URLs are sanitised before logging). */
export const apiRequestLogs = pgTable(
  "api_request_logs",
  {
    id: id(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id"),
    connectionId: uuid("connection_id"),
    method: text("method").notNull(),
    path: text("path").notNull(),
    operation: text("operation"),
    statusCode: integer("status_code"),
    durationMs: integer("duration_ms"),
    providerRequestId: text("provider_request_id"),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    attempt: integer("attempt").notNull().default(1),
    usage: jsonb("usage").$type<Record<string, unknown>>(),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [index("api_request_logs_created_idx").on(t.createdAt), index("api_request_logs_platform_idx").on(t.platform, t.createdAt)],
);

/** Immutable record of every operation that changes an advertising resource (and other sensitive actions). */
export const auditLogs = pgTable(
  "audit_logs",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "set null" }),
    actorType: actorTypeEnum("actor_type").notNull().default("user"),
    actorLabel: text("actor_label"),
    platform: platformEnum("platform"),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),
    resourceType: text("resource_type").notNull(),
    resourceId: uuid("resource_id"),
    externalResourceId: text("external_resource_id"),
    resourceName: text("resource_name"),
    action: text("action").notNull(),
    previousValues: jsonb("previous_values").$type<Record<string, unknown>>(),
    newValues: jsonb("new_values").$type<Record<string, unknown>>(),
    /** success | failure | partial | blocked */
    result: text("result").notNull(),
    error: text("error"),
    providerRequestId: text("provider_request_id"),
    automationExecutionId: uuid("automation_execution_id"),
    proposalId: uuid("proposal_id"),
    ipAddress: text("ip_address"),
    createdAt: timestamp("created_at", { withTimezone: true }).notNull().defaultNow(),
  },
  (t) => [
    index("audit_logs_created_idx").on(t.createdAt),
    index("audit_logs_resource_idx").on(t.resourceType, t.externalResourceId),
    index("audit_logs_account_idx").on(t.adAccountId, t.createdAt),
  ],
);

export const notifications = pgTable(
  "notifications",
  {
    id: id(),
    userId: uuid("user_id").references(() => users.id, { onDelete: "cascade" }),
    type: text("type").notNull(),
    severity: text("severity").notNull().default("info"),
    title: text("title").notNull(),
    body: text("body"),
    link: text("link"),
    data: jsonb("data").$type<Record<string, unknown>>(),
    dedupeKey: text("dedupe_key"),
    readAt: timestamp("read_at", { withTimezone: true }),
    deliveredAt: timestamp("delivered_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [index("notifications_unread_idx").on(t.readAt, t.createdAt), index("notifications_dedupe_idx").on(t.dedupeKey)],
);

export const appSettings = pgTable("app_settings", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<unknown>().notNull(),
  updatedBy: uuid("updated_by").references(() => users.id, { onDelete: "set null" }),
  ...timestamps(),
});

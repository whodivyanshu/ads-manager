import { index, integer, jsonb, numeric, pgTable, text, timestamp, uniqueIndex, uuid, boolean } from "drizzle-orm/pg-core";
import { entityLevelEnum, id, platformEnum, softDelete, timestamps } from "./_common";
import { adAccounts } from "./accounts";
import { users } from "./auth";
import { brands } from "./brands";

export interface AutomationActionConfig {
  type: "pause" | "enable" | "notify" | "increase_budget" | "decrease_budget";
  /** Budget change percentage (1..100) for budget actions. */
  percent?: number;
  /** Absolute ceiling (account currency units) a budget increase may reach. */
  maxBudget?: number;
  /** Absolute floor (account currency units) a budget decrease may reach. */
  minBudget?: number;
}

export const automationRules = pgTable(
  "automation_rules",
  {
    id: id(),
    name: text("name").notNull(),
    description: text("description"),
    enabled: boolean("enabled").notNull().default(false),
    /** suggest = propose + wait for approval (default); auto = execute within safety limits */
    mode: text("mode").notNull().default("suggest"),
    platform: platformEnum("platform"),
    brandId: uuid("brand_id").references(() => brands.id, { onDelete: "set null" }),
    adAccountIds: jsonb("ad_account_ids").$type<string[]>().notNull().default([]),
    level: entityLevelEnum("level").notNull(),
    nameContains: text("name_contains"),
    conditionLogic: text("condition_logic").notNull().default("and"),
    action: jsonb("action").$type<AutomationActionConfig>().notNull(),
    lookbackPreset: text("lookback_preset").notNull().default("last_7d"),
    evaluationIntervalMinutes: integer("evaluation_interval_minutes").notNull().default(60),
    minSpend: numeric("min_spend", { precision: 20, scale: 6 }),
    minImpressions: integer("min_impressions"),
    minClicks: integer("min_clicks"),
    cooldownMinutes: integer("cooldown_minutes").notNull().default(1440),
    maxActionsPerRun: integer("max_actions_per_run").notNull().default(10),
    lastEvaluatedAt: timestamp("last_evaluated_at", { withTimezone: true }),
    nextEvaluationAt: timestamp("next_evaluation_at", { withTimezone: true }),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    ...timestamps(),
    ...softDelete(),
  },
  (t) => [index("automation_rules_enabled_idx").on(t.enabled, t.nextEvaluationAt)],
);

export const automationConditions = pgTable(
  "automation_conditions",
  {
    id: id(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    position: integer("position").notNull().default(0),
    metric: text("metric").notNull(),
    operator: text("operator").notNull(),
    value: numeric("value", { precision: 20, scale: 6 }).notNull(),
    ...timestamps(),
  },
  (t) => [index("automation_conditions_rule_idx").on(t.ruleId)],
);

/**
 * One row per (rule evaluation × matched entity). Status lifecycle:
 * pending_approval → approved → succeeded|failed, or rejected / expired / skipped; notified for notify-only actions.
 */
export const automationExecutions = pgTable(
  "automation_executions",
  {
    id: id(),
    ruleId: uuid("rule_id")
      .notNull()
      .references(() => automationRules.id, { onDelete: "cascade" }),
    runId: uuid("run_id").notNull(),
    status: text("status").notNull(),
    mode: text("mode").notNull(),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),
    level: entityLevelEnum("level").notNull(),
    entityId: uuid("entity_id"),
    entityExternalId: text("entity_external_id").notNull(),
    entityName: text("entity_name"),
    action: jsonb("action").$type<Record<string, unknown>>().notNull(),
    metricsSnapshot: jsonb("metrics_snapshot").$type<Record<string, unknown>>().notNull().default({}),
    conditionResults: jsonb("condition_results").$type<unknown[]>().notNull().default([]),
    reason: text("reason"),
    dedupeKey: text("dedupe_key").notNull(),
    proposalId: uuid("proposal_id"),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    ...timestamps(),
  },
  (t) => [
    uniqueIndex("automation_executions_dedupe_unique").on(t.dedupeKey),
    index("automation_executions_rule_idx").on(t.ruleId, t.createdAt),
    index("automation_executions_status_idx").on(t.status),
  ],
);

/**
 * A proposed change to an advertising resource awaiting explicit human approval.
 * Sources: automation (suggestion mode), ai (assistant proposals), user (large-change confirmation).
 */
export const actionProposals = pgTable(
  "action_proposals",
  {
    id: id(),
    source: text("source").notNull(),
    status: text("status").notNull().default("pending"),
    platform: platformEnum("platform").notNull(),
    adAccountId: uuid("ad_account_id").references(() => adAccounts.id, { onDelete: "set null" }),
    level: entityLevelEnum("level").notNull(),
    entityId: uuid("entity_id"),
    entityExternalId: text("entity_external_id"),
    entityName: text("entity_name"),
    changeType: text("change_type").notNull(),
    payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
    previousValues: jsonb("previous_values").$type<Record<string, unknown>>(),
    rationale: text("rationale"),
    aiConversationId: uuid("ai_conversation_id"),
    automationExecutionId: uuid("automation_execution_id"),
    createdBy: uuid("created_by").references(() => users.id, { onDelete: "set null" }),
    decidedBy: uuid("decided_by").references(() => users.id, { onDelete: "set null" }),
    decidedAt: timestamp("decided_at", { withTimezone: true }),
    executedAt: timestamp("executed_at", { withTimezone: true }),
    result: jsonb("result").$type<Record<string, unknown>>(),
    error: text("error"),
    expiresAt: timestamp("expires_at", { withTimezone: true }),
    ...timestamps(),
  },
  (t) => [index("action_proposals_status_idx").on(t.status, t.createdAt), index("action_proposals_entity_idx").on(t.entityExternalId)],
);

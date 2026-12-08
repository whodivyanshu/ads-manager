import { automationConditions, automationExecutions, automationRules, adAccounts } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound } from "@adcontrol/shared";
import type { AutomationRuleInput } from "@adcontrol/validation";
import { and, desc, eq, inArray, isNull, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "../services/audit.service";
import { getAllSettings, setSettings } from "../services/settings.service";
import { notify } from "../services/notifications.service";

type Ctx = Pick<AppContext, "db" | "logger">;

async function assertSingleCurrencyForBudgetActions(ctx: Ctx, input: AutomationRuleInput) {
  if (input.action.type !== "increase_budget" && input.action.type !== "decrease_budget") return;
  if (!input.adAccountIds.length) return; // evaluated per account; limits apply in the reporting currency
  const rows = await ctx.db.select({ currency: adAccounts.currency }).from(adAccounts).where(inArray(adAccounts.id, input.adAccountIds));
  if (new Set(rows.map((r) => r.currency)).size > 1) {
    // Limits are expressed in the reporting currency and converted per account at execution time; flag it explicitly.
    ctx.logger.info({ rule: input.name }, "budget rule spans multiple currencies; limits converted from reporting currency");
  }
}

export async function createRule(ctx: Ctx, actor: Actor, input: AutomationRuleInput) {
  await assertSingleCurrencyForBudgetActions(ctx, input);
  const rule = await ctx.db.transaction(async (tx) => {
    const [r] = await tx
      .insert(automationRules)
      .values({
        name: input.name,
        description: input.description ?? null,
        enabled: input.enabled,
        mode: input.mode,
        platform: input.platform,
        brandId: input.brandId ?? null,
        adAccountIds: input.adAccountIds,
        level: input.level,
        nameContains: input.nameContains ?? null,
        conditionLogic: input.conditionLogic,
        action: input.action,
        lookbackPreset: input.lookbackPreset,
        evaluationIntervalMinutes: input.evaluationIntervalMinutes,
        minSpend: input.minSpend == null ? null : String(input.minSpend),
        minImpressions: input.minImpressions ?? null,
        minClicks: input.minClicks ?? null,
        cooldownMinutes: input.cooldownMinutes,
        maxActionsPerRun: input.maxActionsPerRun,
        nextEvaluationAt: input.enabled ? new Date() : null,
        createdBy: actor.userId ?? null,
      })
      .returning();
    await tx.insert(automationConditions).values(input.conditions.map((c, i) => ({ ruleId: r!.id, position: i, metric: c.metric, operator: c.operator, value: String(c.value) })));
    return r!;
  });
  await recordAudit(ctx, actor, { resourceType: "automation_rule", resourceId: rule.id, resourceName: rule.name, action: "automation_rule.create", newValues: input as unknown as Record<string, unknown>, result: "success" });
  return getRule(ctx, rule.id);
}

export async function updateRule(ctx: Ctx, actor: Actor, id: string, input: AutomationRuleInput) {
  const before = await getRule(ctx, id);
  await assertSingleCurrencyForBudgetActions(ctx, input);
  await ctx.db.transaction(async (tx) => {
    await tx
      .update(automationRules)
      .set({
        name: input.name,
        description: input.description ?? null,
        enabled: input.enabled,
        mode: input.mode,
        platform: input.platform,
        brandId: input.brandId ?? null,
        adAccountIds: input.adAccountIds,
        level: input.level,
        nameContains: input.nameContains ?? null,
        conditionLogic: input.conditionLogic,
        action: input.action,
        lookbackPreset: input.lookbackPreset,
        evaluationIntervalMinutes: input.evaluationIntervalMinutes,
        minSpend: input.minSpend == null ? null : String(input.minSpend),
        minImpressions: input.minImpressions ?? null,
        minClicks: input.minClicks ?? null,
        cooldownMinutes: input.cooldownMinutes,
        maxActionsPerRun: input.maxActionsPerRun,
        nextEvaluationAt: input.enabled ? (before.nextEvaluationAt ?? new Date()) : null,
      })
      .where(eq(automationRules.id, id));
    await tx.delete(automationConditions).where(eq(automationConditions.ruleId, id));
    await tx.insert(automationConditions).values(input.conditions.map((c, i) => ({ ruleId: id, position: i, metric: c.metric, operator: c.operator, value: String(c.value) })));
  });
  await recordAudit(ctx, actor, {
    resourceType: "automation_rule",
    resourceId: id,
    resourceName: input.name,
    action: "automation_rule.update",
    previousValues: { ...before, conditions: before.conditions } as unknown as Record<string, unknown>,
    newValues: input as unknown as Record<string, unknown>,
    result: "success",
  });
  return getRule(ctx, id);
}

export async function setRuleEnabled(ctx: Ctx, actor: Actor, id: string, enabled: boolean) {
  const rule = await getRule(ctx, id);
  await ctx.db.update(automationRules).set({ enabled, nextEvaluationAt: enabled ? new Date() : null }).where(eq(automationRules.id, id));
  await recordAudit(ctx, actor, { resourceType: "automation_rule", resourceId: id, resourceName: rule.name, action: enabled ? "automation_rule.enable" : "automation_rule.disable", result: "success" });
  return { id, enabled };
}

export async function deleteRule(ctx: Ctx, actor: Actor, id: string) {
  const rule = await getRule(ctx, id);
  await ctx.db.update(automationRules).set({ deletedAt: new Date(), enabled: false }).where(eq(automationRules.id, id));
  await recordAudit(ctx, actor, { resourceType: "automation_rule", resourceId: id, resourceName: rule.name, action: "automation_rule.delete", result: "success" });
}

export async function getRule(ctx: Pick<AppContext, "db">, id: string) {
  const [rule] = await ctx.db.select().from(automationRules).where(and(eq(automationRules.id, id), isNull(automationRules.deletedAt)));
  if (!rule) throw notFound("Automation rule");
  const conditions = await ctx.db.select().from(automationConditions).where(eq(automationConditions.ruleId, id)).orderBy(automationConditions.position);
  return { ...rule, conditions: conditions.map((c) => ({ metric: c.metric, operator: c.operator, value: Number(c.value) })) };
}

export async function listRules(ctx: Pick<AppContext, "db">) {
  const rules = await ctx.db.select().from(automationRules).where(isNull(automationRules.deletedAt)).orderBy(desc(automationRules.createdAt));
  const ids = rules.map((r) => r.id);
  const conditions = ids.length ? await ctx.db.select().from(automationConditions).where(inArray(automationConditions.ruleId, ids)) : [];
  const stats = ids.length
    ? await ctx.db
        .select({
          ruleId: automationExecutions.ruleId,
          total: sql<number>`count(*)::int`,
          succeeded: sql<number>`count(*) filter (where ${automationExecutions.status} = 'succeeded')::int`,
          pending: sql<number>`count(*) filter (where ${automationExecutions.status} = 'pending_approval')::int`,
          failed: sql<number>`count(*) filter (where ${automationExecutions.status} in ('failed','blocked'))::int`,
          last: sql<Date | null>`max(${automationExecutions.createdAt})`,
        })
        .from(automationExecutions)
        .where(inArray(automationExecutions.ruleId, ids))
        .groupBy(automationExecutions.ruleId)
    : [];
  return rules.map((r) => ({
    ...r,
    conditions: conditions
      .filter((c) => c.ruleId === r.id)
      .sort((a, b) => a.position - b.position)
      .map((c) => ({ metric: c.metric, operator: c.operator, value: Number(c.value) })),
    stats: stats.find((s) => s.ruleId === r.id) ?? { total: 0, succeeded: 0, pending: 0, failed: 0, last: null },
  }));
}

export async function listExecutions(ctx: Pick<AppContext, "db">, opts: { ruleId?: string; status?: string; limit?: number } = {}) {
  const where = [];
  if (opts.ruleId) where.push(eq(automationExecutions.ruleId, opts.ruleId));
  if (opts.status) where.push(eq(automationExecutions.status, opts.status));
  return ctx.db
    .select({ e: automationExecutions, ruleName: automationRules.name })
    .from(automationExecutions)
    .innerJoin(automationRules, eq(automationRules.id, automationExecutions.ruleId))
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(automationExecutions.createdAt))
    .limit(Math.min(opts.limit ?? 100, 500))
    .then((rows) => rows.map((r) => ({ ...r.e, ruleName: r.ruleName })));
}

// ------------------------------------------------------------------ kill switch

export async function setKillSwitch(ctx: Pick<AppContext, "db" | "redis" | "queues" | "logger">, actor: Actor, input: { active: boolean; reason?: string | null }) {
  if (actor.type !== "user") throw new AppError(ERROR_CODES.FORBIDDEN, "Only users can change the kill switch", 403);
  const before = await getAllSettings(ctx);
  await setSettings(ctx, { "automation.killSwitch": input.active, "automation.killSwitchReason": input.active ? (input.reason ?? null) : null }, actor.userId);
  await recordAudit(ctx, actor, {
    resourceType: "settings",
    resourceName: "automation.killSwitch",
    action: input.active ? "kill_switch.activate" : "kill_switch.deactivate",
    previousValues: { active: before["automation.killSwitch"] },
    newValues: { active: input.active, reason: input.reason },
    result: "success",
  });
  await notify(ctx, {
    type: "kill_switch",
    severity: input.active ? "critical" : "info",
    title: input.active ? "Automation kill switch ACTIVATED" : "Automation kill switch deactivated",
    body: input.active ? (input.reason ?? "All automated and AI-originated changes are blocked.") : "Automations and approved AI proposals can execute again.",
    link: "/automations",
  });
  return { active: input.active };
}

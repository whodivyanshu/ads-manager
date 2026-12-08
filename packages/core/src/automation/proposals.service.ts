import { actionProposals, automationExecutions } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound, type EntityLevel, type Platform } from "@adcontrol/shared";
import { and, desc, eq, inArray, lt, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "../services/audit.service";
import { changeBudget, setEntityStatus } from "../services/changes.service";
import { addKeywords, addNegativeKeywords } from "../services/google-manage.service";
import { notify } from "../services/notifications.service";
import { assertKillSwitchOff } from "../services/safety.service";

export type ProposalSource = "automation" | "ai" | "user";
export type ProposalChangeType = "set_status" | "change_budget" | "add_keywords" | "add_negative_keywords";

export interface CreateProposalInput {
  source: ProposalSource;
  platform: Platform;
  adAccountId: string | null;
  level: EntityLevel;
  entityId: string | null;
  entityExternalId: string | null;
  entityName: string | null;
  changeType: ProposalChangeType;
  payload: Record<string, unknown>;
  previousValues?: Record<string, unknown> | null;
  rationale?: string | null;
  aiConversationId?: string | null;
  automationExecutionId?: string | null;
  createdBy?: string | null;
  /** hours until the proposal expires (stale data must not be applied days later) */
  ttlHours?: number;
}

export async function createProposal(ctx: Pick<AppContext, "db" | "redis" | "queues" | "logger">, input: CreateProposalInput) {
  // Do not stack identical pending proposals for the same entity + change.
  const existing = input.entityId
    ? await ctx.db
        .select({ id: actionProposals.id })
        .from(actionProposals)
        .where(and(eq(actionProposals.status, "pending"), eq(actionProposals.entityId, input.entityId), eq(actionProposals.changeType, input.changeType), eq(actionProposals.source, input.source)))
        .limit(1)
    : [];
  if (existing[0]) {
    await ctx.db.update(actionProposals).set({ payload: input.payload, rationale: input.rationale ?? null, updatedAt: new Date() }).where(eq(actionProposals.id, existing[0].id));
    return { id: existing[0].id, deduplicated: true };
  }
  const [row] = await ctx.db
    .insert(actionProposals)
    .values({
      source: input.source,
      status: "pending",
      platform: input.platform,
      adAccountId: input.adAccountId,
      level: input.level,
      entityId: input.entityId,
      entityExternalId: input.entityExternalId,
      entityName: input.entityName,
      changeType: input.changeType,
      payload: input.payload,
      previousValues: input.previousValues ?? null,
      rationale: input.rationale ?? null,
      aiConversationId: input.aiConversationId ?? null,
      automationExecutionId: input.automationExecutionId ?? null,
      createdBy: input.createdBy ?? null,
      expiresAt: new Date(Date.now() + (input.ttlHours ?? 72) * 3600_000),
    })
    .returning({ id: actionProposals.id });
  await notify(ctx, {
    type: "proposal.created",
    severity: "info",
    title: `Approval needed: ${describeChange(input.changeType, input.payload)} – ${input.entityName ?? input.entityExternalId ?? ""}`,
    body: input.rationale ?? undefined,
    link: "/automations?tab=approvals",
    data: { proposalId: row!.id, source: input.source },
  });
  return { id: row!.id, deduplicated: false };
}

export function describeChange(type: string, payload: Record<string, unknown>) {
  switch (type) {
    case "set_status":
      return payload.status === "active" ? "Enable" : "Pause";
    case "change_budget":
      return `Change ${payload.budgetType ?? "daily"} budget to ${payload.amount} ${payload.currency ?? ""}`.trim();
    case "add_keywords":
      return `Add ${(payload.keywords as unknown[] | undefined)?.length ?? 0} keyword(s)`;
    case "add_negative_keywords":
      return `Add ${(payload.keywords as unknown[] | undefined)?.length ?? 0} negative keyword(s)`;
    default:
      return type;
  }
}

export async function listProposals(ctx: Pick<AppContext, "db">, opts: { status?: string; source?: string; limit?: number } = {}) {
  const where = [];
  if (opts.status) where.push(eq(actionProposals.status, opts.status));
  if (opts.source) where.push(eq(actionProposals.source, opts.source));
  const rows = await ctx.db
    .select()
    .from(actionProposals)
    .where(where.length ? and(...where) : undefined)
    .orderBy(desc(actionProposals.createdAt))
    .limit(Math.min(opts.limit ?? 100, 500));
  return rows.map((r) => ({ ...r, summary: describeChange(r.changeType, r.payload) }));
}

export async function pendingProposalCount(ctx: Pick<AppContext, "db">) {
  const [r] = await ctx.db.select({ n: sql<number>`count(*)::int` }).from(actionProposals).where(eq(actionProposals.status, "pending"));
  return r?.n ?? 0;
}

async function setExecutionStatus(ctx: Pick<AppContext, "db">, executionId: string | null, values: Partial<typeof automationExecutions.$inferInsert>) {
  if (!executionId) return;
  await ctx.db.update(automationExecutions).set(values).where(eq(automationExecutions.id, executionId));
}

/**
 * Approve or reject a proposal. Approval executes the change through the same safety-checked
 * change services as manual edits; AI/automation sourced proposals also respect the kill switch.
 */
export async function decideProposal(ctx: AppContext, actor: Actor, id: string, input: { decision: "approve" | "reject"; note?: string; confirm?: boolean }) {
  if (actor.type !== "user" || !actor.userId) throw new AppError(ERROR_CODES.FORBIDDEN, "Only a signed-in user can approve or reject proposals", 403);
  const [p] = await ctx.db.select().from(actionProposals).where(eq(actionProposals.id, id));
  if (!p) throw notFound("Proposal");
  if (p.status !== "pending") throw new AppError(ERROR_CODES.CONFLICT, `Proposal is already ${p.status}`, 409);
  if (p.expiresAt && p.expiresAt < new Date()) {
    await ctx.db.update(actionProposals).set({ status: "expired" }).where(eq(actionProposals.id, id));
    await setExecutionStatus(ctx, p.automationExecutionId, { status: "expired" });
    throw new AppError(ERROR_CODES.CONFLICT, "Proposal has expired – re-run the analysis for a fresh recommendation", 409);
  }
  if (input.decision === "reject") {
    // Atomic transition guards against double decisions.
    const upd = await ctx.db
      .update(actionProposals)
      .set({ status: "rejected", decidedBy: actor.userId, decidedAt: new Date(), result: input.note ? { note: input.note } : null })
      .where(and(eq(actionProposals.id, id), eq(actionProposals.status, "pending")))
      .returning({ id: actionProposals.id });
    if (!upd.length) throw new AppError(ERROR_CODES.CONFLICT, "Proposal was decided concurrently", 409);
    await setExecutionStatus(ctx, p.automationExecutionId, { status: "rejected" });
    await recordAudit(ctx, { ...actor, proposalId: id }, { platform: p.platform, adAccountId: p.adAccountId, resourceType: p.level, resourceId: p.entityId, externalResourceId: p.entityExternalId, resourceName: p.entityName, action: "proposal.reject", newValues: { note: input.note }, result: "success" });
    return { id, status: "rejected" as const };
  }

  if (p.source !== "user") await assertKillSwitchOff(ctx, p.source === "ai" ? "ai" : "automation");
  const claim = await ctx.db
    .update(actionProposals)
    .set({ status: "approved", decidedBy: actor.userId, decidedAt: new Date() })
    .where(and(eq(actionProposals.id, id), eq(actionProposals.status, "pending")))
    .returning({ id: actionProposals.id });
  if (!claim.length) throw new AppError(ERROR_CODES.CONFLICT, "Proposal was decided concurrently", 409);
  await setExecutionStatus(ctx, p.automationExecutionId, { status: "approved" });

  const execActor: Actor = { ...actor, proposalId: id, automationExecutionId: p.automationExecutionId ?? undefined };
  try {
    const result = await executeProposalChange(ctx, execActor, p, !!input.confirm);
    await ctx.db.update(actionProposals).set({ status: "executed", executedAt: new Date(), result: result as Record<string, unknown> }).where(eq(actionProposals.id, id));
    await setExecutionStatus(ctx, p.automationExecutionId, { status: "succeeded", executedAt: new Date(), result: result as Record<string, unknown> });
    return { id, status: "executed" as const, result };
  } catch (err) {
    // A confirmation request keeps the proposal pending so the user can confirm.
    if (err instanceof AppError && err.code === ERROR_CODES.CONFIRMATION_REQUIRED) {
      await ctx.db.update(actionProposals).set({ status: "pending", decidedBy: null, decidedAt: null }).where(eq(actionProposals.id, id));
      await setExecutionStatus(ctx, p.automationExecutionId, { status: "pending_approval" });
      throw err;
    }
    const message = err instanceof Error ? err.message : String(err);
    await ctx.db.update(actionProposals).set({ status: "failed", error: message.slice(0, 2000) }).where(eq(actionProposals.id, id));
    await setExecutionStatus(ctx, p.automationExecutionId, { status: "failed", error: message.slice(0, 2000) });
    throw err;
  }
}

async function executeProposalChange(ctx: AppContext, actor: Actor, p: typeof actionProposals.$inferSelect, confirm: boolean): Promise<unknown> {
  if (!p.entityId && (p.changeType === "set_status" || p.changeType === "change_budget")) throw new AppError(ERROR_CODES.VALIDATION, "Proposal has no target entity", 422);
  // A human approved it: evaluate as a manual change (soft limits ask for confirmation, hard caps still block).
  switch (p.changeType) {
    case "set_status":
      return setEntityStatus(ctx, actor, { level: p.level, id: p.entityId!, status: p.payload.status as "active" | "paused", reason: p.rationale ?? undefined, origin: "manual" });
    case "change_budget":
      return changeBudget(ctx, actor, {
        level: p.level,
        id: p.entityId!,
        amount: Number(p.payload.amount),
        budgetType: (p.payload.budgetType as "daily" | "lifetime") ?? undefined,
        confirm,
        reason: p.rationale ?? undefined,
        origin: "manual",
      });
    case "add_keywords":
      return addKeywords(ctx, actor, { adGroupId: String(p.payload.adGroupId), keywords: p.payload.keywords as never, status: "ENABLED" }, { origin: "manual" });
    case "add_negative_keywords":
      return addNegativeKeywords(
        ctx,
        actor,
        { level: (p.payload.level as "campaign" | "ad_group") ?? "campaign", campaignId: p.payload.campaignId as string | undefined, adGroupId: p.payload.adGroupId as string | undefined, keywords: p.payload.keywords as never },
        { origin: "manual" },
      );
    default:
      throw new AppError(ERROR_CODES.NOT_SUPPORTED, `Unsupported change type ${p.changeType}`, 422);
  }
}

export async function expireProposals(ctx: Pick<AppContext, "db">) {
  const expired = await ctx.db
    .update(actionProposals)
    .set({ status: "expired" })
    .where(and(eq(actionProposals.status, "pending"), lt(actionProposals.expiresAt, new Date())))
    .returning({ id: actionProposals.id, executionId: actionProposals.automationExecutionId });
  const execIds = expired.map((e) => e.executionId).filter((x): x is string => !!x);
  if (execIds.length) await ctx.db.update(automationExecutions).set({ status: "expired" }).where(inArray(automationExecutions.id, execIds));
  return expired.length;
}

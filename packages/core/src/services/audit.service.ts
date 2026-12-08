import { auditLogs } from "@adcontrol/database";
import type { Platform } from "@adcontrol/shared";
import type { Actor, AppContext } from "../context";
import { scrubSecrets } from "../logging/logger";

export interface AuditEntry {
  platform?: Platform | null;
  adAccountId?: string | null;
  resourceType: string;
  resourceId?: string | null;
  externalResourceId?: string | null;
  resourceName?: string | null;
  action: string;
  previousValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  result: "success" | "failure" | "partial" | "blocked";
  error?: string | null;
  providerRequestId?: string | null;
}

export async function recordAudit(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, entry: AuditEntry): Promise<string | null> {
  try {
    const [row] = await ctx.db
      .insert(auditLogs)
      .values({
        userId: actor.userId ?? null,
        actorType: actor.type,
        actorLabel: actor.label ?? null,
        platform: entry.platform ?? null,
        adAccountId: entry.adAccountId ?? null,
        resourceType: entry.resourceType,
        resourceId: entry.resourceId ?? null,
        externalResourceId: entry.externalResourceId ?? null,
        resourceName: entry.resourceName ?? null,
        action: entry.action,
        previousValues: entry.previousValues ?? null,
        newValues: entry.newValues ?? null,
        result: entry.result,
        error: entry.error ? scrubSecrets(entry.error).slice(0, 4000) : null,
        providerRequestId: entry.providerRequestId ?? null,
        automationExecutionId: actor.automationExecutionId ?? null,
        proposalId: actor.proposalId ?? null,
        ipAddress: actor.ip ?? null,
      })
      .returning({ id: auditLogs.id });
    return row?.id ?? null;
  } catch (err) {
    // Audit failures are logged loudly but must not mask the original operation result.
    ctx.logger.error({ err, entry: { ...entry, previousValues: undefined, newValues: undefined } }, "failed to write audit log");
    return null;
  }
}

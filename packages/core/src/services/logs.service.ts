import { apiRequestLogs, auditLogs, users } from "@adcontrol/database";
import { and, desc, eq, gte, ilike, lte, ne, or, sql } from "drizzle-orm";
import type { AppContext } from "../context";

export interface AuditQuery {
  platform?: "meta" | "google";
  actorType?: "user" | "automation" | "ai" | "system";
  result?: string;
  adAccountId?: string;
  resourceId?: string;
  search?: string;
  /** Leave out sign-in/sign-out entries. */
  hideSessions?: boolean;
  from?: string;
  to?: string;
  limit?: number;
  offset?: number;
}

export async function queryAuditLogs(ctx: Pick<AppContext, "db">, q: AuditQuery = {}) {
  const where = [];
  if (q.platform) where.push(eq(auditLogs.platform, q.platform));
  if (q.actorType) where.push(eq(auditLogs.actorType, q.actorType));
  if (q.result) where.push(eq(auditLogs.result, q.result));
  if (q.adAccountId) where.push(eq(auditLogs.adAccountId, q.adAccountId));
  if (q.resourceId) where.push(eq(auditLogs.resourceId, q.resourceId));
  if (q.hideSessions) where.push(ne(auditLogs.resourceType, "session"));
  if (q.from) where.push(gte(auditLogs.createdAt, new Date(`${q.from}T00:00:00Z`)));
  if (q.to) where.push(lte(auditLogs.createdAt, new Date(`${q.to}T23:59:59Z`)));
  if (q.search) {
    const s = `%${q.search.replace(/[%_]/g, "")}%`;
    where.push(or(ilike(auditLogs.action, s), ilike(auditLogs.resourceName, s), ilike(auditLogs.externalResourceId, s))!);
  }
  const cond = where.length ? and(...where) : undefined;
  const rows = await ctx.db
    .select({ log: auditLogs, userName: users.name, userEmail: users.email })
    .from(auditLogs)
    .leftJoin(users, eq(users.id, auditLogs.userId))
    .where(cond)
    .orderBy(desc(auditLogs.createdAt))
    .limit(Math.min(q.limit ?? 100, 500))
    .offset(q.offset ?? 0);
  const [{ total } = { total: 0 }] = await ctx.db.select({ total: sql<number>`count(*)::int` }).from(auditLogs).where(cond);
  return { total, items: rows.map((r) => ({ ...r.log, userName: r.userName, userEmail: r.userEmail })) };
}

export async function queryApiRequestLogs(ctx: Pick<AppContext, "db">, q: { platform?: "meta" | "google"; errorsOnly?: boolean; adAccountId?: string; limit?: number; offset?: number } = {}) {
  const where = [];
  if (q.platform) where.push(eq(apiRequestLogs.platform, q.platform));
  if (q.adAccountId) where.push(eq(apiRequestLogs.adAccountId, q.adAccountId));
  if (q.errorsOnly) where.push(or(gte(apiRequestLogs.statusCode, 400), sql`${apiRequestLogs.errorCode} is not null`)!);
  const cond = where.length ? and(...where) : undefined;
  const items = await ctx.db
    .select()
    .from(apiRequestLogs)
    .where(cond)
    .orderBy(desc(apiRequestLogs.createdAt))
    .limit(Math.min(q.limit ?? 100, 500))
    .offset(q.offset ?? 0);
  const summary = await ctx.db
    .select({
      platform: apiRequestLogs.platform,
      total: sql<number>`count(*)::int`,
      errors: sql<number>`count(*) filter (where ${apiRequestLogs.statusCode} >= 400 or ${apiRequestLogs.errorCode} is not null)::int`,
      avgMs: sql<number>`coalesce(avg(${apiRequestLogs.durationMs}),0)::int`,
    })
    .from(apiRequestLogs)
    .where(gte(apiRequestLogs.createdAt, new Date(Date.now() - 24 * 3600_000)))
    .groupBy(apiRequestLogs.platform);
  return { items, last24h: summary };
}

/** Retention clean-up used by the maintenance job. */
export async function pruneLogs(ctx: Pick<AppContext, "db">, opts: { apiRequestDays?: number } = {}) {
  const cutoff = new Date(Date.now() - (opts.apiRequestDays ?? 30) * 24 * 3600_000);
  const res = await ctx.db.delete(apiRequestLogs).where(lte(apiRequestLogs.createdAt, cutoff)).returning({ id: apiRequestLogs.id });
  return { apiRequestLogsDeleted: res.length };
}

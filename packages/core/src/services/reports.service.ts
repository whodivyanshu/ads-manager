import { reportConfigurations, savedReports } from "@adcontrol/database";
import { notFound } from "@adcontrol/shared";
import type { ReportConfig, SavedReportInput } from "@adcontrol/validation";
import { and, desc, eq, isNull, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { getDimensionReport, type ReportDimension } from "./analytics.service";
import { recordAudit } from "./audit.service";
import { notify } from "./notifications.service";

type Ctx = Pick<AppContext, "db" | "redis" | "logger">;

export async function runReport(ctx: Ctx, config: ReportConfig) {
  const r = await getDimensionReport(
    ctx,
    {
      preset: config.preset,
      from: config.from,
      to: config.to,
      platforms: config.platforms.length ? config.platforms : undefined,
      brandIds: config.brandIds.length ? config.brandIds : undefined,
      accountIds: config.accountIds.length ? config.accountIds : undefined,
      reportingCurrency: config.reportingCurrency,
      compare: false,
    },
    config.dimensions as ReportDimension[],
  );
  const sortKey = config.sortBy && (config.metrics as string[]).includes(config.sortBy) ? config.sortBy : (config.dimensions.includes("date") ? "date" : config.metrics[0]!);
  const rows = r.rows
    .map((row) => ({ ...row.dimensions, ...Object.fromEntries(config.metrics.map((m) => [m, (row.metrics as unknown as Record<string, number | null>)[m] ?? null])) }))
    .sort((a, b) => {
      const va = (a as Record<string, unknown>)[sortKey];
      const vb = (b as Record<string, unknown>)[sortKey];
      const dir = config.sortDir === "asc" ? 1 : -1;
      if (typeof va === "number" && typeof vb === "number") return (va - vb) * dir;
      return String(va ?? "").localeCompare(String(vb ?? "")) * (sortKey === "date" ? 1 : dir);
    })
    .slice(0, config.limit);
  return {
    columns: [...config.dimensions, ...config.metrics],
    rows,
    totals: Object.fromEntries(config.metrics.map((m) => [m, (r.totals as unknown as Record<string, number | null>)[m] ?? null])),
    scope: r.scope,
    currency: r.currency,
    attribution: r.attribution,
  };
}

const RATIO_AS_PERCENT = new Set(["ctr", "conversionRate"]);

/** RFC 4180 CSV with a formula-injection guard (cells starting with = + - @ are prefixed). */
export function toCsv(columns: string[], rows: Record<string, unknown>[], meta?: { title?: string; currency?: string; range?: { from: string; to: string } }) {
  const esc = (v: unknown) => {
    if (v === null || v === undefined) return "";
    let s = typeof v === "number" ? String(Math.round(v * 10000) / 10000) : String(v);
    if (/^[=+\-@\t\r]/.test(s) && typeof v !== "number") s = `'${s}`;
    return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const header = columns.map((c) => (RATIO_AS_PERCENT.has(c) ? `${c}_pct` : c));
  const lines = [header.map(esc).join(",")];
  for (const r of rows) lines.push(columns.map((c) => esc(RATIO_AS_PERCENT.has(c) && typeof r[c] === "number" ? (r[c] as number) * 100 : r[c])).join(","));
  const preface = meta ? [`# ${meta.title ?? "AdControl report"}`, meta.range ? `# Range: ${meta.range.from} to ${meta.range.to}` : "", meta.currency ? `# Money columns in ${meta.currency}` : ""].filter(Boolean) : [];
  return [...preface, ...lines].join("\r\n") + "\r\n";
}

export async function listSavedReports(ctx: Pick<AppContext, "db">) {
  const reports = await ctx.db.select().from(savedReports).where(isNull(savedReports.deletedAt)).orderBy(desc(savedReports.updatedAt));
  const latest = await ctx.db
    .select({ savedReportId: reportConfigurations.savedReportId, version: sql<number>`max(${reportConfigurations.version})::int` })
    .from(reportConfigurations)
    .groupBy(reportConfigurations.savedReportId);
  return reports.map((r) => ({ ...r, version: latest.find((l) => l.savedReportId === r.id)?.version ?? 1 }));
}

export async function getSavedReport(ctx: Pick<AppContext, "db">, id: string) {
  const [r] = await ctx.db.select().from(savedReports).where(and(eq(savedReports.id, id), isNull(savedReports.deletedAt)));
  if (!r) throw notFound("Report");
  const versions = await ctx.db.select().from(reportConfigurations).where(eq(reportConfigurations.savedReportId, id)).orderBy(desc(reportConfigurations.version));
  return { ...r, config: versions[0]?.config as ReportConfig, version: versions[0]?.version ?? 1, versions: versions.map((v) => ({ version: v.version, createdAt: v.createdAt })) };
}

export async function createSavedReport(ctx: Ctx, actor: Actor, input: SavedReportInput) {
  const [r] = await ctx.db.insert(savedReports).values({ name: input.name, description: input.description ?? null, schedule: input.schedule ?? null, createdBy: actor.userId ?? null }).returning();
  await ctx.db.insert(reportConfigurations).values({ savedReportId: r!.id, version: 1, config: input.config as unknown as Record<string, unknown> });
  await recordAudit(ctx, actor, { resourceType: "report", resourceId: r!.id, resourceName: r!.name, action: "report.create", newValues: input as unknown as Record<string, unknown>, result: "success" });
  return getSavedReport(ctx, r!.id);
}

/** Every config change creates a new version (report history is preserved). */
export async function updateSavedReport(ctx: Ctx, actor: Actor, id: string, input: SavedReportInput) {
  const current = await getSavedReport(ctx, id);
  await ctx.db.update(savedReports).set({ name: input.name, description: input.description ?? null, schedule: input.schedule ?? null }).where(eq(savedReports.id, id));
  if (JSON.stringify(current.config) !== JSON.stringify(input.config)) {
    await ctx.db.insert(reportConfigurations).values({ savedReportId: id, version: current.version + 1, config: input.config as unknown as Record<string, unknown> });
  }
  await recordAudit(ctx, actor, { resourceType: "report", resourceId: id, resourceName: input.name, action: "report.update", previousValues: { config: current.config }, newValues: { config: input.config }, result: "success" });
  return getSavedReport(ctx, id);
}

export async function deleteSavedReport(ctx: Ctx, actor: Actor, id: string) {
  const r = await getSavedReport(ctx, id);
  await ctx.db.update(savedReports).set({ deletedAt: new Date() }).where(eq(savedReports.id, id));
  await recordAudit(ctx, actor, { resourceType: "report", resourceId: id, resourceName: r.name, action: "report.delete", result: "success" });
}

export async function runSavedReport(ctx: Ctx, id: string) {
  const r = await getSavedReport(ctx, id);
  const result = await runReport(ctx, r.config);
  await ctx.db.update(savedReports).set({ lastRunAt: new Date() }).where(eq(savedReports.id, id));
  return { report: { id: r.id, name: r.name, version: r.version }, ...result };
}

const SCHEDULE_MS: Record<string, number> = { daily: 24 * 3600_000, weekly: 7 * 24 * 3600_000, monthly: 30 * 24 * 3600_000 };

/**
 * Runs saved reports whose schedule is due and posts an in-app notification (and the notification webhook, when
 * configured) with headline totals and a link to the report. Called hourly by the reporting worker.
 */
export async function runDueScheduledReports(ctx: Pick<AppContext, "db" | "redis" | "logger" | "queues">, now = new Date()) {
  const due = (await ctx.db.select().from(savedReports).where(and(isNull(savedReports.deletedAt), sql`${savedReports.schedule} is not null`))).filter(
    (r) => r.schedule && SCHEDULE_MS[r.schedule] && (!r.lastRunAt || now.getTime() - r.lastRunAt.getTime() >= SCHEDULE_MS[r.schedule]! - 5 * 60_000),
  );
  let ran = 0;
  for (const r of due) {
    try {
      const result = await runSavedReport(ctx, r.id);
      const t = result.totals as Record<string, number | null>;
      const cur = result.scope.reportingCurrency;
      const fmt = (v: number | null | undefined, d = 2) => (v == null ? "–" : v.toLocaleString("en-US", { maximumFractionDigits: d }));
      const parts = [
        t.spend !== undefined && `Spend ${fmt(t.spend)} ${cur}`,
        t.conversionValue !== undefined && `Revenue ${fmt(t.conversionValue)} ${cur}`,
        t.roas !== undefined && `ROAS ${fmt(t.roas)}`,
        t.conversions !== undefined && `Conversions ${fmt(t.conversions, 0)}`,
      ].filter(Boolean);
      await notify(ctx, {
        type: "report.scheduled",
        severity: "info",
        title: `${r.schedule![0]!.toUpperCase()}${r.schedule!.slice(1)} report ready: ${r.name}`,
        body: `${result.scope.range.from} → ${result.scope.range.to}. ${parts.join(" · ")}`,
        link: `/reports?r=${r.id}`,
        data: { reportId: r.id, version: result.report.version, rows: result.rows.length },
        dedupeKey: `report:${r.id}:${now.toISOString().slice(0, 10)}`,
        dedupeWindowMinutes: 60 * 20,
      });
      ran++;
    } catch (err) {
      ctx.logger.warn({ reportId: r.id, err: err instanceof Error ? err.message : String(err) }, "scheduled report failed");
    }
  }
  return { due: due.length, ran };
}

import { reports, type AppContext } from "@adcontrol/core";
import { reportConfigSchema, savedReportSchema } from "@adcontrol/validation";
import type { FastifyInstance, FastifyReply } from "fastify";
import { actorOf, idParam, ok, parse } from "../lib/http";

type ReportResult = Awaited<ReturnType<typeof reports.runReport>>;

function sendCsv(reply: FastifyReply, name: string, r: ReportResult) {
  const range = r.scope.range;
  const csv = reports.toCsv(r.columns, r.rows as Record<string, unknown>[], { title: name, currency: r.scope.reportingCurrency, range: { from: range.from, to: range.to } });
  const file = `${name.replace(/[^\w\- ]/g, "").trim().replace(/\s+/g, "-") || "report"}-${range.from}-to-${range.to}.csv`;
  return reply.type("text/csv; charset=utf-8").header("content-disposition", `attachment; filename="${file}"`).send(csv);
}

export async function reportRoutes(app: FastifyInstance, ctx: AppContext) {
  app.post("/reports/run", { config: { role: "viewer" } }, async (req) => ok(await reports.runReport(ctx, parse(reportConfigSchema, req.body))));

  app.post("/reports/export", { config: { role: "viewer" } }, async (req, reply) => sendCsv(reply, "AdControl report", await reports.runReport(ctx, parse(reportConfigSchema, req.body))));

  app.get("/reports/saved", async () => ok(await reports.listSavedReports(ctx)));
  app.get("/reports/saved/:id", async (req) => ok(await reports.getSavedReport(ctx, idParam(req))));
  app.post("/reports/saved", { config: { role: "analyst" } }, async (req) => ok(await reports.createSavedReport(ctx, actorOf(req), parse(savedReportSchema, req.body))));
  app.put("/reports/saved/:id", { config: { role: "analyst" } }, async (req) => ok(await reports.updateSavedReport(ctx, actorOf(req), idParam(req), parse(savedReportSchema, req.body))));
  app.delete("/reports/saved/:id", { config: { role: "analyst" } }, async (req) => ok(await reports.deleteSavedReport(ctx, actorOf(req), idParam(req))));
  app.get("/reports/saved/:id/run", async (req) => ok(await reports.runSavedReport(ctx, idParam(req))));
  app.get("/reports/saved/:id/export.csv", async (req, reply) => {
    const r = await reports.runSavedReport(ctx, idParam(req));
    return sendCsv(reply, r.report.name, r);
  });
}

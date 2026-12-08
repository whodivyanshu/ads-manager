import { automationEngine, proposals, rules, settings, type AppContext } from "@adcontrol/core";
import { automationRuleSchema, killSwitchSchema, proposalDecisionSchema } from "@adcontrol/validation";
import type { FastifyInstance } from "fastify";
import { z } from "zod";
import { actorOf, idParam, ok, parse } from "../lib/http";

export async function automationRoutes(app: FastifyInstance, ctx: AppContext) {
  // ------------------------------ rules ------------------------------
  app.get("/automations/rules", async () => ok(await rules.listRules(ctx)));
  app.get("/automations/rules/:id", async (req) => ok(await rules.getRule(ctx, idParam(req))));
  app.post("/automations/rules", async (req) => ok(await rules.createRule(ctx, actorOf(req), parse(automationRuleSchema, req.body))));
  app.put("/automations/rules/:id", async (req) => ok(await rules.updateRule(ctx, actorOf(req), idParam(req), parse(automationRuleSchema, req.body))));
  app.post("/automations/rules/:id/enabled", async (req) => {
    const { enabled } = parse(z.object({ enabled: z.boolean() }), req.body);
    return ok(await rules.setRuleEnabled(ctx, actorOf(req), idParam(req), enabled));
  });
  app.delete("/automations/rules/:id", async (req) => ok(await rules.deleteRule(ctx, actorOf(req), idParam(req))));

  /** Dry run: evaluates the rule against current data and reports what it would do, without changing anything. */
  app.post("/automations/rules/:id/test", { config: { role: "analyst" } }, async (req) => ok(await automationEngine.evaluateRule(ctx, idParam(req), { dryRun: true })));

  /** Runs the rule now (suggest mode → proposals; auto mode → bounded, audited execution). */
  app.post("/automations/rules/:id/run", { config: { rateLimit: { max: 10, timeWindow: "1 minute" } } }, async (req) => ok(await automationEngine.evaluateRule(ctx, idParam(req), { dryRun: false })));

  app.get("/automations/executions", async (req) => {
    const q = parse(z.object({ ruleId: z.uuid().optional(), status: z.string().max(30).optional(), limit: z.coerce.number().int().min(1).max(500).default(100) }), req.query);
    return ok(await rules.listExecutions(ctx, q));
  });

  // ------------------------------ kill switch ------------------------------
  app.get("/automations/kill-switch", async () => {
    const all = await settings.getAllSettings(ctx);
    return ok({ active: all["automation.killSwitch"], reason: all["automation.killSwitchReason"] });
  });
  app.post("/automations/kill-switch", async (req) => ok(await rules.setKillSwitch(ctx, actorOf(req), parse(killSwitchSchema, req.body))));

  // ------------------------------ approvals ------------------------------
  app.get("/proposals", async (req) => {
    const q = parse(
      z.object({
        status: z.enum(["pending", "approved", "rejected", "executed", "failed", "expired"]).optional(),
        source: z.enum(["automation", "ai", "user"]).optional(),
        limit: z.coerce.number().int().min(1).max(500).default(100),
      }),
      req.query,
    );
    return ok(await proposals.listProposals(ctx, q));
  });
  app.get("/proposals/count", async () => ok({ pending: await proposals.pendingProposalCount(ctx) }));
  app.post("/proposals/:id/decision", async (req) => ok(await proposals.decideProposal(ctx, actorOf(req), idParam(req), parse(proposalDecisionSchema, req.body))));
}

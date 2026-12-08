import { assistant, type AppContext } from "@adcontrol/core";
import { aiChatSchema } from "@adcontrol/validation";
import type { FastifyInstance } from "fastify";
import { actorOf, idParam, ok, parse, userIdOf } from "../lib/http";

export async function aiRoutes(app: FastifyInstance, ctx: AppContext) {
  app.get("/ai/status", async () => ok(await assistant.aiStatus(ctx)));

  /**
   * The assistant only reads data through the tool layer; anything that changes an account becomes a proposal
   * that an admin must approve, so chatting is allowed for every role.
   */
  app.post("/ai/chat", { config: { role: "viewer", rateLimit: { max: 20, timeWindow: "1 minute" } } }, async (req) => {
    const input = parse(aiChatSchema, req.body);
    return ok(await assistant.sendMessage(ctx, actorOf(req), { conversationId: input.conversationId, message: input.message, provider: input.provider, model: input.model }));
  });

  app.get("/ai/conversations", async (req) => ok(await assistant.listConversations(ctx, userIdOf(req))));
  app.get("/ai/conversations/:id", async (req) => ok(await assistant.getConversation(ctx, userIdOf(req), idParam(req))));
  app.delete("/ai/conversations/:id", { config: { role: "viewer" } }, async (req) => ok(await assistant.deleteConversation(ctx, userIdOf(req), idParam(req))));
}

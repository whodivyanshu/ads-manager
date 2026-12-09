import { aiConversations, aiMessages, brands } from "@adcontrol/database";
import { AppError, ERROR_CODES, notFound, todayInTimezone } from "@adcontrol/shared";
import { and, asc, desc, eq, isNull } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "../services/audit.service";
import { listAccounts } from "../services/accounts.service";
import { getAllSettings } from "../services/settings.service";
import { aiProviderStatus, createAiProvider, type AgentResult, type AiProviderId, AiProviderError, type ChatTurn } from "./providers";
import { executeAiTool, toolSpecs, type ToolContext } from "./tools";

const HISTORY_LIMIT = 20;

export async function aiStatus(ctx: Pick<AppContext, "env" | "db" | "redis">) {
  const settings = await getAllSettings(ctx);
  const providers = aiProviderStatus(ctx.env, { provider: settings["ai.provider"], model: settings["ai.model"] });
  return { selected: settings["ai.provider"], model: settings["ai.model"], providers };
}

async function buildSystemPrompt(ctx: AppContext): Promise<string> {
  const settings = await getAllSettings(ctx);
  const accounts = await listAccounts(ctx, { managedOnly: true });
  const brandRows = await ctx.db.select({ name: brands.name }).from(brands).where(isNull(brands.deletedAt));
  const today = todayInTimezone(settings["reporting.timezone"]);
  return `You are AdControl's advertising analyst for an in-house marketing team. You analyse Meta Ads and Google Ads performance for these brands: ${brandRows.map((b) => b.name).join(", ") || "(none yet)"}.

Today is ${today} (${settings["reporting.timezone"]}). The reporting currency is ${settings["reporting.currency"]}.
Managed ad accounts: ${accounts.map((a) => `${a.name} [${a.platform}, ${a.currency}${a.brandName ? `, ${a.brandName}` : ""}]`).join("; ") || "none connected yet"}.

Rules you must follow:
1. Use ONLY numbers returned by the tools in this conversation. Never estimate, invent or extrapolate metrics. If data is missing, say so and suggest syncing or connecting the account.
2. Always state the date range and the currency of every figure. Account-level metrics are in each account's own currency; converted totals use the reporting currency and the exchange rates the tool returned – mention the rates when you compare currencies.
3. Never add amounts in different currencies yourself. Use converted totals from the tools.
4. Meta and Google attribute conversions differently (Meta: 7-day click/1-day view by default; Google: its conversion actions and attribution model). Blended conversions can double count the same order – say so when you combine platforms.
5. Recent days can still change (conversion lag); flag preliminary data when the tools indicate it.
6. You cannot change anything directly. To recommend a change use propose_status_change, propose_budget_change or propose_negative_keywords – these only create proposals that a human must approve in AdControl. Tell the user a proposal was created and that it awaits approval. Only propose changes the user asked for or that are strongly supported by the data, and keep budget changes moderate.
7. Be concise and specific: lead with the answer, then the evidence (a small table is fine), then concrete next steps. Use Markdown.`;
}

export async function listConversations(ctx: Pick<AppContext, "db">, userId: string) {
  return ctx.db
    .select({ id: aiConversations.id, title: aiConversations.title, provider: aiConversations.provider, model: aiConversations.model, updatedAt: aiConversations.updatedAt, createdAt: aiConversations.createdAt })
    .from(aiConversations)
    .where(eq(aiConversations.userId, userId))
    .orderBy(desc(aiConversations.updatedAt))
    .limit(100);
}

export async function getConversation(ctx: Pick<AppContext, "db">, userId: string, id: string) {
  const [c] = await ctx.db.select().from(aiConversations).where(and(eq(aiConversations.id, id), eq(aiConversations.userId, userId)));
  if (!c) throw notFound("Conversation");
  const messages = await ctx.db.select().from(aiMessages).where(eq(aiMessages.conversationId, id)).orderBy(asc(aiMessages.createdAt));
  return { ...c, messages };
}

export async function deleteConversation(ctx: Pick<AppContext, "db">, userId: string, id: string) {
  await getConversation(ctx, userId, id);
  await ctx.db.delete(aiConversations).where(eq(aiConversations.id, id));
}

export interface SendMessageInput {
  conversationId?: string | null;
  message: string;
  provider?: AiProviderId | null;
  model?: string | null;
}

export async function sendMessage(ctx: AppContext, actor: Actor, input: SendMessageInput) {
  if (actor.type !== "user" || !actor.userId) throw new AppError(ERROR_CODES.FORBIDDEN, "Sign in to use the assistant", 403);
  const text = input.message.trim();
  if (!text) throw new AppError(ERROR_CODES.VALIDATION, "Message is empty", 400);
  if (text.length > 8000) throw new AppError(ERROR_CODES.VALIDATION, "Message is too long (8,000 characters max)", 400);

  const status = await aiStatus(ctx);
  const preferred = (input.provider ?? status.selected) as AiProviderId;
  // The workspace model override belongs to the workspace's selected provider only.
  const preferredModel = input.model ?? (preferred === status.selected ? status.model : null);
  // Server-side fallback order: preferred first, then any other configured LLM provider. Offline analyst last (dev only).
  const order: AiProviderId[] = [preferred, ...(["anthropic", "openai", "gemini"] as AiProviderId[]).filter((p) => p !== preferred), "offline"];
  const candidates = [...new Set(order)]
    .map((id) => createAiProvider(ctx.env, id, id === preferred ? preferredModel : null))
    .filter((p): p is NonNullable<typeof p> => p !== null);
  if (!candidates.length) throw new AppError(ERROR_CODES.CONFIG, "No AI provider is configured. Set an API key and model (e.g. ANTHROPIC_API_KEY and ANTHROPIC_MODEL) on the server.", 503);

  let conversationId = input.conversationId ?? null;
  if (conversationId) await getConversation(ctx, actor.userId, conversationId);
  else {
    const [c] = await ctx.db
      .insert(aiConversations)
      .values({ userId: actor.userId, title: text.slice(0, 80), provider: candidates[0]!.id, model: input.model || candidates[0]!.defaultModel })
      .returning({ id: aiConversations.id });
    conversationId = c!.id;
  }
  const prior = await ctx.db.select({ role: aiMessages.role, content: aiMessages.content }).from(aiMessages).where(eq(aiMessages.conversationId, conversationId)).orderBy(desc(aiMessages.createdAt)).limit(HISTORY_LIMIT);
  const history: ChatTurn[] = prior
    .reverse()
    .filter((m) => (m.role === "user" || m.role === "assistant") && m.content)
    .map((m) => ({ role: m.role as "user" | "assistant", content: m.content }));
  history.push({ role: "user", content: text });
  await ctx.db.insert(aiMessages).values({ conversationId, role: "user", content: text });

  const system = await buildSystemPrompt(ctx);
  const tools = toolSpecs();
  const tc: ToolContext = { ctx, actor, conversationId, proposals: [] };
  let result: AgentResult | null = null;
  const errors: string[] = [];
  for (const provider of candidates) {
    // The offline analyst is only a last resort when the user chose it or no LLM is configured.
    if (provider.id === "offline" && preferred !== "offline" && candidates.some((c) => c.id !== "offline") && errors.length === 0) continue;
    try {
      result = await provider.run({ system, history, tools, executeTool: (name, args) => executeAiTool(tc, name, args), model: provider.id === preferred ? preferredModel : null });
      break;
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      errors.push(`${provider.id}: ${message}`);
      ctx.logger.warn({ provider: provider.id, err: message }, "AI provider failed");
      if (err instanceof AiProviderError && !err.retryable && provider.id === preferred && tc.proposals.length) break;
    }
  }
  if (!result) {
    await ctx.db.insert(aiMessages).values({ conversationId, role: "assistant", content: `The AI provider request failed. ${errors.join(" | ").slice(0, 500)}` });
    throw new AppError(ERROR_CODES.PROVIDER, `AI provider request failed: ${errors.join(" | ").slice(0, 500)}`, 502);
  }
  const [saved] = await ctx.db
    .insert(aiMessages)
    .values({
      conversationId,
      role: "assistant",
      content: result.text || "(no answer)",
      toolCalls: result.toolCalls,
      toolResults: tc.proposals.length ? [{ proposals: tc.proposals }] : null,
      inputTokens: result.usage.inputTokens,
      outputTokens: result.usage.outputTokens,
    })
    .returning();
  await ctx.db.update(aiConversations).set({ provider: result.provider, model: result.model, updatedAt: new Date() }).where(eq(aiConversations.id, conversationId));
  if (tc.proposals.length) {
    await recordAudit(ctx, { ...actor, type: "ai", label: `${result.provider}:${result.model}` }, { resourceType: "ai_conversation", resourceId: conversationId, action: "ai.proposals.created", newValues: { proposals: tc.proposals }, result: "success" });
  }
  return {
    conversationId,
    message: saved!,
    provider: result.provider,
    model: result.model,
    fallbackUsed: result.provider !== preferred,
    proposals: tc.proposals,
    toolCalls: result.toolCalls.map((t) => ({ name: t.name, ok: t.ok, durationMs: t.durationMs })),
  };
}

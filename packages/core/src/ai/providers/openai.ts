import OpenAI from "openai";
import { AiProviderError, DEFAULT_MAX_ITERATIONS, runTool, type AgentResult, type AgentRunOptions, type AiProvider, type ToolCallRecord } from "./types";

export class OpenAiProvider implements AiProvider {
  readonly id = "openai" as const;
  private readonly client: OpenAI;
  constructor(
    apiKey: string,
    readonly defaultModel: string,
  ) {
    this.client = new OpenAI({ apiKey, maxRetries: 3, timeout: 120_000 });
  }

  async run(opts: AgentRunOptions): Promise<AgentResult> {
    const model = opts.model || this.defaultModel;
    const tools: OpenAI.Chat.Completions.ChatCompletionTool[] = opts.tools.map((t) => ({ type: "function", function: { name: t.name, description: t.description, parameters: t.parameters } }));
    const messages: OpenAI.Chat.Completions.ChatCompletionMessageParam[] = [{ role: "system", content: opts.system }, ...opts.history.map((h) => ({ role: h.role, content: h.content }))];
    const log: ToolCallRecord[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const maxIter = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    let lastText = "";
    for (let i = 0; i < maxIter; i++) {
      let res: OpenAI.Chat.Completions.ChatCompletion;
      try {
        res = await this.client.chat.completions.create({ model, messages, tools }, { signal: opts.signal });
      } catch (err) {
        if (err instanceof OpenAI.APIError) throw new AiProviderError(`OpenAI API error ${err.status ?? ""}: ${err.message}`, "openai", err.status === 429 || (err.status ?? 0) >= 500);
        throw err;
      }
      usage.inputTokens += res.usage?.prompt_tokens ?? 0;
      usage.outputTokens += res.usage?.completion_tokens ?? 0;
      const choice = res.choices[0];
      if (!choice) break;
      const msg = choice.message;
      if (msg.content) lastText = msg.content.trim();
      const calls = (msg.tool_calls ?? []).filter((c): c is OpenAI.Chat.Completions.ChatCompletionMessageFunctionToolCall => c.type === "function");
      if (!calls.length) return { provider: this.id, model, text: lastText, toolCalls: log, usage, stopReason: choice.finish_reason ?? "stop" };
      messages.push({ role: "assistant", content: msg.content ?? null, tool_calls: calls });
      for (const call of calls) {
        let args: unknown;
        try {
          args = JSON.parse(call.function.arguments || "{}");
        } catch {
          messages.push({ role: "tool", tool_call_id: call.id, content: JSON.stringify({ error: "Arguments were not valid JSON" }) });
          continue;
        }
        const r = await runTool(opts.executeTool, call.function.name, args, log);
        messages.push({ role: "tool", tool_call_id: call.id, content: r.content });
      }
    }
    return { provider: this.id, model, text: lastText || "I stopped after reaching the tool-call limit for one answer. Please narrow the question.", toolCalls: log, usage, stopReason: "max_iterations" };
  }
}

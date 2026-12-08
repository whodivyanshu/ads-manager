import Anthropic from "@anthropic-ai/sdk";
import { AiProviderError, DEFAULT_MAX_ITERATIONS, runTool, type AgentResult, type AgentRunOptions, type AiProvider, type ToolCallRecord } from "./types";

export class AnthropicProvider implements AiProvider {
  readonly id = "anthropic" as const;
  private readonly client: Anthropic;
  constructor(
    apiKey: string,
    readonly defaultModel: string,
  ) {
    this.client = new Anthropic({ apiKey, maxRetries: 3, timeout: 120_000 });
  }

  async run(opts: AgentRunOptions): Promise<AgentResult> {
    const model = opts.model || this.defaultModel;
    const tools: Anthropic.Tool[] = opts.tools.map((t) => ({ name: t.name, description: t.description, input_schema: t.parameters as Anthropic.Tool.InputSchema }));
    const messages: Anthropic.MessageParam[] = opts.history.map((h) => ({ role: h.role, content: h.content }));
    const log: ToolCallRecord[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const maxIter = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    let lastText = "";
    for (let i = 0; i < maxIter; i++) {
      let response: Anthropic.Message;
      try {
        response = await this.client.messages.create(
          {
            model,
            max_tokens: 8000,
            system: opts.system,
            thinking: { type: "adaptive" },
            tools,
            messages,
          },
          { signal: opts.signal },
        );
      } catch (err) {
        if (err instanceof Anthropic.APIError) throw new AiProviderError(`Claude API error ${err.status ?? ""}: ${err.message}`, "anthropic", err.status === 429 || (err.status ?? 0) >= 500);
        throw err;
      }
      usage.inputTokens += response.usage.input_tokens;
      usage.outputTokens += response.usage.output_tokens;
      const text = response.content
        .filter((b): b is Anthropic.TextBlock => b.type === "text")
        .map((b) => b.text)
        .join("\n")
        .trim();
      if (text) lastText = text;
      if (response.stop_reason === "pause_turn") {
        messages.push({ role: "assistant", content: response.content });
        continue;
      }
      if (response.stop_reason !== "tool_use") {
        return { provider: this.id, model, text: lastText, toolCalls: log, usage, stopReason: response.stop_reason ?? "end_turn" };
      }
      // Keep the full assistant content (thinking blocks included) for the next request.
      messages.push({ role: "assistant", content: response.content });
      const results: Anthropic.ToolResultBlockParam[] = [];
      for (const block of response.content) {
        if (block.type !== "tool_use") continue;
        const r = await runTool(opts.executeTool, block.name, block.input, log);
        results.push({ type: "tool_result", tool_use_id: block.id, content: r.content, is_error: r.isError });
      }
      messages.push({ role: "user", content: results });
    }
    return { provider: this.id, model, text: lastText || "I stopped after reaching the tool-call limit for one answer. Please narrow the question.", toolCalls: log, usage, stopReason: "max_iterations" };
  }
}

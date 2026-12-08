import { GoogleGenAI, type Content, type FunctionCall, type Part } from "@google/genai";
import { AiProviderError, DEFAULT_MAX_ITERATIONS, runTool, type AgentResult, type AgentRunOptions, type AiProvider, type ToolCallRecord } from "./types";

export class GeminiProvider implements AiProvider {
  readonly id = "gemini" as const;
  private readonly client: GoogleGenAI;
  constructor(
    apiKey: string,
    readonly defaultModel: string,
  ) {
    this.client = new GoogleGenAI({ apiKey });
  }

  async run(opts: AgentRunOptions): Promise<AgentResult> {
    const model = opts.model || this.defaultModel;
    const contents: Content[] = opts.history.map((h) => ({ role: h.role === "assistant" ? "model" : "user", parts: [{ text: h.content }] }));
    const functionDeclarations = opts.tools.map((t) => ({ name: t.name, description: t.description, parametersJsonSchema: t.parameters }));
    const log: ToolCallRecord[] = [];
    const usage = { inputTokens: 0, outputTokens: 0 };
    const maxIter = opts.maxIterations ?? DEFAULT_MAX_ITERATIONS;
    let lastText = "";
    for (let i = 0; i < maxIter; i++) {
      let res;
      try {
        res = await this.client.models.generateContent({
          model,
          contents,
          config: { systemInstruction: opts.system, tools: [{ functionDeclarations }], abortSignal: opts.signal },
        });
      } catch (err) {
        const message = err instanceof Error ? err.message : String(err);
        throw new AiProviderError(`Gemini API error: ${message}`, "gemini", /429|5\d\d|unavailable/i.test(message));
      }
      usage.inputTokens += res.usageMetadata?.promptTokenCount ?? 0;
      usage.outputTokens += res.usageMetadata?.candidatesTokenCount ?? 0;
      const parts: Part[] = res.candidates?.[0]?.content?.parts ?? [];
      const text = parts
        .filter((p) => typeof p.text === "string" && !p.thought)
        .map((p) => p.text)
        .join("")
        .trim();
      if (text) lastText = text;
      const calls: FunctionCall[] = res.functionCalls ?? [];
      if (!calls.length) return { provider: this.id, model, text: lastText, toolCalls: log, usage, stopReason: String(res.candidates?.[0]?.finishReason ?? "STOP") };
      contents.push({ role: "model", parts });
      const responses: Part[] = [];
      for (const call of calls) {
        const r = await runTool(opts.executeTool, call.name ?? "", call.args ?? {}, log);
        let parsed: unknown;
        try {
          parsed = JSON.parse(r.content);
        } catch {
          parsed = { result: r.content };
        }
        responses.push({ functionResponse: { id: call.id, name: call.name, response: r.isError ? { error: parsed } : { output: parsed } } });
      }
      contents.push({ role: "user", parts: responses });
    }
    return { provider: this.id, model, text: lastText || "I stopped after reaching the tool-call limit for one answer. Please narrow the question.", toolCalls: log, usage, stopReason: "max_iterations" };
  }
}

export type AiProviderId = "anthropic" | "openai" | "gemini" | "offline";

export interface ToolSpec {
  name: string;
  description: string;
  /** JSON Schema (object) for the arguments */
  parameters: Record<string, unknown>;
}

export interface ChatTurn {
  role: "user" | "assistant";
  content: string;
}

export interface ToolExecution {
  content: string;
  isError?: boolean;
}

export interface AgentRunOptions {
  system: string;
  history: ChatTurn[];
  tools: ToolSpec[];
  executeTool: (name: string, args: unknown) => Promise<ToolExecution>;
  maxIterations?: number;
  model?: string | null;
  signal?: AbortSignal;
}

export interface ToolCallRecord {
  name: string;
  args: unknown;
  ok: boolean;
  durationMs: number;
}

export interface AgentResult {
  provider: AiProviderId;
  model: string;
  text: string;
  toolCalls: ToolCallRecord[];
  usage: { inputTokens: number; outputTokens: number };
  stopReason: string;
}

export interface AiProvider {
  readonly id: AiProviderId;
  readonly defaultModel: string;
  run(opts: AgentRunOptions): Promise<AgentResult>;
}

export class AiProviderError extends Error {
  constructor(
    message: string,
    readonly provider: AiProviderId,
    readonly retryable = false,
  ) {
    super(message);
    this.name = "AiProviderError";
  }
}

export const DEFAULT_MAX_ITERATIONS = 8;

/** Runs a tool and records timing; never throws (errors are returned to the model). */
export async function runTool(executeTool: AgentRunOptions["executeTool"], name: string, args: unknown, log: ToolCallRecord[]): Promise<ToolExecution> {
  const t0 = Date.now();
  try {
    const r = await executeTool(name, args);
    log.push({ name, args, ok: !r.isError, durationMs: Date.now() - t0 });
    return r;
  } catch (err) {
    log.push({ name, args, ok: false, durationMs: Date.now() - t0 });
    return { content: JSON.stringify({ error: err instanceof Error ? err.message : String(err) }), isError: true };
  }
}

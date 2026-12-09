import type { Env } from "../../config/env";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { OfflineAnalystProvider } from "./offline";
import { OpenAiProvider } from "./openai";
import type { AiProvider, AiProviderId } from "./types";

export * from "./types";

type LlmId = "anthropic" | "openai" | "gemini";
const LLM: Record<LlmId, { label: string; keyVar: string; modelVar: string; key: (e: Env) => string | undefined; model: (e: Env) => string | undefined }> = {
  anthropic: { label: "Claude (Anthropic)", keyVar: "ANTHROPIC_API_KEY", modelVar: "ANTHROPIC_MODEL", key: (e) => e.ANTHROPIC_API_KEY, model: (e) => e.ANTHROPIC_MODEL },
  openai: { label: "OpenAI", keyVar: "OPENAI_API_KEY", modelVar: "OPENAI_MODEL", key: (e) => e.OPENAI_API_KEY, model: (e) => e.OPENAI_MODEL },
  gemini: { label: "Gemini (Google)", keyVar: "GEMINI_API_KEY", modelVar: "GEMINI_MODEL", key: (e) => e.GEMINI_API_KEY, model: (e) => e.GEMINI_MODEL },
};

/**
 * Which providers can run. An LLM provider needs an API key and a model ID: the provider's *_MODEL variable, or the
 * workspace model override (Settings → AI) when that provider is the selected one.
 */
export function aiProviderStatus(env: Env, selection?: { provider?: string | null; model?: string | null }) {
  const llm = (Object.keys(LLM) as LlmId[]).map((id) => {
    const p = LLM[id];
    const override = selection?.provider === id ? selection.model || undefined : undefined;
    const model = override ?? p.model(env) ?? null;
    const hasKey = !!p.key(env);
    const missing = [...(hasKey ? [] : [p.keyVar]), ...(model ? [] : [p.modelVar])];
    return { id, label: p.label, configured: missing.length === 0, hasKey, missing, defaultModel: model };
  });
  const offline = env.NODE_ENV !== "production";
  return [
    ...llm,
    { id: "offline" as const, label: "Offline analyst (no LLM, development only)", configured: offline, hasKey: offline, missing: [] as string[], defaultModel: "offline-analyst" as string | null },
  ];
}

/** Returns a provider client, or null when its API key or model is not configured. Keys never leave the server. */
export function createAiProvider(env: Env, id: AiProviderId, modelOverride?: string | null): AiProvider | null {
  if (id === "offline") return env.NODE_ENV !== "production" ? new OfflineAnalystProvider() : null;
  const p = LLM[id];
  const key = p.key(env);
  const model = modelOverride || p.model(env);
  if (!key || !model) return null;
  switch (id) {
    case "anthropic":
      return new AnthropicProvider(key, model);
    case "openai":
      return new OpenAiProvider(key, model);
    case "gemini":
      return new GeminiProvider(key, model);
  }
}

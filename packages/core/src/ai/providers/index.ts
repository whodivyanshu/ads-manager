import type { Env } from "../../config/env";
import { AnthropicProvider } from "./anthropic";
import { GeminiProvider } from "./gemini";
import { OfflineAnalystProvider } from "./offline";
import { OpenAiProvider } from "./openai";
import type { AiProvider, AiProviderId } from "./types";

export * from "./types";

export function aiProviderStatus(env: Env) {
  return [
    { id: "anthropic" as const, label: "Claude (Anthropic)", configured: !!env.ANTHROPIC_API_KEY, defaultModel: env.ANTHROPIC_MODEL },
    { id: "openai" as const, label: "OpenAI", configured: !!env.OPENAI_API_KEY, defaultModel: env.OPENAI_MODEL },
    { id: "gemini" as const, label: "Gemini (Google)", configured: !!env.GEMINI_API_KEY, defaultModel: env.GEMINI_MODEL },
    { id: "offline" as const, label: "Offline analyst (no LLM, development only)", configured: env.NODE_ENV !== "production", defaultModel: "offline-analyst" },
  ];
}

/** Returns a provider client or null when its API key is not configured. Keys never leave the server. */
export function createAiProvider(env: Env, id: AiProviderId): AiProvider | null {
  switch (id) {
    case "anthropic":
      return env.ANTHROPIC_API_KEY ? new AnthropicProvider(env.ANTHROPIC_API_KEY, env.ANTHROPIC_MODEL) : null;
    case "openai":
      return env.OPENAI_API_KEY ? new OpenAiProvider(env.OPENAI_API_KEY, env.OPENAI_MODEL) : null;
    case "gemini":
      return env.GEMINI_API_KEY ? new GeminiProvider(env.GEMINI_API_KEY, env.GEMINI_MODEL) : null;
    case "offline":
      return env.NODE_ENV !== "production" ? new OfflineAnalystProvider() : null;
  }
}

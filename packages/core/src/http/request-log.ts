import type { Platform } from "@adcontrol/shared";

export interface ProviderRequestLogEntry {
  platform: Platform;
  adAccountId?: string | null;
  connectionId?: string | null;
  method: string;
  path: string; // sanitised – never contains tokens
  operation?: string;
  statusCode?: number;
  durationMs: number;
  providerRequestId?: string;
  errorCode?: string;
  errorMessage?: string;
  attempt: number;
  usage?: Record<string, unknown>;
}

export interface ProviderRequestLogger {
  log(entry: ProviderRequestLogEntry): void;
}

export const noopRequestLogger: ProviderRequestLogger = { log: () => {} };

export type FetchLike = (input: string | URL, init?: RequestInit) => Promise<Response>;

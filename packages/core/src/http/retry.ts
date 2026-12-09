export interface RetryOptions {
  retries: number;
  baseDelayMs?: number;
  maxDelayMs?: number;
  shouldRetry: (error: unknown, attempt: number) => boolean;
  /** Optional delay hint from the error (e.g. Retry-After). */
  delayHintMs?: (error: unknown) => number | undefined;
  onRetry?: (error: unknown, attempt: number, delayMs: number) => void;
  sleep?: (ms: number) => Promise<void>;
}

export const defaultSleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

/** Exponential backoff with "equal jitter": delay = cap/2 + random(0, cap/2), cap = min(max, base * 2^attempt). */
export function backoffDelay(attempt: number, baseDelayMs = 500, maxDelayMs = 30_000, random: () => number = Math.random): number {
  const cap = Math.min(maxDelayMs, baseDelayMs * 2 ** attempt);
  return Math.round(cap / 2 + random() * (cap / 2));
}

export async function withRetry<T>(fn: (attempt: number) => Promise<T>, opts: RetryOptions): Promise<T> {
  const sleep = opts.sleep ?? defaultSleep;
  let attempt = 0;
  for (;;) {
    try {
      return await fn(attempt + 1);
    } catch (error) {
      if (attempt >= opts.retries || !opts.shouldRetry(error, attempt + 1)) throw error;
      const hint = opts.delayHintMs?.(error);
      const delay = Math.min(hint ?? backoffDelay(attempt, opts.baseDelayMs, opts.maxDelayMs), opts.maxDelayMs ?? 30_000);
      opts.onRetry?.(error, attempt + 1, delay);
      await sleep(delay);
      attempt++;
    }
  }
}

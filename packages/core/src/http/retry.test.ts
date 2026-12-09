import { describe, expect, it, vi } from "vitest";
import { backoffDelay, withRetry } from "./retry";

describe("backoffDelay", () => {
  it("grows exponentially with equal jitter and respects the cap", () => {
    expect(backoffDelay(0, 500, 30_000, () => 0)).toBe(250);
    expect(backoffDelay(0, 500, 30_000, () => 1)).toBe(500);
    expect(backoffDelay(3, 500, 30_000, () => 0)).toBe(2000);
    expect(backoffDelay(20, 500, 30_000, () => 1)).toBe(30_000);
  });
});

describe("withRetry", () => {
  it("retries retryable failures and then succeeds", async () => {
    const sleep = vi.fn(async () => {});
    let calls = 0;
    const result = await withRetry(
      async () => {
        calls++;
        if (calls < 3) throw new Error("transient");
        return "ok";
      },
      { retries: 5, shouldRetry: () => true, sleep, baseDelayMs: 10 },
    );
    expect(result).toBe("ok");
    expect(calls).toBe(3);
    expect(sleep).toHaveBeenCalledTimes(2);
  });

  it("does not retry non-retryable errors", async () => {
    const fn = vi.fn(async () => {
      throw new Error("validation");
    });
    await expect(withRetry(fn, { retries: 5, shouldRetry: () => false, sleep: async () => {} })).rejects.toThrow("validation");
    expect(fn).toHaveBeenCalledTimes(1);
  });

  it("stops after the retry budget and honours delay hints (capped)", async () => {
    const delays: number[] = [];
    const fn = vi.fn(async () => {
      throw new Error("rate limited");
    });
    await expect(
      withRetry(fn, { retries: 2, shouldRetry: () => true, delayHintMs: () => 120_000, maxDelayMs: 5000, sleep: async (ms) => void delays.push(ms) }),
    ).rejects.toThrow("rate limited");
    expect(fn).toHaveBeenCalledTimes(3);
    expect(delays).toEqual([5000, 5000]);
  });
});

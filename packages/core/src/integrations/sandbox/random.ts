/** Deterministic pseudo-random helpers used by the sandbox simulators (same input → same output in every process). */
export function hash32(s: string): number {
  let h = 2166136261;
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  return h >>> 0;
}

/** Uniform [0,1) derived from a key. */
export function rnd(key: string): number {
  let t = (hash32(key) + 0x6d2b79f5) >>> 0;
  t = Math.imul(t ^ (t >>> 15), t | 1);
  t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
}

/** 1 ± spread, centred on 1. */
export function jitter(key: string, spread: number): number {
  return 1 + (rnd(key) * 2 - 1) * spread;
}

/** Stochastic rounding: keeps expected value while producing integers. */
export function roundStochastic(value: number, key: string): number {
  if (value <= 0) return 0;
  const f = Math.floor(value);
  return f + (rnd(key) < value - f ? 1 : 0);
}

/** Splits an integer total by weights (largest remainder) so parts always sum to the total. */
export function splitInt(total: number, weights: number[]): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum || total <= 0) return weights.map(() => 0);
  const raw = weights.map((w) => (total * w) / sum);
  const out = raw.map(Math.floor);
  let rest = total - out.reduce((a, b) => a + b, 0);
  const order = raw.map((r, i) => ({ i, frac: r - Math.floor(r) })).sort((a, b) => b.frac - a.frac);
  for (let k = 0; rest > 0 && k < order.length; k++, rest--) out[order[k]!.i]! += 1;
  return out;
}

export function splitFloat(total: number, weights: number[], decimals = 2): number[] {
  const sum = weights.reduce((a, b) => a + b, 0);
  if (!sum) return weights.map(() => 0);
  const f = 10 ** decimals;
  const scaled = splitInt(Math.round(total * f), weights);
  return scaled.map((v) => v / f);
}

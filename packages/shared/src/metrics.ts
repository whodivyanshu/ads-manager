/**
 * Platform-independent delivery + conversion metrics.
 * Conversions/value here are ALWAYS platform-reported (attributed by the platform that reports them).
 */
export interface BaseMetrics {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
}

export interface DerivedMetrics {
  ctr: number | null; // ratio 0..1
  cpc: number | null;
  cpm: number | null;
  cpa: number | null;
  roas: number | null;
  conversionRate: number | null; // ratio 0..1
  aov: number | null;
}

export type MetricsWithDerived = BaseMetrics & DerivedMetrics;

/** Division that never returns Infinity/NaN. Zero or missing denominator → null ("not computable"). */
export function safeDivide(numerator: number | null | undefined, denominator: number | null | undefined): number | null {
  if (numerator === null || numerator === undefined || denominator === null || denominator === undefined) return null;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return null;
  if (denominator === 0) return null;
  return numerator / denominator;
}

export function emptyMetrics(): BaseMetrics {
  return { spend: 0, impressions: 0, clicks: 0, conversions: 0, conversionValue: 0 };
}

export function addMetrics(a: BaseMetrics, b: Partial<BaseMetrics>): BaseMetrics {
  return {
    spend: a.spend + (b.spend ?? 0),
    impressions: a.impressions + (b.impressions ?? 0),
    clicks: a.clicks + (b.clicks ?? 0),
    conversions: a.conversions + (b.conversions ?? 0),
    conversionValue: a.conversionValue + (b.conversionValue ?? 0),
  };
}

export function sumMetrics(list: Partial<BaseMetrics>[]): BaseMetrics {
  return list.reduce<BaseMetrics>((acc, m) => addMetrics(acc, m), emptyMetrics());
}

export function deriveMetrics(m: BaseMetrics): DerivedMetrics {
  const cpm = safeDivide(m.spend, m.impressions);
  return {
    ctr: safeDivide(m.clicks, m.impressions),
    cpc: safeDivide(m.spend, m.clicks),
    cpm: cpm === null ? null : cpm * 1000,
    cpa: safeDivide(m.spend, m.conversions),
    roas: safeDivide(m.conversionValue, m.spend),
    conversionRate: safeDivide(m.conversions, m.clicks),
    aov: safeDivide(m.conversionValue, m.conversions),
  };
}

export function withDerived(m: BaseMetrics): MetricsWithDerived {
  return { ...m, ...deriveMetrics(m) };
}

/** Relative change (current vs previous). null when previous is 0/null. */
export function percentChange(current: number | null | undefined, previous: number | null | undefined): number | null {
  if (current === null || current === undefined || previous === null || previous === undefined) return null;
  if (previous === 0) return null;
  return (current - previous) / Math.abs(previous);
}

export const METRIC_KEYS = [
  "spend",
  "impressions",
  "clicks",
  "conversions",
  "conversionValue",
  "ctr",
  "cpc",
  "cpm",
  "cpa",
  "roas",
  "conversionRate",
] as const;
export type MetricKey = (typeof METRIC_KEYS)[number];

export interface MetricDefinition {
  key: MetricKey;
  label: string;
  format: "currency" | "number" | "percent" | "ratio";
  /** true when "higher is better" (used for colouring deltas). */
  higherIsBetter: boolean;
  description: string;
}

export const METRIC_DEFINITIONS: Record<MetricKey, MetricDefinition> = {
  spend: { key: "spend", label: "Spend", format: "currency", higherIsBetter: false, description: "Amount spent as reported by the platform." },
  impressions: { key: "impressions", label: "Impressions", format: "number", higherIsBetter: true, description: "Times ads were shown." },
  clicks: { key: "clicks", label: "Clicks", format: "number", higherIsBetter: true, description: "All clicks as reported by the platform." },
  conversions: { key: "conversions", label: "Conversions", format: "number", higherIsBetter: true, description: "Platform-attributed conversions (Meta: purchases, Google: primary conversions)." },
  conversionValue: { key: "conversionValue", label: "Conv. value", format: "currency", higherIsBetter: true, description: "Platform-attributed conversion value." },
  ctr: { key: "ctr", label: "CTR", format: "percent", higherIsBetter: true, description: "Clicks ÷ impressions." },
  cpc: { key: "cpc", label: "CPC", format: "currency", higherIsBetter: false, description: "Spend ÷ clicks." },
  cpm: { key: "cpm", label: "CPM", format: "currency", higherIsBetter: false, description: "Spend per 1,000 impressions." },
  cpa: { key: "cpa", label: "CPA", format: "currency", higherIsBetter: false, description: "Spend ÷ conversions." },
  roas: { key: "roas", label: "ROAS", format: "ratio", higherIsBetter: true, description: "Conversion value ÷ spend (platform-reported)." },
  conversionRate: { key: "conversionRate", label: "Conv. rate", format: "percent", higherIsBetter: true, description: "Conversions ÷ clicks." },
};

/**
 * Impression share is not additive across days. Given daily rows with impressions and impression share,
 * the range impression share = Σ impressions ÷ Σ (impressions ÷ share) (eligible impressions).
 */
export function aggregateImpressionShare(rows: { impressions: number; share: number | null | undefined }[]): number | null {
  let impressions = 0;
  let eligible = 0;
  for (const r of rows) {
    if (r.share === null || r.share === undefined || r.share <= 0) continue;
    impressions += r.impressions;
    eligible += r.impressions / r.share;
  }
  return safeDivide(impressions, eligible);
}

/** Simple z-score anomaly detection over a series. Returns indexes whose |z| ≥ threshold. */
export function detectAnomalies(values: number[], threshold = 2.5): { index: number; z: number }[] {
  const finite = values.filter((v) => Number.isFinite(v));
  if (finite.length < 5) return [];
  const mean = finite.reduce((a, b) => a + b, 0) / finite.length;
  const variance = finite.reduce((a, b) => a + (b - mean) ** 2, 0) / finite.length;
  const sd = Math.sqrt(variance);
  if (sd === 0) return [];
  const out: { index: number; z: number }[] = [];
  values.forEach((v, index) => {
    if (!Number.isFinite(v)) return;
    const z = (v - mean) / sd;
    if (Math.abs(z) >= threshold) out.push({ index, z });
  });
  return out;
}

/** Least-squares slope of a series (per step). Used for "declining CTR" style checks. */
export function linearSlope(values: number[]): number | null {
  const n = values.length;
  if (n < 2) return null;
  const xs = values.map((_, i) => i);
  const meanX = xs.reduce((a, b) => a + b, 0) / n;
  const meanY = values.reduce((a, b) => a + b, 0) / n;
  let num = 0;
  let den = 0;
  for (let i = 0; i < n; i++) {
    num += (xs[i]! - meanX) * (values[i]! - meanY);
    den += (xs[i]! - meanX) ** 2;
  }
  return den === 0 ? null : num / den;
}

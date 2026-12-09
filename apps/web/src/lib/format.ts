import { formatMoney, formatNumber } from "@adcontrol/shared";

export { formatMoney, formatNumber };

export function money(v: number | null | undefined, currency: string | null | undefined, compact = false) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return formatMoney(v, currency ?? "INR", { compact });
}

export function num(v: number | null | undefined, compact = false, decimals?: number) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return formatNumber(v, { compact, decimals });
}

/** Ratio (0.0123) → "1.23%". */
export function pct(v: number | null | undefined, decimals = 2) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${(v * 100).toFixed(decimals)}%`;
}

export function ratio(v: number | null | undefined, decimals = 2, suffix = "×") {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  return `${v.toFixed(decimals)}${suffix}`;
}

export function signedPct(v: number | null | undefined, decimals = 1) {
  if (v === null || v === undefined || !Number.isFinite(v)) return "—";
  const s = (v * 100).toFixed(decimals);
  return `${v > 0 ? "+" : ""}${s}%`;
}

export function dateLabel(d: string | null | undefined) {
  if (!d) return "—";
  const dt = new Date(d.length === 10 ? `${d}T00:00:00` : d);
  return dt.toLocaleDateString(undefined, { day: "numeric", month: "short" });
}

export function dateTime(d: string | null | undefined) {
  if (!d) return "—";
  return new Date(d).toLocaleString(undefined, { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit" });
}

export function relative(d: string | null | undefined) {
  if (!d) return "never";
  const ms = Date.now() - new Date(d).getTime();
  const abs = Math.abs(ms);
  const fmt = (n: number, u: string) => `${n} ${u}${n === 1 ? "" : "s"} ${ms >= 0 ? "ago" : "from now"}`;
  if (abs < 60_000) return "just now";
  if (abs < 3600_000) return fmt(Math.round(abs / 60_000), "min");
  if (abs < 86400_000) return fmt(Math.round(abs / 3600_000), "hour");
  return fmt(Math.round(abs / 86400_000), "day");
}

/** Abbreviations that stay upper-case in labels built from provider enums (TARGET_CPA → "Target CPA"). */
const ACRONYMS = new Set(["cpa", "cpc", "cpm", "cpv", "roas", "ctr", "url", "id", "dpa", "pmax", "rsa", "cbo", "abo", "api", "fx"]);

export function titleCase(s: string | null | undefined) {
  if (!s) return "—";
  return s
    .toLowerCase()
    .split(/[_\s]+/)
    .map((w) => (ACRONYMS.has(w) ? w.toUpperCase() : w ? w[0]!.toUpperCase() + w.slice(1) : w))
    .join(" ");
}

/** Metrics where a decrease is good (cost metrics). */
export const LOWER_IS_BETTER = new Set(["cpa", "cpc", "cpm", "spend"]);

export function cn(...parts: (string | false | null | undefined)[]) {
  return parts.filter(Boolean).join(" ");
}

/** Google customer IDs as 123-456-7890; Meta ad account IDs with their act_ prefix. */
export function formatExternalId(platform: string, id: string) {
  if (platform === "google" && /^\d{10}$/.test(id)) return `${id.slice(0, 3)}-${id.slice(3, 6)}-${id.slice(6)}`;
  return platform === "meta" && !id.startsWith("act_") ? `act_${id}` : id;
}

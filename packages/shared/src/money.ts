/**
 * Money helpers.
 * - Google Ads expresses money in micros (1 unit = 1,000,000 micros).
 * - Meta expresses budgets/bids in the currency's minor unit using a per-currency "offset"
 *   (100 for most currencies, 1 for currencies without minor units such as JPY/KRW).
 *   https://developers.facebook.com/docs/marketing-api/currencies
 */

export const MICROS_PER_UNIT = 1_000_000;

export function microsToUnits(micros: string | number | bigint | null | undefined): number | null {
  if (micros === null || micros === undefined || micros === "") return null;
  const n = typeof micros === "bigint" ? Number(micros) : Number(micros);
  if (!Number.isFinite(n)) return null;
  return n / MICROS_PER_UNIT;
}

/** Converts units → micros, rounded to the nearest 10,000 micros (Google requires budget multiples of 10,000 micros). */
export function unitsToMicros(units: number, roundTo = 10_000): number {
  if (!Number.isFinite(units)) throw new Error("Invalid amount");
  const micros = Math.round(units * MICROS_PER_UNIT);
  return Math.round(micros / roundTo) * roundTo;
}

const META_OFFSET_1 = new Set(["CLP", "COP", "CRC", "HUF", "ISK", "IDR", "JPY", "KRW", "PYG", "TWD", "VND"]);

export function metaCurrencyOffset(currency: string): number {
  return META_OFFSET_1.has(currency.toUpperCase()) ? 1 : 100;
}

export function metaMinorToUnits(value: string | number | null | undefined, currency: string): number | null {
  if (value === null || value === undefined || value === "") return null;
  const n = Number(value);
  if (!Number.isFinite(n)) return null;
  return n / metaCurrencyOffset(currency);
}

export function unitsToMetaMinor(units: number, currency: string): number {
  if (!Number.isFinite(units)) throw new Error("Invalid amount");
  return Math.round(units * metaCurrencyOffset(currency));
}

const formatterCache = new Map<string, Intl.NumberFormat>();

function getFormatter(key: string, factory: () => Intl.NumberFormat): Intl.NumberFormat {
  let f = formatterCache.get(key);
  if (!f) {
    f = factory();
    formatterCache.set(key, f);
  }
  return f;
}

export function formatMoney(value: number | null | undefined, currency: string, opts: { compact?: boolean; decimals?: number } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const decimals = opts.decimals ?? (Math.abs(value) >= 1000 ? 0 : 2);
  const key = `money:${currency}:${opts.compact ? "c" : "f"}:${decimals}`;
  try {
    const f = getFormatter(key, () =>
      new Intl.NumberFormat("en-IN", {
        style: "currency",
        currency,
        notation: opts.compact ? "compact" : "standard",
        maximumFractionDigits: opts.compact ? 1 : decimals,
        minimumFractionDigits: opts.compact ? 0 : Math.min(decimals, 2),
      }),
    );
    return f.format(value);
  } catch {
    return `${currency} ${value.toFixed(2)}`;
  }
}

export function formatNumber(value: number | null | undefined, opts: { compact?: boolean; decimals?: number } = {}): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  const key = `num:${opts.compact ? "c" : "f"}:${opts.decimals ?? "a"}`;
  const f = getFormatter(key, () =>
    new Intl.NumberFormat("en-IN", {
      notation: opts.compact ? "compact" : "standard",
      maximumFractionDigits: opts.decimals ?? (opts.compact ? 1 : 2),
    }),
  );
  return f.format(value);
}

export function formatPercent(ratio: number | null | undefined, decimals = 2): string {
  if (ratio === null || ratio === undefined || !Number.isFinite(ratio)) return "—";
  return `${(ratio * 100).toFixed(decimals)}%`;
}

export function formatRatio(value: number | null | undefined, decimals = 2): string {
  if (value === null || value === undefined || !Number.isFinite(value)) return "—";
  return `${value.toFixed(decimals)}x`;
}

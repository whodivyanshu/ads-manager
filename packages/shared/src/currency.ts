/**
 * Currency conversion. AdControl never adds amounts in different currencies without conversion.
 * Rates are stored in currency_exchange_rates as "1 BASE = rate QUOTE" for a given date.
 */
export interface ExchangeRate {
  base: string;
  quote: string;
  rate: number;
  rateDate: string; // YYYY-MM-DD
  source: string;
}

export interface RateLookup {
  /** Returns the most recent rate on or before `date` converting from→to, or null. */
  find(from: string, to: string, date: string): ExchangeRate | null;
}

export class InMemoryRateLookup implements RateLookup {
  private readonly byPair = new Map<string, ExchangeRate[]>();

  constructor(rates: ExchangeRate[]) {
    for (const r of rates) {
      const key = `${r.base}:${r.quote}`;
      const list = this.byPair.get(key) ?? [];
      list.push(r);
      this.byPair.set(key, list);
    }
    for (const list of this.byPair.values()) list.sort((a, b) => a.rateDate.localeCompare(b.rateDate));
  }

  find(from: string, to: string, date: string): ExchangeRate | null {
    if (from === to) return { base: from, quote: to, rate: 1, rateDate: date, source: "identity" };
    const single = this.directOrInverse(from, to, date);
    if (single) return single;
    // Triangulate via USD or EUR (one hop only, so a missing pair can never recurse).
    for (const pivot of ["USD", "EUR"]) {
      if (pivot === from || pivot === to) continue;
      const a = this.directOrInverse(from, pivot, date);
      const b = a ? this.directOrInverse(pivot, to, date) : null;
      if (a && b) {
        return {
          base: from,
          quote: to,
          rate: a.rate * b.rate,
          rateDate: a.rateDate < b.rateDate ? a.rateDate : b.rateDate,
          source: `triangulated via ${pivot}`,
        };
      }
    }
    return null;
  }

  private directOrInverse(from: string, to: string, date: string): ExchangeRate | null {
    const direct = this.latestOnOrBefore(`${from}:${to}`, date);
    if (direct) return direct;
    const inverse = this.latestOnOrBefore(`${to}:${from}`, date);
    if (inverse && inverse.rate !== 0) {
      return { base: from, quote: to, rate: 1 / inverse.rate, rateDate: inverse.rateDate, source: `${inverse.source} (inverted)` };
    }
    return null;
  }

  private latestOnOrBefore(key: string, date: string): ExchangeRate | null {
    const list = this.byPair.get(key);
    if (!list || list.length === 0) return null;
    let found: ExchangeRate | null = null;
    for (const r of list) {
      if (r.rateDate <= date) found = r;
      else break;
    }
    // Fall back to the earliest known rate if none before the date (flagged by the caller via rateDate).
    return found ?? list[0] ?? null;
  }
}

export interface CurrencyAmount {
  currency: string;
  amount: number;
}

export interface ConversionResult {
  amount: number | null;
  missing: string[]; // currencies that could not be converted
  ratesUsed: ExchangeRate[];
}

export function convertAmounts(amounts: (CurrencyAmount & { date: string })[], target: string, lookup: RateLookup): ConversionResult {
  let total = 0;
  const missing = new Set<string>();
  const used = new Map<string, ExchangeRate>();
  for (const a of amounts) {
    if (a.amount === 0) continue;
    const rate = lookup.find(a.currency, target, a.date);
    if (!rate) {
      missing.add(a.currency);
      continue;
    }
    total += a.amount * rate.rate;
    if (a.currency !== target) used.set(`${rate.base}:${rate.quote}:${rate.rateDate}`, rate);
  }
  return { amount: missing.size > 0 ? null : total, missing: [...missing], ratesUsed: [...used.values()] };
}

export const COMMON_CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD", "JPY"] as const;

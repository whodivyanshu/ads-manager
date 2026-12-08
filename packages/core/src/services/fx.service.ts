import { currencyExchangeRates } from "@adcontrol/database";
import { InMemoryRateLookup, type ExchangeRate, todayInTimezone } from "@adcontrol/shared";
import { and, desc, eq, inArray, lte, sql } from "drizzle-orm";
import type { Actor, AppContext } from "../context";
import { recordAudit } from "./audit.service";

/**
 * Exchange rates. Stored as "1 BASE = rate QUOTE" per day. Automatic rates come from FX_RATES_URL
 * (Frankfurter / ECB reference rates by default); manual rates can be entered for currencies the
 * feed does not cover. Reports always disclose which rates (and dates) were used.
 */
export async function refreshExchangeRates(ctx: Pick<AppContext, "db" | "env" | "logger">, opts: { base?: string; fetchImpl?: typeof fetch } = {}) {
  const base = opts.base ?? "USD";
  const fetchImpl = opts.fetchImpl ?? fetch;
  const url = `${ctx.env.FX_RATES_URL.replace(/\/$/, "")}/latest?from=${encodeURIComponent(base)}`;
  const res = await fetchImpl(url, { signal: AbortSignal.timeout(15_000) });
  if (!res.ok) throw new Error(`Exchange rate feed returned HTTP ${res.status}`);
  const body = (await res.json()) as { base?: string; date?: string; rates?: Record<string, number> };
  if (!body.rates || !body.date) throw new Error("Exchange rate feed returned an unexpected payload");
  const values = Object.entries(body.rates)
    .filter(([, r]) => Number.isFinite(r) && r > 0)
    .map(([quote, rate]) => ({ baseCurrency: body.base ?? base, quoteCurrency: quote, rate: String(rate), rateDate: body.date!, source: "frankfurter" }));
  if (!values.length) return { stored: 0, date: body.date };
  await ctx.db
    .insert(currencyExchangeRates)
    .values(values)
    .onConflictDoUpdate({
      target: [currencyExchangeRates.baseCurrency, currencyExchangeRates.quoteCurrency, currencyExchangeRates.rateDate],
      set: { rate: sql`excluded.rate`, source: sql`excluded.source`, updatedAt: new Date() },
    });
  ctx.logger.info({ base, date: body.date, count: values.length }, "exchange rates refreshed");
  return { stored: values.length, date: body.date };
}

export async function upsertManualRate(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, input: { baseCurrency: string; quoteCurrency: string; rate: number; rateDate: string }) {
  if (input.baseCurrency === input.quoteCurrency) throw new Error("Base and quote currency must differ");
  const [row] = await ctx.db
    .insert(currencyExchangeRates)
    .values({ baseCurrency: input.baseCurrency, quoteCurrency: input.quoteCurrency, rate: String(input.rate), rateDate: input.rateDate, source: "manual" })
    .onConflictDoUpdate({
      target: [currencyExchangeRates.baseCurrency, currencyExchangeRates.quoteCurrency, currencyExchangeRates.rateDate],
      set: { rate: String(input.rate), source: "manual", updatedAt: new Date() },
    })
    .returning();
  await recordAudit(ctx, actor, { resourceType: "exchange_rate", resourceId: row!.id, resourceName: `${input.baseCurrency}/${input.quoteCurrency}`, action: "upsert", result: "success", newValues: input });
  return row!;
}

export async function deleteRate(ctx: Pick<AppContext, "db" | "logger">, actor: Actor, id: string) {
  const [row] = await ctx.db.delete(currencyExchangeRates).where(eq(currencyExchangeRates.id, id)).returning();
  if (row) await recordAudit(ctx, actor, { resourceType: "exchange_rate", resourceId: id, resourceName: `${row.baseCurrency}/${row.quoteCurrency}`, action: "delete", result: "success", previousValues: { rate: row.rate, rateDate: row.rateDate } });
}

export async function listLatestRates(ctx: Pick<AppContext, "db">, limit = 200) {
  return ctx.db.select().from(currencyExchangeRates).orderBy(desc(currencyExchangeRates.rateDate), currencyExchangeRates.baseCurrency, currencyExchangeRates.quoteCurrency).limit(limit);
}

/** Loads every rate needed to convert `currencies` into `target` up to `to` (plus the latest earlier rate). */
export async function buildRateLookup(ctx: Pick<AppContext, "db">, currencies: string[], target: string, to: string): Promise<InMemoryRateLookup> {
  const involved = [...new Set([...currencies, target, "USD", "EUR"])];
  if (involved.length <= 1) return new InMemoryRateLookup([]);
  const rows = await ctx.db
    .select()
    .from(currencyExchangeRates)
    .where(and(inArray(currencyExchangeRates.baseCurrency, involved), inArray(currencyExchangeRates.quoteCurrency, involved), lte(currencyExchangeRates.rateDate, to)))
    .orderBy(desc(currencyExchangeRates.rateDate))
    .limit(20_000);
  let list: ExchangeRate[] = rows.map((r) => ({ base: r.baseCurrency, quote: r.quoteCurrency, rate: Number(r.rate), rateDate: r.rateDate, source: r.source }));
  if (!list.length) {
    // No rate on/before `to`: use the earliest available future rate (flagged by its date in the UI).
    const future = await ctx.db
      .select()
      .from(currencyExchangeRates)
      .where(and(inArray(currencyExchangeRates.baseCurrency, involved), inArray(currencyExchangeRates.quoteCurrency, involved)))
      .orderBy(currencyExchangeRates.rateDate)
      .limit(500);
    list = future.map((r) => ({ base: r.baseCurrency, quote: r.quoteCurrency, rate: Number(r.rate), rateDate: r.rateDate, source: r.source }));
  }
  return new InMemoryRateLookup(list);
}

export function todayUtc() {
  return todayInTimezone("UTC");
}

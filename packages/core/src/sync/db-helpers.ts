import { getTableColumns, sql, type SQL } from "drizzle-orm";
import type { PgTable } from "drizzle-orm/pg-core";

/** Builds an ON CONFLICT DO UPDATE set clause that copies the given columns from EXCLUDED. */
export function excludedSet<T extends PgTable>(table: T, keys: (keyof T["$inferInsert"])[]): Record<string, SQL> {
  const cols = getTableColumns(table) as Record<string, { name: string }>;
  const out: Record<string, SQL> = {};
  for (const k of keys) {
    const col = cols[k as string];
    if (!col) throw new Error(`Unknown column ${String(k)}`);
    out[k as string] = sql.raw(`excluded."${col.name}"`);
  }
  return out;
}

export function chunk<T>(items: T[], size: number): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < items.length; i += size) out.push(items.slice(i, i + size));
  return out;
}

/** Meta returns offsets like +0530; normalise to ISO-8601 (+05:30) before parsing. */
export function parseProviderTime(value: string | null | undefined): Date | null {
  if (!value) return null;
  const normalised = value.replace(/([+-]\d{2})(\d{2})$/, "$1:$2");
  const d = new Date(normalised);
  return Number.isNaN(d.getTime()) ? null : d;
}

export function toNumberOrNull(v: unknown): number | null {
  if (v === null || v === undefined || v === "") return null;
  const n = Number(v);
  return Number.isFinite(n) ? n : null;
}

export interface SyncStats {
  [key: string]: number | string | boolean | undefined;
}

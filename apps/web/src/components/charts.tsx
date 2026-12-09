"use client";

import { Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import type { ReactNode } from "react";
import { dateLabel, money, num } from "@/lib/format";

/** Categorical slots (validated: adjacent CVD ΔE 26.6). Platform identity never changes color with filters. */
export const SERIES = { meta: "#257de0", google: "#f47230" } as const;
const GRID = "#eef0f3";
const AXIS = "#9ca3af";

function compactTick(v: number) {
  return Math.abs(v) >= 10_000 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v) : new Intl.NumberFormat("en").format(v);
}

function TooltipBox({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="rounded-lg border border-line bg-surface px-3 py-2 text-xs shadow-pop">
      <p className="mb-1 font-medium text-ink">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 text-ink-2">
          {r.color && <span className="size-2 rounded-sm" style={{ background: r.color }} />}
          <span className="flex-1 text-muted">{r.label}</span>
          <span className="tabular font-medium text-ink">{r.value}</span>
        </p>
      ))}
    </div>
  );
}

export function Legend({ items }: { items: { label: string; color: string; value?: ReactNode }[] }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-ink-2">
      {items.map((i) => (
        <span key={i.label} className="inline-flex items-center gap-1.5">
          <span className="size-2.5 rounded-sm" style={{ background: i.color }} />
          {i.label}
          {i.value !== undefined && <span className="tabular font-medium text-ink">{i.value}</span>}
        </span>
      ))}
    </div>
  );
}

/** Daily spend stacked by platform (one axis, one measure). */
export function PlatformStackedBars({
  data,
  currency,
  metaKey = "metaSpend",
  googleKey = "googleSpend",
  height = 260,
  format = (v: number) => money(v, currency, true),
}: {
  data: Record<string, number | string | boolean | null>[];
  currency: string;
  metaKey?: string;
  googleKey?: string;
  height?: number;
  format?: (v: number) => string;
}) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <BarChart data={data} margin={{ top: 8, right: 8, bottom: 0, left: 0 }} barCategoryGap="20%">
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="date" tickFormatter={(d) => dateLabel(String(d))} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
        <YAxis tickFormatter={compactTick} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={48} />
        <Tooltip
          cursor={{ fill: "rgb(17 24 39 / 0.04)" }}
          content={({ active, payload, label }) => {
            if (!active || !payload?.length) return null;
            const row = payload[0]!.payload as Record<string, number>;
            const m = Number(row[metaKey] ?? 0);
            const g = Number(row[googleKey] ?? 0);
            return (
              <TooltipBox
                title={`${dateLabel(String(label))}${row.isFinal === (false as unknown as number) ? " · preliminary" : ""}`}
                rows={[
                  { label: "Meta", value: format(m), color: SERIES.meta },
                  { label: "Google", value: format(g), color: SERIES.google },
                  { label: "Total", value: format(m + g) },
                ]}
              />
            );
          }}
        />
        <Bar dataKey={metaKey} stackId="p" fill={SERIES.meta} maxBarSize={24} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
        <Bar dataKey={googleKey} stackId="p" fill={SERIES.google} maxBarSize={24} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A single daily measure as a 2px line with crosshair tooltip. */
export function TrendLine({ data, dataKey, color = "#4f46e5", height = 200, format = (v: number) => num(v), label }: { data: Record<string, unknown>[]; dataKey: string; color?: string; height?: number; format?: (v: number) => string; label: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="date" tickFormatter={(d) => dateLabel(String(d))} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
        <YAxis tickFormatter={(v) => format(Number(v))} tick={{ fontSize: 11, fill: AXIS }} tickLine={false} axisLine={false} width={56} />
        <Tooltip
          cursor={{ stroke: AXIS, strokeWidth: 1 }}
          content={({ active, payload, label: l }) =>
            active && payload?.length ? <TooltipBox title={dateLabel(String(l))} rows={[{ label, value: payload[0]!.value == null ? "—" : format(Number(payload[0]!.value)), color }]} /> : null
          }
        />
        <Line type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} dot={false} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2 }} connectNulls isAnimationActive={false} />
      </LineChart>
    </ResponsiveContainer>
  );
}

/** Horizontal magnitude bars as plain HTML (single hue, value at the tip). */
export function BarList({ items, format, color = "#4f46e5", max }: { items: { key: string; label: ReactNode; value: number; sub?: ReactNode; color?: string }[]; format: (v: number) => string; color?: string; max?: number }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-2.5">
      {items.map((i) => (
        <li key={i.key}>
          <div className="mb-1 flex items-baseline justify-between gap-3 text-sm">
            <span className="min-w-0 truncate text-ink-2">{i.label}</span>
            <span className="tabular shrink-0 font-medium text-ink">{format(i.value)}</span>
          </div>
          <div className="h-2 rounded-full bg-gray-100">
            <div className="h-2 rounded-full" style={{ width: `${Math.min(100, Math.max(1, (i.value / top) * 100))}%`, background: i.color ?? color }} />
          </div>
          {i.sub && <p className="mt-0.5 text-xs text-muted">{i.sub}</p>}
        </li>
      ))}
    </ul>
  );
}

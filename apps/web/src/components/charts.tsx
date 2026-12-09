"use client";

import { Area, AreaChart, Bar, BarChart, CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";
import { useId } from "react";
import type { ReactNode } from "react";
import { dateLabel, money, num } from "@/lib/format";

/** Categorical slots (validated: adjacent CVD ΔE 26.6). Platform identity never changes color with filters. */
export const SERIES = { meta: "#257de0", google: "#f47230" } as const;
/** The same two hues stepped for dark tiles (validated against #161615). */
export const SERIES_DARK = { meta: "#338ced", google: "#e76624" } as const;
const GRID = "#efefeb";
const AXIS = "#a2a29b";
const INK = "#161615";
const TICK = { fontSize: 11, fill: AXIS, fontFamily: "var(--font-geist-mono), ui-monospace, monospace" };

function compactTick(v: number) {
  return Math.abs(v) >= 10_000 ? new Intl.NumberFormat("en", { notation: "compact", maximumFractionDigits: 1 }).format(v) : new Intl.NumberFormat("en").format(v);
}

function TooltipBox({ title, rows }: { title: string; rows: { label: string; value: string; color?: string }[] }) {
  return (
    <div className="min-w-40 rounded-xl bg-surface/95 px-3 py-2.5 text-xs shadow-pop backdrop-blur">
      <p className="mb-1.5 text-[11px] font-medium text-muted">{title}</p>
      {rows.map((r) => (
        <p key={r.label} className="flex items-center gap-2 py-0.5 text-ink-2">
          {r.color && <span className="size-2 rounded-full" style={{ background: r.color }} />}
          <span className="flex-1 text-ink-2">{r.label}</span>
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
          <span className="size-2 rounded-full" style={{ background: i.color }} />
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
        <XAxis dataKey="date" tickFormatter={(d) => dateLabel(String(d))} tick={TICK} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
        <YAxis tickFormatter={compactTick} tick={TICK} tickLine={false} axisLine={false} width={48} />
        <Tooltip
          cursor={{ fill: "rgb(22 22 21 / 0.04)", radius: 6 } as never}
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
        <Bar dataKey={metaKey} stackId="p" fill={SERIES.meta} maxBarSize={18} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
        <Bar dataKey={googleKey} stackId="p" fill={SERIES.google} maxBarSize={18} radius={[4, 4, 0, 0]} stroke="#fff" strokeWidth={1} isAnimationActive={false} />
      </BarChart>
    </ResponsiveContainer>
  );
}

/** A single daily measure as a 2px line with crosshair tooltip. */
export function TrendLine({ data, dataKey, color = INK, height = 200, format = (v: number) => num(v), label }: { data: Record<string, unknown>[]; dataKey: string; color?: string; height?: number; format?: (v: number) => string; label: string }) {
  return (
    <ResponsiveContainer width="100%" height={height}>
      <LineChart data={data} margin={{ top: 8, right: 12, bottom: 0, left: 0 }}>
        <CartesianGrid vertical={false} stroke={GRID} />
        <XAxis dataKey="date" tickFormatter={(d) => dateLabel(String(d))} tick={TICK} tickLine={false} axisLine={{ stroke: GRID }} minTickGap={24} />
        <YAxis tickFormatter={(v) => format(Number(v))} tick={TICK} tickLine={false} axisLine={false} width={56} />
        <Tooltip
          cursor={{ stroke: "#d6d6d2", strokeWidth: 1 }}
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
export function BarList({ items, format, color = INK, max }: { items: { key: string; label: ReactNode; value: number; sub?: ReactNode; color?: string }[]; format: (v: number) => string; color?: string; max?: number }) {
  const top = max ?? Math.max(1, ...items.map((i) => i.value));
  return (
    <ul className="space-y-3.5">
      {items.map((i) => (
        <li key={i.key}>
          <div className="mb-1.5 flex items-baseline justify-between gap-3 text-[13px]">
            <span className="min-w-0 truncate text-ink-2">{i.label}</span>
            <span className="tabular shrink-0 font-medium text-ink">{format(i.value)}</span>
          </div>
          <div className="h-1.5 rounded-full bg-ink/[0.05]">
            <div className="h-1.5 rounded-full transition-[width] duration-700 ease-out" style={{ width: `${Math.min(100, Math.max(1, (i.value / top) * 100))}%`, background: i.color ?? color }} />
          </div>
          {i.sub && <p className="mt-0.5 text-xs text-muted">{i.sub}</p>}
        </li>
      ))}
    </ul>
  );
}

/** A single measure over time: 2px line, 10% wash, crosshair tooltip. One series, so no legend. */
export function AreaTrend({ data, dataKey, label, format, height = 180, color = INK, axis = true }: { data: Record<string, unknown>[]; dataKey: string; label: string; format: (v: number) => string; height?: number | `${number}%`; color?: string; axis?: boolean }) {
  const id = useId().replace(/:/g, "");
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 8, right: axis ? 4 : 0, bottom: 0, left: axis ? 0 : 0 }}>
        <defs>
          <linearGradient id={`a${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.12} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        {axis && <CartesianGrid vertical={false} stroke={GRID} />}
        <XAxis dataKey="date" hide={!axis} tickFormatter={(d) => dateLabel(String(d))} tick={TICK} tickLine={false} axisLine={false} minTickGap={32} />
        <YAxis hide={!axis} tickFormatter={compactTick} tick={TICK} tickLine={false} axisLine={false} width={44} />
        <Tooltip
          cursor={{ stroke: "#d6d6d2", strokeWidth: 1 }}
          content={({ active, payload, label: l }) =>
            active && payload?.length ? <TooltipBox title={dateLabel(String(l))} rows={[{ label, value: payload[0]!.value == null ? "—" : format(Number(payload[0]!.value)), color }]} /> : null
          }
        />
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={2} fill={`url(#a${id})`} activeDot={{ r: 4, stroke: "#fff", strokeWidth: 2, fill: color }} connectNulls isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

/** Tile sparkline: the trend only, no axes. Hover shows the day's value. */
export function Sparkline({ data, dataKey, label, format, height = 40, color = "#8a8a83" }: { data: Record<string, unknown>[]; dataKey: string; label: string; format: (v: number) => string; height?: number; color?: string }) {
  const id = useId().replace(/:/g, "");
  return (
    <ResponsiveContainer width="100%" height={height}>
      <AreaChart data={data} margin={{ top: 4, right: 4, bottom: 2, left: 4 }}>
        <defs>
          <linearGradient id={`s${id}`} x1="0" y1="0" x2="0" y2="1">
            <stop offset="0%" stopColor={color} stopOpacity={0.14} />
            <stop offset="100%" stopColor={color} stopOpacity={0} />
          </linearGradient>
        </defs>
        <YAxis hide domain={["dataMin", "dataMax"]} />
        <Tooltip
          cursor={{ stroke: "#d6d6d2", strokeWidth: 1 }}
          wrapperStyle={{ zIndex: 20 }}
          content={({ active, payload }) => {
            if (!active || !payload?.length) return null;
            const row = payload[0]!.payload as { date?: string };
            return <TooltipBox title={dateLabel(String(row.date ?? ""))} rows={[{ label, value: payload[0]!.value == null ? "—" : format(Number(payload[0]!.value)) }]} />;
          }}
        />
        <Area type="monotone" dataKey={dataKey} stroke={color} strokeWidth={1.5} fill={`url(#s${id})`} dot={false} activeDot={{ r: 3, stroke: "#fff", strokeWidth: 2, fill: INK }} connectNulls isAnimationActive={false} />
      </AreaChart>
    </ResponsiveContainer>
  );
}

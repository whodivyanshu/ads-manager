"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, ArrowUpRight, Lightbulb, Plug, Sparkles } from "lucide-react";
import Link from "next/link";
import { useState, type ReactNode } from "react";
import { AreaTrend, BarList, Legend, PlatformStackedBars, SERIES, SERIES_DARK, Sparkline, TrendLine } from "@/components/charts";
import { FilterBar } from "@/components/filter-bar";
import { CurrencyNote, Delta, FreshnessNote, StatTile } from "@/components/metrics";
import { PlatformIcon, SeverityBadge } from "@/components/badges";
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader, Segmented, Skeleton } from "@/components/ui/core";
import { api } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { cn, dateLabel, money, num, pct, ratio } from "@/lib/format";
import type { Overview, Recommendations } from "@/lib/types";

type SeriesMetric = "spend" | "revenue" | "conversions";

export default function DashboardPage() {
  const { query } = useFilters();
  const overview = useQuery({ queryKey: ["overview", query], queryFn: () => api.get<Overview>("/analytics/overview", { ...query, compare: true }) });
  const recs = useQuery({ queryKey: ["recommendations", query], queryFn: () => api.get<Recommendations>("/recommendations", query) });
  const [seriesMetric, setSeriesMetric] = useState<SeriesMetric>("spend");
  const d = overview.data;
  const cur = d?.scope.reportingCurrency ?? "INR";
  const m = (v: number | null | undefined) => money(v, cur, true);
  const series = (d?.series ?? []) as unknown as Record<string, unknown>[];

  return (
    <>
      <PageHeader
        title="Overview"
        description={d ? `${dateLabel(d.scope.range.from)} – ${dateLabel(d.scope.range.to)} · ${d.scope.accounts} ad accounts · compared with the previous period` : "Performance across Meta and Google Ads"}
      >
        <div className="flex flex-wrap items-center justify-between gap-3">
          <FilterBar />
          {d && d.scope.accounts > 0 && <FreshnessNote freshness={d.freshness} />}
        </div>
      </PageHeader>

      {overview.isLoading && <DashboardSkeleton />}
      {overview.error && <Alert tone="danger" title="Could not load the dashboard">{(overview.error as Error).message}</Alert>}
      {d && d.scope.accounts === 0 && (
        <Card className="relative overflow-hidden">
          <div className="bg-grid bg-grid-fade absolute inset-0" />
          <EmptyState
            className="relative py-20"
            icon={<Plug className="size-5" />}
            title="No managed ad accounts in this view"
            description="Connect Meta and Google Ads, choose which accounts to manage and assign them to brands. Data appears after the first sync."
            action={
              <Link href="/connections">
                <Button variant="primary">Go to connections</Button>
              </Link>
            }
          />
        </Card>
      )}
      {d && d.scope.accounts > 0 && (
        <div className="space-y-3">
          {(d.currency?.incomplete || d.hasPreliminaryData) && (
            <div className="space-y-2">
              {d.currency?.incomplete && <CurrencyNote disclosure={d.currency} />}
              {d.hasPreliminaryData && <p className="text-xs text-muted">Recent days are preliminary and may still change: conversions arrive late.</p>}
            </div>
          )}

          {/* ── Row 1: hero + KPI cluster ─────────────────────────────── */}
          <div className="stagger grid grid-cols-1 gap-3 xl:grid-cols-12">
            <Card className="relative overflow-hidden xl:col-span-5">
              <div className="bg-grid bg-grid-fade pointer-events-none absolute inset-x-0 top-0 h-40" />
              <div className="relative flex h-full flex-col p-5">
                <div className="flex items-center justify-between">
                  <p className="text-xs font-medium text-muted">Ad spend</p>
                  <Delta value={d.change?.spend} metric="spend" pill />
                </div>
                <p className="tabular mt-3 text-[44px] leading-none font-semibold tracking-[-0.045em] text-ink">{money(d.totals.spend, cur, true)}</p>
                <div className="mt-3 flex flex-wrap gap-x-5 gap-y-1 text-xs text-muted">
                  <span>
                    Revenue <span className="tabular font-medium text-ink">{m(d.totals.conversionValue)}</span>
                  </span>
                  <span>
                    Blended ROAS <span className="tabular font-medium text-ink">{ratio(d.totals.roas)}</span>
                  </span>
                </div>
                <div className="-mx-1 mt-4 min-h-[170px] flex-1">
                  <AreaTrend data={series} dataKey="spend" label="Spend" format={(v) => money(v, cur, true)} height="100%" />
                </div>
              </div>
            </Card>

            <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:col-span-7 xl:grid-cols-2">
              <StatTile label="Revenue" metric="conversionValue" value={m(d.totals.conversionValue)} change={d.change?.conversionValue} hint="Platform-reported conversion value (each platform's own attribution)">
                <Sparkline data={series} dataKey="conversionValue" label="Revenue" format={m} />
              </StatTile>
              <StatTile label="ROAS" metric="roas" value={ratio(d.totals.roas)} change={d.change?.roas}>
                <Sparkline data={series} dataKey="roas" label="ROAS" format={(v) => ratio(v)} />
              </StatTile>
              <StatTile label="Conversions" metric="conversions" value={num(d.totals.conversions, true, 0)} change={d.change?.conversions}>
                <Sparkline data={series} dataKey="conversions" label="Conversions" format={(v) => num(v, false, 0)} />
              </StatTile>
              <StatTile label="Cost per acquisition" metric="cpa" value={m(d.totals.cpa)} change={d.change?.cpa}>
                <Sparkline data={series} dataKey="cpa" label="CPA" format={m} />
              </StatTile>
              <Card className="col-span-2 grid grid-cols-2 divide-line sm:grid-cols-4 sm:divide-x lg:col-span-4 xl:col-span-2">
                <MiniStat label="Click-through rate" value={pct(d.totals.ctr)} change={d.change?.ctr} metric="ctr" />
                <MiniStat label="Cost per click" value={money(d.totals.cpc, cur)} change={d.change?.cpc} metric="cpc" />
                <MiniStat label="Impressions" value={num(d.totals.impressions, true)} change={d.change?.impressions} metric="impressions" />
                <MiniStat label="Conversion rate" value={pct(d.totals.conversionRate)} change={d.change?.conversionRate} metric="conversionRate" />
              </Card>
            </div>
          </div>

          {/* ── Row 2: daily chart + dark platform tile ───────────────── */}
          <div className="stagger grid grid-cols-1 gap-3 lg:grid-cols-12">
            <Card className="lg:col-span-7 xl:col-span-8">
              <CardHeader
                title="Daily performance by platform"
                subtitle={seriesMetric === "conversions" ? "Conversions per day" : `${seriesMetric === "spend" ? "Spend" : "Revenue"} per day in ${cur}`}
                actions={
                  <Segmented
                    value={seriesMetric}
                    onChange={setSeriesMetric}
                    options={[
                      { id: "spend", label: "Spend" },
                      { id: "revenue", label: "Revenue" },
                      { id: "conversions", label: "Conversions" },
                    ]}
                  />
                }
              />
              <div className="px-4 pb-4">
                <Legend
                  items={[
                    { label: "Meta", color: SERIES.meta },
                    { label: "Google", color: SERIES.google },
                  ]}
                />
                <div className="mt-3 -ml-2">
                  <PlatformStackedBars
                    data={d.series as never}
                    currency={cur}
                    height={268}
                    metaKey={seriesMetric === "spend" ? "metaSpend" : seriesMetric === "revenue" ? "metaValue" : "metaConversions"}
                    googleKey={seriesMetric === "spend" ? "googleSpend" : seriesMetric === "revenue" ? "googleValue" : "googleConversions"}
                    format={seriesMetric === "conversions" ? (v) => num(v, false, 0) : (v) => money(v, cur, true)}
                  />
                </div>
              </div>
            </Card>
            <PlatformMix overview={d} currency={cur} className="lg:col-span-5 xl:col-span-4" />
          </div>

          {/* ── Row 3: three different shapes ─────────────────────────── */}
          <div className="stagger grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Card>
              <CardHeader title="Spend by brand" subtitle="ROAS and CPA under each brand" />
              <div className="px-4 pt-1 pb-4">
                <BarList
                  format={m}
                  items={d.byBrand.map((b) => ({ key: b.brandId, label: <BrandLabel name={b.brandName} color={b.color} />, value: b.metrics.spend, sub: `ROAS ${ratio(b.metrics.roas)} · CPA ${m(b.metrics.cpa)}` }))}
                />
                {d.byBrand.length === 0 && <p className="py-6 text-center text-sm text-muted">No brand spend in this period.</p>}
              </div>
            </Card>
            <Card>
              <CardHeader title="Funnel" subtitle="Bars are scaled to clicks" />
              <div className="px-4 pt-1 pb-4">
                <BarList
                  format={(v) => num(v, true)}
                  color="#57574f"
                  items={[
                    { key: "imp", label: "Impressions", value: d.funnel.impressions },
                    { key: "clk", label: "Clicks", value: d.funnel.clicks, sub: `CTR ${pct(d.totals.ctr)}` },
                    { key: "lpv", label: "Landing page views (Meta)", value: d.funnel.landingPageViews },
                    { key: "atc", label: "Adds to cart (Meta)", value: d.funnel.addsToCart },
                    { key: "ic", label: "Checkouts started (Meta)", value: d.funnel.initiateCheckouts },
                    { key: "conv", label: "Conversions", value: d.funnel.conversions, sub: `Conversion rate ${pct(d.totals.conversionRate)}` },
                  ]}
                  max={d.funnel.clicks || 1}
                />
                {d.funnel.note && <p className="mt-4 text-[11px] leading-snug text-faint">{d.funnel.note}</p>}
              </div>
            </Card>
            <Card>
              <CardHeader title="ROAS trend" subtitle="Blended across platforms" />
              <div className="px-3 pb-3">
                <TrendLine data={series} dataKey="roas" label="ROAS" format={(v) => ratio(v, 1)} height={248} />
              </div>
            </Card>
          </div>

          {/* ── Row 4: rankings ───────────────────────────────────────── */}
          <div className="stagger grid grid-cols-1 gap-3 lg:grid-cols-2">
            <CampaignRanking title="Best ROAS" subtitle="Campaigns with at least 1% of spend" rows={d.topCampaigns} currency={cur} />
            <CampaignRanking title="Lowest ROAS" subtitle="Where budget may be wasted" rows={d.worstCampaigns} currency={cur} />
          </div>

          {/* ── Row 5: recommendations + anomalies ────────────────────── */}
          <div className="stagger grid grid-cols-1 gap-3 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Recommendations"
                subtitle="Evidence-based suggestions. Nothing changes until you act."
                actions={
                  <Link href="/analytics?tab=recommendations" className="inline-flex items-center gap-1 rounded-lg px-2 py-1 text-xs font-medium text-ink-2 hover:bg-ink/[0.05]">
                    View all <ArrowRight className="size-3" />
                  </Link>
                }
              />
              <ul className="px-2 pb-2">
                {(recs.data?.items ?? []).slice(0, 5).map((r) => (
                  <li key={r.id} className="flex gap-3 rounded-xl px-3 py-3 transition-colors hover:bg-sunken">
                    <span className="mt-0.5 flex size-7 shrink-0 items-center justify-center rounded-lg bg-warn-soft text-warn ring-1 ring-warn/15 ring-inset">
                      <Lightbulb className="size-3.5" />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-[13px] font-medium text-ink">
                        {r.title} <SeverityBadge severity={r.severity} />
                      </p>
                      <p className="mt-0.5 text-[13px] leading-relaxed text-muted">{r.description}</p>
                    </div>
                  </li>
                ))}
                {recs.data && recs.data.items.length === 0 && <li className="px-3 py-8 text-center text-sm text-muted">No recommendations for this period.</li>}
                {recs.isLoading && (
                  <li className="p-3">
                    <Skeleton className="h-16" />
                  </li>
                )}
              </ul>
            </Card>
            <div className="grid gap-3">
              <Card>
                <CardHeader title="Unusual days" subtitle="Spend or CPA more than 2.5σ from the period mean" />
                <ul className="px-2 pb-2">
                  {d.anomalies.length === 0 && <li className="px-3 py-6 text-center text-sm text-muted">No anomalies detected.</li>}
                  {d.anomalies.slice(0, 6).map((a) => (
                    <li key={`${a.date}-${a.metric}`} className="flex items-center gap-3 rounded-xl px-3 py-2 text-[13px] hover:bg-sunken">
                      <AlertTriangle className="size-3.5 shrink-0 text-warn" />
                      <span className="flex-1 text-ink-2">
                        {dateLabel(a.date)} · {a.metric === "spend" ? "Spend" : "CPA"} {a.z > 0 ? "spiked" : "dropped"}
                      </span>
                      <span className="tabular font-medium text-ink">{m(a.value)}</span>
                    </li>
                  ))}
                </ul>
              </Card>
              <AssistantTile />
            </div>
          </div>
        </div>
      )}
    </>
  );
}

function MiniStat({ label, value, change, metric }: { label: string; value: string; change?: number | null; metric: string }) {
  return (
    <div className="px-4 py-3.5">
      <p className="truncate text-[11px] font-medium text-muted">{label}</p>
      <div className="mt-1.5 flex items-baseline gap-2">
        <span className="tabular text-[17px] font-semibold tracking-tight text-ink">{value}</span>
        {change !== undefined && <Delta value={change} metric={metric} className="text-[11px]" />}
      </div>
    </div>
  );
}

function BrandLabel({ name, color }: { name: string; color?: string | null }) {
  return (
    <span className="inline-flex items-center gap-2">
      <span className="size-2 shrink-0 rounded-full" style={{ background: color ?? "#a2a29b" }} />
      {name}
    </span>
  );
}

/** Dark tile: share of spend split by platform, then each platform's efficiency. */
function PlatformMix({ overview: d, currency, className }: { overview: Overview; currency: string; className?: string }) {
  const total = d.byPlatform.reduce((s, p) => s + (p.metrics.spend ?? 0), 0) || 1;
  const m = (v: number | null | undefined) => money(v, currency, true);
  return (
    <div className={cn("relative overflow-hidden rounded-card bg-ink p-5 text-white shadow-[0_12px_32px_-12px_rgb(0_0_0/0.5)]", className)}>
      <div className="bg-dots-light pointer-events-none absolute inset-0 opacity-60" />
      <div className="pointer-events-none absolute -top-24 -right-16 size-64 rounded-full bg-[radial-gradient(circle,rgb(51_140_237/0.35),transparent_65%)]" />
      <div className="pointer-events-none absolute -bottom-28 -left-16 size-64 rounded-full bg-[radial-gradient(circle,rgb(231_102_36/0.22),transparent_65%)]" />
      <div className="relative">
        <p className="text-[13px] font-semibold tracking-tight">Platform mix</p>
        <p className="mt-0.5 text-xs text-white/50">Share of spend · each platform uses its own attribution</p>
        <div className="mt-5 flex h-2.5 gap-0.5 overflow-hidden rounded-full">
          {d.byPlatform.map((p) => (
            <span
              key={p.platform}
              className="h-full first:rounded-l-full last:rounded-r-full"
              style={{ width: `${Math.max(2, ((p.metrics.spend ?? 0) / total) * 100)}%`, background: p.platform === "meta" ? SERIES_DARK.meta : SERIES_DARK.google }}
              title={`${p.platform === "meta" ? "Meta" : "Google"}: ${pct((p.metrics.spend ?? 0) / total, 0)}`}
            />
          ))}
        </div>
        <div className="mt-5 space-y-3">
          {d.byPlatform.map((p) => (
            <div key={p.platform} className="rounded-2xl bg-white/[0.06] p-3.5 ring-1 ring-white/[0.08] ring-inset">
              <div className="flex items-center justify-between gap-2">
                <span className="flex items-center gap-2 text-[13px] font-medium">
                  <span className="flex size-6 items-center justify-center rounded-lg bg-white">
                    <PlatformIcon platform={p.platform} className="size-3.5" />
                  </span>
                  {p.platform === "meta" ? "Meta" : "Google Ads"}
                  <span className="tabular text-xs font-normal text-white/45">{pct((p.metrics.spend ?? 0) / total, 0)}</span>
                </span>
                <span className="tabular text-[15px] font-semibold tracking-tight">{m(p.metrics.spend)}</span>
              </div>
              <dl className="mt-3 grid grid-cols-3 gap-2">
                {(
                  [
                    ["ROAS", ratio(p.metrics.roas), p.change?.roas, "roas"],
                    ["CPA", m(p.metrics.cpa), p.change?.cpa, "cpa"],
                    ["Conv.", num(p.metrics.conversions, true, 0), p.change?.conversions, "conversions"],
                  ] as [string, string, number | null | undefined, string][]
                ).map(([label, value, ch, key]) => (
                  <div key={label}>
                    <dt className="text-[11px] text-white/45">{label}</dt>
                    <dd className="tabular mt-0.5 text-[13px] font-medium">{value}</dd>
                    <Delta value={ch} metric={key} onDark className="text-[11px]" />
                  </div>
                ))}
              </dl>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

function AssistantTile() {
  return (
    <Link href="/assistant" className="group relative block overflow-hidden rounded-card bg-[linear-gradient(135deg,#efeefe,#fdf1e8)] p-5 shadow-card">
      <div className="bg-grid pointer-events-none absolute inset-0 opacity-60" />
      <div className="relative">
        <span className="flex size-8 items-center justify-center rounded-xl bg-surface text-brand-600 shadow-raise">
          <Sparkles className="size-4" />
        </span>
        <p className="mt-4 text-[15px] font-semibold tracking-tight text-ink">Ask the analyst</p>
        <p className="mt-1 text-[13px] leading-relaxed text-ink-2">Explain a spike, compare brands, or draft budget changes for your approval.</p>
        <span className="mt-4 inline-flex items-center gap-1 text-xs font-medium text-ink">
          Open assistant <ArrowUpRight className="size-3.5 transition-transform group-hover:translate-x-0.5 group-hover:-translate-y-0.5" />
        </span>
      </div>
    </Link>
  );
}

function CampaignRanking({ title, subtitle, rows, currency }: { title: string; subtitle: string; rows: Overview["topCampaigns"]; currency: string }) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} />
      <div className="px-2 pb-2">
        <table className="w-full table-fixed text-[13px]">
          <thead>
            <tr className="text-left text-[11px] text-muted">
              <th className="w-[55%] px-3 pb-2 font-medium">Campaign</th>
              <th className="px-2 pb-2 text-right font-medium">Spend</th>
              <th className="px-2 pb-2 text-right font-medium">CPA</th>
              <th className="px-3 pb-2 text-right font-medium">ROAS</th>
            </tr>
          </thead>
          <tbody>
            {rows.length === 0 && (
              <tr>
                <td colSpan={4} className="px-3 py-8 text-center text-muted">
                  Not enough spend in this period.
                </td>
              </tr>
            )}
            {rows.map((c) => (
              <tr key={c.key} className="group">
                <td className="rounded-l-xl px-3 py-2 group-hover:bg-sunken" title={c.name}>
                  <div className="flex items-center gap-2">
                    <PlatformIcon platform={c.platform} className="size-3.5 shrink-0" />
                    {c.id ? (
                      <Link href={`/campaigns/${c.id}`} className="truncate font-medium text-ink hover:underline hover:decoration-line-strong hover:underline-offset-4">
                        {c.name}
                      </Link>
                    ) : (
                      <span className="truncate">{c.name}</span>
                    )}
                  </div>
                  <p className="mt-0.5 truncate pl-5.5 text-[11px] text-muted">{c.accountName}</p>
                </td>
                <td className="tabular px-2 py-2 text-right text-ink-2 group-hover:bg-sunken">{money(c.metrics.spend, currency, true)}</td>
                <td className="tabular px-2 py-2 text-right text-ink-2 group-hover:bg-sunken">{money(c.metrics.cpa, currency, true)}</td>
                <td className="tabular rounded-r-xl px-3 py-2 text-right font-semibold text-ink group-hover:bg-sunken">{ratio(c.metrics.roas)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </Card>
  );
}

function DashboardSkeleton(): ReactNode {
  return (
    <div className="space-y-3">
      <div className="grid gap-3 xl:grid-cols-12">
        <Skeleton className="h-[340px] xl:col-span-5" />
        <div className="grid grid-cols-2 gap-3 lg:grid-cols-4 xl:col-span-7 xl:grid-cols-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
          <Skeleton className="col-span-2 h-16" />
        </div>
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}

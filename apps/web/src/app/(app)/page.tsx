"use client";

import { useQuery } from "@tanstack/react-query";
import { AlertTriangle, ArrowRight, Lightbulb, Plug } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { BarList, Legend, PlatformStackedBars, SERIES, TrendLine } from "@/components/charts";
import { FilterBar } from "@/components/filter-bar";
import { CurrencyNote, Delta, FreshnessNote, StatTile } from "@/components/metrics";
import { PlatformBadge, PlatformIcon, SeverityBadge } from "@/components/badges";
import { Alert, Button, Card, CardHeader, EmptyState, PageHeader, Segmented, Skeleton } from "@/components/ui/core";
import { api } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { dateLabel, money, num, pct, ratio } from "@/lib/format";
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

  return (
    <>
      <PageHeader title="Dashboard" description={d ? `${dateLabel(d.scope.range.from)} – ${dateLabel(d.scope.range.to)} · ${d.scope.accounts} accounts · compared with the previous period` : "Performance across Meta and Google Ads"}>
        <div className="mt-4">
          <FilterBar />
        </div>
      </PageHeader>

      {overview.isLoading && <DashboardSkeleton />}
      {overview.error && <Alert tone="danger" title="Could not load the dashboard">{(overview.error as Error).message}</Alert>}
      {d && d.scope.accounts === 0 && (
        <Card>
          <EmptyState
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
        <div className="space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <CurrencyNote disclosure={d.currency} />
            <FreshnessNote freshness={d.freshness} preliminary={d.hasPreliminaryData} />
          </div>

          <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
            <StatTile label="Spend" metric="spend" value={m(d.totals.spend)} change={d.change?.spend} />
            <StatTile label="Revenue" metric="conversionValue" value={m(d.totals.conversionValue)} change={d.change?.conversionValue} hint="Platform-reported conversion value (each platform's own attribution)" />
            <StatTile label="ROAS" metric="roas" value={ratio(d.totals.roas)} change={d.change?.roas} />
            <StatTile label="Conversions" metric="conversions" value={num(d.totals.conversions, true, 0)} change={d.change?.conversions} />
            <StatTile label="CPA" metric="cpa" value={m(d.totals.cpa)} change={d.change?.cpa} />
            <StatTile label="CTR" metric="ctr" value={pct(d.totals.ctr)} change={d.change?.ctr} />
            <StatTile label="CPC" metric="cpc" value={money(d.totals.cpc, cur)} change={d.change?.cpc} />
            <StatTile label="Impressions" metric="impressions" value={num(d.totals.impressions, true)} change={d.change?.impressions} />
          </div>

          <div className="grid gap-5 xl:grid-cols-3">
            <Card className="xl:col-span-2">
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
              <div className="p-4">
                <Legend
                  items={[
                    { label: "Meta", color: SERIES.meta },
                    { label: "Google", color: SERIES.google },
                  ]}
                />
                <div className="mt-2">
                  <PlatformStackedBars
                    data={d.series as never}
                    currency={cur}
                    metaKey={seriesMetric === "spend" ? "metaSpend" : seriesMetric === "revenue" ? "metaValue" : "metaConversions"}
                    googleKey={seriesMetric === "spend" ? "googleSpend" : seriesMetric === "revenue" ? "googleValue" : "googleConversions"}
                    format={seriesMetric === "conversions" ? (v) => num(v, false, 0) : (v) => money(v, cur, true)}
                  />
                </div>
              </div>
            </Card>
            <Card>
              <CardHeader title="Platforms" subtitle="Each platform uses its own attribution model" />
              <div className="divide-y divide-line">
                {d.byPlatform.map((p) => (
                  <div key={p.platform} className="p-4">
                    <div className="flex items-center justify-between">
                      <PlatformBadge platform={p.platform} />
                      <span className="tabular text-sm font-semibold">{m(p.metrics.spend)}</span>
                    </div>
                    <dl className="mt-3 grid grid-cols-3 gap-2 text-xs">
                      {[
                        ["ROAS", ratio(p.metrics.roas), p.change?.roas, "roas"],
                        ["CPA", m(p.metrics.cpa), p.change?.cpa, "cpa"],
                        ["Conv.", num(p.metrics.conversions, true, 0), p.change?.conversions, "conversions"],
                      ].map(([label, value, ch, key]) => (
                        <div key={String(label)}>
                          <dt className="text-muted">{label}</dt>
                          <dd className="tabular font-medium text-ink">{value as string}</dd>
                          <Delta value={ch as number | null} metric={String(key)} />
                        </div>
                      ))}
                    </dl>
                    <p className="mt-2 text-[11px] leading-snug text-faint">{p.attribution}</p>
                  </div>
                ))}
              </div>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card>
              <CardHeader title="Spend by brand" subtitle={`ROAS shown under each brand`} />
              <div className="p-4">
                <BarList
                  format={m}
                  items={d.byBrand.map((b) => ({ key: b.brandId, label: b.brandName, value: b.metrics.spend, color: b.color, sub: `ROAS ${ratio(b.metrics.roas)} · CPA ${m(b.metrics.cpa)}` }))}
                />
              </div>
            </Card>
            <Card>
              <CardHeader title="Funnel" subtitle="Across the selected accounts" />
              <div className="p-4">
                <BarList
                  format={(v) => num(v, true)}
                  color="#6366f1"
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
                <p className="mt-3 text-[11px] text-faint">Bars are scaled to clicks; impressions exceed the scale. {d.funnel.note}</p>
              </div>
            </Card>
            <Card>
              <CardHeader title="ROAS trend" subtitle="Blended, all platforms" />
              <div className="p-2">
                <TrendLine data={d.series as never} dataKey="roas" label="ROAS" format={(v) => ratio(v, 1)} height={220} />
              </div>
            </Card>
          </div>

          <div className="grid gap-5 lg:grid-cols-2">
            <CampaignRanking title="Best ROAS" subtitle="Campaigns with ≥1% of spend" rows={d.topCampaigns} currency={cur} />
            <CampaignRanking title="Lowest ROAS" subtitle="Where budget may be wasted" rows={d.worstCampaigns} currency={cur} />
          </div>

          <div className="grid gap-5 lg:grid-cols-3">
            <Card className="lg:col-span-2">
              <CardHeader
                title="Recommendations"
                subtitle="Evidence-based suggestions; nothing changes until you act"
                actions={
                  <Link href="/analytics?tab=recommendations" className="inline-flex items-center gap-1 text-xs font-medium text-brand-700">
                    All <ArrowRight className="size-3" />
                  </Link>
                }
              />
              <ul className="divide-y divide-line">
                {(recs.data?.items ?? []).slice(0, 6).map((r) => (
                  <li key={r.id} className="flex gap-3 px-4 py-3">
                    <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-500" />
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 text-sm font-medium text-ink">
                        {r.title} <SeverityBadge severity={r.severity} />
                      </p>
                      <p className="mt-0.5 text-sm text-muted">{r.description}</p>
                    </div>
                  </li>
                ))}
                {recs.data && recs.data.items.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No recommendations for this period.</li>}
                {recs.isLoading && <li className="p-4"><Skeleton className="h-16" /></li>}
              </ul>
            </Card>
            <Card>
              <CardHeader title="Unusual days" subtitle="Daily spend / CPA more than 2.5σ from the period mean" />
              <ul className="divide-y divide-line">
                {d.anomalies.length === 0 && <li className="px-4 py-6 text-center text-sm text-muted">No anomalies detected.</li>}
                {d.anomalies.slice(0, 8).map((a) => (
                  <li key={`${a.date}-${a.metric}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
                    <AlertTriangle className="size-4 text-warn" />
                    <span className="flex-1">
                      {dateLabel(a.date)} · {a.metric === "spend" ? "Spend" : "CPA"} {a.z > 0 ? "spiked" : "dropped"}
                    </span>
                    <span className="tabular font-medium">{m(a.value)}</span>
                  </li>
                ))}
              </ul>
            </Card>
          </div>
        </div>
      )}
    </>
  );
}

function CampaignRanking({ title, subtitle, rows, currency }: { title: string; subtitle: string; rows: Overview["topCampaigns"]; currency: string }) {
  return (
    <Card>
      <CardHeader title={title} subtitle={subtitle} />
      <table className="w-full table-fixed text-sm">
        <thead>
          <tr className="border-b border-line text-left text-xs text-muted">
            <th className="w-[55%] px-4 py-2 font-medium">Campaign</th>
            <th className="px-2 py-2 text-right font-medium">Spend</th>
            <th className="px-2 py-2 text-right font-medium">CPA</th>
            <th className="px-4 py-2 text-right font-medium">ROAS</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-line">
          {rows.length === 0 && (
            <tr>
              <td colSpan={4} className="px-4 py-6 text-center text-muted">
                Not enough spend in this period.
              </td>
            </tr>
          )}
          {rows.map((c) => (
            <tr key={c.key} className="hover:bg-gray-50">
              <td className="px-4 py-2" title={c.name}>
                <div className="flex items-center gap-2">
                  <PlatformIcon platform={c.platform} className="size-3.5 shrink-0" />
                  {c.id ? (
                    <Link href={`/campaigns/${c.id}`} className="truncate font-medium text-ink hover:text-brand-700">
                      {c.name}
                    </Link>
                  ) : (
                    <span className="truncate">{c.name}</span>
                  )}
                </div>
                <p className="mt-0.5 truncate pl-5.5 text-xs text-muted">{c.accountName}</p>
              </td>
              <td className="tabular px-2 py-2 text-right">{money(c.metrics.spend, currency, true)}</td>
              <td className="tabular px-2 py-2 text-right">{money(c.metrics.cpa, currency, true)}</td>
              <td className="tabular px-4 py-2 text-right font-medium">{ratio(c.metrics.roas)}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </Card>
  );
}

function DashboardSkeleton() {
  return (
    <div className="space-y-5">
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-24" />
        ))}
      </div>
      <Skeleton className="h-80" />
    </div>
  );
}

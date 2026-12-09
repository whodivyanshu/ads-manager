"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Ban, Download, Plus, Search } from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { Suspense, useMemo, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { useRefreshEntities } from "@/components/changes";
import { BarList, TrendLine } from "@/components/charts";
import { DataTable } from "@/components/data-table";
import { FilterBar } from "@/components/filter-bar";
import { CurrencyNote } from "@/components/metrics";
import { RecommendationList } from "@/components/recommendations";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, Input, PageHeader, Segmented, Select, Skeleton, Tabs } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { reportFilters, useFilters } from "@/lib/filters";
import { cn, money, num, pct, ratio, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { DimensionReport, ImpressionShare, KeywordPerformance, MetaBreakdown, Recommendations, SearchTerms } from "@/lib/types";

type Tab = "report" | "breakdowns" | "search_terms" | "keywords" | "impression_share" | "recommendations";
const TABS: { id: Tab; label: string }[] = [
  { id: "report", label: "Performance" },
  { id: "breakdowns", label: "Meta breakdowns" },
  { id: "search_terms", label: "Search terms" },
  { id: "keywords", label: "Keywords & Quality Score" },
  { id: "impression_share", label: "Impression share" },
  { id: "recommendations", label: "Recommendations" },
];

export default function AnalyticsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96 w-full" />}>
      <Analytics />
    </Suspense>
  );
}

function Analytics() {
  const params = useSearchParams();
  const router = useRouter();
  const pathname = usePathname();
  const tab = (TABS.find((t) => t.id === params.get("tab"))?.id ?? "report") as Tab;
  const setTab = (t: Tab) => router.replace(`${pathname}?tab=${t}`, { scroll: false });
  return (
    <div className="space-y-4">
      <PageHeader title="Analytics" description="Cross-platform reporting from synced data. Conversions are platform-attributed and never de-duplicated across platforms.">
        <FilterBar />
      </PageHeader>
      <Tabs tabs={TABS} value={tab} onChange={setTab} />
      {tab === "report" && <ReportTab />}
      {tab === "breakdowns" && <BreakdownTab />}
      {tab === "search_terms" && <SearchTermsTab />}
      {tab === "keywords" && <KeywordsTab />}
      {tab === "impression_share" && <ImpressionShareTab />}
      {tab === "recommendations" && <RecommendationsTab />}
    </div>
  );
}

// ------------------------------------------------------------------ performance report
const DIMS = [
  { id: "platform", label: "Platform" },
  { id: "brand", label: "Brand" },
  { id: "account", label: "Ad account" },
  { id: "campaign", label: "Campaign" },
  { id: "objective", label: "Objective" },
  { id: "date", label: "Day" },
  { id: "week", label: "Week" },
  { id: "month", label: "Month" },
];
type ReportRow = DimensionReport["rows"][number];

function ReportTab() {
  const { query } = useFilters();
  const toast = useToast();
  const [primary, setPrimary] = useState("platform");
  const [secondary, setSecondary] = useState("");
  const [metric, setMetric] = useState<"spend" | "conversionValue" | "conversions" | "roas" | "cpa">("spend");
  const dims = [primary, secondary].filter(Boolean);
  const q = useQuery({ queryKey: ["report", query, dims.join(",")], queryFn: () => api.get<DimensionReport>("/analytics/report", { ...query, dimensions: dims.join(",") }), placeholderData: (p) => p });
  const d = q.data;
  const cur = d?.scope.reportingCurrency ?? "INR";
  const timeDim = ["date", "week", "month"].includes(primary) && !secondary;
  const rows = useMemo(() => (d ? [...d.rows].sort((a, b) => (timeDim ? String(a.dimensions[primary]).localeCompare(String(b.dimensions[primary])) : b.metrics.spend - a.metrics.spend)) : undefined), [d, timeDim, primary]);
  const fmt = (v: number | null) => (metric === "roas" ? ratio(v) : metric === "conversions" ? num(v, true) : money(v, cur, true));
  const columns: ColumnDef<ReportRow, unknown>[] = [
    ...dims.map(
      (dim, i): ColumnDef<ReportRow, unknown> => ({
        id: `d_${dim}`,
        accessorFn: (r) => r.dimensions[dim],
        header: DIMS.find((x) => x.id === dim)?.label ?? dim,
        meta: { sticky: i === 0, footer: i === 0 ? `Total (${cur})` : undefined },
        cell: ({ getValue }) => {
          const v = String(getValue() ?? "");
          return dim === "platform" ? (
            <span className="inline-flex items-center gap-1.5 font-medium">
              <PlatformIcon platform={v} className="size-3.5" /> {v === "meta" ? "Meta" : "Google"}
            </span>
          ) : (
            <span className="font-medium">{v}</span>
          );
        },
      }),
    ),
    { id: "spend", accessorFn: (r) => r.metrics.spend, header: "Spend", meta: { align: "right", footer: d ? money(d.totals.spend, cur) : null }, cell: ({ getValue }) => money(getValue() as number, cur) },
    { id: "impressions", accessorFn: (r) => r.metrics.impressions, header: "Impr.", meta: { align: "right", footer: d ? num(d.totals.impressions, true) : null }, cell: ({ getValue }) => num(getValue() as number, true) },
    { id: "clicks", accessorFn: (r) => r.metrics.clicks, header: "Clicks", meta: { align: "right", footer: d ? num(d.totals.clicks, true) : null }, cell: ({ getValue }) => num(getValue() as number, true) },
    { id: "ctr", accessorFn: (r) => r.metrics.ctr ?? -1, header: "CTR", meta: { align: "right", footer: d ? pct(d.totals.ctr) : null }, cell: ({ row }) => pct(row.original.metrics.ctr) },
    { id: "cpc", accessorFn: (r) => r.metrics.cpc ?? Infinity, header: "CPC", meta: { align: "right", footer: d ? money(d.totals.cpc, cur) : null }, cell: ({ row }) => money(row.original.metrics.cpc, cur) },
    { id: "conversions", accessorFn: (r) => r.metrics.conversions, header: "Conv.", meta: { align: "right", footer: d ? num(d.totals.conversions, false, 1) : null }, cell: ({ getValue }) => num(getValue() as number, false, 1) },
    { id: "cpa", accessorFn: (r) => r.metrics.cpa ?? Infinity, header: "CPA", meta: { align: "right", footer: d ? money(d.totals.cpa, cur) : null }, cell: ({ row }) => money(row.original.metrics.cpa, cur) },
    { id: "value", accessorFn: (r) => r.metrics.conversionValue, header: "Conv. value", meta: { align: "right", footer: d ? money(d.totals.conversionValue, cur) : null }, cell: ({ getValue }) => money(getValue() as number, cur) },
    { id: "roas", accessorFn: (r) => r.metrics.roas ?? -1, header: "ROAS", meta: { align: "right", footer: d ? ratio(d.totals.roas) : null }, cell: ({ row }) => ratio(row.original.metrics.roas) },
    { id: "cvr", accessorFn: (r) => r.metrics.conversionRate ?? -1, header: "Conv. rate", meta: { align: "right", footer: d ? pct(d.totals.conversionRate) : null }, cell: ({ row }) => pct(row.original.metrics.conversionRate) },
  ];
  const exportCsv = async () => {
    try {
      await api.download("/reports/export", { ...reportFilters(query), dimensions: dims, metrics: ["spend", "impressions", "clicks", "ctr", "cpc", "conversions", "cpa", "conversionValue", "roas", "conversionRate"] }, "adcontrol-report.csv");
    } catch (e) {
      toast.error("Export failed", errorMessage(e));
    }
  };
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <span className="text-sm text-muted">Group by</span>
        <Select value={primary} onChange={(e) => (setPrimary(e.target.value), e.target.value === secondary && setSecondary(""))} className="h-8 w-40 py-0 text-sm" aria-label="Group by">
          {DIMS.map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </Select>
        <span className="text-sm text-muted">then</span>
        <Select value={secondary} onChange={(e) => setSecondary(e.target.value)} className="h-8 w-40 py-0 text-sm" aria-label="Then by">
          <option value="">—</option>
          {DIMS.filter((x) => x.id !== primary).map((x) => (
            <option key={x.id} value={x.id}>
              {x.label}
            </option>
          ))}
        </Select>
        <div className="flex-1" />
        <Button size="sm" icon={<Download className="size-4" />} onClick={exportCsv}>
          Export CSV
        </Button>
      </div>
      {d && <CurrencyNote disclosure={d.currency} />}
      {!secondary && rows && rows.length > 0 && (
        <Card>
          <CardHeader
            title={timeDim ? "Trend" : `By ${DIMS.find((x) => x.id === primary)?.label.toLowerCase()}`}
            subtitle={`${titleCase(metric)} · ${cur}`}
            actions={
              <Segmented
                size="xs"
                value={metric}
                onChange={setMetric}
                options={[
                  { id: "spend", label: "Spend" },
                  { id: "conversionValue", label: "Value" },
                  { id: "conversions", label: "Conv." },
                  { id: "roas", label: "ROAS" },
                  { id: "cpa", label: "CPA" },
                ]}
              />
            }
          />
          <div className="p-4">
            {timeDim ? (
              <TrendLine data={rows.map((r) => ({ date: primary === "month" ? `${r.dimensions[primary]}-01` : r.dimensions[primary], [metric]: r.metrics[metric] }))} dataKey={metric} label={titleCase(metric)} format={(v) => fmt(v)} height={240} />
            ) : (
              <BarList
                items={[...rows]
                  .sort((a, b) => (b.metrics[metric] ?? 0) - (a.metrics[metric] ?? 0))
                  .slice(0, 12)
                  .map((r) => ({ key: String(r.dimensions[primary]), label: primary === "platform" ? (r.dimensions[primary] === "meta" ? "Meta" : "Google") : String(r.dimensions[primary]), value: r.metrics[metric] ?? 0, color: primary === "platform" ? (r.dimensions[primary] === "meta" ? "#257de0" : "#f47230") : undefined }))}
                format={(v) => fmt(v)}
              />
            )}
          </div>
        </Card>
      )}
      <Card className="overflow-hidden p-0">
        <DataTable data={rows} loading={q.isLoading} columns={columns} getRowId={(r) => Object.values(r.dimensions).join("|")} footer maxHeight="70vh" empty={<EmptyState title="No data for this selection" />} />
      </Card>
      {d?.attribution && <p className="text-xs text-muted">{Object.values(d.attribution as Record<string, string>).join(" ")}</p>}
    </div>
  );
}

// ------------------------------------------------------------------ Meta breakdowns
const SETS = [
  { id: "age_gender", label: "Age & gender" },
  { id: "placement", label: "Placement" },
  { id: "country", label: "Country" },
  { id: "region", label: "Region" },
  { id: "device", label: "Device" },
  { id: "impression_device", label: "Impression device" },
];
type BreakdownRow = MetaBreakdown["rows"][number];

function BreakdownTab() {
  const { query } = useFilters();
  const [set, setSet] = useState("age_gender");
  const q = useQuery({ queryKey: ["meta-breakdown", query, set], queryFn: () => api.get<MetaBreakdown>("/analytics/meta-breakdown", { ...query, set }), placeholderData: (p) => p });
  const d = q.data;
  const cur = d?.scope.reportingCurrency ?? "INR";
  const columns: ColumnDef<BreakdownRow, unknown>[] = [
    { id: "label", accessorFn: (r) => r.label, header: SETS.find((s) => s.id === set)?.label, meta: { sticky: true }, cell: ({ getValue }) => <span className="font-medium">{titleCase(String(getValue()))}</span> },
    { id: "spend", accessorFn: (r) => r.metrics.spend, header: "Spend", meta: { align: "right" }, cell: ({ getValue }) => money(getValue() as number, cur) },
    { id: "impressions", accessorFn: (r) => r.metrics.impressions, header: "Impr.", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number, true) },
    { id: "ctr", accessorFn: (r) => r.metrics.ctr ?? -1, header: "CTR", meta: { align: "right" }, cell: ({ row }) => pct(row.original.metrics.ctr) },
    { id: "cpc", accessorFn: (r) => r.metrics.cpc ?? Infinity, header: "CPC", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.cpc, cur) },
    { id: "conversions", accessorFn: (r) => r.metrics.conversions, header: "Conv.", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number, false, 1) },
    { id: "cpa", accessorFn: (r) => r.metrics.cpa ?? Infinity, header: "CPA", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.cpa, cur) },
    { id: "roas", accessorFn: (r) => r.metrics.roas ?? -1, header: "ROAS", meta: { align: "right" }, cell: ({ row }) => ratio(row.original.metrics.roas) },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Segmented value={set} onChange={setSet} options={SETS} />
      </div>
      {d?.currency && <CurrencyNote disclosure={d.currency} />}
      {d?.note && <Alert tone="info">{d.note}</Alert>}
      {d && d.rows.length > 0 && (
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader title="Spend" subtitle={cur} />
            <div className="p-4">
              <BarList items={d.rows.slice(0, 10).map((r) => ({ key: r.label, label: titleCase(r.label), value: r.metrics.spend }))} format={(v) => money(v, cur, true)} color="#257de0" />
            </div>
          </Card>
          <Card>
            <CardHeader title="ROAS" subtitle="Conversion value ÷ spend" />
            <div className="p-4">
              <BarList items={[...d.rows].filter((r) => r.metrics.roas !== null).sort((a, b) => (b.metrics.roas ?? 0) - (a.metrics.roas ?? 0)).slice(0, 10).map((r) => ({ key: r.label, label: titleCase(r.label), value: r.metrics.roas ?? 0 }))} format={(v) => ratio(v)} color="#4f46e5" />
            </div>
          </Card>
        </div>
      )}
      <Card className="overflow-hidden p-0">
        <DataTable data={d?.rows} loading={q.isLoading} columns={columns} getRowId={(r) => r.label} initialSort={[{ id: "spend", desc: true }]} empty={<EmptyState title="No breakdown data" description="Meta breakdowns are synced by the daily reconciliation job for managed Meta accounts." />} />
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ search terms
type TermRow = SearchTerms["rows"][number];

function SearchTermsTab() {
  const { query } = useFilters();
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [search, setSearch] = useState("");
  const [minClicks, setMinClicks] = useState("0");
  const [view, setView] = useState<"all" | "wasted" | "converting">("all");
  const q = useQuery({ queryKey: ["search-terms", query, search, minClicks], queryFn: () => api.get<SearchTerms>("/analytics/search-terms", { ...query, search: search || undefined, minClicks, limit: 500 }), placeholderData: (p) => p });
  const action = useMutation({
    mutationFn: (v: { action: "add_keyword" | "add_negative"; r: TermRow; matchType: string; level?: "campaign" | "ad_group" }) =>
      api.post("/google/search-terms/action", { action: v.action, searchTerm: v.r.searchTerm.slice(0, 80), adGroupId: v.r.adGroupId ?? undefined, campaignId: v.r.campaignId ?? undefined, matchType: v.matchType, level: v.level ?? "ad_group" }),
    onSuccess: (_r, v) => {
      toast.success(v.action === "add_keyword" ? `“${v.r.searchTerm}” added as a keyword (paused)` : `“${v.r.searchTerm}” added as a negative`);
      refresh();
      q.refetch();
    },
    onError: (e) => toast.error("Could not apply", errorMessage(e)),
  });
  const rows = useMemo(() => {
    const all = q.data?.rows ?? [];
    if (view === "wasted") return all.filter((r) => r.metrics.conversions === 0 && r.metrics.clicks >= 5);
    if (view === "converting") return all.filter((r) => r.metrics.conversions > 0);
    return all;
  }, [q.data, view]);
  const columns: ColumnDef<TermRow, unknown>[] = [
    {
      id: "term",
      accessorFn: (r) => r.searchTerm,
      header: "Search term",
      meta: { sticky: true, className: "min-w-60" },
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.searchTerm}</p>
          <p className="truncate text-xs text-muted">
            {row.original.campaignName} · {row.original.adGroupName ?? "—"}
          </p>
        </div>
      ),
    },
    { id: "status", accessorFn: (r) => r.status, header: "Status", cell: ({ getValue }) => <Badge tone={getValue() === "ADDED" ? "success" : getValue() === "EXCLUDED" ? "danger" : "neutral"}>{titleCase(String(getValue() ?? "none"))}</Badge> },
    { id: "spend", accessorFn: (r) => r.metrics.spend, header: "Cost", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.spend, row.original.currency) },
    { id: "clicks", accessorFn: (r) => r.metrics.clicks, header: "Clicks", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number) },
    { id: "ctr", accessorFn: (r) => r.metrics.ctr ?? -1, header: "CTR", meta: { align: "right" }, cell: ({ row }) => pct(row.original.metrics.ctr) },
    { id: "conv", accessorFn: (r) => r.metrics.conversions, header: "Conv.", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number, false, 1) },
    { id: "cpa", accessorFn: (r) => r.metrics.cpa ?? Infinity, header: "CPA", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.cpa, row.original.currency) },
    { id: "roas", accessorFn: (r) => r.metrics.roas ?? -1, header: "ROAS", meta: { align: "right" }, cell: ({ row }) => ratio(row.original.metrics.roas) },
  ];
  if (can)
    columns.push({
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => {
        const r = row.original;
        if (r.status === "ADDED" || r.status === "EXCLUDED") return null;
        const busy = action.isPending && action.variables?.r.searchTerm === r.searchTerm;
        return (
          <div className="flex justify-end gap-1">
            <Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} disabled={busy || !r.adGroupId} title="Add as an exact-match keyword (paused) in this ad group" onClick={() => action.mutate({ action: "add_keyword", r, matchType: "EXACT" })}>
              Keyword
            </Button>
            <Button size="xs" variant="ghost" icon={<Ban className="size-3.5" />} disabled={busy} title="Add as an exact-match negative on the campaign" onClick={() => action.mutate({ action: "add_negative", r, matchType: "EXACT", level: "campaign" })}>
              Negative
            </Button>
          </div>
        );
      },
    });
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Filter search terms" className="h-8 w-64 pl-8" />
        </div>
        <Segmented
          value={view}
          onChange={setView}
          options={[
            { id: "all", label: "All" },
            { id: "wasted", label: "Spend, no conversions" },
            { id: "converting", label: "Converting" },
          ]}
        />
        <label className="inline-flex items-center gap-2 text-sm text-muted">
          Min. clicks
          <Input type="number" min={0} value={minClicks} onChange={(e) => setMinClicks(e.target.value || "0")} className="h-8 w-20" />
        </label>
      </div>
      {q.data && "note" in q.data && q.data.note && <p className="text-xs text-muted">{q.data.note}</p>}
      <Card className="overflow-hidden p-0">
        <DataTable data={q.data ? rows : undefined} loading={q.isLoading} columns={columns} getRowId={(r) => `${r.adAccountId}|${r.adGroupExternalId}|${r.searchTerm}`} initialSort={[{ id: "spend", desc: true }]} maxHeight="70vh" empty={<EmptyState title="No search terms" description="Search terms come from Google Search and Shopping campaigns of managed accounts." />} />
      </Card>
    </div>
  );
}

// ------------------------------------------------------------------ keywords & QS
type KwRow = KeywordPerformance["rows"][number];

function KeywordsTab() {
  const { query } = useFilters();
  const q = useQuery({ queryKey: ["keywords-perf", query], queryFn: () => api.get<KeywordPerformance>("/analytics/keywords", query), placeholderData: (p) => p });
  const rows = (q.data?.rows ?? []).filter((k) => !k.negative);
  const dist = Array.from({ length: 10 }, (_, i) => ({ score: i + 1, count: rows.filter((k) => k.qualityScore === i + 1).length, spend: rows.filter((k) => k.qualityScore === i + 1).reduce((s, k) => s + k.metrics.spend, 0) }));
  const withQs = rows.filter((k) => k.qualityScore !== null);
  const weighted = withQs.reduce((s, k) => s + (k.qualityScore ?? 0) * k.metrics.impressions, 0) / Math.max(1, withQs.reduce((s, k) => s + k.metrics.impressions, 0));
  const low = withQs.filter((k) => (k.qualityScore ?? 10) <= 4);
  const columns: ColumnDef<KwRow, unknown>[] = [
    {
      id: "text",
      accessorFn: (k) => k.text,
      header: "Keyword",
      meta: { sticky: true, className: "min-w-56" },
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.matchType === "EXACT" ? `[${row.original.text}]` : row.original.matchType === "PHRASE" ? `"${row.original.text}"` : row.original.text}</p>
          <Link href={`/campaigns/${row.original.campaignId}`} className="block truncate text-xs text-muted hover:underline">
            {row.original.campaignName} · {row.original.adGroupName}
          </Link>
        </div>
      ),
    },
    {
      id: "qs",
      accessorFn: (k) => k.qualityScore ?? -1,
      header: "QS",
      meta: { align: "right" },
      cell: ({ row }) => {
        const v = row.original.qualityScore;
        return <span className={cn("font-semibold", v === null ? "text-faint" : v >= 7 ? "text-good" : v <= 4 ? "text-bad" : "text-warn")}>{v ?? "—"}</span>;
      },
    },
    { id: "ectr", accessorFn: (k) => k.searchPredictedCtr ?? "", header: "Exp. CTR", cell: ({ getValue }) => <QsPart v={String(getValue())} /> },
    { id: "rel", accessorFn: (k) => k.creativeQuality ?? "", header: "Ad relevance", cell: ({ getValue }) => <QsPart v={String(getValue())} /> },
    { id: "lp", accessorFn: (k) => k.postClickQuality ?? "", header: "Landing page", cell: ({ getValue }) => <QsPart v={String(getValue())} /> },
    { id: "spend", accessorFn: (k) => k.metrics.spend, header: "Spend", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.spend, row.original.currency) },
    { id: "clicks", accessorFn: (k) => k.metrics.clicks, header: "Clicks", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number) },
    { id: "cpc", accessorFn: (k) => k.metrics.cpc ?? -1, header: "Avg. CPC", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.cpc, row.original.currency) },
    { id: "conv", accessorFn: (k) => k.metrics.conversions, header: "Conv.", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number, false, 1) },
    { id: "cpa", accessorFn: (k) => k.metrics.cpa ?? Infinity, header: "CPA", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics.cpa, row.original.currency) },
  ];
  const maxCount = Math.max(1, ...dist.map((x) => x.count));
  return (
    <div className="space-y-4">
      <div className="grid gap-4 lg:grid-cols-3">
        <Card className="p-4">
          <p className="text-xs font-medium text-muted">Impression-weighted Quality Score</p>
          <p className="tabular mt-1.5 text-2xl font-semibold">{withQs.length ? weighted.toFixed(1) : "—"}</p>
          <p className="mt-1 text-xs text-muted">{withQs.length} of {rows.length} keywords have a score</p>
        </Card>
        <Card className="p-4">
          <p className="text-xs font-medium text-muted">Low Quality Score (1–4)</p>
          <p className="tabular mt-1.5 text-2xl font-semibold">{low.length}</p>
          <p className="mt-1 text-xs text-muted">Usually improved by tighter ad groups, more relevant ads and faster landing pages.</p>
        </Card>
        <Card className="p-4">
          <p className="mb-2 text-xs font-medium text-muted">Distribution (keywords per score)</p>
          <div className="flex h-16 items-end gap-1" role="img" aria-label="Quality Score distribution">
            {dist.map((x) => (
              <div key={x.score} className="flex flex-1 flex-col items-center gap-1" title={`QS ${x.score}: ${x.count} keywords`}>
                <div className={cn("w-full rounded-t", x.score >= 7 ? "bg-good" : x.score <= 4 ? "bg-bad" : "bg-warn")} style={{ height: `${(x.count / maxCount) * 48}px`, minHeight: x.count ? 2 : 0 }} />
                <span className="text-[10px] text-faint">{x.score}</span>
              </div>
            ))}
          </div>
        </Card>
      </div>
      <Card className="overflow-hidden p-0">
        <DataTable data={q.data ? rows : undefined} loading={q.isLoading} columns={columns} getRowId={(r) => r.id} initialSort={[{ id: "spend", desc: true }]} maxHeight="70vh" empty={<EmptyState title="No keywords" />} />
      </Card>
    </div>
  );
}

function QsPart({ v }: { v: string }) {
  if (!v) return <span className="text-xs text-faint">—</span>;
  const tone = v === "ABOVE_AVERAGE" ? "success" : v === "BELOW_AVERAGE" ? "danger" : "neutral";
  return <Badge tone={tone}>{titleCase(v)}</Badge>;
}

// ------------------------------------------------------------------ impression share
type IsRow = ImpressionShare["rows"][number];

function ImpressionShareTab() {
  const { query } = useFilters();
  const q = useQuery({ queryKey: ["impression-share", query], queryFn: () => api.get<ImpressionShare>("/analytics/impression-share", query), placeholderData: (p) => p });
  const bar = (v: number | null, tone: string) => (
    <div className="flex items-center justify-end gap-2">
      <span className="tabular w-12 text-right">{pct(v, 1)}</span>
      <span className="h-1.5 w-20 overflow-hidden rounded-full bg-gray-100">
        <span className={cn("block h-full rounded-full", tone)} style={{ width: `${Math.min(100, (v ?? 0) * 100)}%` }} />
      </span>
    </div>
  );
  const columns: ColumnDef<IsRow, unknown>[] = [
    {
      id: "name",
      accessorFn: (r) => r.name,
      header: "Campaign",
      meta: { sticky: true },
      cell: ({ row }) => (row.original.campaignId ? <Link href={`/campaigns/${row.original.campaignId}`} className="font-medium hover:underline">{row.original.name}</Link> : <span className="font-medium">{row.original.name}</span>),
    },
    { id: "impr", accessorFn: (r) => r.impressions, header: "Impr.", meta: { align: "right" }, cell: ({ getValue }) => num(getValue() as number, true) },
    { id: "is", accessorFn: (r) => r.searchImpressionShare ?? -1, header: "Search IS", meta: { align: "right" }, cell: ({ row }) => bar(row.original.searchImpressionShare, "bg-brand-500") },
    { id: "budget", accessorFn: (r) => r.budgetLost ?? -1, header: "Lost (budget)", meta: { align: "right" }, cell: ({ row }) => bar(row.original.budgetLost, "bg-warn") },
    { id: "rank", accessorFn: (r) => r.rankLost ?? -1, header: "Lost (rank)", meta: { align: "right" }, cell: ({ row }) => bar(row.original.rankLost, "bg-bad") },
    { id: "top", accessorFn: (r) => r.topImpressionShare ?? -1, header: "Top IS", meta: { align: "right" }, cell: ({ row }) => pct(row.original.topImpressionShare, 1) },
    { id: "abs", accessorFn: (r) => r.absoluteTopImpressionShare ?? -1, header: "Abs. top IS", meta: { align: "right" }, cell: ({ row }) => pct(row.original.absoluteTopImpressionShare, 1) },
  ];
  return (
    <div className="space-y-3">
      {q.data && "note" in q.data && q.data.note && <p className="text-xs text-muted">{q.data.note}</p>}
      <Card className="overflow-hidden p-0">
        <DataTable data={q.data?.rows} loading={q.isLoading} columns={columns} getRowId={(r) => r.name + (r.campaignId ?? "")} initialSort={[{ id: "impr", desc: true }]} empty={<EmptyState title="No impression share data" description="Impression share is reported for Google Search campaigns." />} />
      </Card>
      <p className="text-xs text-muted">Lost (budget): searches missed because the budget ran out. Lost (rank): missed because of Ad Rank (bid and quality). Raising budgets only helps the first.</p>
    </div>
  );
}

// ------------------------------------------------------------------ recommendations
function RecommendationsTab() {
  const { query } = useFilters();
  const q = useQuery({ queryKey: ["recommendations", query], queryFn: () => api.get<Recommendations>("/recommendations", query) });
  return (
    <div className="space-y-3">
      <p className="text-sm text-muted">Deterministic checks on synced data: each item shows its evidence and date range. Nothing is applied automatically — actions go through the same safety checks and audit log as manual changes.</p>
      {q.isLoading ? <Skeleton className="h-40 w-full" /> : <RecommendationList items={q.data?.items} />}
    </div>
  );
}

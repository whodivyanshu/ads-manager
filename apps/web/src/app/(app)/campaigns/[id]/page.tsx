"use client";

import { useMutation, useQuery } from "@tanstack/react-query";
import { ArrowLeft, Copy, Pencil } from "lucide-react";
import Link from "next/link";
import { useParams, useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { ConfiguredStatus, DeliveryStatus, PlatformBadge } from "@/components/badges";
import { GoogleAdGroups, GoogleAds, GoogleAssetGroups, GoogleCriteria, GoogleKeywords, GoogleNegatives } from "@/components/campaign/google-panels";
import { MetaAds, MetaAdSets } from "@/components/campaign/meta-panels";
import { BudgetDialog, StatusToggle, useRefreshEntities } from "@/components/changes";
import { TrendLine } from "@/components/charts";
import { issueReasons } from "@/components/entity-columns";
import { FilterBar } from "@/components/filter-bar";
import { StatTile } from "@/components/metrics";
import { Alert, Badge, Button, Card, CardHeader, EmptyState, KeyValue, PageHeader, Segmented, Skeleton, Tabs } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import { dateLabel, money, num, pct, ratio, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { CampaignDetail, EntityRow } from "@/lib/types";

type TrendMetric = "spend" | "conversions" | "roas" | "cpa" | "ctr";

export default function CampaignDetailPage() {
  const { id } = useParams<{ id: string }>();
  const router = useRouter();
  const { query } = useFilters();
  const toast = useToast();
  const refresh = useRefreshEntities();
  const can = useCan("admin");
  const [tab, setTab] = useState<string>("");
  const [metric, setMetric] = useState<TrendMetric>("spend");
  const [budgetOpen, setBudgetOpen] = useState(false);
  const q = useQuery({
    queryKey: ["campaign", id, query.preset, query.from, query.to, query.reportingCurrency],
    queryFn: () => api.get<CampaignDetail>(`/campaigns/${id}`, { preset: query.preset, from: query.from, to: query.to }),
  });
  const d = q.data;
  const row = d?.row as EntityRow | null | undefined;
  const ch = d?.children as Record<string, unknown[]> | undefined;
  const isMeta = d?.ref.platform === "meta";

  const duplicate = useMutation({
    mutationFn: () => (isMeta ? api.post<{ id?: string }>(`/meta/campaigns/${id}/duplicate`, { deepCopy: true, renameSuffix: " – Copy" }) : api.post<{ id?: string }>(`/google/campaigns/${id}/duplicate`, {})),
    onSuccess: (r) => {
      toast.success("Campaign duplicated", "The copy is paused. Review it before enabling.");
      refresh();
      const newId = (r as { id?: string; campaignId?: string })?.campaignId ?? (r as { id?: string })?.id;
      if (newId) router.push(`/campaigns/${newId}`);
    },
    onError: (e) => toast.error("Could not duplicate campaign", errorMessage(e)),
  });

  const tabs = useMemo(() => {
    if (!ch) return [];
    if (isMeta)
      return [
        { id: "adsets", label: "Ad sets", count: ch.adSets?.length ?? 0 },
        { id: "ads", label: "Ads", count: ch.ads?.length ?? 0 },
      ];
    const pmax = row?.objective === "PERFORMANCE_MAX";
    const t = [] as { id: string; label: string; count?: number }[];
    if (pmax) t.push({ id: "assetgroups", label: "Asset groups", count: ch.assetGroups?.length ?? 0 });
    else t.push({ id: "adgroups", label: "Ad groups", count: ch.adGroups?.length ?? 0 }, { id: "ads", label: "Ads", count: ch.ads?.length ?? 0 });
    if (!pmax && (row?.objective === "SEARCH" || (ch.keywords?.length ?? 0) > 0)) t.push({ id: "keywords", label: "Keywords", count: ch.keywords?.length ?? 0 });
    t.push({ id: "negatives", label: "Negative keywords", count: ch.negatives?.length ?? 0 }, { id: "targeting", label: "Targeting", count: undefined });
    return t;
  }, [ch, isMeta, row?.objective]);
  const activeTab = tab || tabs[0]?.id || "";

  if (q.isError)
    return (
      <EmptyState
        title="Campaign not found"
        description={errorMessage(q.error)}
        action={
          <Link href="/campaigns">
            <Button>Back to campaigns</Button>
          </Link>
        }
      />
    );

  const cur = row?.currency ?? d?.ref.currency ?? "INR";
  const totals = d?.series.reduce((a, s) => ({ spend: a.spend + s.spend, conv: a.conv + s.conversions, value: a.value + s.conversionValue, clicks: a.clicks + s.clicks, impr: a.impr + s.impressions }), { spend: 0, conv: 0, value: 0, clicks: 0, impr: 0 });
  const fmt: Record<TrendMetric, (v: number) => string> = {
    spend: (v) => money(v, cur, true),
    conversions: (v) => num(v, true),
    roas: (v) => ratio(v),
    cpa: (v) => money(v, cur, true),
    ctr: (v) => pct(v),
  };
  const adGroups = (ch?.adGroups ?? []) as EntityRow[];

  return (
    <div className="space-y-5">
      <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Campaigns
      </Link>
      <PageHeader
        title={
          d ? (
            <span className="flex flex-wrap items-center gap-2">
              {d.ref.name}
              {row && <StatusToggle level="campaign" id={id} status={row.configuredStatus} name={row.name} />}
            </span>
          ) : (
            <Skeleton className="h-7 w-80" />
          )
        }
        description={
          row ? (
            <span className="flex flex-wrap items-center gap-2">
              <PlatformBadge platform={row.platform} />
              <ConfiguredStatus status={row.configuredStatus} />
              <DeliveryStatus platform={row.platform} status={row.deliveryStatus} />
              <span>{row.accountName}</span>
              {row.objectiveLabel && <span>· {row.objectiveLabel}</span>}
              {row.brandName && <Badge>{row.brandName}</Badge>}
            </span>
          ) : null
        }
        actions={
          can && row ? (
            <>
              {row.budget?.editable && (
                <Button icon={<Pencil className="size-4" />} onClick={() => setBudgetOpen(true)}>
                  Budget
                </Button>
              )}
              <Button icon={<Copy className="size-4" />} loading={duplicate.isPending} onClick={() => confirm("Duplicate this campaign? The copy is created paused.") && duplicate.mutate()}>
                Duplicate
              </Button>
            </>
          ) : null
        }
      >
        <FilterBar showAccounts={false} showPlatforms={false} />
      </PageHeader>

      {row && issueReasons(row.deliveryReasons).length > 0 && <Alert tone="warning" title="Delivery issues reported by the platform">{issueReasons(row.deliveryReasons).join(" · ")}</Alert>}

      <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
        <StatTile label="Spend" metric="spend" value={totals ? money(totals.spend, cur) : <Skeleton className="h-7 w-24" />} />
        <StatTile label="Conversions" metric="conversions" value={totals ? num(totals.conv, false, 1) : "…"} />
        <StatTile label="CPA" metric="cpa" value={totals ? money(totals.conv ? totals.spend / totals.conv : null, cur) : "…"} />
        <StatTile label="Conv. value" metric="conversionValue" value={totals ? money(totals.value, cur) : "…"} />
        <StatTile label="ROAS" metric="roas" value={totals ? ratio(totals.spend ? totals.value / totals.spend : null) : "…"} />
        <StatTile label="CTR" metric="ctr" value={totals ? pct(totals.impr ? totals.clicks / totals.impr : null) : "…"} />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Daily trend"
            subtitle={d ? `${dateLabel(d.range.from)} – ${dateLabel(d.range.to)} · ${cur}` : undefined}
            actions={
              <Segmented
                size="xs"
                value={metric}
                onChange={setMetric}
                options={[
                  { id: "spend", label: "Spend" },
                  { id: "conversions", label: "Conv." },
                  { id: "cpa", label: "CPA" },
                  { id: "roas", label: "ROAS" },
                  { id: "ctr", label: "CTR" },
                ]}
              />
            }
          />
          <div className="px-2 pb-3 pt-3">{d ? <TrendLine data={d.series as unknown as Record<string, unknown>[]} dataKey={metric} label={titleCase(metric)} format={fmt[metric]} height={220} /> : <Skeleton className="h-56 w-full" />}</div>
        </Card>
        <Card>
          <CardHeader title="Settings" />
          {row ? (
            <KeyValue
              className="p-4"
              items={[
                { label: "Budget", value: row.budget ? (row.budget.amount !== null ? `${money(row.budget.amount, row.budget.currency)} ${row.budget.type === "lifetime" ? "lifetime" : "per day"}` : (row.budget.note ?? "—")) : "—" },
                { label: "Bid strategy", value: titleCase(row.bidStrategy) || "—" },
                { label: "Objective", value: row.objectiveLabel ?? "—" },
                { label: "Account", value: `${row.accountName} (${row.accountExternalId})` },
                { label: "Campaign ID", value: <span className="font-mono text-xs">{row.externalId}</span> },
                { label: "Currency", value: row.currency },
                { label: "Last synced", value: relative(row.lastSyncedAt) },
              ]}
            />
          ) : (
            <div className="p-4">
              <Skeleton className="h-40 w-full" />
            </div>
          )}
        </Card>
      </div>

      {tabs.length > 0 && <Tabs tabs={tabs} value={activeTab} onChange={setTab} />}
      {ch && (
        <div>
          {isMeta && activeTab === "adsets" && <MetaAdSets rows={(ch.adSets ?? []) as EntityRow[]} />}
          {isMeta && activeTab === "ads" && <MetaAds rows={(ch.ads ?? []) as EntityRow[]} />}
          {!isMeta && activeTab === "adgroups" && <GoogleAdGroups campaignId={id} rows={adGroups} totalsCurrency={cur} />}
          {!isMeta && activeTab === "ads" && <GoogleAds rows={(ch.ads ?? []) as EntityRow[]} adGroups={adGroups} />}
          {!isMeta && activeTab === "keywords" && <GoogleKeywords rows={(ch.keywords ?? []) as never} adGroups={adGroups} />}
          {!isMeta && activeTab === "negatives" && <GoogleNegatives campaignId={id} rows={(ch.negatives ?? []) as never} adGroups={adGroups} />}
          {!isMeta && activeTab === "assetgroups" && <GoogleAssetGroups rows={(ch.assetGroups ?? []) as never} />}
          {!isMeta && activeTab === "targeting" && <GoogleCriteria rows={(ch.criteria ?? []) as never} />}
        </div>
      )}

      {budgetOpen && row?.budget && (
        <BudgetDialog
          open
          onClose={() => setBudgetOpen(false)}
          level="campaign"
          id={id}
          name={row.name}
          currency={row.budget.currency}
          current={row.budget.amount}
          budgetType={row.budget.type === "lifetime" ? "lifetime" : "daily"}
          note={d?.ref.budgetShared ? "This is a shared budget: the change applies to every campaign that uses it." : undefined}
        />
      )}
    </div>
  );
}

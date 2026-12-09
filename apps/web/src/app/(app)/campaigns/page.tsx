"use client";

import { useQuery } from "@tanstack/react-query";
import type { RowSelectionState } from "@tanstack/react-table";
import { Download, Megaphone, Plus, Search } from "lucide-react";
import Link from "next/link";
import { useMemo, useState } from "react";
import { BudgetDialog, BulkActions } from "@/components/changes";
import { DataTable } from "@/components/data-table";
import { bidColumn, budgetColumn, metricColumns, nameColumn, statusColumns } from "@/components/entity-columns";
import { FilterBar } from "@/components/filter-bar";
import { CurrencyNote } from "@/components/metrics";
import { Button, Card, EmptyState, Input, PageHeader, Segmented, Switch } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { reportFilters, useFilters } from "@/lib/filters";
import { dateLabel } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { CampaignList, EntityRow } from "@/lib/types";

type StatusFilter = "all" | "active" | "paused" | "not_delivering" | "with_issues";

export default function CampaignsPage() {
  const { query, filters } = useFilters();
  const toast = useToast();
  const canEdit = useCan("admin");
  const [search, setSearch] = useState("");
  const [status, setStatus] = useState<StatusFilter>("all");
  const [includeRemoved, setIncludeRemoved] = useState(false);
  const [selection, setSelection] = useState<RowSelectionState>({});
  const [editing, setEditing] = useState<EntityRow | null>(null);

  const q = useQuery({
    queryKey: ["campaigns", query, status, includeRemoved],
    queryFn: () => api.get<CampaignList>("/campaigns", { ...query, status, includeRemoved: includeRemoved ? 1 : undefined }),
    placeholderData: (prev) => prev,
  });
  const d = q.data;
  const rows = useMemo(() => {
    const term = search.trim().toLowerCase();
    if (!d) return undefined;
    return term ? d.rows.filter((r) => r.name.toLowerCase().includes(term) || r.externalId.includes(term) || r.accountName.toLowerCase().includes(term)) : d.rows;
  }, [d, search]);

  const columns = useMemo(
    () => [
      nameColumn({ href: (r) => `/campaigns/${r.id}`, footerLabel: d ? `Total · ${rows?.length ?? 0} campaigns (${d.scope.reportingCurrency})` : undefined }),
      ...statusColumns("campaign"),
      budgetColumn(canEdit ? setEditing : undefined),
      bidColumn(),
      ...metricColumns(d?.totals, d?.scope.reportingCurrency, { impressionShare: filters.platforms.length === 1 && filters.platforms[0] === "google" }),
    ],
    [d, rows?.length, canEdit, filters.platforms],
  );
  const selectedIds = Object.keys(selection).filter((k) => selection[k]);
  const multiCurrency = d ? d.currency.nativeCurrencies.length > 1 : false;

  const exportCsv = async () => {
    try {
      await api.download("/reports/export", { ...reportFilters(query), dimensions: ["campaign", "account"], metrics: ["spend", "impressions", "clicks", "ctr", "cpc", "conversions", "cpa", "conversionValue", "roas"] }, `campaigns-${d?.scope.range.from}-${d?.scope.range.to}.csv`);
    } catch (e) {
      toast.error("Export failed", errorMessage(e));
    }
  };

  return (
    <div className="space-y-4">
      <PageHeader
        title="Campaigns"
        description={d ? `${dateLabel(d.scope.range.from)} – ${dateLabel(d.scope.range.to)} · Meta and Google campaigns in one list. Status and budget changes are applied on the platform and verified.` : "Meta and Google campaigns in one list"}
        actions={
          <>
            <Button icon={<Download className="size-4" />} onClick={exportCsv} disabled={!d}>
              Export CSV
            </Button>
            {canEdit && (
              <Link href="/campaigns/new">
                <Button variant="primary" icon={<Plus className="size-4" />}>
                  New campaign
                </Button>
              </Link>
            )}
          </>
        }
      >
        <FilterBar />
      </PageHeader>

      <div className="flex flex-wrap items-center gap-2">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-1/2 size-4 -translate-y-1/2 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name, ID or account" className="h-8 w-72 pl-8" aria-label="Search campaigns" />
        </div>
        <Segmented
          value={status}
          onChange={setStatus}
          options={[
            { id: "all", label: "All" },
            { id: "active", label: "Active" },
            { id: "paused", label: "Paused" },
            { id: "not_delivering", label: "Not delivering" },
            { id: "with_issues", label: "With issues" },
          ]}
        />
        <label className="ml-1 inline-flex items-center gap-2 text-sm text-muted">
          <Switch size="sm" checked={includeRemoved} onChange={setIncludeRemoved} label="Include removed" /> Include removed
        </label>
        <div className="flex-1" />
        {d && <CurrencyNote disclosure={d.currency} />}
      </div>

      {canEdit && <BulkActions level="campaign" ids={selectedIds} allowBudget onDone={() => setSelection({})} />}

      <Card className="overflow-hidden p-0">
        <DataTable
          data={rows}
          loading={q.isLoading}
          columns={columns}
          getRowId={(r) => r.id}
          selection={selection}
          onSelectionChange={canEdit ? setSelection : undefined}
          initialSort={[{ id: "spend", desc: true }]}
          footer
          maxHeight="calc(100vh - 290px)"
          rowClassName={(r) => (r.configuredStatus === "removed" ? "opacity-60" : undefined)}
          empty={
            <EmptyState
              icon={<Megaphone className="size-5" />}
              title={search || status !== "all" ? "No campaigns match these filters" : "No campaigns yet"}
              description={search || status !== "all" ? "Try another status or clear the search." : "Connect an ad account and mark it as managed on the Connections page, or create a campaign."}
            />
          }
        />
      </Card>
      {multiCurrency && <p className="text-xs text-muted">Row amounts are in each ad account&apos;s own currency. The total row is converted to {d?.scope.reportingCurrency} using daily rates.</p>}

      {editing && editing.budget && (editing.level === "campaign" || editing.level === "ad_set") && (
        <BudgetDialog
          open
          onClose={() => setEditing(null)}
          level={editing.level}
          id={editing.id}
          name={editing.name}
          currency={editing.budget.currency}
          current={editing.budget.amount}
          budgetType={editing.budget.type === "lifetime" ? "lifetime" : "daily"}
          note={editing.budget.note ?? undefined}
        />
      )}
    </div>
  );
}

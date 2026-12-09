"use client";

import { useMutation } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { Copy, ExternalLink, ImageOff } from "lucide-react";
import { useState } from "react";
import { BudgetDialog, StatusToggle, useRefreshEntities } from "@/components/changes";
import { DataTable } from "@/components/data-table";
import { budgetColumn, metricColumns, nameColumn, statusColumns } from "@/components/entity-columns";
import { ConfiguredStatus, DeliveryStatus } from "@/components/badges";
import { Alert, Badge, Button, Card, EmptyState } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { money, num, pct, ratio, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { EntityRow } from "@/lib/types";

type AdSetExtra = { optimizationGoal?: string | null; learningStage?: { status?: string } | string | null; targeting?: Record<string, unknown> | null; bidAmount?: number | null };

function learning(x: AdSetExtra) {
  const s = typeof x.learningStage === "string" ? x.learningStage : x.learningStage?.status;
  if (!s) return null;
  return <Badge tone={s === "LEARNING" ? "info" : s === "FAIL" ? "warning" : "neutral"}>{s === "FAIL" ? "Learning limited" : titleCase(s)}</Badge>;
}

function targetingSummary(t: Record<string, unknown> | null | undefined) {
  if (!t) return null;
  const geo = (t.geo_locations as { countries?: string[] } | undefined)?.countries ?? [];
  const age = t.age_min || t.age_max ? `${t.age_min ?? 18}–${t.age_max ?? "65+"}` : null;
  const genders = Array.isArray(t.genders) && t.genders.length === 1 ? (t.genders[0] === 1 ? "Men" : "Women") : null;
  return [geo.join(", "), age, genders].filter(Boolean).join(" · ");
}

export function MetaAdSets({ rows }: { rows: EntityRow[] }) {
  const can = useCan("admin");
  const [editing, setEditing] = useState<EntityRow | null>(null);
  const columns: ColumnDef<EntityRow, unknown>[] = [
    nameColumn({ showAccount: false }),
    ...statusColumns("ad_set"),
    {
      id: "learning",
      header: "Learning",
      enableSorting: false,
      cell: ({ row }) => learning(row.original.extra as AdSetExtra) ?? <span className="text-xs text-faint">—</span>,
    },
    {
      id: "audience",
      header: "Audience",
      enableSorting: false,
      cell: ({ row }) => {
        const x = row.original.extra as AdSetExtra;
        return (
          <div className="max-w-56 text-xs text-muted">
            <p className="truncate">{targetingSummary(x.targeting) || "—"}</p>
            <p className="truncate text-faint">{titleCase(x.optimizationGoal)}</p>
          </div>
        );
      },
    },
    budgetColumn(can ? setEditing : undefined),
    ...metricColumns(null, undefined, { reach: true }),
  ];
  return (
    <Card className="overflow-hidden p-0">
      <DataTable data={rows} columns={columns} getRowId={(r) => r.id} initialSort={[{ id: "spend", desc: true }]} empty={<EmptyState title="No ad sets" />} />
      {editing?.budget && (
        <BudgetDialog
          open
          onClose={() => setEditing(null)}
          level="ad_set"
          id={editing.id}
          name={editing.name}
          currency={editing.budget.currency}
          current={editing.budget.amount}
          budgetType={editing.budget.type === "lifetime" ? "lifetime" : "daily"}
        />
      )}
    </Card>
  );
}

type AdExtra = { format?: string | null; title?: string | null; body?: string | null; callToActionType?: string | null; linkUrl?: string | null; imageUrl?: string | null };

export function MetaAds({ rows }: { rows: EntityRow[] }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const dup = useMutation({
    mutationFn: (id: string) => api.post(`/meta/ads/${id}/duplicate`, { renameSuffix: " – Copy" }),
    onSuccess: () => {
      toast.success("Ad duplicated (paused)");
      refresh();
    },
    onError: (e) => toast.error("Could not duplicate", errorMessage(e)),
  });
  if (!rows.length) return <EmptyState title="No ads in this campaign" />;
  return (
    <div className="grid gap-3 md:grid-cols-2 xl:grid-cols-3">
      {rows.map((r) => {
        const x = r.extra as AdExtra;
        return (
          <Card key={r.id} className="flex flex-col overflow-hidden p-0">
            <div className="relative aspect-[1.91/1] bg-gray-100">
              {x.imageUrl ? (
                // eslint-disable-next-line @next/next/no-img-element
                <img src={x.imageUrl} alt="" className="size-full object-cover" />
              ) : (
                <div className="flex size-full items-center justify-center text-faint">
                  <ImageOff className="size-6" />
                </div>
              )}
              {x.format && <Badge className="absolute left-2 top-2 bg-white/90">{titleCase(x.format)}</Badge>}
            </div>
            <div className="flex flex-1 flex-col gap-2 p-4">
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="truncate font-medium" title={r.name}>
                    {r.name}
                  </p>
                  <p className="truncate text-xs text-muted">{r.parentName}</p>
                </div>
                <StatusToggle level="ad" id={r.id} status={r.configuredStatus} name={r.name} />
              </div>
              <div className="flex flex-wrap gap-1.5">
                <ConfiguredStatus status={r.configuredStatus} />
                <DeliveryStatus platform="meta" status={r.deliveryStatus} />
              </div>
              {(x.title || x.body) && (
                <div className="text-sm">
                  {x.body && <p className="line-clamp-2 text-ink-2">{x.body}</p>}
                  {x.title && <p className="mt-1 font-medium">{x.title}</p>}
                </div>
              )}
              {r.deliveryReasons && r.deliveryReasons.length > 0 && (
                <Alert tone="danger" title="Review feedback">
                  {r.deliveryReasons.join(" · ")}
                </Alert>
              )}
              <div className="mt-auto grid grid-cols-4 gap-2 border-t border-line pt-3 text-xs">
                <div>
                  <p className="text-faint">Spend</p>
                  <p className="tabular font-medium">{money(r.metrics.spend, r.currency)}</p>
                </div>
                <div>
                  <p className="text-faint">CTR</p>
                  <p className="tabular font-medium">{pct(r.metrics.ctr)}</p>
                </div>
                <div>
                  <p className="text-faint">Conv.</p>
                  <p className="tabular font-medium">{num(r.metrics.conversions, false, 1)}</p>
                </div>
                <div>
                  <p className="text-faint">ROAS</p>
                  <p className="tabular font-medium">{ratio(r.metrics.roas)}</p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                {x.linkUrl && (
                  <a href={x.linkUrl} target="_blank" rel="noreferrer noopener" className="inline-flex min-w-0 items-center gap-1 truncate text-xs text-brand-700 hover:underline">
                    <span className="truncate">{x.linkUrl}</span> <ExternalLink className="size-3 shrink-0" />
                  </a>
                )}
                <div className="flex-1" />
                {can && (
                  <Button size="xs" variant="ghost" icon={<Copy className="size-3.5" />} loading={dup.isPending && dup.variables === r.id} onClick={() => dup.mutate(r.id)}>
                    Duplicate
                  </Button>
                )}
              </div>
            </div>
          </Card>
        );
      })}
    </div>
  );
}

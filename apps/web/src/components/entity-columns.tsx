"use client";

import type { Platform } from "@adcontrol/shared";
import type { ColumnDef } from "@tanstack/react-table";
import { AlertTriangle, Pencil } from "lucide-react";
import Link from "next/link";
import { PlatformIcon, ConfiguredStatus, DeliveryStatus } from "@/components/badges";
import { StatusToggle, type ChangeLevel } from "@/components/changes";
import { Button } from "@/components/ui/core";
import { money, num, pct, ratio, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { EntityRow } from "@/lib/types";

/** Platform reasons worth flagging: "paused"-type reasons just restate the configured status. */
export function issueReasons(reasons: string[] | null | undefined) {
  return (reasons ?? []).filter((r) => !/(^|_)PAUSED$|^PAUSED|REMOVED$|^ENDED$/i.test(r)).map((r) => (/^[A-Z0-9_]+$/.test(r) ? titleCase(r) : r));
}

type Totals = { spend: number; impressions: number; clicks: number; conversions: number; conversionValue: number; ctr: number | null; cpc: number | null; cpa: number | null; roas: number | null };

export function nameColumn(opts: { href?: (r: EntityRow) => string | null; showAccount?: boolean; showParent?: boolean; footerLabel?: string } = {}): ColumnDef<EntityRow, unknown> {
  return {
    id: "name",
    accessorFn: (r) => r.name,
    header: "Name",
    sortDescFirst: false,
    meta: { sticky: true, className: "min-w-64 max-w-96", footer: opts.footerLabel },
    cell: ({ row }) => {
      const r = row.original;
      const href = opts.href?.(r);
      return (
        <div className="flex min-w-0 items-start gap-2">
          <PlatformIcon platform={r.platform} className="mt-0.5 size-4 shrink-0" />
          <div className="min-w-0">
            {href ? (
              <Link href={href} className="block truncate font-medium text-ink hover:text-brand-700 hover:underline" title={r.name}>
                {r.name}
              </Link>
            ) : (
              <span className="block truncate font-medium text-ink" title={r.name}>
                {r.name}
              </span>
            )}
            <p className="truncate text-xs text-muted">
              {[opts.showParent ? r.parentName : null, opts.showAccount !== false ? r.accountName : null, r.objectiveLabel, r.brandName].filter(Boolean).join(" · ")}
            </p>
          </div>
        </div>
      );
    },
  };
}

export function statusColumns(level: ChangeLevel): ColumnDef<EntityRow, unknown>[] {
  return [
    {
      id: "toggle",
      header: "On",
      enableSorting: false,
      meta: { className: "w-12" },
      cell: ({ row }) => <StatusToggle level={level} id={row.original.id} status={row.original.configuredStatus} name={row.original.name} />,
    },
    {
      id: "status",
      accessorFn: (r) => r.configuredStatus,
      header: "Status",
      cell: ({ row }) => <ConfiguredStatus status={row.original.configuredStatus} />,
    },
    {
      id: "delivery",
      accessorFn: (r) => r.deliveryStatus ?? "",
      header: "Delivery",
      cell: ({ row }) => {
        const r = row.original;
        return (
          <div className="flex items-center gap-1">
            <DeliveryStatus platform={r.platform as Platform} status={r.deliveryStatus} title={issueReasons(r.deliveryReasons).join("\n") || undefined} />
            {issueReasons(r.deliveryReasons).length > 0 && (
              <span title={issueReasons(r.deliveryReasons).join("\n")}>
                <AlertTriangle className="size-3.5 text-warn" />
              </span>
            )}
          </div>
        );
      },
    },
  ];
}

function BudgetCell({ r, onEdit }: { r: EntityRow; onEdit?: (r: EntityRow) => void }) {
  const can = useCan("admin");
  const b = r.budget;
  if (!b) return <span className="text-xs text-faint">—</span>;
  if (b.amount === null)
    return (
      <span className="text-xs text-muted" title={b.note ?? undefined}>
        {b.childDailyTotal ? `${money(b.childDailyTotal, b.currency)}/day (ad sets)` : (b.note ?? "—")}
      </span>
    );
  return (
    <span className="inline-flex items-center gap-1">
      <span>
        {money(b.amount, b.currency)}
        <span className="ml-0.5 text-xs text-faint">{b.type === "lifetime" ? " total" : "/day"}</span>
      </span>
      {b.editable && can && onEdit && (
        <Button size="xs" variant="ghost" className="opacity-0 group-hover:opacity-100 focus-visible:opacity-100" onClick={() => onEdit(r)} aria-label={`Edit budget of ${r.name}`}>
          <Pencil className="size-3" />
        </Button>
      )}
    </span>
  );
}

export function budgetColumn(onEdit?: (r: EntityRow) => void): ColumnDef<EntityRow, unknown> {
  return {
    id: "budget",
    accessorFn: (r) => r.budget?.amount ?? r.budget?.childDailyTotal ?? -1,
    header: "Budget",
    meta: { align: "right" },
    cell: ({ row }) => <BudgetCell r={row.original} onEdit={onEdit} />,
  };
}

export function bidColumn(): ColumnDef<EntityRow, unknown> {
  return { id: "bid", accessorFn: (r) => r.bidStrategy ?? "", header: "Bid strategy", cell: ({ getValue }) => <span className="whitespace-nowrap text-xs text-muted">{titleCase(String(getValue() || "")) || "—"}</span> };
}

/** Metric columns. Row money is in the row's account currency; the footer is in the reporting currency. */
export function metricColumns(totals?: Totals | null, reportingCurrency?: string, opts: { reach?: boolean; impressionShare?: boolean } = {}): ColumnDef<EntityRow, unknown>[] {
  const t = totals;
  const rc = reportingCurrency;
  const cols: ColumnDef<EntityRow, unknown>[] = [
    { id: "spend", accessorFn: (r) => r.metrics.spend, header: "Spend", meta: { align: "right", footer: t ? money(t.spend, rc) : null }, cell: ({ row }) => money(row.original.metrics.spend, row.original.currency) },
    { id: "impressions", accessorFn: (r) => r.metrics.impressions, header: "Impr.", meta: { align: "right", footer: t ? num(t.impressions, true) : null }, cell: ({ row }) => num(row.original.metrics.impressions, true) },
  ];
  if (opts.reach) cols.push({ id: "reach", accessorFn: (r) => r.metrics.reach ?? -1, header: "Reach", meta: { align: "right" }, cell: ({ row }) => num(row.original.metrics.reach, true) });
  cols.push(
    { id: "clicks", accessorFn: (r) => r.metrics.clicks, header: "Clicks", meta: { align: "right", footer: t ? num(t.clicks, true) : null }, cell: ({ row }) => num(row.original.metrics.clicks, true) },
    { id: "ctr", accessorFn: (r) => r.metrics.ctr ?? -1, header: "CTR", meta: { align: "right", footer: t ? pct(t.ctr) : null }, cell: ({ row }) => pct(row.original.metrics.ctr) },
    { id: "cpc", accessorFn: (r) => r.metrics.cpc ?? Infinity, header: "CPC", meta: { align: "right", footer: t ? money(t.cpc, rc) : null }, cell: ({ row }) => money(row.original.metrics.cpc, row.original.currency) },
    { id: "conversions", accessorFn: (r) => r.metrics.conversions, header: "Conv.", meta: { align: "right", footer: t ? num(t.conversions, false, 1) : null }, cell: ({ row }) => num(row.original.metrics.conversions, false, 1) },
    { id: "cpa", accessorFn: (r) => r.metrics.cpa ?? Infinity, header: "CPA", meta: { align: "right", footer: t ? money(t.cpa, rc) : null }, cell: ({ row }) => money(row.original.metrics.cpa, row.original.currency) },
    { id: "value", accessorFn: (r) => r.metrics.conversionValue, header: "Conv. value", meta: { align: "right", footer: t ? money(t.conversionValue, rc) : null }, cell: ({ row }) => money(row.original.metrics.conversionValue, row.original.currency) },
    {
      id: "roas",
      accessorFn: (r) => r.metrics.roas ?? -1,
      header: "ROAS",
      meta: { align: "right", footer: t ? ratio(t.roas) : null },
      cell: ({ row }) => {
        const v = row.original.metrics.roas;
        return <span className={v === null ? "" : v >= 3 ? "font-medium text-good" : v < 1 ? "text-bad" : ""}>{ratio(v)}</span>;
      },
    },
  );
  if (opts.impressionShare)
    cols.push({ id: "is", accessorFn: (r) => r.metrics.searchImpressionShare ?? -1, header: "Search IS", meta: { align: "right" }, cell: ({ row }) => pct(row.original.metrics.searchImpressionShare, 1) });
  return cols;
}

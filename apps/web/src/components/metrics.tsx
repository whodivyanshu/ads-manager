"use client";

import { ArrowDownRight, ArrowUpRight, Info, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/core";
import { cn, LOWER_IS_BETTER, relative, signedPct } from "@/lib/format";

export function Delta({ value, metric, className }: { value: number | null | undefined; metric: string; className?: string }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className={cn("text-xs text-faint", className)}>no comparison</span>;
  const up = value > 0;
  const flat = Math.abs(value) < 0.0005;
  const good = flat ? null : LOWER_IS_BETTER.has(metric) ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span className={cn("inline-flex items-center gap-0.5 text-xs font-medium", good === null ? "text-muted" : good ? "text-good" : "text-bad", className)}>
      {!flat && <Icon className="size-3.5" />}
      {signedPct(value)}
    </span>
  );
}

export function StatTile({ label, value, change, metric, hint, className }: { label: string; value: ReactNode; change?: number | null; metric: string; hint?: string; className?: string }) {
  return (
    <div className={cn("rounded-card border border-line bg-surface p-4 shadow-card", className)}>
      <p className="flex items-center gap-1 text-xs font-medium text-muted" title={hint}>
        {label}
        {hint && <Info className="size-3 text-faint" />}
      </p>
      <p className="tabular mt-1.5 text-2xl font-semibold tracking-tight text-ink">{value}</p>
      <div className="mt-1">{change !== undefined && <Delta value={change} metric={metric} />}</div>
    </div>
  );
}

export interface CurrencyDisclosure {
  reportingCurrency: string;
  ratesUsed: { base: string; quote: string; rate: number; rateDate: string; source: string }[];
  missingCurrencies: string[];
  incomplete: boolean;
  nativeCurrencies: string[];
}

/** Always shown next to converted totals: which rates (and dates) were used, and what could not be converted. */
export function CurrencyNote({ disclosure, className }: { disclosure: CurrencyDisclosure | null | undefined; className?: string }) {
  if (!disclosure) return null;
  if (disclosure.incomplete) {
    return (
      <Alert tone="warning" className={className} title={`Totals exclude ${disclosure.missingCurrencies.join(", ")} spend`}>
        No exchange rate to {disclosure.reportingCurrency} is available for {disclosure.missingCurrencies.join(", ")}. Add a rate in Settings → Exchange rates; amounts are never summed unconverted.
      </Alert>
    );
  }
  const foreign = disclosure.nativeCurrencies.filter((c) => c !== disclosure.reportingCurrency);
  return (
    <p className={cn("text-xs text-muted", className)}>
      Reported in <span className="font-medium text-ink-2">{disclosure.reportingCurrency}</span>
      {foreign.length > 0 ? (
        <>
          {" "}
          · converted from {foreign.join(", ")} at{" "}
          {disclosure.ratesUsed
            .filter((r) => r.quote === disclosure.reportingCurrency)
            .map((r) => `1 ${r.base} = ${r.rate.toFixed(r.rate < 1 ? 5 : 2)} ${r.quote} (${r.rateDate}, ${r.source})`)
            .join("; ") || "daily rates"}
        </>
      ) : (
        " · no conversion needed"
      )}
    </p>
  );
}

export function FreshnessNote({ freshness, preliminary }: { freshness: { oldestInsightsSync: string | null; newestInsightsSync: string | null; neverSynced: number } | null | undefined; preliminary?: boolean }) {
  if (!freshness) return null;
  return (
    <p className="inline-flex flex-wrap items-center gap-1 text-xs text-muted">
      <RefreshCw className="size-3" />
      Data synced {relative(freshness.oldestInsightsSync)}
      {freshness.neverSynced > 0 && <span className="text-warn"> · {freshness.neverSynced} account(s) not synced yet</span>}
      {preliminary && <span> · recent days are preliminary and may still change (conversions arrive late)</span>}
    </p>
  );
}

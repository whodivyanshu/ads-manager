"use client";

import { ArrowDownRight, ArrowUpRight, Info, RefreshCw } from "lucide-react";
import type { ReactNode } from "react";
import { Alert } from "@/components/ui/core";
import { cn, LOWER_IS_BETTER, relative, signedPct } from "@/lib/format";

export function Delta({ value, metric, className, pill, onDark }: { value: number | null | undefined; metric: string; className?: string; pill?: boolean; onDark?: boolean }) {
  if (value === null || value === undefined || !Number.isFinite(value)) return <span className={cn("text-xs", onDark ? "text-white/40" : "text-faint", className)}>no comparison</span>;
  const up = value > 0;
  const flat = Math.abs(value) < 0.0005;
  const good = flat ? null : LOWER_IS_BETTER.has(metric) ? !up : up;
  const Icon = up ? ArrowUpRight : ArrowDownRight;
  return (
    <span
      className={cn(
        "tabular inline-flex items-center gap-0.5 text-xs font-medium",
        onDark ? (good === null ? "text-white/50" : good ? "text-[#5fd3a5]" : "text-[#ff8f86]") : good === null ? "text-muted" : good ? "text-good" : "text-bad",
        pill && "h-5 rounded-full px-1.5",
        pill && !onDark && (good === null ? "bg-ink/[0.05]" : good ? "bg-good-soft" : "bg-bad-soft"),
        pill && onDark && "bg-white/10",
        className,
      )}
    >
      {!flat && <Icon className="size-3.5" />}
      {signedPct(value)}
    </span>
  );
}

export function StatTile({ label, value, change, metric, hint, className, children }: { label: string; value: ReactNode; change?: number | null; metric: string; hint?: string; className?: string; children?: ReactNode }) {
  return (
    <div className={cn("flex flex-col rounded-card bg-surface p-4 shadow-card", className)}>
      <div className="flex items-center justify-between gap-2">
        <p className="flex items-center gap-1 text-xs font-medium text-muted" title={hint}>
          {label}
          {hint && <Info className="size-3 text-faint" />}
        </p>
        {change !== undefined && <Delta value={change} metric={metric} pill />}
      </div>
      <p className="tabular mt-2 text-[26px] leading-none font-semibold tracking-[-0.03em] text-ink">{value}</p>
      {children && <div className="-mx-1 mt-auto pt-3">{children}</div>}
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

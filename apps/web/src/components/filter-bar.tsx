"use client";

import { DATE_PRESET_LABELS, DATE_PRESETS, type DatePreset, type Platform } from "@adcontrol/shared";
import { useQuery } from "@tanstack/react-query";
import { Building2, CalendarDays, RotateCcw, Tag } from "lucide-react";
import { MultiSelect } from "@/components/ui/popover";
import { Input, Segmented, Select } from "@/components/ui/core";
import { api } from "@/lib/api";
import { useFilters } from "@/lib/filters";
import type { Account, Brand } from "@/lib/types";

const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD"];

export function useBrands() {
  return useQuery({ queryKey: ["brands"], queryFn: () => api.get<Brand[]>("/brands"), staleTime: 5 * 60_000 });
}
export function useAccounts(managedOnly = true) {
  return useQuery({ queryKey: ["accounts", managedOnly], queryFn: () => api.get<Account[]>("/accounts", { managedOnly: managedOnly ? 1 : undefined }), staleTime: 60_000 });
}

/** Global filters: date range, platform, brand, ad account and reporting currency. */
export function FilterBar({ showAccounts = true, showCurrency = true, showPlatforms = true }: { showAccounts?: boolean; showCurrency?: boolean; showPlatforms?: boolean }) {
  const { filters, setFilters, reset } = useFilters();
  const brands = useBrands();
  const accounts = useAccounts();
  const platformValue = filters.platforms.length === 1 ? filters.platforms[0]! : "all";
  const active = filters.platforms.length + filters.brandIds.length + filters.accountIds.length + (filters.reportingCurrency ? 1 : 0) > 0;
  return (
    <div className="flex flex-wrap items-center gap-2">
      <div className="inline-flex items-center gap-1.5">
        <CalendarDays className="size-4 text-faint" />
        <Select value={filters.preset} onChange={(e) => setFilters({ preset: e.target.value as DatePreset })} className="h-8 w-40 py-0 text-sm" aria-label="Date range">
          {DATE_PRESETS.map((p) => (
            <option key={p} value={p}>
              {DATE_PRESET_LABELS[p]}
            </option>
          ))}
        </Select>
        {filters.preset === "custom" && (
          <>
            <Input type="date" className="h-8 w-36" value={filters.from ?? ""} max={filters.to} onChange={(e) => setFilters({ from: e.target.value })} aria-label="From" />
            <span className="text-faint">–</span>
            <Input type="date" className="h-8 w-36" value={filters.to ?? ""} min={filters.from} onChange={(e) => setFilters({ to: e.target.value })} aria-label="To" />
          </>
        )}
      </div>
      {showPlatforms && (
        <Segmented
          value={platformValue}
          onChange={(v) => setFilters({ platforms: v === "all" ? [] : [v as Platform], accountIds: [] })}
          options={[
            { id: "all", label: "All platforms" },
            { id: "meta", label: "Meta" },
            { id: "google", label: "Google" },
          ]}
        />
      )}
      <MultiSelect
        label="Brand"
        icon={<Tag className="size-3.5 text-faint" />}
        value={filters.brandIds}
        onChange={(v) => setFilters({ brandIds: v })}
        options={[...(brands.data ?? []).map((b) => ({ id: b.id, label: b.name, color: b.color })), { id: "unassigned", label: "Unassigned accounts" }]}
      />
      {showAccounts && (
        <MultiSelect
          label="Account"
          icon={<Building2 className="size-3.5 text-faint" />}
          value={filters.accountIds}
          onChange={(v) => setFilters({ accountIds: v })}
          options={(accounts.data ?? [])
            .filter((a) => !filters.platforms.length || filters.platforms.includes(a.platform))
            .map((a) => ({ id: a.id, label: a.name, hint: a.currency }))}
        />
      )}
      {showCurrency && (
        <Select value={filters.reportingCurrency ?? ""} onChange={(e) => setFilters({ reportingCurrency: e.target.value || undefined })} className="h-8 w-44 py-0 text-sm" aria-label="Reporting currency">
          <option value="">Default currency</option>
          {CURRENCIES.map((c) => (
            <option key={c} value={c}>
              Report in {c}
            </option>
          ))}
        </Select>
      )}
      {active && (
        <button onClick={reset} className="inline-flex items-center gap-1 rounded-md px-2 py-1 text-xs text-muted hover:bg-gray-100 hover:text-ink">
          <RotateCcw className="size-3" /> Reset
        </button>
      )}
    </div>
  );
}

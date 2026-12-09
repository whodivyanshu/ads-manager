"use client";

import type { DatePreset, Platform } from "@adcontrol/shared";
import { createContext, useCallback, useContext, useEffect, useMemo, useState, type ReactNode } from "react";

/** Global dashboard filters shared by every analytics screen (persisted per browser). */
export interface Filters {
  preset: DatePreset;
  from?: string;
  to?: string;
  platforms: Platform[];
  brandIds: string[];
  accountIds: string[];
  reportingCurrency?: string;
}

const DEFAULTS: Filters = { preset: "last_30d", platforms: [], brandIds: [], accountIds: [] };
const KEY = "adcontrol.filters.v1";

const Ctx = createContext<{ filters: Filters; setFilters: (patch: Partial<Filters>) => void; reset: () => void }>({
  filters: DEFAULTS,
  setFilters: () => {},
  reset: () => {},
});

export function FiltersProvider({ children }: { children: ReactNode }) {
  const [filters, set] = useState<Filters>(DEFAULTS);
  useEffect(() => {
    try {
      const raw = localStorage.getItem(KEY);
      if (raw) set({ ...DEFAULTS, ...JSON.parse(raw) });
    } catch {
      /* ignore */
    }
  }, []);
  const setFilters = useCallback((patch: Partial<Filters>) => {
    set((f) => {
      const next = { ...f, ...patch };
      if (next.preset !== "custom") {
        delete next.from;
        delete next.to;
      }
      localStorage.setItem(KEY, JSON.stringify(next));
      return next;
    });
  }, []);
  const reset = useCallback(() => {
    localStorage.removeItem(KEY);
    set(DEFAULTS);
  }, []);
  return <Ctx.Provider value={{ filters, setFilters, reset }}>{children}</Ctx.Provider>;
}

export function useFilters() {
  const ctx = useContext(Ctx);
  const query = useMemo(
    () => ({
      preset: ctx.filters.preset,
      from: ctx.filters.preset === "custom" ? ctx.filters.from : undefined,
      to: ctx.filters.preset === "custom" ? ctx.filters.to : undefined,
      platforms: ctx.filters.platforms,
      brandIds: ctx.filters.brandIds,
      accountIds: ctx.filters.accountIds,
      reportingCurrency: ctx.filters.reportingCurrency,
    }),
    [ctx.filters],
  );
  return { ...ctx, query };
}

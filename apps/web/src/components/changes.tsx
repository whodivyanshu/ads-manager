"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ShieldAlert, ShieldCheck, XCircle } from "lucide-react";
import { useEffect, useState } from "react";
import { Alert, Button, Dialog, Field, Input, Segmented, Switch } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage } from "@/lib/api";
import { cn, money } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { BudgetPreview, BulkResult, ChangeResult } from "@/lib/types";

export type ChangeLevel = "campaign" | "ad_set" | "ad_group" | "ad" | "keyword" | "asset_group";

type SafetyCheck = { rule: string; outcome: "pass" | "confirm" | "block"; message: string };

/** Invalidate every query that may show entity state after a change. */
export function useRefreshEntities() {
  const qc = useQueryClient();
  return () => {
    for (const key of ["campaigns", "campaign", "overview", "children", "keywords-perf", "audit", "proposals"]) qc.invalidateQueries({ queryKey: [key] });
  };
}

/** Pause / enable toggle with read-back verification feedback. */
export function StatusToggle({ level, id, status, name, disabled }: { level: ChangeLevel; id: string; status: string; name: string; disabled?: boolean }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const active = status === "active";
  const [optimistic, setOptimistic] = useState<boolean | null>(null);
  const m = useMutation({
    mutationFn: (next: "active" | "paused") => api.post<ChangeResult>(`/entities/${level}/${id}/status`, { status: next }),
    onSuccess: (r, next) => {
      toast[r.verified ? "success" : "warning"](
        `${name} ${next === "active" ? "enabled" : "paused"}`,
        r.verified ? "Confirmed by the platform." : (r.warnings.join(" ") || "Sent, but the platform has not confirmed the new state yet."),
      );
      refresh();
    },
    onError: (e) => toast.error("Status change failed", errorMessage(e)),
    onSettled: () => setOptimistic(null),
  });
  const removed = status === "removed" || status === "archived";
  return (
    <Switch
      size="sm"
      checked={optimistic ?? active}
      disabled={!can || disabled || m.isPending || removed}
      label={active ? `Pause ${name}` : `Enable ${name}`}
      onChange={(v) => {
        setOptimistic(v);
        m.mutate(v ? "active" : "paused");
      }}
    />
  );
}

function SafetyChecks({ checks }: { checks: SafetyCheck[] }) {
  const relevant = checks.filter((c) => c.outcome !== "pass" || ["max_campaign_daily_budget", "max_daily_account_spend"].includes(c.rule));
  if (!relevant.length) return null;
  return (
    <ul className="space-y-1.5">
      {relevant.map((c) => (
        <li key={c.rule} className="flex items-start gap-2 text-sm">
          {c.outcome === "block" ? <XCircle className="mt-0.5 size-4 shrink-0 text-bad" /> : c.outcome === "confirm" ? <ShieldAlert className="mt-0.5 size-4 shrink-0 text-warn" /> : <ShieldCheck className="mt-0.5 size-4 shrink-0 text-good" />}
          <span className={cn(c.outcome === "block" ? "text-bad" : "text-ink-2")}>{c.message}</span>
        </li>
      ))}
    </ul>
  );
}

/** Budget editor: live safety preview, explicit confirmation for large changes, verified result. */
export function BudgetDialog({
  open,
  onClose,
  level,
  id,
  name,
  currency,
  current,
  budgetType = "daily",
  note,
  initialAmount,
}: {
  open: boolean;
  onClose: () => void;
  level: "campaign" | "ad_set";
  id: string;
  name: string;
  currency: string;
  current: number | null;
  budgetType?: "daily" | "lifetime";
  note?: string;
  /** Pre-filled new amount (e.g. from a recommendation); defaults to the current budget. */
  initialAmount?: number | null;
}) {
  const toast = useToast();
  const refresh = useRefreshEntities();
  const start = initialAmount ?? current;
  const [amount, setAmount] = useState<string>(start ? String(Math.round(start * 100) / 100) : "");
  const [reason, setReason] = useState("");
  const [needsConfirm, setNeedsConfirm] = useState<SafetyCheck[] | null>(null);
  useEffect(() => {
    if (open) {
      setAmount(start ? String(Math.round(start * 100) / 100) : "");
      setNeedsConfirm(null);
      setReason("");
    }
  }, [open, start]);
  const value = Number(amount);
  const valid = Number.isFinite(value) && value > 0;
  const preview = useQuery({
    queryKey: ["budget-preview", level, id, value, budgetType],
    queryFn: () => api.post<BudgetPreview>(`/entities/${level}/${id}/budget/preview`, { amount: value, budgetType }),
    enabled: open && valid && value !== current,
    staleTime: 10_000,
  });
  const m = useMutation({
    mutationFn: (confirm: boolean) => api.post<ChangeResult>(`/entities/${level}/${id}/budget`, { amount: value, budgetType, confirm, reason: reason || undefined }),
    onSuccess: (r) => {
      toast[r.verified ? "success" : "warning"]("Budget updated", r.verified ? `${name}: ${money(value, currency)} ${budgetType} — confirmed by the platform.` : r.warnings.join(" "));
      refresh();
      onClose();
    },
    onError: (e) => {
      if (e instanceof ApiError && e.needsConfirmation) {
        setNeedsConfirm(((e.details as { checks?: SafetyCheck[] })?.checks ?? []).filter((c) => c.outcome !== "pass"));
        return;
      }
      toast.error("Budget change failed", errorMessage(e));
    },
  });
  const change = current && valid ? (value - current) / current : null;
  const evaluation = preview.data?.evaluation;
  const blocked = evaluation ? !evaluation.allowed : false;
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Edit budget"
      description={name}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          {needsConfirm ? (
            <Button variant="danger" loading={m.isPending} onClick={() => m.mutate(true)}>
              Confirm {change !== null ? `${change > 0 ? "+" : ""}${(change * 100).toFixed(0)}%` : ""} change
            </Button>
          ) : (
            <Button variant="primary" loading={m.isPending} disabled={!valid || value === current || blocked} onClick={() => m.mutate(false)}>
              Apply budget
            </Button>
          )}
        </>
      }
    >
      <div className="space-y-4">
        <div className="grid grid-cols-2 gap-3">
          <div className="rounded-lg bg-gray-50 p-3">
            <p className="text-xs text-muted">Current {budgetType} budget</p>
            <p className="tabular mt-1 text-lg font-semibold">{money(current, currency)}</p>
          </div>
          <div className={cn("rounded-lg p-3", change === null ? "bg-gray-50" : change > 0 ? "bg-warn-soft" : "bg-good-soft")}>
            <p className="text-xs text-muted">Change</p>
            <p className="tabular mt-1 text-lg font-semibold">{change === null ? "—" : `${change > 0 ? "+" : ""}${(change * 100).toFixed(1)}%`}</p>
          </div>
        </div>
        <Field label={`New ${budgetType} budget (${currency})`} hint="In the ad account's currency. Safety limits are checked in your reporting currency.">
          <Input type="number" min={1} step="any" value={amount} onChange={(e) => (setAmount(e.target.value), setNeedsConfirm(null))} autoFocus />
        </Field>
        <Field label="Reason (optional, saved to the audit log)">
          <Input value={reason} onChange={(e) => setReason(e.target.value)} maxLength={500} placeholder="e.g. scaling a winning campaign" />
        </Field>
        {note && <Alert tone="info">{note}</Alert>}
        {evaluation && !needsConfirm && <SafetyChecks checks={evaluation.checks} />}
        {evaluation?.newAmountReporting != null && evaluation.reportingCurrency !== currency && (
          <p className="text-xs text-muted">
            ≈ {money(evaluation.newAmountReporting, evaluation.reportingCurrency)} at 1 {currency} = {evaluation.rate?.rate.toFixed(4)} {evaluation.reportingCurrency} ({evaluation.rate?.rateDate})
          </p>
        )}
        {needsConfirm && (
          <Alert tone="warning" title="Please confirm this change">
            <SafetyChecks checks={needsConfirm} />
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

/** Bulk status / budget changes for selected rows; results are reported per item. */
export function BulkActions({ level, ids, onDone, allowBudget }: { level: ChangeLevel; ids: string[]; onDone: () => void; allowBudget: boolean }) {
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [budgetOpen, setBudgetOpen] = useState(false);
  const [mode, setMode] = useState<"increase_percent" | "decrease_percent">("increase_percent");
  const [pctValue, setPctValue] = useState("10");
  const [confirm, setConfirm] = useState(false);
  const report = (r: BulkResult, what: string) => {
    const ok = r.succeeded;
    const failed = r.results.filter((x) => !x.ok);
    if (failed.length === 0) toast.success(`${what}: ${ok} updated`);
    else toast.warning(`${what}: ${ok} updated, ${failed.length} not changed`, failed.slice(0, 3).map((f) => `${f.name ?? f.id}: ${f.error?.message}`).join(" · "));
    refresh();
    onDone();
  };
  const status = useMutation({
    mutationFn: (s: "active" | "paused") => api.post<BulkResult>("/bulk/status", { level, ids, status: s }),
    onSuccess: (r, s) => report(r, s === "paused" ? "Pause" : "Enable"),
    onError: (e) => toast.error("Bulk change failed", errorMessage(e)),
  });
  const budget = useMutation({
    mutationFn: () => api.post<BulkResult>("/bulk/budget", { level, ids, mode, value: Number(pctValue), confirm }),
    onSuccess: (r) => {
      setBudgetOpen(false);
      report(r, "Budget change");
    },
    onError: (e) => toast.error("Bulk budget change failed", errorMessage(e)),
  });
  if (!ids.length) return null;
  return (
    <div className="animate-fade-in flex flex-wrap items-center gap-2 rounded-lg border border-brand-100 bg-brand-50 px-3 py-2">
      <CheckCircle2 className="size-4 text-brand-600" />
      <span className="text-sm font-medium text-brand-700">{ids.length} selected</span>
      <div className="flex-1" />
      <Button size="sm" loading={status.isPending && status.variables === "paused"} onClick={() => status.mutate("paused")}>
        Pause
      </Button>
      <Button size="sm" loading={status.isPending && status.variables === "active"} onClick={() => status.mutate("active")}>
        Enable
      </Button>
      {allowBudget && (
        <Button size="sm" onClick={() => setBudgetOpen(true)}>
          Adjust budgets
        </Button>
      )}
      <Button size="sm" variant="ghost" onClick={onDone}>
        Clear
      </Button>
      <Dialog
        open={budgetOpen}
        onClose={() => setBudgetOpen(false)}
        title={`Adjust ${ids.length} budgets`}
        description="Applied one by one; each change is safety-checked, verified and audited separately."
        footer={
          <>
            <Button onClick={() => setBudgetOpen(false)}>Cancel</Button>
            <Button variant="primary" loading={budget.isPending} disabled={!(Number(pctValue) > 0)} onClick={() => budget.mutate()}>
              Apply to {ids.length}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Segmented
            value={mode}
            onChange={setMode}
            options={[
              { id: "increase_percent", label: "Increase by %" },
              { id: "decrease_percent", label: "Decrease by %" },
            ]}
          />
          <Field label="Percent">
            <Input type="number" min={1} max={1000} value={pctValue} onChange={(e) => setPctValue(e.target.value)} />
          </Field>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={confirm} onChange={setConfirm} size="sm" /> I confirm changes above the confirmation threshold
          </label>
          <p className="text-xs text-muted">Hard limits (maximum campaign budget, account daily cap, maximum increase for automation) still apply; blocked items are reported individually.</p>
        </div>
      </Dialog>
    </div>
  );
}

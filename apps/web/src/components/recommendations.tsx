"use client";

import { useMutation } from "@tanstack/react-query";
import { ArrowRight, Lightbulb } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PlatformIcon, SeverityBadge } from "@/components/badges";
import { BudgetDialog, useRefreshEntities } from "@/components/changes";
import { Badge, Button, Card, EmptyState } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { dateLabel, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { ChangeResult, Recommendation } from "@/lib/types";

/** Evidence values arrive pre-scaled (shares already ×100); keys ending in Share/IS/Rate are percentages. */
function evidenceValue(key: string, v: number | string | null) {
  if (v === null) return "—";
  if (typeof v === "number") return `${v.toLocaleString(undefined, { maximumFractionDigits: 2 })}${/(Share|IS|Rate|Pct|Percent)$/.test(key) ? "%" : ""}`;
  return v;
}

/** One recommendation with its evidence and a one-click action that goes through the normal safety + audit path. */
export function RecommendationCard({ r, onApplied }: { r: Recommendation; onApplied?: (id: string) => void }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [budgetOpen, setBudgetOpen] = useState(false);
  const a = r.suggestedAction;
  const status = useMutation({
    mutationFn: () => api.post<ChangeResult>(`/entities/${r.entity!.level}/${r.entity!.id}/status`, { status: (a?.payload as { status: string }).status, reason: `Recommendation: ${r.title}` }),
    onSuccess: (res) => {
      toast[res.verified ? "success" : "warning"](a!.label, res.verified ? "Done and confirmed by the platform." : res.warnings.join(" "));
      refresh();
      onApplied?.(r.id);
    },
    onError: (e) => toast.error("Could not apply", errorMessage(e)),
  });
  const negatives = useMutation({
    mutationFn: () => api.post("/google/negative-keywords", a!.payload),
    onSuccess: () => {
      toast.success("Negative keywords added");
      refresh();
      onApplied?.(r.id);
    },
    onError: (e) => toast.error("Could not add negatives", errorMessage(e)),
  });
  const payload = (a?.payload ?? {}) as { amount?: number; currentAmount?: number; budgetType?: "daily" | "lifetime"; currency?: string; keywords?: { text: string }[] };
  return (
    <Card className="p-4">
      <div className="flex gap-3">
        <Lightbulb className="mt-0.5 size-4 shrink-0 text-amber-500" />
        <div className="min-w-0 flex-1 space-y-2">
          <div className="flex flex-wrap items-center gap-2">
            <p className="text-sm font-semibold text-ink">{r.title}</p>
            <SeverityBadge severity={r.severity} />
            <Badge>{titleCase(r.category)}</Badge>
          </div>
          <p className="text-sm text-ink-2">{r.description}</p>
          {r.entity && (
            <p className="flex items-center gap-1.5 text-xs text-muted">
              {r.platform && <PlatformIcon platform={r.platform} className="size-3.5" />}
              {r.entity.level === "campaign" ? (
                <Link href={`/campaigns/${r.entity.id}`} className="font-medium text-ink-2 hover:underline">
                  {r.entity.name}
                </Link>
              ) : (
                <span className="font-medium text-ink-2">{r.entity.name}</span>
              )}
              {r.entity.accountName && <span>· {r.entity.accountName}</span>}
              <span>
                · {dateLabel(r.range.from)} – {dateLabel(r.range.to)}
              </span>
            </p>
          )}
          {Object.keys(r.evidence).length > 0 && (
            <dl className="flex flex-wrap gap-x-5 gap-y-1 rounded-lg bg-gray-50 px-3 py-2 text-xs">
              {Object.entries(r.evidence).map(([k, v]) => (
                <div key={k} className="flex gap-1">
                  <dt className="text-muted">{titleCase(k.replace(/([a-z])([A-Z])/g, "$1_$2"))}:</dt>
                  <dd className="tabular font-medium text-ink">{evidenceValue(k, v)}</dd>
                </div>
              ))}
            </dl>
          )}
          {payload.keywords && <p className="text-xs text-muted">Terms: {payload.keywords.map((k) => k.text).join(", ")}</p>}
        </div>
        {a && can && (
          <div className="shrink-0">
            {a.changeType === "set_status" && r.entity && (
              <Button size="sm" loading={status.isPending} onClick={() => status.mutate()}>
                {a.label}
              </Button>
            )}
            {a.changeType === "change_budget" && r.entity && (
              <Button size="sm" onClick={() => setBudgetOpen(true)}>
                {a.label}
              </Button>
            )}
            {a.changeType === "add_negative_keywords" && (
              <Button size="sm" loading={negatives.isPending} onClick={() => negatives.mutate()}>
                {a.label}
              </Button>
            )}
            {a.changeType === "review" && r.entity?.level === "campaign" && (
              <Link href={`/campaigns/${r.entity.id}`}>
                <Button size="sm" icon={<ArrowRight className="size-4" />}>
                  Review
                </Button>
              </Link>
            )}
          </div>
        )}
      </div>
      {budgetOpen && r.entity && (r.entity.level === "campaign" || r.entity.level === "ad_set") && (
        <BudgetDialog
          open
          onClose={() => setBudgetOpen(false)}
          level={r.entity.level}
          id={r.entity.id}
          name={r.entity.name}
          currency={payload.currency ?? r.currency ?? "INR"}
          current={payload.currentAmount ?? null}
          initialAmount={payload.amount ?? null}
          budgetType={payload.budgetType ?? "daily"}
          note={`Suggested by the recommendation (${a?.label.toLowerCase()}). Adjust if needed — safety limits still apply.`}
        />
      )}
    </Card>
  );
}

export function RecommendationList({ items, loading }: { items: Recommendation[] | undefined; loading?: boolean }) {
  const [hidden, setHidden] = useState<string[]>([]);
  const visible = (items ?? []).filter((r) => !hidden.includes(r.id));
  if (!loading && !visible.length) return <EmptyState icon={<Lightbulb className="size-5" />} title="No recommendations" description="Nothing stands out for this period. Recommendations are computed from synced data only." />;
  return (
    <div className="space-y-3">
      {visible.map((r) => (
        <RecommendationCard key={r.id} r={r} onApplied={(id) => setHidden((h) => [...h, id])} />
      ))}
    </div>
  );
}

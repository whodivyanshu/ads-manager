"use client";

import { AUTOMATION_METRICS, OPERATOR_LABELS } from "@adcontrol/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { FlaskConical, MoreHorizontal, Pencil, Play, Plus, Power, ShieldAlert, ShieldCheck, Trash2, Workflow } from "lucide-react";
import { useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { draftFromRule, EMPTY_RULE, RULE_TEMPLATES, RuleForm, type RuleDraft } from "@/components/automation/rule-form";
import { Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Skeleton, Switch, Tabs } from "@/components/ui/core";
import { Popover } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, dateTime, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { Execution, Rule, RuleRun } from "@/lib/types";

const metricLabel = (k: string) => AUTOMATION_METRICS.find((m) => m.key === k)?.label ?? k;

function describeAction(a: Record<string, unknown>) {
  const t = String(a.type);
  if (t === "increase_budget") return `Increase budget ${a.percent}% (max ${a.maxBudget})`;
  if (t === "decrease_budget") return `Decrease budget ${a.percent}%${a.minBudget ? ` (min ${a.minBudget})` : ""}`;
  return titleCase(t);
}

export default function AutomationsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCan("admin");
  const [tab, setTab] = useState<"rules" | "history">("rules");
  const [form, setForm] = useState<{ id: string | null; draft: RuleDraft; key: number } | null>(null);
  const [run, setRun] = useState<RuleRun | null>(null);
  const [killOpen, setKillOpen] = useState(false);
  const [killReason, setKillReason] = useState("");
  const rules = useQuery({ queryKey: ["rules"], queryFn: () => api.get<Rule[]>("/automations/rules") });
  const kill = useQuery({ queryKey: ["kill-switch"], queryFn: () => api.get<{ active: boolean; reason: string | null }>("/automations/kill-switch") });
  const executions = useQuery({ queryKey: ["executions"], queryFn: () => api.get<Execution[]>("/automations/executions", { limit: 200 }), enabled: tab === "history" });

  const refresh = () => {
    qc.invalidateQueries({ queryKey: ["rules"] });
    qc.invalidateQueries({ queryKey: ["executions"] });
    qc.invalidateQueries({ queryKey: ["proposals"] });
  };
  const setKill = useMutation({
    mutationFn: (active: boolean) => api.post("/automations/kill-switch", { active, reason: active ? killReason || undefined : undefined }),
    onSuccess: (_r, active) => {
      toast[active ? "warning" : "success"](active ? "Kill switch activated" : "Kill switch released", active ? "Automated and AI-initiated changes are blocked." : "Automations can act again.");
      setKillOpen(false);
      setKillReason("");
      qc.invalidateQueries({ queryKey: ["kill-switch"] });
      qc.invalidateQueries({ queryKey: ["settings"] });
    },
    onError: (e) => toast.error("Could not change the kill switch", errorMessage(e)),
  });
  const toggle = useMutation({
    mutationFn: (v: { id: string; enabled: boolean }) => api.post(`/automations/rules/${v.id}/enabled`, { enabled: v.enabled }),
    onSuccess: refresh,
    onError: (e) => toast.error("Could not update the rule", errorMessage(e)),
  });
  const test = useMutation({
    mutationFn: (id: string) => api.post<RuleRun>(`/automations/rules/${id}/test`),
    onSuccess: setRun,
    onError: (e) => toast.error("Test failed", errorMessage(e)),
  });
  const runNow = useMutation({
    mutationFn: (id: string) => api.post<RuleRun>(`/automations/rules/${id}/run`),
    onSuccess: (r) => {
      setRun(r);
      refresh();
    },
    onError: (e) => toast.error("Run failed", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/automations/rules/${id}`),
    onSuccess: () => {
      toast.success("Rule deleted");
      refresh();
    },
    onError: (e) => toast.error("Could not delete", errorMessage(e)),
  });

  const open = (id: string | null, draft: RuleDraft) => setForm({ id, draft, key: Date.now() });
  const active = kill.data?.active;

  return (
    <div className="space-y-5">
      <PageHeader
        title="Automations"
        description="Rules that watch your campaigns and suggest or apply changes. Every action is bounded by safety limits, deduplicated, rate-limited and audited."
        actions={
          canEdit ? (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => open(null, EMPTY_RULE)}>
              New rule
            </Button>
          ) : null
        }
      />

      <Card className={cn("flex flex-wrap items-center gap-4 p-4", active && "border-red-200 bg-bad-soft")}>
        {active ? <ShieldAlert className="size-6 text-bad" /> : <ShieldCheck className="size-6 text-good" />}
        <div className="min-w-0 flex-1">
          <p className="text-sm font-semibold">{active ? "Kill switch is ON" : "Kill switch is off"}</p>
          <p className="text-sm text-muted">{active ? `Automated and AI-initiated changes are blocked${kill.data?.reason ? `: ${kill.data.reason}` : "."} Manual changes still work.` : "Stops every automated and AI-initiated change instantly, across all rules."}</p>
        </div>
        {canEdit &&
          (active ? (
            <Button icon={<Power className="size-4" />} loading={setKill.isPending} onClick={() => setKill.mutate(false)}>
              Release
            </Button>
          ) : (
            <Button variant="danger" icon={<Power className="size-4" />} onClick={() => setKillOpen(true)}>
              Activate kill switch
            </Button>
          ))}
      </Card>

      <Tabs
        tabs={[
          { id: "rules", label: "Rules", count: rules.data?.length },
          { id: "history", label: "History" },
        ]}
        value={tab}
        onChange={setTab}
      />

      {tab === "rules" && (
        <>
          {rules.isLoading && <Skeleton className="h-40 w-full" />}
          {rules.data && rules.data.length === 0 && (
            <Card>
              <EmptyState icon={<Workflow className="size-5" />} title="No rules yet" description="Start from a template below. New rules start disabled and in suggest mode." />
            </Card>
          )}
          <div className="space-y-3">
            {rules.data?.map((r) => (
              <Card key={r.id} className="p-4">
                <div className="flex flex-wrap items-start gap-4">
                  <Switch checked={r.enabled} disabled={!canEdit || toggle.isPending} onChange={(v) => toggle.mutate({ id: r.id, enabled: v })} label={r.enabled ? "Disable rule" : "Enable rule"} />
                  <div className="min-w-0 flex-1 space-y-1.5">
                    <div className="flex flex-wrap items-center gap-2">
                      <p className="font-semibold">{r.name}</p>
                      <Badge tone={r.mode === "auto" ? "warning" : "info"}>{r.mode === "auto" ? "Auto" : "Suggest"}</Badge>
                      {r.platform ? (
                        <Badge tone={r.platform === "meta" ? "meta" : "google"} className="gap-1">
                          <PlatformIcon platform={r.platform} className="size-3" />
                          {r.platform === "meta" ? "Meta" : "Google"}
                        </Badge>
                      ) : (
                        <Badge>Both platforms</Badge>
                      )}
                      <Badge>{titleCase(r.level)}</Badge>
                    </div>
                    <p className="text-sm text-ink-2">
                      <span className="text-muted">When </span>
                      {r.conditions.map((c, i) => (
                        <span key={i}>
                          {i > 0 && <span className="text-muted"> {r.conditionLogic === "and" ? "and" : "or"} </span>}
                          <span className="font-medium">
                            {metricLabel(c.metric)} {OPERATOR_LABELS[c.operator as keyof typeof OPERATOR_LABELS]} {c.value}
                          </span>
                        </span>
                      ))}
                      <span className="text-muted"> over {titleCase(r.lookbackPreset).toLowerCase()} → </span>
                      <span className="font-medium">{describeAction(r.action as Record<string, unknown>)}</span>
                    </p>
                    <p className="text-xs text-muted">
                      Every {r.evaluationIntervalMinutes} min · cooldown {Math.round(r.cooldownMinutes / 60)} h · max {r.maxActionsPerRun}/run
                      {r.lastEvaluatedAt ? ` · last evaluated ${relative(r.lastEvaluatedAt)}` : " · never evaluated"} · {r.stats.succeeded} applied, {r.stats.pending} awaiting approval, {r.stats.failed} failed/blocked
                    </p>
                  </div>
                  <div className="flex items-center gap-2">
                    <Button size="sm" icon={<FlaskConical className="size-4" />} loading={test.isPending && test.variables === r.id} onClick={() => test.mutate(r.id)}>
                      Test
                    </Button>
                    {canEdit && (
                      <Popover
                        trigger={() => (
                          <Button size="sm" variant="ghost" aria-label="More actions">
                            <MoreHorizontal className="size-4" />
                          </Button>
                        )}
                        align="right"
                        className="min-w-44"
                      >
                        {(close) => (
                          <div>
                            <MenuItem icon={<Pencil className="size-4" />} onClick={() => (close(), open(r.id, draftFromRule(r)))}>
                              Edit
                            </MenuItem>
                            <MenuItem
                              icon={<Play className="size-4" />}
                              disabled={!!active}
                              onClick={() => {
                                close();
                                if (confirm(`Run "${r.name}" now? ${r.mode === "auto" ? "Matching actions are applied." : "Matching actions go to Approvals."}`)) runNow.mutate(r.id);
                              }}
                            >
                              Run now
                            </MenuItem>
                            <MenuItem
                              icon={<Trash2 className="size-4 text-bad" />}
                              onClick={() => {
                                close();
                                if (confirm(`Delete "${r.name}"?`)) remove.mutate(r.id);
                              }}
                            >
                              Delete
                            </MenuItem>
                          </div>
                        )}
                      </Popover>
                    )}
                  </div>
                </div>
              </Card>
            ))}
          </div>

          {canEdit && (
            <Card>
              <CardHeader title="Templates" subtitle="Pre-filled rules you can adjust before saving" />
              <div className="grid gap-3 p-4 sm:grid-cols-2 xl:grid-cols-3">
                {RULE_TEMPLATES.map((t) => (
                  <button key={t.id} type="button" onClick={() => open(null, { ...EMPTY_RULE, ...t.draft })} className="rounded-lg border border-line p-3 text-left transition hover:border-brand-300 hover:bg-brand-50/40">
                    <p className="text-sm font-medium">{t.label}</p>
                    <p className="mt-0.5 text-xs text-muted">{t.description}</p>
                  </button>
                ))}
              </div>
            </Card>
          )}
        </>
      )}

      {tab === "history" && (
        <Card className="overflow-hidden p-0">
          {executions.isLoading ? (
            <Skeleton className="m-4 h-40" />
          ) : !executions.data?.length ? (
            <EmptyState title="No executions yet" description="Each match a rule finds is recorded here with its metrics and outcome." />
          ) : (
            <div className="max-h-[70vh] overflow-auto">
              <table className="w-full text-sm">
                <thead className="sticky top-0 bg-gray-50 text-left text-xs text-muted">
                  <tr>
                    <th className="px-4 py-2 font-medium">When</th>
                    <th className="px-4 py-2 font-medium">Rule</th>
                    <th className="px-4 py-2 font-medium">Entity</th>
                    <th className="px-4 py-2 font-medium">Action</th>
                    <th className="px-4 py-2 font-medium">Status</th>
                    <th className="px-4 py-2 font-medium">Reason</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {executions.data.map((e) => (
                    <tr key={e.id} className="align-top">
                      <td className="whitespace-nowrap px-4 py-2.5 text-muted">{dateTime(e.createdAt)}</td>
                      <td className="px-4 py-2.5">{e.ruleName}</td>
                      <td className="px-4 py-2.5">
                        <span className="inline-flex items-center gap-1.5">
                          {e.platform && <PlatformIcon platform={e.platform} className="size-3.5" />}
                          {e.entityName ?? e.entityExternalId}
                        </span>
                      </td>
                      <td className="px-4 py-2.5">{describeAction(e.action as Record<string, unknown>)}</td>
                      <td className="px-4 py-2.5">
                        <ExecStatus s={e.status} />
                      </td>
                      <td className="max-w-md px-4 py-2.5 text-xs text-muted">{e.error ?? e.reason}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Card>
      )}

      {form && <RuleForm key={form.key} open onClose={() => setForm(null)} ruleId={form.id} initial={form.draft} />}

      <Dialog
        open={killOpen}
        onClose={() => setKillOpen(false)}
        title="Activate the kill switch?"
        description="All automation rules and AI-initiated changes stop immediately. Pending approvals from automation or AI cannot be executed until it is released."
        footer={
          <>
            <Button onClick={() => setKillOpen(false)}>Cancel</Button>
            <Button variant="danger" loading={setKill.isPending} onClick={() => setKill.mutate(true)}>
              Activate
            </Button>
          </>
        }
      >
        <Field label="Reason (shown to your team)">
          <Input value={killReason} onChange={(e) => setKillReason(e.target.value)} maxLength={500} placeholder="e.g. Pixel outage — conversion data unreliable" />
        </Field>
      </Dialog>

      <RunDialog run={run} onClose={() => setRun(null)} />
    </div>
  );
}

function MenuItem({ icon, children, onClick, disabled }: { icon: React.ReactNode; children: React.ReactNode; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" disabled={disabled} onClick={onClick} className="flex w-full items-center gap-2 rounded-md px-2.5 py-1.5 text-left text-sm hover:bg-gray-50 disabled:opacity-50">
      {icon}
      {children}
    </button>
  );
}

function ExecStatus({ s }: { s: string }) {
  const tone = s === "succeeded" ? "success" : s === "pending_approval" ? "info" : s === "failed" || s === "blocked" ? "danger" : s === "rejected" || s === "expired" ? "neutral" : "warning";
  return <Badge tone={tone}>{titleCase(s)}</Badge>;
}

function RunDialog({ run, onClose }: { run: RuleRun | null; onClose: () => void }) {
  return (
    <Dialog
      open={!!run}
      onClose={onClose}
      size="lg"
      title={run ? `${run.dryRun ? "Test" : "Run"}: ${run.ruleName}` : ""}
      description={run ? `${run.range.from} – ${run.range.to} · ${run.evaluated} evaluated · ${run.matched} matched${run.dryRun ? " · nothing was changed" : ""}` : undefined}
      footer={<Button onClick={onClose}>Close</Button>}
    >
      {run && (
        <div className="space-y-4">
          {run.planned.length === 0 ? (
            <Alert tone="success">Nothing matches right now.</Alert>
          ) : (
            <div className="space-y-2">
              <p className="text-sm font-semibold">{run.dryRun ? "Would act on" : "Acted on"} ({run.planned.length})</p>
              <ul className="max-h-80 space-y-2 overflow-y-auto">
                {run.planned.map((p, i) => (
                  <li key={i} className="rounded-lg border border-line p-3 text-sm">
                    <p className="flex items-center gap-1.5 font-medium">
                      <PlatformIcon platform={p.candidate.platform} className="size-3.5" />
                      {p.candidate.name}
                      <span className="text-xs font-normal text-muted">· {p.candidate.accountName}</span>
                    </p>
                    <p className="mt-1 text-xs text-ink-2">{p.reason}</p>
                    <p className="mt-1 text-xs text-muted">→ {describeAction(p.action)}</p>
                  </li>
                ))}
              </ul>
            </div>
          )}
          {run.executed.length > 0 && (
            <div className="space-y-1">
              <p className="text-sm font-semibold">Outcome</p>
              <ul className="space-y-1 text-sm">
                {run.executed.map((x, i) => (
                  <li key={i} className="flex items-center gap-2">
                    <ExecStatus s={x.status} /> {x.entity} {x.error && <span className="text-xs text-bad">{x.error}</span>}
                  </li>
                ))}
              </ul>
            </div>
          )}
          {run.skipped.length > 0 && (
            <details className="text-sm">
              <summary className="cursor-pointer text-muted">{run.skipped.length} skipped (cooldown, thresholds, limits)</summary>
              <ul className="mt-2 space-y-1 text-xs text-muted">
                {run.skipped.slice(0, 50).map((s, i) => (
                  <li key={i}>
                    {s.entity}: {s.reason}
                  </li>
                ))}
              </ul>
            </details>
          )}
        </div>
      )}
    </Dialog>
  );
}

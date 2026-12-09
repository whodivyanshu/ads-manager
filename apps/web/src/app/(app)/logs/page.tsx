"use client";

import { useQuery } from "@tanstack/react-query";
import { Bot, ChevronDown, ChevronRight, Cog, Search, Sparkles, User as UserIcon, Workflow } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Fragment, Suspense, useEffect, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { SyncJobList } from "@/components/sync-history";
import { Alert, Badge, Button, Card, EmptyState, Input, PageHeader, Segmented, Select, Skeleton, Switch, Tabs } from "@/components/ui/core";
import { api } from "@/lib/api";
import { cn, dateTime, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { ApiLogs, AuditLogs, SyncJob } from "@/lib/types";

type Tab = "audit" | "api" | "sync";
type AuditItem = AuditLogs["items"][number];
const PAGE = 50;

export default function LogsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Logs />
    </Suspense>
  );
}

function Logs() {
  const params = useSearchParams();
  const router = useRouter();
  const isAnalyst = useCan("analyst");
  const isAdmin = useCan("admin");
  const tabs = [
    ...(isAnalyst ? [{ id: "audit" as const, label: "Changes & actions" }] : []),
    ...(isAdmin ? [{ id: "api" as const, label: "Provider API calls" }] : []),
    { id: "sync" as const, label: "Sync jobs" },
  ];
  const tab = (tabs.find((t) => t.id === params.get("tab"))?.id ?? tabs[0]!.id) as Tab;
  return (
    <div className="space-y-5">
      <PageHeader title="Activity log" description="Every change made through AdControl (by people, automations or the AI assistant) with before and after values, plus provider API calls and sync jobs." />
      <Tabs tabs={tabs} value={tab} onChange={(t) => router.replace(`/logs?tab=${t}`)} />
      {tab === "audit" && <AuditTab />}
      {tab === "api" && <ApiTab />}
      {tab === "sync" && <SyncTab />}
    </div>
  );
}

const ACTOR_ICON = { user: UserIcon, automation: Workflow, ai: Sparkles, system: Cog } as const;

function resultTone(r: string) {
  return r === "success" ? "success" : r === "failure" ? "danger" : r === "blocked" ? "warning" : "info";
}

function AuditTab() {
  const [search, setSearch] = useState("");
  const [debounced, setDebounced] = useState("");
  const [actorType, setActorType] = useState("");
  const [result, setResult] = useState("");
  const [platform, setPlatform] = useState("");
  const [from, setFrom] = useState("");
  const [to, setTo] = useState("");
  const [hideSessions, setHideSessions] = useState(true);
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setDebounced(search.trim()), 300);
    return () => clearTimeout(t);
  }, [search]);
  useEffect(() => setPage(0), [debounced, actorType, result, platform, from, to, hideSessions]);
  const q = useQuery({
    queryKey: ["audit", debounced, actorType, result, platform, from, to, hideSessions, page],
    queryFn: () =>
      api.get<AuditLogs>("/audit-logs", {
        search: debounced || undefined,
        actorType: actorType || undefined,
        result: result || undefined,
        platform: platform || undefined,
        from: from || undefined,
        to: to || undefined,
        hideSessions: hideSessions ? 1 : undefined,
        limit: PAGE,
        offset: page * PAGE,
      }),
    placeholderData: (p) => p,
  });
  const total = q.data?.total ?? 0;
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search action, name or ID" className="h-8 w-64 pl-8" aria-label="Search activity" />
        </div>
        <Select value={actorType} onChange={(e) => setActorType(e.target.value)} className="h-8 w-36 py-0 text-sm" aria-label="Actor">
          <option value="">All actors</option>
          <option value="user">People</option>
          <option value="automation">Automations</option>
          <option value="ai">AI assistant</option>
          <option value="system">System</option>
        </Select>
        <Select value={result} onChange={(e) => setResult(e.target.value)} className="h-8 w-36 py-0 text-sm" aria-label="Result">
          <option value="">All results</option>
          <option value="success">Success</option>
          <option value="failure">Failure</option>
          <option value="blocked">Blocked</option>
          <option value="partial">Partial</option>
        </Select>
        <Segmented
          value={platform || "all"}
          onChange={(v) => setPlatform(v === "all" ? "" : v)}
          options={[
            { id: "all", label: "All" },
            { id: "meta", label: "Meta" },
            { id: "google", label: "Google" },
          ]}
        />
        <span className="inline-flex items-center gap-1.5">
          <Input type="date" value={from} max={to || undefined} onChange={(e) => setFrom(e.target.value)} className="h-8 w-36" aria-label="From date" />
          <span className="text-faint">–</span>
          <Input type="date" value={to} min={from || undefined} onChange={(e) => setTo(e.target.value)} className="h-8 w-36" aria-label="To date" />
        </span>
        <label className="ml-auto flex items-center gap-2 text-sm text-ink-2">
          <Switch size="sm" checked={hideSessions} onChange={setHideSessions} label="Hide sign-ins" />
          Hide sign-ins
        </label>
      </div>
      {q.isLoading ? (
        <Skeleton className="m-4 h-64" />
      ) : !q.data?.items.length ? (
        <EmptyState title="No activity matches" className="py-12" />
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-muted">
              <tr>
                <th className="w-8" />
                <th className="px-3 py-2 text-left font-medium">When</th>
                <th className="px-3 py-2 text-left font-medium">Who</th>
                <th className="px-3 py-2 text-left font-medium">Action</th>
                <th className="px-3 py-2 text-left font-medium">Resource</th>
                <th className="px-3 py-2 text-left font-medium">Result</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {q.data.items.map((l) => {
                const Icon = ACTOR_ICON[l.actorType as keyof typeof ACTOR_ICON] ?? Bot;
                const expanded = open === l.id;
                return (
                  <Fragment key={l.id}>
                    <tr className={cn("cursor-pointer hover:bg-gray-50", expanded && "bg-gray-50")} onClick={() => setOpen(expanded ? null : l.id)}>
                      <td className="pl-3 text-muted">{expanded ? <ChevronDown className="size-3.5" /> : <ChevronRight className="size-3.5" />}</td>
                      <td className="whitespace-nowrap px-3 py-2 text-muted" title={dateTime(l.createdAt)}>
                        {relative(l.createdAt)}
                      </td>
                      <td className="px-3 py-2">
                        <span className="flex items-center gap-1.5">
                          <Icon className="size-3.5 shrink-0 text-muted" />
                          <span className="truncate">{l.userName ?? l.actorLabel ?? titleCase(l.actorType)}</span>
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <code className="rounded bg-gray-100 px-1.5 py-0.5 font-mono text-xs text-ink-2">{l.action}</code>
                      </td>
                      <td className="max-w-80 px-3 py-2">
                        <span className="flex items-center gap-1.5">
                          {l.platform && <PlatformIcon platform={l.platform} className="size-3.5 shrink-0" />}
                          <span className="truncate">
                            <span className="text-muted">{titleCase(l.resourceType)}</span> {l.resourceName ?? l.externalResourceId ?? ""}
                          </span>
                        </span>
                      </td>
                      <td className="px-3 py-2">
                        <Badge tone={resultTone(l.result)}>{titleCase(l.result)}</Badge>
                      </td>
                    </tr>
                    {expanded && (
                      <tr className="bg-gray-50/60">
                        <td />
                        <td colSpan={5} className="px-3 pb-3 pt-1">
                          <AuditDetail l={l} />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      <div className="flex items-center gap-2 border-t border-line px-4 py-2.5 text-xs text-muted">
        <span>
          {total ? `${(page * PAGE + 1).toLocaleString("en-US")}–${Math.min(total, (page + 1) * PAGE).toLocaleString("en-US")} of ${total.toLocaleString("en-US")}` : "0 entries"}
        </span>
        <span className="flex-1" />
        <Button size="sm" disabled={page === 0} onClick={() => setPage(page - 1)}>
          Previous
        </Button>
        <Button size="sm" disabled={(page + 1) * PAGE >= total} onClick={() => setPage(page + 1)}>
          Next
        </Button>
      </div>
    </Card>
  );
}

function fmtVal(v: unknown): string {
  if (v === null || v === undefined) return "—";
  if (typeof v === "string") return v;
  if (typeof v === "number" || typeof v === "boolean") return String(v);
  return JSON.stringify(v);
}

function AuditDetail({ l }: { l: AuditItem }) {
  const prev = (l.previousValues ?? {}) as Record<string, unknown>;
  const next = (l.newValues ?? {}) as Record<string, unknown>;
  const keys = [...new Set([...Object.keys(prev), ...Object.keys(next)])];
  return (
    <div className="space-y-2 text-xs">
      <div className="flex flex-wrap gap-x-4 gap-y-0.5 text-muted">
        <span>{dateTime(l.createdAt)}</span>
        {l.userEmail && <span>{l.userEmail}</span>}
        {l.actorLabel && <span>Actor: {l.actorLabel}</span>}
        {l.externalResourceId && <span>Platform ID: {l.externalResourceId}</span>}
        {l.providerRequestId && <span>Provider request: {l.providerRequestId}</span>}
        {l.proposalId && <span>Proposal: {l.proposalId.slice(0, 8)}</span>}
        {l.automationExecutionId && <span>Automation run: {l.automationExecutionId.slice(0, 8)}</span>}
        {l.ipAddress && <span>IP {l.ipAddress}</span>}
      </div>
      {l.error && <Alert tone="danger">{l.error}</Alert>}
      {keys.length > 0 ? (
        <div className="overflow-x-auto rounded-md bg-surface ring-1 ring-line">
          <table className="w-full">
            <thead className="text-muted">
              <tr>
                <th className="px-2.5 py-1.5 text-left font-medium">Field</th>
                <th className="px-2.5 py-1.5 text-left font-medium">Before</th>
                <th className="px-2.5 py-1.5 text-left font-medium">After</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line font-mono">
              {keys.map((k) => {
                const changed = JSON.stringify(prev[k]) !== JSON.stringify(next[k]);
                return (
                  <tr key={k}>
                    <td className="px-2.5 py-1.5 font-sans text-ink-2">{k}</td>
                    <td className={cn("max-w-md break-all px-2.5 py-1.5", changed && k in prev && "text-bad")}>{k in prev ? fmtVal(prev[k]) : ""}</td>
                    <td className={cn("max-w-md break-all px-2.5 py-1.5", changed && "text-good")}>{k in next ? fmtVal(next[k]) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <p className="text-muted">No field values recorded for this action.</p>
      )}
    </div>
  );
}

function ApiTab() {
  const [platform, setPlatform] = useState("");
  const [errorsOnly, setErrorsOnly] = useState(false);
  const q = useQuery({
    queryKey: ["api-logs", platform, errorsOnly],
    queryFn: () => api.get<ApiLogs>("/api-logs", { platform: platform || undefined, errorsOnly: errorsOnly ? 1 : undefined, limit: 200 }),
    refetchInterval: 30_000,
  });
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2">
        {(["meta", "google"] as const).map((p) => {
          const s = q.data?.last24h.find((x) => x.platform === p);
          return (
            <Card key={p} className="flex items-center gap-3 p-4">
              <PlatformIcon platform={p} className="size-5" />
              <div className="flex-1">
                <p className="text-sm font-medium text-ink">{p === "meta" ? "Meta" : "Google Ads"} · last 24 h</p>
                <p className="text-xs text-muted">
                  {(s?.total ?? 0).toLocaleString("en-US")} calls · {s?.errors ?? 0} errors · avg {s?.avgMs ?? 0} ms
                </p>
              </div>
              {s && s.errors > 0 && <Badge tone="danger">{((s.errors / Math.max(1, s.total)) * 100).toFixed(1)}% errors</Badge>}
            </Card>
          );
        })}
      </div>
      <Card className="overflow-hidden p-0">
        <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
          <Segmented
            value={platform || "all"}
            onChange={(v) => setPlatform(v === "all" ? "" : v)}
            options={[
              { id: "all", label: "All" },
              { id: "meta", label: "Meta" },
              { id: "google", label: "Google" },
            ]}
          />
          <Segmented
            value={errorsOnly ? "errors" : "all"}
            onChange={(v) => setErrorsOnly(v === "errors")}
            options={[
              { id: "all", label: "All calls" },
              { id: "errors", label: "Errors only" },
            ]}
          />
          <span className="ml-auto text-xs text-muted">Tokens and secrets are stripped before logging. Kept for 30 days.</span>
        </div>
        {q.isLoading ? (
          <Skeleton className="m-4 h-64" />
        ) : !q.data?.items.length ? (
          <EmptyState title="No API calls logged" className="py-12" />
        ) : (
          <div className="max-h-[65vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">When</th>
                  <th className="px-3 py-2 text-left font-medium">Call</th>
                  <th className="px-3 py-2 text-right font-medium">Status</th>
                  <th className="px-3 py-2 text-right font-medium">Time</th>
                  <th className="px-3 py-2 text-left font-medium">Error</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {q.data.items.map((r) => {
                  const bad = (r.statusCode ?? 0) >= 400 || !!r.errorCode;
                  return (
                    <tr key={r.id}>
                      <td className="whitespace-nowrap px-3 py-1.5 text-xs text-muted" title={dateTime(r.createdAt)}>
                        {relative(r.createdAt)}
                      </td>
                      <td className="max-w-lg px-3 py-1.5">
                        <span className="flex items-center gap-1.5">
                          <PlatformIcon platform={r.platform} className="size-3.5 shrink-0" />
                          <span className="font-mono text-xs text-muted">{r.method}</span>
                          <span className="truncate font-mono text-xs text-ink" title={r.path}>
                            {r.operation ?? r.path}
                          </span>
                          {r.attempt > 1 && <Badge tone="warning">retry {r.attempt}</Badge>}
                        </span>
                      </td>
                      <td className={cn("px-3 py-1.5 text-right font-mono text-xs", bad ? "text-bad" : "text-good")}>{r.statusCode ?? "—"}</td>
                      <td className="px-3 py-1.5 text-right text-xs tabular-nums text-muted">{r.durationMs != null ? `${r.durationMs} ms` : "—"}</td>
                      <td className="max-w-sm truncate px-3 py-1.5 text-xs text-bad" title={r.errorMessage ?? undefined}>
                        {r.errorCode ? `${r.errorCode}: ` : ""}
                        {r.errorMessage}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </div>
  );
}

function SyncTab() {
  const [status, setStatus] = useState("");
  const q = useQuery({ queryKey: ["sync-jobs", "logs", status], queryFn: () => api.get<SyncJob[]>("/sync/jobs", { status: status || undefined, limit: 200 }), refetchInterval: 15_000 });
  return (
    <Card className="p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <Segmented
          value={status || "all"}
          onChange={(v) => setStatus(v === "all" ? "" : v)}
          options={[
            { id: "all", label: "All" },
            { id: "running", label: "Running" },
            { id: "queued", label: "Queued" },
            { id: "retrying", label: "Retrying" },
            { id: "failed", label: "Failed" },
            { id: "succeeded", label: "Succeeded" },
          ]}
        />
        <span className="ml-auto text-xs text-muted">Refreshes every 15 s. Click a job for its log.</span>
      </div>
      <div className="max-h-[70vh] overflow-y-auto p-4">
        <SyncJobList jobs={q.data} loading={q.isLoading} showAccount />
      </div>
    </Card>
  );
}

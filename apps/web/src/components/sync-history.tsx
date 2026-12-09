"use client";

import { useQuery } from "@tanstack/react-query";
import { ChevronDown, ChevronRight } from "lucide-react";
import { useState } from "react";
import { Badge, Skeleton } from "@/components/ui/core";
import { api } from "@/lib/api";
import { cn, dateTime, relative, titleCase } from "@/lib/format";
import type { SyncJob, SyncLog } from "@/lib/types";

export function syncTone(status: string | null | undefined) {
  return status === "succeeded" || status === "ok" || status === "idle" ? "success" : status === "failed" || status === "dead" ? "danger" : status === "running" || status === "queued" || status === "syncing" ? "info" : status === "partial" || status === "retrying" ? "warning" : "neutral";
}

export function duration(start: string | null | undefined, end: string | null | undefined) {
  if (!start || !end) return "—";
  const ms = new Date(end).getTime() - new Date(start).getTime();
  return ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.round(ms / 60_000)} min`;
}

/** Sync jobs with expandable per-job logs. */
export function SyncJobList({ jobs, loading, showAccount }: { jobs: SyncJob[] | undefined; loading?: boolean; showAccount?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  if (loading) return <Skeleton className="h-40" />;
  if (!jobs?.length) return <p className="py-6 text-center text-sm text-muted">No sync jobs yet.</p>;
  return (
    <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
      {jobs.map((j) => (
        <li key={j.id}>
          <button className="flex w-full items-center gap-2.5 px-3 py-2 text-left hover:bg-gray-50" onClick={() => setOpen(open === j.id ? null : j.id)} aria-expanded={open === j.id}>
            {open === j.id ? <ChevronDown className="size-3.5 text-muted" /> : <ChevronRight className="size-3.5 text-muted" />}
            <span className="min-w-0 flex-1">
              <span className="block truncate text-sm text-ink">
                {titleCase(j.jobType)}
                {showAccount && j.accountName && <span className="text-muted"> · {j.accountName}</span>}
              </span>
              <span className="block text-xs text-muted">
                {relative(j.createdAt)} · {titleCase(j.trigger)} · {duration(j.startedAt, j.finishedAt)}
                {j.attempts > 1 && ` · ${j.attempts} attempts`}
              </span>
            </span>
            <Badge tone={syncTone(j.status)}>{titleCase(j.status)}</Badge>
          </button>
          {open === j.id && <JobDetail job={j} />}
        </li>
      ))}
    </ul>
  );
}

function JobDetail({ job }: { job: SyncJob }) {
  const logs = useQuery({ queryKey: ["sync-logs", job.id], queryFn: () => api.get<SyncLog[]>(`/sync/jobs/${job.id}/logs`) });
  const stats = Object.entries((job.stats ?? {}) as Record<string, unknown>).filter(([, v]) => typeof v === "number" || typeof v === "string");
  return (
    <div className="space-y-2 bg-gray-50/60 px-3 pb-3 pt-1 text-xs">
      <p className="text-muted">
        Queued {dateTime(job.createdAt)}
        {job.startedAt && ` · started ${dateTime(job.startedAt)}`}
        {job.finishedAt && ` · finished ${dateTime(job.finishedAt)}`}
      </p>
      {job.error && <p className="rounded bg-bad-soft px-2 py-1.5 text-bad">{job.error}</p>}
      {stats.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {stats.map(([k, v]) => (
            <span key={k} className="rounded bg-surface px-1.5 py-0.5 ring-1 ring-line">
              {titleCase(k)}: <b className="font-medium text-ink">{typeof v === "number" ? v.toLocaleString("en-US") : String(v)}</b>
            </span>
          ))}
        </div>
      )}
      {logs.isLoading ? (
        <Skeleton className="h-12" />
      ) : logs.data?.length ? (
        <ol className="max-h-56 space-y-0.5 overflow-y-auto font-mono text-[11px]">
          {logs.data.map((l) => (
            <li key={l.id} className={cn(l.level === "error" ? "text-bad" : l.level === "warn" ? "text-warn" : "text-ink-2")}>
              <span className="text-faint">{new Date(l.createdAt).toLocaleTimeString("en-GB")}</span> {l.message}
            </li>
          ))}
        </ol>
      ) : (
        <p className="text-muted">No log lines.</p>
      )}
    </div>
  );
}

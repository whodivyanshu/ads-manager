"use client";

import { CheckCircle2, Circle, Loader2, ShieldAlert, XCircle } from "lucide-react";
import type { ReactNode } from "react";
import { useState } from "react";
import type { z } from "zod";
import { Alert, Button } from "@/components/ui/core";
import { ApiError, errorMessage } from "@/lib/api";
import { cn } from "@/lib/format";

export type Issues = Record<string, string>;

/** Validate a payload with the shared Zod schema (the same one the API uses); returns issues keyed by path. */
export function validate<S extends z.ZodType>(schema: S, payload: unknown, prefix = ""): Issues {
  const r = schema.safeParse(payload);
  if (r.success) return {};
  const out: Issues = {};
  for (const i of r.error.issues) {
    const key = prefix + i.path.join(".");
    if (!out[key]) out[key] = i.message;
  }
  return out;
}

/** Map API validation details (400 VALIDATION with issues[]) into field issues. */
export function apiIssues(e: unknown, prefix = ""): Issues {
  if (!(e instanceof ApiError)) return {};
  const issues = (e.details as { issues?: { path?: (string | number)[]; message: string }[] })?.issues;
  if (!issues) return {};
  return Object.fromEntries(issues.map((i) => [prefix + (i.path ?? []).join("."), i.message]));
}

export type StepState = { id: string; label: string; status: "pending" | "running" | "done" | "failed" | "skipped" | "confirm"; detail?: string };
type SafetyCheck = { rule: string; outcome: string; message: string };

/**
 * Runs create steps in order (campaign → ad set/ad group → ads …). Created entities are kept, so a retry
 * resumes at the failed step; a 409 safety confirmation pauses the run until the user confirms.
 */
export function useStepRunner() {
  const [steps, setSteps] = useState<StepState[]>([]);
  const [running, setRunning] = useState(false);
  const [confirmChecks, setConfirmChecks] = useState<SafetyCheck[] | null>(null);
  const [resume, setResume] = useState<null | ((confirm: boolean) => Promise<unknown>)>(null);

  async function run(defs: { id: string; label: string; skip?: boolean; exec: (confirm: boolean) => Promise<string | void> }[], startAt = 0, confirm = false) {
    setRunning(true);
    setConfirmChecks(null);
    setSteps((prev) =>
      defs.map((d, i) => (i < startAt ? (prev[i] ?? { id: d.id, label: d.label, status: "done" }) : { id: d.id, label: d.label, status: d.skip ? "skipped" : "pending" })),
    );
    for (let i = startAt; i < defs.length; i++) {
      const d = defs[i]!;
      if (d.skip) continue;
      setSteps((s) => s.map((x, j) => (j === i ? { ...x, status: "running" } : x)));
      try {
        const detail = await d.exec(confirm && i === startAt);
        setSteps((s) => s.map((x, j) => (j === i ? { ...x, status: "done", detail: detail || undefined } : x)));
      } catch (e) {
        if (e instanceof ApiError && e.needsConfirmation) {
          setConfirmChecks(((e.details as { checks?: SafetyCheck[] })?.checks ?? []).filter((c) => c.outcome !== "pass"));
          setSteps((s) => s.map((x, j) => (j === i ? { ...x, status: "confirm", detail: e.message } : x)));
          setResume(() => (c: boolean) => run(defs, i, c));
        } else {
          setSteps((s) => s.map((x, j) => (j === i ? { ...x, status: "failed", detail: errorMessage(e) } : x)));
          setResume(() => (c: boolean) => run(defs, i, c));
        }
        setRunning(false);
        return false;
      }
    }
    setRunning(false);
    setResume(null);
    return true;
  }
  return { steps, running, confirmChecks, resume, run, reset: () => (setSteps([]), setResume(null), setConfirmChecks(null)) };
}

export function StepList({ runner, onDone }: { runner: ReturnType<typeof useStepRunner>; onDone?: ReactNode }) {
  const { steps, confirmChecks, resume, running } = runner;
  if (!steps.length) return null;
  const failed = steps.some((s) => s.status === "failed");
  const done = steps.every((s) => s.status === "done" || s.status === "skipped");
  return (
    <div className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
      <p className="text-sm font-semibold">Progress</p>
      <ol className="space-y-2">
        {steps.map((s) => (
          <li key={s.id} className="flex items-start gap-2 text-sm">
            {s.status === "done" ? (
              <CheckCircle2 className="mt-0.5 size-4 text-good" />
            ) : s.status === "running" ? (
              <Loader2 className="mt-0.5 size-4 animate-spin text-brand-600" />
            ) : s.status === "failed" ? (
              <XCircle className="mt-0.5 size-4 text-bad" />
            ) : s.status === "confirm" ? (
              <ShieldAlert className="mt-0.5 size-4 text-warn" />
            ) : (
              <Circle className={cn("mt-0.5 size-4", s.status === "skipped" ? "text-gray-200" : "text-faint")} />
            )}
            <div className="min-w-0">
              <p className={cn(s.status === "skipped" && "text-faint line-through")}>{s.label}</p>
              {s.detail && <p className={cn("text-xs", s.status === "failed" ? "text-bad" : "text-muted")}>{s.detail}</p>}
            </div>
          </li>
        ))}
      </ol>
      {confirmChecks && (
        <Alert tone="warning" title="Confirmation required">
          <ul className="mt-1 list-disc space-y-0.5 pl-4">
            {confirmChecks.map((c) => (
              <li key={c.rule}>{c.message}</li>
            ))}
          </ul>
          <Button className="mt-2" size="sm" variant="danger" loading={running} onClick={() => resume?.(true)}>
            Confirm and continue
          </Button>
        </Alert>
      )}
      {failed && resume && (
        <Button size="sm" loading={running} onClick={() => resume(false)}>
          Retry from the failed step
        </Button>
      )}
      {done && onDone}
    </div>
  );
}

export function Section({ title, description, children, aside }: { title: string; description?: ReactNode; children: ReactNode; aside?: ReactNode }) {
  return (
    <section className="rounded-card border border-line bg-surface shadow-card">
      <div className="flex items-start justify-between gap-3 border-b border-line px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold">{title}</h2>
          {description && <p className="mt-0.5 text-xs text-muted">{description}</p>}
        </div>
        {aside}
      </div>
      <div className="space-y-4 p-5">{children}</div>
    </section>
  );
}

export const COUNTRY_PRESETS = [
  { code: "IN", geo: "2356", label: "India" },
  { code: "US", geo: "2840", label: "United States" },
  { code: "GB", geo: "2826", label: "United Kingdom" },
  { code: "AE", geo: "2784", label: "United Arab Emirates" },
  { code: "CA", geo: "2124", label: "Canada" },
  { code: "AU", geo: "2036", label: "Australia" },
  { code: "SG", geo: "2702", label: "Singapore" },
  { code: "DE", geo: "2276", label: "Germany" },
  { code: "FR", geo: "2250", label: "France" },
  { code: "SA", geo: "2682", label: "Saudi Arabia" },
];

export const LANGUAGE_PRESETS = [
  { id: "1000", label: "English" },
  { id: "1023", label: "Hindi" },
  { id: "1019", label: "Arabic" },
  { id: "1001", label: "German" },
  { id: "1002", label: "French" },
  { id: "1003", label: "Spanish" },
];

export function ChipToggle({ options, value, onChange }: { options: { id: string; label: string }[]; value: string[]; onChange: (v: string[]) => void }) {
  return (
    <div className="flex flex-wrap gap-1.5">
      {options.map((o) => {
        const on = value.includes(o.id);
        return (
          <button
            key={o.id}
            type="button"
            aria-pressed={on}
            onClick={() => onChange(on ? value.filter((x) => x !== o.id) : [...value, o.id])}
            className={cn("rounded-full border px-2.5 py-1 text-xs transition-colors", on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line text-ink-2 hover:bg-gray-50")}
          >
            {o.label}
          </button>
        );
      })}
    </div>
  );
}

/** Like Field, but a <div>: for groups of buttons (a <label> would forward clicks to the first one). */
export function FieldGroup({ label, hint, error, children }: { label: ReactNode; hint?: ReactNode; error?: string; children: ReactNode }) {
  return (
    <div role="group">
      <p className="mb-1 text-xs font-medium text-ink-2">{label}</p>
      {children}
      {error ? <p className="mt-1 text-xs text-bad">{error}</p> : hint ? <p className="mt-1 text-xs text-muted">{hint}</p> : null}
    </div>
  );
}

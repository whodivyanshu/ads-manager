"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { Bot, Check, ClipboardCheck, ShieldAlert, Sparkles, User, Workflow, X } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, PageHeader, Segmented, Skeleton, Textarea } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage } from "@/lib/api";
import { dateTime, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { Proposal } from "@/lib/types";

type Filter = "pending" | "executed" | "rejected" | "failed" | "all";
type SafetyCheck = { rule: string; outcome: string; message: string };

const SOURCE = {
  automation: { icon: Workflow, label: "Automation rule" },
  ai: { icon: Sparkles, label: "AI assistant" },
  user: { icon: User, label: "User" },
} as const;

function statusTone(s: string) {
  return s === "pending" ? "info" : s === "executed" || s === "approved" ? "success" : s === "failed" ? "danger" : "neutral";
}

export default function ApprovalsPage() {
  const qc = useQueryClient();
  const toast = useToast();
  const canDecide = useCan("admin");
  const [filter, setFilter] = useState<Filter>("pending");
  const [deciding, setDeciding] = useState<{ p: Proposal; decision: "approve" | "reject" } | null>(null);
  const [note, setNote] = useState("");
  const [checks, setChecks] = useState<SafetyCheck[] | null>(null);
  const q = useQuery({ queryKey: ["proposals", filter], queryFn: () => api.get<Proposal[]>("/proposals", { status: filter === "all" ? undefined : filter, limit: 200 }) });
  const decide = useMutation({
    mutationFn: (confirm: boolean) => api.post(`/proposals/${deciding!.p.id}/decision`, { decision: deciding!.decision, note: note || undefined, confirm }),
    onSuccess: () => {
      toast.success(deciding!.decision === "approve" ? "Approved and executed" : "Rejected", deciding!.decision === "approve" ? "The change was applied, verified and audited." : undefined);
      close();
      qc.invalidateQueries({ queryKey: ["proposals"] });
      qc.invalidateQueries({ queryKey: ["proposals-count"] });
      qc.invalidateQueries({ queryKey: ["campaigns"] });
    },
    onError: (e) => {
      if (e instanceof ApiError && e.needsConfirmation) {
        setChecks(((e.details as { checks?: SafetyCheck[] })?.checks ?? []).filter((c) => c.outcome !== "pass"));
        return;
      }
      toast.error(deciding?.decision === "approve" ? "Could not execute" : "Could not reject", errorMessage(e));
      qc.invalidateQueries({ queryKey: ["proposals"] });
    },
  });
  const close = () => {
    setDeciding(null);
    setNote("");
    setChecks(null);
  };
  return (
    <div className="space-y-4">
      <PageHeader title="Approvals" description="Changes proposed by automation rules and the AI assistant. Nothing here touches your ad accounts until someone approves it; approval runs the same safety checks as a manual change." />
      <Segmented
        value={filter}
        onChange={setFilter}
        options={[
          { id: "pending", label: "Pending" },
          { id: "executed", label: "Executed" },
          { id: "rejected", label: "Rejected" },
          { id: "failed", label: "Failed" },
          { id: "all", label: "All" },
        ]}
      />
      {q.isLoading && <Skeleton className="h-40 w-full" />}
      {q.data && q.data.length === 0 && (
        <Card>
          <EmptyState icon={<ClipboardCheck className="size-5" />} title={filter === "pending" ? "Nothing waiting for approval" : "No proposals"} description="Suggest-mode rules and the AI assistant put their proposed changes here." />
        </Card>
      )}
      <div className="space-y-3">
        {q.data?.map((p) => {
          const src = SOURCE[p.source as keyof typeof SOURCE] ?? { icon: Bot, label: p.source };
          const Icon = src.icon;
          const expired = p.expiresAt && new Date(p.expiresAt) < new Date();
          return (
            <Card key={p.id} className="p-4">
              <div className="flex flex-wrap items-start gap-4">
                <div className="flex size-9 shrink-0 items-center justify-center rounded-full bg-brand-50 text-brand-700">
                  <Icon className="size-4" />
                </div>
                <div className="min-w-0 flex-1 space-y-1.5">
                  <div className="flex flex-wrap items-center gap-2">
                    <p className="font-semibold">{p.summary}</p>
                    <Badge tone={statusTone(p.status)}>{titleCase(p.status)}</Badge>
                    {p.status === "pending" && expired && <Badge tone="warning">Expired</Badge>}
                  </div>
                  <p className="flex flex-wrap items-center gap-1.5 text-sm text-ink-2">
                    {p.platform && <PlatformIcon platform={p.platform} className="size-3.5" />}
                    <span className="font-medium">{p.entityName ?? p.entityExternalId}</span>
                    <span className="text-muted">· {titleCase(p.level)}</span>
                    {p.level === "campaign" && p.entityId && (
                      <Link href={`/campaigns/${p.entityId}`} className="text-xs text-brand-700 hover:underline">
                        open
                      </Link>
                    )}
                  </p>
                  {p.rationale && <p className="text-sm text-muted">{p.rationale}</p>}
                  <p className="text-xs text-faint">
                    {src.label} · proposed {relative(p.createdAt)}
                    {p.expiresAt && p.status === "pending" ? ` · expires ${relative(p.expiresAt)}` : ""}
                    {p.decidedAt ? ` · decided ${dateTime(p.decidedAt)}` : ""}
                    {p.source === "ai" && p.aiConversationId && (
                      <>
                        {" · "}
                        <Link href={`/assistant?c=${p.aiConversationId}`} className="text-brand-700 hover:underline">
                          conversation
                        </Link>
                      </>
                    )}
                  </p>
                  {p.error && <Alert tone="danger">{p.error}</Alert>}
                </div>
                {canDecide && p.status === "pending" && !expired && (
                  <div className="flex gap-2">
                    <Button size="sm" icon={<X className="size-4" />} onClick={() => setDeciding({ p, decision: "reject" })}>
                      Reject
                    </Button>
                    <Button size="sm" variant="primary" icon={<Check className="size-4" />} onClick={() => setDeciding({ p, decision: "approve" })}>
                      Approve
                    </Button>
                  </div>
                )}
              </div>
            </Card>
          );
        })}
      </div>

      <Dialog
        open={!!deciding}
        onClose={close}
        title={deciding?.decision === "approve" ? "Approve and execute?" : "Reject this proposal?"}
        description={deciding?.p.summary}
        footer={
          <>
            <Button onClick={close}>Cancel</Button>
            {deciding?.decision === "approve" ? (
              checks ? (
                <Button variant="danger" loading={decide.isPending} onClick={() => decide.mutate(true)}>
                  Confirm and execute
                </Button>
              ) : (
                <Button variant="primary" loading={decide.isPending} onClick={() => decide.mutate(false)}>
                  Approve and execute
                </Button>
              )
            ) : (
              <Button variant="danger" loading={decide.isPending} onClick={() => decide.mutate(false)}>
                Reject
              </Button>
            )}
          </>
        }
      >
        <div className="space-y-3">
          {deciding?.decision === "approve" && <p className="text-sm text-ink-2">The change is sent to the platform now, read back to verify it, and recorded in the audit log under your name.</p>}
          {checks && (
            <Alert tone="warning" title="This change needs explicit confirmation">
              <ul className="mt-1 space-y-1">
                {checks.map((c) => (
                  <li key={c.rule} className="flex items-start gap-1.5">
                    <ShieldAlert className="mt-0.5 size-3.5 shrink-0" />
                    {c.message}
                  </li>
                ))}
              </ul>
            </Alert>
          )}
          <Field label="Note (optional, saved to the audit log)">
            <Textarea rows={2} value={note} onChange={(e) => setNote(e.target.value)} maxLength={1000} />
          </Field>
        </div>
      </Dialog>
    </div>
  );
}

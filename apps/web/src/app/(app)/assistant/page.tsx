"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ArrowUp, Bot, ClipboardCheck, MessageSquarePlus, PanelLeft, Sparkles, Trash2, TriangleAlert, Wrench } from "lucide-react";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { Markdown } from "@/components/markdown";
import { Alert, Badge, Button, Dialog, Select, Skeleton, Spinner } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, relative, titleCase } from "@/lib/format";
import type { AiStatus, ChatReply, Conversation, ConversationDetail, Proposal } from "@/lib/types";

type Msg = ConversationDetail["messages"][number];
type ToolCall = { name: string; ok: boolean; durationMs: number };
type ProposalRef = { id: string; summary: string };

const SUGGESTIONS = [
  { title: "How did we do last 7 days?", prompt: "Summarise performance for the last 7 days across Meta and Google: spend, revenue, ROAS and CPA by platform, with the biggest changes versus the previous period." },
  { title: "Where is budget being wasted?", prompt: "Which campaigns spent the most without converting in the last 14 days? Rank them and suggest what to do with each." },
  { title: "Search terms to block", prompt: "Look at Google search terms from the last 30 days and list the ones with clicks but no conversions that should be added as negative keywords." },
  { title: "What should I scale?", prompt: "Which campaigns have ROAS well above the account average and are limited by budget? Propose budget increases within the safety limits." },
  { title: "Low Quality Score keywords", prompt: "List the keywords with Quality Score of 5 or below that have meaningful spend, and explain which component (expected CTR, ad relevance, landing page) is dragging each one down." },
  { title: "Compare brands", prompt: "Compare Balloon Clothing, Wintage Leather and DayOnes on spend, revenue and ROAS for this month in the reporting currency." },
];

const TOOL_LABELS: Record<string, string> = {
  list_accounts_and_brands: "Accounts & brands",
  get_performance_overview: "Performance overview",
  list_campaigns: "Campaigns",
  get_campaign_details: "Campaign details",
  get_report_by_dimension: "Report",
  get_meta_breakdown: "Meta breakdown",
  get_search_terms: "Search terms",
  get_keywords: "Keywords",
  get_impression_share: "Impression share",
  get_recommendations: "Recommendations",
  propose_status_change: "Proposed status change",
  propose_budget_change: "Proposed budget change",
  propose_negative_keywords: "Proposed negatives",
};

export default function AssistantPage() {
  return (
    <Suspense fallback={<Skeleton className="h-[70vh]" />}>
      <Assistant />
    </Suspense>
  );
}

function Assistant() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const conversationId = params.get("c");
  const [listOpen, setListOpen] = useState(false);
  const [provider, setProvider] = useState<string>("");
  const [draft, setDraft] = useState("");
  const [pending, setPending] = useState<string | null>(null);
  const [failed, setFailed] = useState<{ text: string; error: string } | null>(null);
  const [lastReply, setLastReply] = useState<Pick<ChatReply, "provider" | "model" | "fallbackUsed"> | null>(null);
  const [deleting, setDeleting] = useState<Conversation | null>(null);
  const scroller = useRef<HTMLDivElement>(null);
  const input = useRef<HTMLTextAreaElement>(null);

  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => api.get<AiStatus>("/ai/status") });
  const list = useQuery({ queryKey: ["ai-conversations"], queryFn: () => api.get<Conversation[]>("/ai/conversations") });
  const convo = useQuery({
    queryKey: ["ai-conversation", conversationId],
    queryFn: () => api.get<ConversationDetail>(`/ai/conversations/${conversationId}`),
    enabled: !!conversationId,
  });
  const proposals = useQuery({ queryKey: ["proposals", "ai"], queryFn: () => api.get<Proposal[]>("/proposals", { source: "ai", limit: 200 }) });
  const proposalStatus = useMemo(() => new Map((proposals.data ?? []).map((p) => [p.id, p.status])), [proposals.data]);

  const configured = (status.data?.providers ?? []).filter((p) => p.configured);
  const llmConfigured = configured.some((p) => p.id !== "offline");
  useEffect(() => {
    if (!provider && status.data) {
      const sel = status.data.providers.find((p) => p.id === status.data.selected && p.configured);
      setProvider(sel?.id ?? configured[0]?.id ?? "");
    }
  }, [status.data, provider, configured]);

  useEffect(() => {
    setFailed(null);
    setLastReply(null);
  }, [conversationId]);

  const messages: Msg[] = convo.data?.messages ?? [];
  useEffect(() => {
    scroller.current?.scrollTo({ top: scroller.current.scrollHeight, behavior: "smooth" });
  }, [messages.length, pending, failed]);

  const send = useMutation({
    mutationFn: (text: string) => api.post<ChatReply>("/ai/chat", { conversationId: conversationId ?? undefined, message: text, provider: provider || undefined }),
    onMutate: (text) => {
      setPending(text);
      setFailed(null);
      setDraft("");
    },
    onSuccess: (r) => {
      setLastReply({ provider: r.provider, model: r.model, fallbackUsed: r.fallbackUsed });
      if (r.proposals.length) {
        toast.success(`${r.proposals.length} proposal${r.proposals.length > 1 ? "s" : ""} waiting for approval`, "Nothing changes until an admin approves it.");
        qc.invalidateQueries({ queryKey: ["proposals"] });
        qc.invalidateQueries({ queryKey: ["proposals-count"] });
      }
      qc.invalidateQueries({ queryKey: ["ai-conversations"] });
      if (r.conversationId !== conversationId) router.replace(`/assistant?c=${r.conversationId}`);
      return qc.invalidateQueries({ queryKey: ["ai-conversation", r.conversationId] });
    },
    onError: (e, text) => {
      setFailed({ text, error: errorMessage(e) });
      if (conversationId) qc.invalidateQueries({ queryKey: ["ai-conversation", conversationId] });
      qc.invalidateQueries({ queryKey: ["ai-conversations"] });
    },
    onSettled: () => setPending(null),
  });

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/ai/conversations/${id}`),
    onSuccess: (_d, id) => {
      toast.success("Conversation deleted");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["ai-conversations"] });
      if (id === conversationId) router.replace("/assistant");
    },
    onError: (e) => toast.error("Could not delete", errorMessage(e)),
  });

  const submit = (text = draft) => {
    const t = text.trim();
    if (!t || send.isPending) return;
    send.mutate(t);
  };

  const newChat = () => {
    router.replace("/assistant");
    setListOpen(false);
    setTimeout(() => input.current?.focus(), 0);
  };

  const providerLabel = (id: string) => status.data?.providers.find((p) => p.id === id)?.label ?? titleCase(id);
  const showEmpty = !conversationId && !pending;

  return (
    <div className="-mx-4 -mt-3 -mb-10 flex h-[calc(100dvh-3.5rem-var(--shell-banners,0px))] min-h-[480px] lg:-mx-8">
      {/* Conversation list */}
      <aside
        className={cn(
          "absolute inset-y-14 left-0 z-10 w-72 shrink-0 flex-col border-r border-line bg-surface lg:static lg:flex",
          listOpen ? "flex" : "hidden",
        )}
      >
        <div className="flex items-center gap-2 border-b border-line p-3">
          <Button variant="primary" size="sm" icon={<MessageSquarePlus className="size-4" />} onClick={newChat} className="flex-1">
            New chat
          </Button>
        </div>
        <div className="min-h-0 flex-1 overflow-y-auto p-2">
          {list.isLoading && <Skeleton className="h-24" />}
          {list.data?.length === 0 && <p className="px-2 py-6 text-center text-xs text-muted">No conversations yet.</p>}
          <ul className="space-y-0.5">
            {list.data?.map((c) => (
              <li key={c.id} className="group relative">
                <Link
                  href={`/assistant?c=${c.id}`}
                  onClick={() => setListOpen(false)}
                  className={cn("block rounded-md px-2.5 py-2 pr-8 hover:bg-gray-50", c.id === conversationId && "bg-brand-50 hover:bg-brand-50")}
                >
                  <span className="line-clamp-1 text-sm text-ink">{c.title}</span>
                  <span className="text-xs text-muted">
                    {relative(c.updatedAt)} · {providerLabel(c.provider).split(" ")[0]}
                  </span>
                </Link>
                <button
                  className="absolute right-1.5 top-2 hidden rounded p-1 text-muted hover:bg-gray-100 hover:text-bad group-hover:block focus:block"
                  aria-label={`Delete ${c.title}`}
                  onClick={() => setDeleting(c)}
                >
                  <Trash2 className="size-3.5" />
                </button>
              </li>
            ))}
          </ul>
        </div>
      </aside>

      {/* Chat */}
      <section className="flex min-w-0 flex-1 flex-col">
        <div className="flex items-center gap-2 border-b border-line bg-surface px-4 py-2.5">
          <button className="rounded-md p-1.5 text-muted hover:bg-gray-100 lg:hidden" onClick={() => setListOpen((v) => !v)} aria-label="Conversations">
            <PanelLeft className="size-4" />
          </button>
          <Bot className="size-4 text-brand-600" />
          <h1 className="min-w-0 flex-1 truncate text-sm font-semibold text-ink">{convo.data?.title ?? "AI assistant"}</h1>
          <label className="flex items-center gap-2 text-xs text-muted">
            <span className="hidden sm:inline">Model provider</span>
            <Select value={provider} onChange={(e) => setProvider(e.target.value)} className="h-8 w-56 text-xs" aria-label="AI provider">
              {(status.data?.providers ?? []).map((p) => (
                <option key={p.id} value={p.id} disabled={!p.configured}>
                  {p.id === "offline" ? "Offline analyst (dev)" : p.label}
                  {p.configured ? (p.id !== "offline" && p.defaultModel ? ` · ${p.defaultModel}` : "") : " — not configured"}
                </option>
              ))}
            </Select>
          </label>
        </div>

        <div ref={scroller} className="min-h-0 flex-1 overflow-y-auto bg-canvas">
          <div className="mx-auto max-w-3xl space-y-5 px-4 py-6">
            {status.data && !llmConfigured && (
              <Alert tone="warning" title="No LLM provider is configured">
                Set an API key and model on the API server (for example <code className="font-mono text-xs">ANTHROPIC_API_KEY</code> and{" "}
                <code className="font-mono text-xs">ANTHROPIC_MODEL</code>; OpenAI and Gemini work the same way). Until then the offline analyst answers from the same data tools without a language model (development only).
              </Alert>
            )}

            {showEmpty && <Welcome onPick={(p) => submit(p)} disabled={!provider || send.isPending} />}

            {conversationId && convo.isLoading && (
              <div className="space-y-3">
                <Skeleton className="ml-auto h-10 w-2/3" />
                <Skeleton className="h-32" />
              </div>
            )}

            {messages
              .filter((m) => m.role === "user" || m.role === "assistant")
              .map((m) => (m.role === "user" ? <UserBubble key={m.id} text={m.content} /> : <AssistantMessage key={m.id} m={m} proposalStatus={proposalStatus} />))}

            {pending && (
              <>
                <UserBubble text={pending} />
                <div className="flex items-center gap-2.5 text-sm text-muted">
                  <span className="grid size-7 place-items-center rounded-full bg-brand-50 text-brand-600">
                    <Sparkles className="size-4" />
                  </span>
                  <Spinner className="size-4" /> Reading your account data…
                </div>
              </>
            )}

            {failed && (
              <Alert
                tone="danger"
                title="The assistant could not answer"
                action={
                  <Button size="sm" onClick={() => submit(failed.text)}>
                    Retry
                  </Button>
                }
              >
                {failed.error}
              </Alert>
            )}
          </div>
        </div>

        <div className="border-t border-line bg-surface px-4 py-3">
          <form
            className="mx-auto flex max-w-3xl items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              submit();
            }}
          >
            <textarea
              ref={input}
              value={draft}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === "Enter" && !e.shiftKey && !e.nativeEvent.isComposing) {
                  e.preventDefault();
                  submit();
                }
              }}
              rows={Math.min(6, Math.max(1, draft.split("\n").length))}
              maxLength={8000}
              placeholder="Ask about spend, ROAS, campaigns or search terms…"
              aria-label="Message"
              className="min-h-10 flex-1 resize-none rounded-lg border border-line bg-surface px-3 py-2.5 text-sm text-ink placeholder:text-muted focus:border-brand-500 focus:outline-none focus:ring-2 focus:ring-brand-500/20"
            />
            <Button type="submit" variant="primary" className="size-10 shrink-0 p-0" disabled={!draft.trim() || !provider} loading={send.isPending} aria-label="Send">
              {!send.isPending && <ArrowUp className="size-4" />}
            </Button>
          </form>
          <p className="mx-auto mt-1.5 max-w-3xl text-[11px] text-muted">
            Answers come from synced AdControl data through read-only tools. Budget, status and keyword changes are only proposed and wait in{" "}
            <Link href="/approvals" className="underline hover:text-ink">
              Approvals
            </Link>
            .{lastReply?.fallbackUsed && <span className="text-warn"> {providerLabel(lastReply.provider)} answered because the selected provider failed.</span>}
          </p>
        </div>
      </section>

      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete conversation?"
        description={deleting?.title}
        size="sm"
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
              Delete
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">The transcript is removed. Proposals it created stay in Approvals.</p>
      </Dialog>
    </div>
  );
}

function Welcome({ onPick, disabled }: { onPick: (prompt: string) => void; disabled: boolean }) {
  return (
    <div className="pt-6">
      <div className="mb-6 text-center">
        <span className="mx-auto mb-3 grid size-11 place-items-center rounded-xl bg-brand-50 text-brand-600">
          <Sparkles className="size-5" />
        </span>
        <h2 className="text-lg font-semibold text-ink">Ask about your Meta and Google Ads</h2>
        <p className="mx-auto mt-1 max-w-lg text-sm text-muted">
          The assistant reads live AdControl data (campaigns, insights, search terms, keywords, recommendations), converts currencies the same way the dashboard does and cites the date range it used.
        </p>
      </div>
      <div className="grid gap-2 sm:grid-cols-2">
        {SUGGESTIONS.map((s) => (
          <button
            key={s.title}
            disabled={disabled}
            onClick={() => onPick(s.prompt)}
            className="rounded-lg border border-line bg-surface p-3 text-left transition hover:border-brand-300 hover:bg-brand-50/40 disabled:opacity-50"
          >
            <span className="block text-sm font-medium text-ink">{s.title}</span>
            <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{s.prompt}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

function UserBubble({ text }: { text: string }) {
  return (
    <div className="flex justify-end">
      <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-br-md bg-brand-600 px-3.5 py-2 text-sm text-white">{text}</div>
    </div>
  );
}

function AssistantMessage({ m, proposalStatus }: { m: Msg; proposalStatus: Map<string, string> }) {
  const tools = ((m.toolCalls ?? []) as ToolCall[]).filter((t) => t && typeof t.name === "string");
  const proposals = ((m.toolResults ?? []) as { proposals?: ProposalRef[] }[]).flatMap((r) => r?.proposals ?? []);
  const isError = m.content.startsWith("The AI provider request failed");
  return (
    <div className="flex gap-2.5">
      <span className={cn("mt-0.5 grid size-7 shrink-0 place-items-center rounded-full", isError ? "bg-bad/10 text-bad" : "bg-brand-50 text-brand-600")}>
        {isError ? <TriangleAlert className="size-4" /> : <Sparkles className="size-4" />}
      </span>
      <div className="min-w-0 flex-1 space-y-2.5">
        {tools.length > 0 && (
          <div className="flex flex-wrap gap-1.5">
            {tools.map((t, i) => (
              <span
                key={i}
                title={`${t.name} · ${t.durationMs} ms`}
                className={cn("inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px]", t.ok ? "bg-gray-100 text-muted" : "bg-bad/10 text-bad")}
              >
                <Wrench className="size-3" />
                {TOOL_LABELS[t.name] ?? titleCase(t.name)}
                {!t.ok && " (failed)"}
              </span>
            ))}
          </div>
        )}
        <div className={cn("rounded-2xl rounded-tl-md bg-surface px-4 py-3 text-ink ring-1 ring-line", isError && "text-bad")}>
          <Markdown text={m.content} />
        </div>
        {proposals.length > 0 && (
          <div className="space-y-1.5">
            {proposals.map((p) => {
              const st = proposalStatus.get(p.id) ?? "pending";
              return (
                <div key={p.id} className="flex items-center gap-2.5 rounded-lg border border-line bg-surface px-3 py-2">
                  <ClipboardCheck className="size-4 shrink-0 text-brand-600" />
                  <span className="min-w-0 flex-1 truncate text-sm text-ink">{p.summary}</span>
                  <Badge tone={st === "pending" ? "info" : st === "executed" ? "success" : st === "failed" ? "danger" : "neutral"}>{st === "pending" ? "Awaiting approval" : titleCase(st)}</Badge>
                  {st === "pending" && (
                    <Link href="/approvals" className="text-xs font-medium text-brand-600 hover:underline">
                      Review
                    </Link>
                  )}
                </div>
              );
            })}
          </div>
        )}
        <p className="text-[11px] text-muted">
          {relative(m.createdAt)}
          {!!m.inputTokens && ` · ${(m.inputTokens + (m.outputTokens ?? 0)).toLocaleString("en-US")} tokens`}
        </p>
      </div>
    </div>
  );
}

"use client";

import { changePasswordSchema, exchangeRateSchema, passwordSchema, settingsUpdateSchema } from "@adcontrol/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, CircleX, KeyRound, Plus, RefreshCw, Trash2, UserPlus } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState, type ReactNode } from "react";
import { useAppSettings } from "@/components/shell";
import { Alert, Badge, Button, Card, CardHeader, Dialog, Field, Input, KeyValue, PageHeader, Select, Skeleton, Tabs } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage, setCsrfToken } from "@/lib/api";
import { dateLabel, dateTime, relative, titleCase } from "@/lib/format";
import { useCan, useSession } from "@/lib/session";
import type { AiStatus, FxRate, Me, SystemStatus, User } from "@/lib/types";

type Tab = "general" | "safety" | "ai" | "sync" | "fx" | "notifications" | "users" | "system" | "account";
const TABS: { id: Tab; label: string; min?: "admin" | "analyst" }[] = [
  { id: "general", label: "General" },
  { id: "safety", label: "Safety limits" },
  { id: "ai", label: "AI" },
  { id: "sync", label: "Sync schedule" },
  { id: "fx", label: "Exchange rates" },
  { id: "notifications", label: "Notifications" },
  { id: "users", label: "Users", min: "admin" },
  { id: "system", label: "System", min: "analyst" },
  { id: "account", label: "My account" },
];
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD", "JPY"];
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Asia/Tokyo", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney", "UTC"];

export default function SettingsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Settings />
    </Suspense>
  );
}

function Settings() {
  const params = useSearchParams();
  const router = useRouter();
  const isAdmin = useCan("admin");
  const isAnalyst = useCan("analyst");
  const tabs = TABS.filter((t) => !t.min || (t.min === "admin" ? isAdmin : isAnalyst));
  const tab = (tabs.find((t) => t.id === params.get("tab"))?.id ?? "general") as Tab;
  return (
    <div className="space-y-5">
      <PageHeader title="Settings" description={isAdmin ? "Workspace configuration. Every change is recorded in the activity log." : "Workspace configuration is read-only for your role."} />
      <Tabs tabs={tabs.map((t) => ({ id: t.id, label: t.label }))} value={tab} onChange={(t) => router.replace(`/settings?tab=${t}`)} />
      <div className="max-w-4xl">
        {tab === "general" && <GeneralTab />}
        {tab === "safety" && <SafetyTab />}
        {tab === "ai" && <AiTab />}
        {tab === "sync" && <SyncTab />}
        {tab === "fx" && <FxTab />}
        {tab === "notifications" && <NotificationsTab />}
        {tab === "users" && <UsersTab />}
        {tab === "system" && <SystemTab />}
        {tab === "account" && <AccountTab />}
      </div>
    </div>
  );
}

// ------------------------------------------------------------------ shared save helper
function useSaveSettings() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (patch: Record<string, unknown>) => {
      const parsed = settingsUpdateSchema.safeParse(patch);
      if (!parsed.success) throw new Error(parsed.error.issues.map((i) => `${String(i.path[0])}: ${i.message}`).join("; "));
      return api.patch<{ changed: string[] }>("/settings", parsed.data);
    },
    onSuccess: (r) => {
      toast.success(r.changed.length ? "Settings saved" : "Nothing changed");
      qc.invalidateQueries({ queryKey: ["settings"] });
      qc.invalidateQueries({ queryKey: ["ai-status"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => toast.error("Could not save settings", errorMessage(e)),
  });
}

function Section({ title, description, children, footer }: { title: string; description?: ReactNode; children: ReactNode; footer?: ReactNode }) {
  return (
    <Card className="p-0">
      <CardHeader title={title} subtitle={description} />
      <div className="space-y-4 p-4">{children}</div>
      {footer && <div className="flex justify-end gap-2 border-t border-line px-4 py-3">{footer}</div>}
    </Card>
  );
}

const numOrNull = (v: string) => (v.trim() === "" ? null : Number(v));

// ------------------------------------------------------------------ general
function GeneralTab() {
  const s = useAppSettings();
  const isAdmin = useCan("admin");
  const save = useSaveSettings();
  const [currency, setCurrency] = useState("");
  const [tz, setTz] = useState("");
  useEffect(() => {
    if (s.data) {
      setCurrency(s.data.settings["reporting.currency"]);
      setTz(s.data.settings["reporting.timezone"]);
    }
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-48" />;
  const zones = TIMEZONES.includes(tz) ? TIMEZONES : [tz, ...TIMEZONES];
  return (
    <Section
      title="Reporting"
      description="Totals across accounts are converted into the reporting currency with the stored exchange rate for each day. Per-account figures always stay in the account's own currency."
      footer={
        isAdmin && (
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({ reportingCurrency: currency, reportingTimezone: tz })}>
            Save
          </Button>
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Reporting currency">
          <Select value={currency} onChange={(e) => setCurrency(e.target.value)} disabled={!isAdmin}>
            {CURRENCIES.map((c) => (
              <option key={c}>{c}</option>
            ))}
          </Select>
        </Field>
        <Field label="Reporting time zone" hint="Used for 'today' and date presets. Each account's data stays in its own time zone.">
          <Select value={tz} onChange={(e) => setTz(e.target.value)} disabled={!isAdmin}>
            {zones.map((z) => (
              <option key={z}>{z}</option>
            ))}
          </Select>
        </Field>
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ safety
function SafetyTab() {
  const s = useAppSettings();
  const isAdmin = useCan("admin");
  const save = useSaveSettings();
  const [v, setV] = useState({ maxIncrease: "", confirmPct: "", maxCampaign: "", confirmAbove: "", maxAccount: "" });
  useEffect(() => {
    if (!s.data) return;
    const st = s.data.settings;
    setV({
      maxIncrease: String(st["safety.maxBudgetIncreasePercent"]),
      confirmPct: String(st["safety.confirmChangesAbovePercent"]),
      maxCampaign: st["safety.maxCampaignDailyBudget"] == null ? "" : String(st["safety.maxCampaignDailyBudget"]),
      confirmAbove: st["safety.confirmBudgetAbove"] == null ? "" : String(st["safety.confirmBudgetAbove"]),
      maxAccount: st["safety.maxDailyAccountSpend"] == null ? "" : String(st["safety.maxDailyAccountSpend"]),
    });
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-72" />;
  const cur = s.data.settings["reporting.currency"];
  const kill = s.data.settings["automation.killSwitch"];
  return (
    <div className="space-y-4">
      {kill && <Alert tone="danger" title="The automation kill switch is on">Automated and AI-initiated changes are blocked. Manage it on the Automations page.</Alert>}
      <Section
        title="Budget safety limits"
        description={`Applied to every budget change: manual edits, bulk edits, approved proposals and automations. Money limits are in ${cur} and compared after converting the account currency.`}
        footer={
          isAdmin && (
            <Button
              variant="primary"
              loading={save.isPending}
              onClick={() =>
                save.mutate({
                  maxBudgetIncreasePercent: Number(v.maxIncrease),
                  confirmChangesAbovePercent: Number(v.confirmPct),
                  maxCampaignDailyBudget: numOrNull(v.maxCampaign),
                  confirmBudgetAbove: numOrNull(v.confirmAbove),
                  maxDailyAccountSpend: numOrNull(v.maxAccount),
                })
              }
            >
              Save limits
            </Button>
          )
        }
      >
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Maximum budget increase per change (%)" hint="Larger increases are blocked. Automations are also capped by their own rule settings.">
            <Input type="number" min={1} max={1000} value={v.maxIncrease} onChange={(e) => setV({ ...v, maxIncrease: e.target.value })} disabled={!isAdmin} />
          </Field>
          <Field label="Ask for confirmation above (%)" hint="Manual changes larger than this need a second confirmation.">
            <Input type="number" min={0} max={1000} value={v.confirmPct} onChange={(e) => setV({ ...v, confirmPct: e.target.value })} disabled={!isAdmin} />
          </Field>
          <Field label={`Maximum campaign daily budget (${cur})`} hint="Hard cap. Blank = no cap.">
            <Input type="number" min={0} value={v.maxCampaign} onChange={(e) => setV({ ...v, maxCampaign: e.target.value })} placeholder="No cap" disabled={!isAdmin} />
          </Field>
          <Field label={`Confirm budgets above (${cur})`} hint="Manual budgets above this need confirmation. Blank = off.">
            <Input type="number" min={0} value={v.confirmAbove} onChange={(e) => setV({ ...v, confirmAbove: e.target.value })} placeholder="Off" disabled={!isAdmin} />
          </Field>
          <Field label={`Maximum daily spend per account (${cur})`} hint="Sum of active daily budgets in one account. Manual changes above it need confirmation; automations are blocked.">
            <Input type="number" min={0} value={v.maxAccount} onChange={(e) => setV({ ...v, maxAccount: e.target.value })} placeholder="No cap" disabled={!isAdmin} />
          </Field>
        </div>
      </Section>
      <Alert tone="info" title="Always on">
        New campaigns, ad sets and ads are created paused. Every change is read back from the platform to verify it, and recorded in the activity log with before and after values. Shared budgets always need confirmation.
      </Alert>
    </div>
  );
}

// ------------------------------------------------------------------ AI
function AiTab() {
  const isAdmin = useCan("admin");
  const status = useQuery({ queryKey: ["ai-status"], queryFn: () => api.get<AiStatus>("/ai/status") });
  const save = useSaveSettings();
  const [provider, setProvider] = useState("");
  const [model, setModel] = useState("");
  useEffect(() => {
    if (status.data) {
      setProvider(status.data.selected);
      setModel(status.data.model ?? "");
    }
  }, [status.data]);
  if (!status.data) return <Skeleton className="h-64" />;
  const selected = status.data.providers.find((p) => p.id === provider);
  return (
    <Section
      title="AI assistant provider"
      description="API keys are read from server environment variables and never stored in the database or sent to the browser. If the selected provider fails, the assistant falls back to another configured one and says so."
      footer={
        isAdmin && (
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({ aiProvider: provider, aiModel: model.trim() || null })}>
            Save
          </Button>
        )
      }
    >
      <div className="grid gap-2 sm:grid-cols-2">
        {status.data.providers.map((p) => (
          <label key={p.id} className={`flex cursor-pointer items-start gap-3 rounded-lg border p-3 ${provider === p.id ? "border-brand-500 bg-brand-50/50" : "border-line"} ${!isAdmin ? "cursor-default" : ""}`}>
            <input type="radio" name="provider" className="mt-1 accent-brand-600" checked={provider === p.id} disabled={!isAdmin} onChange={() => (setProvider(p.id), setModel(p.id === status.data?.selected ? (status.data?.model ?? "") : ""))} />
            <span className="min-w-0 flex-1">
              <span className="flex items-center gap-2 text-sm font-medium text-ink">
                {p.label}
                {p.configured ? <Badge tone="success">Ready</Badge> : <Badge tone="neutral">Not configured</Badge>}
              </span>
              <span className="block text-xs text-muted">{p.defaultModel ? `Model: ${p.defaultModel}` : "No model set"}</span>
              {p.missing.length > 0 && <span className="block text-xs text-warn">Missing: {p.missing.join(", ")}</span>}
            </span>
          </label>
        ))}
      </div>
      {selected && !selected.configured && (
        <Alert tone="warning">
          {selected.label} is not ready{selected.missing.length ? `: set ${selected.missing.join(" and ")} on the API server` : ""}
          {!selected.hasKey ? "" : " or enter a model ID below"}. Until then the assistant uses another configured provider.
        </Alert>
      )}
      <Field label="Model ID" hint="Overrides the provider's *_MODEL environment variable for the selected provider. Use a model ID from the provider's documentation.">
        <Input value={model} onChange={(e) => setModel(e.target.value)} placeholder={selected?.defaultModel ?? "Model ID"} maxLength={100} disabled={!isAdmin || provider === "offline"} />
      </Field>
      <p className="text-xs text-muted">The assistant reads data through read-only tools. Status, budget and keyword changes it suggests become proposals that an admin approves on the Approvals page.</p>
    </Section>
  );
}

// ------------------------------------------------------------------ sync
const SYNC_FIELDS = [
  { key: "structureMinutes", label: "Campaign structure", unit: "minutes", min: 5, max: 1440, hint: "Campaigns, ad sets / ad groups, ads, statuses and budgets." },
  { key: "insightsRecentHours", label: "Recent insights (last 3 days)", unit: "hours", min: 1, max: 48, hint: "Today's numbers are preliminary and change until the day closes." },
  { key: "insightsYesterdayHours", label: "Yesterday's insights", unit: "hours", min: 1, max: 24, hint: "Re-pulled until finalised." },
  { key: "creativesHours", label: "Creatives", unit: "hours", min: 1, max: 168, hint: "Ad creatives, images and video thumbnails." },
  { key: "accountStatusHours", label: "Account status", unit: "hours", min: 1, max: 168, hint: "Disabled accounts, payment and policy issues." },
  { key: "reconciliationDays", label: "Reconciliation window", unit: "days back", min: 7, max: 90, hint: "Nightly re-fetch of this many days to catch late conversions and corrections." },
] as const;

function SyncTab() {
  const s = useAppSettings();
  const isAdmin = useCan("admin");
  const save = useSaveSettings();
  const [v, setV] = useState<Record<string, string>>({});
  useEffect(() => {
    if (s.data) setV(Object.fromEntries(Object.entries(s.data.settings["sync.schedules"]).map(([k, n]) => [k, String(n)])));
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-72" />;
  return (
    <Section
      title="Sync schedule"
      description="How often managed accounts are refreshed. Shorter intervals use more API quota (Meta rate limits per app and account; Google Ads daily operations per developer token)."
      footer={
        isAdmin && (
          <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({ syncSchedules: Object.fromEntries(Object.entries(v).map(([k, n]) => [k, Number(n)])) })}>
            Save schedule
          </Button>
        )
      }
    >
      <div className="grid gap-4 sm:grid-cols-2">
        {SYNC_FIELDS.map((f) => (
          <Field key={f.key} label={`${f.label} (every N ${f.unit})`} hint={f.hint}>
            <Input type="number" min={f.min} max={f.max} value={v[f.key] ?? ""} onChange={(e) => setV({ ...v, [f.key]: e.target.value })} disabled={!isAdmin} />
          </Field>
        ))}
      </div>
    </Section>
  );
}

// ------------------------------------------------------------------ exchange rates
function FxTab() {
  const isAdmin = useCan("admin");
  const toast = useToast();
  const qc = useQueryClient();
  const s = useAppSettings();
  const rates = useQuery({ queryKey: ["fx-rates"], queryFn: () => api.get<FxRate[]>("/fx/rates") });
  const [form, setForm] = useState({ baseCurrency: "USD", quoteCurrency: "INR", rate: "", rateDate: new Date().toISOString().slice(0, 10) });
  const [err, setErr] = useState<string | null>(null);
  const reporting = s.data?.settings["reporting.currency"] ?? "INR";
  const refresh = useMutation({
    mutationFn: () => api.post<{ stored: number; date: string }>("/fx/refresh"),
    onSuccess: (r) => {
      toast.success("Exchange rates refreshed", `${r.stored} rates for ${r.date}.`);
      qc.invalidateQueries({ queryKey: ["fx-rates"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => toast.error("Refresh failed", errorMessage(e)),
  });
  const add = useMutation({
    mutationFn: () => {
      const parsed = exchangeRateSchema.safeParse({ ...form, rate: Number(form.rate) });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid rate");
      if (parsed.data.baseCurrency === parsed.data.quoteCurrency) throw new Error("Base and quote currency must differ");
      return api.post("/fx/rates", parsed.data);
    },
    onSuccess: () => {
      toast.success("Rate saved");
      setForm({ ...form, rate: "" });
      setErr(null);
      qc.invalidateQueries({ queryKey: ["fx-rates"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => setErr(errorMessage(e)),
  });
  const del = useMutation({
    mutationFn: (id: string) => api.delete(`/fx/rates/${id}`),
    onSuccess: () => {
      toast.success("Rate deleted");
      qc.invalidateQueries({ queryKey: ["fx-rates"] });
    },
    onError: (e) => toast.error("Could not delete", errorMessage(e)),
  });
  // Latest rate per pair that involves the reporting currency or USD.
  const latest = useMemo(() => {
    const seen = new Set<string>();
    return (rates.data ?? []).filter((r) => {
      const k = `${r.baseCurrency}/${r.quoteCurrency}`;
      if (seen.has(k)) return false;
      seen.add(k);
      return CURRENCIES.includes(r.baseCurrency) && CURRENCIES.includes(r.quoteCurrency);
    });
  }, [rates.data]);
  const newest = rates.data?.[0]?.rateDate;
  const stale = newest ? Date.now() - new Date(newest).getTime() > 5 * 86400_000 : true;
  return (
    <div className="space-y-4">
      {stale && (
        <Alert tone="warning" title="Exchange rates may be stale">
          The newest stored rate is {newest ? dateLabel(newest) : "missing"}. Cross-currency totals use the latest rate on or before each day and show its date.
        </Alert>
      )}
      <Section
        title="Exchange rates"
        description={`Rates are refreshed every 6 hours from the configured feed (European Central Bank reference rates by default). Totals in ${reporting} use the rate for each day, or the most recent earlier rate. Manual rates override the feed for their date.`}
      >
        <div className="flex flex-wrap items-center gap-2">
          {isAdmin && (
            <Button icon={<RefreshCw className="size-4" />} loading={refresh.isPending} onClick={() => refresh.mutate()}>
              Refresh from feed
            </Button>
          )}
          <span className="text-xs text-muted">Newest rate: {newest ? dateLabel(newest) : "none"}</span>
        </div>
        {rates.isLoading ? (
          <Skeleton className="h-40" />
        ) : (
          <div className="max-h-96 overflow-y-auto rounded-lg ring-1 ring-line">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-gray-50 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Pair</th>
                  <th className="px-3 py-2 text-right font-medium">Rate</th>
                  <th className="px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Source</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {latest.map((r) => (
                  <tr key={r.id}>
                    <td className="px-3 py-2 font-medium text-ink">
                      1 {r.baseCurrency} → {r.quoteCurrency}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{Number(r.rate).toLocaleString("en-US", { maximumFractionDigits: 6 })}</td>
                    <td className="px-3 py-2 text-muted">{dateLabel(r.rateDate)}</td>
                    <td className="px-3 py-2">
                      <Badge tone={r.source === "manual" ? "info" : "neutral"}>{titleCase(r.source)}</Badge>
                    </td>
                    <td className="px-3 py-2 text-right">
                      {isAdmin && r.source === "manual" && (
                        <button className="rounded p-1 text-muted hover:text-bad" aria-label={`Delete ${r.baseCurrency}/${r.quoteCurrency} rate`} onClick={() => del.mutate(r.id)}>
                          <Trash2 className="size-3.5" />
                        </button>
                      )}
                    </td>
                  </tr>
                ))}
                {!latest.length && (
                  <tr>
                    <td colSpan={5} className="px-3 py-6 text-center text-muted">
                      No rates stored yet.
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        )}
      </Section>
      {isAdmin && (
        <Section title="Add a manual rate" description="Use when the feed is unavailable or your finance team uses a fixed rate.">
          <div className="grid items-end gap-3 sm:grid-cols-5">
            <Field label="1 unit of">
              <Select value={form.baseCurrency} onChange={(e) => setForm({ ...form, baseCurrency: e.target.value })}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field label="equals">
              <Input type="number" min={0} step="any" value={form.rate} onChange={(e) => setForm({ ...form, rate: e.target.value })} placeholder="84.50" />
            </Field>
            <Field label="of">
              <Select value={form.quoteCurrency} onChange={(e) => setForm({ ...form, quoteCurrency: e.target.value })}>
                {CURRENCIES.map((c) => (
                  <option key={c}>{c}</option>
                ))}
              </Select>
            </Field>
            <Field label="on">
              <Input type="date" value={form.rateDate} onChange={(e) => setForm({ ...form, rateDate: e.target.value })} />
            </Field>
            <Button variant="primary" icon={<Plus className="size-4" />} loading={add.isPending} disabled={!form.rate} onClick={() => add.mutate()}>
              Save rate
            </Button>
          </div>
          {err && <Alert tone="danger">{err}</Alert>}
        </Section>
      )}
    </div>
  );
}

// ------------------------------------------------------------------ notifications
function NotificationsTab() {
  const s = useAppSettings();
  const isAdmin = useCan("admin");
  const save = useSaveSettings();
  const [url, setUrl] = useState("");
  useEffect(() => {
    if (s.data) setUrl(s.data.settings["notifications.webhookUrl"] ?? "");
  }, [s.data]);
  if (!s.data) return <Skeleton className="h-48" />;
  return (
    <Section
      title="Notification webhook"
      description="AdControl posts every notification (sync failures, token expiry, disapprovals, automation runs, scheduled reports) as JSON to this URL. Works with Slack/Teams incoming webhooks or your own endpoint. Deliveries are retried with backoff."
      footer={
        isAdmin && (
          <>
            {s.data.settings["notifications.webhookUrl"] && (
              <Button onClick={() => (setUrl(""), save.mutate({ notificationWebhookUrl: null }))}>Remove</Button>
            )}
            <Button variant="primary" loading={save.isPending} onClick={() => save.mutate({ notificationWebhookUrl: url.trim() || null })}>
              Save
            </Button>
          </>
        )
      }
    >
      <Field label="Webhook URL" hint="HTTPS is required in production. The URL is treated as a secret and is only visible to admins.">
        <Input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://hooks.slack.com/services/…" disabled={!isAdmin} inputMode="url" />
      </Field>
      <p className="text-xs text-muted">In-app notifications appear under the bell icon regardless of this setting.</p>
    </Section>
  );
}

// ------------------------------------------------------------------ users
const ROLE_HELP: Record<User["role"], string> = {
  owner: "Everything, including user management",
  admin: "Connections, settings, approvals and all changes",
  analyst: "Reports, sync, campaign edits within safety limits",
  viewer: "Read-only dashboards and reports",
};

function UsersTab() {
  const me = useSession();
  const isOwner = useCan("owner");
  const toast = useToast();
  const qc = useQueryClient();
  const users = useQuery({ queryKey: ["users"], queryFn: () => api.get<User[]>("/users") });
  const [adding, setAdding] = useState(false);
  const [resetting, setResetting] = useState<User | null>(null);
  const [deleting, setDeleting] = useState<User | null>(null);
  const update = useMutation({
    mutationFn: ({ id, patch }: { id: string; patch: Record<string, unknown> }) => api.patch(`/users/${id}`, patch),
    onSuccess: () => {
      toast.success("User updated", "Their sessions were signed out.");
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error("Could not update user", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/users/${id}`),
    onSuccess: () => {
      toast.success("User removed");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["users"] });
    },
    onError: (e) => toast.error("Could not remove user", errorMessage(e)),
  });
  return (
    <div className="space-y-4">
      <Section title="Users" description={isOwner ? "Owners manage users. Changing a role or resetting a password signs the user out everywhere." : "Only owners can add or change users."}>
        {isOwner && (
          <div>
            <Button variant="primary" icon={<UserPlus className="size-4" />} onClick={() => setAdding(true)}>
              Add user
            </Button>
          </div>
        )}
        {users.isLoading ? (
          <Skeleton className="h-32" />
        ) : (
          <div className="overflow-x-auto rounded-lg ring-1 ring-line">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 text-xs text-muted">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">User</th>
                  <th className="px-3 py-2 text-left font-medium">Role</th>
                  <th className="px-3 py-2 text-left font-medium">Last sign-in</th>
                  <th />
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {users.data?.map((u) => (
                  <tr key={u.id}>
                    <td className="px-3 py-2.5">
                      <span className="block font-medium text-ink">
                        {u.name} {u.id === me.user.id && <span className="text-xs font-normal text-muted">(you)</span>}
                      </span>
                      <span className="block text-xs text-muted">{u.email}</span>
                      {u.lockedUntil && new Date(u.lockedUntil) > new Date() && <span className="text-xs text-bad">Locked until {dateTime(u.lockedUntil)} after failed sign-ins</span>}
                    </td>
                    <td className="px-3 py-2.5">
                      {isOwner && u.id !== me.user.id ? (
                        <Select value={u.role} onChange={(e) => update.mutate({ id: u.id, patch: { role: e.target.value } })} className="h-8 w-32 py-0 text-sm" aria-label={`Role for ${u.name}`}>
                          {(["owner", "admin", "analyst", "viewer"] as const).map((r) => (
                            <option key={r} value={r}>
                              {titleCase(r)}
                            </option>
                          ))}
                        </Select>
                      ) : (
                        <Badge tone="brand">{titleCase(u.role)}</Badge>
                      )}
                    </td>
                    <td className="px-3 py-2.5 text-muted">{u.lastLoginAt ? relative(u.lastLoginAt) : "never"}</td>
                    <td className="px-3 py-2.5 text-right">
                      {isOwner && (
                        <span className="inline-flex gap-1">
                          <Button size="sm" variant="ghost" icon={<KeyRound className="size-3.5" />} onClick={() => setResetting(u)}>
                            Reset password
                          </Button>
                          {u.id !== me.user.id && (
                            <button className="rounded p-1.5 text-muted hover:bg-bad-soft hover:text-bad" aria-label={`Remove ${u.name}`} onClick={() => setDeleting(u)}>
                              <Trash2 className="size-4" />
                            </button>
                          )}
                        </span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        <ul className="grid gap-1 text-xs text-muted sm:grid-cols-2">
          {Object.entries(ROLE_HELP).map(([r, h]) => (
            <li key={r}>
              <b className="font-medium text-ink-2">{titleCase(r)}</b>: {h}
            </li>
          ))}
        </ul>
      </Section>
      <AddUserDialog open={adding} onClose={() => setAdding(false)} />
      <ResetPasswordDialog user={resetting} onClose={() => setResetting(null)} />
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Remove ${deleting?.name ?? "user"}?`}
        description="They are signed out and can no longer sign in. Their past actions stay in the activity log."
        size="sm"
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting.id)}>
              Remove user
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{deleting?.email}</p>
      </Dialog>
    </div>
  );
}

function AddUserDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ name: "", email: "", role: "analyst", password: "" });
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setF({ name: "", email: "", role: "analyst", password: "" });
      setErr(null);
    }
  }, [open]);
  const pw = passwordSchema.safeParse(f.password);
  const save = useMutation({
    mutationFn: () => api.post("/users", f),
    onSuccess: () => {
      toast.success("User added", "Share the temporary password securely and ask them to change it after signing in.");
      qc.invalidateQueries({ queryKey: ["users"] });
      onClose();
    },
    onError: (e) => setErr(errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add user"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!f.name.trim() || !f.email.includes("@") || !pw.success} onClick={() => save.mutate()}>
            Add user
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Name" required>
            <Input value={f.name} onChange={(e) => setF({ ...f, name: e.target.value })} maxLength={120} />
          </Field>
          <Field label="Email" required>
            <Input type="email" value={f.email} onChange={(e) => setF({ ...f, email: e.target.value })} autoComplete="off" />
          </Field>
        </div>
        <Field label="Role" hint={ROLE_HELP[f.role as User["role"]]}>
          <Select value={f.role} onChange={(e) => setF({ ...f, role: e.target.value })}>
            {(["viewer", "analyst", "admin", "owner"] as const).map((r) => (
              <option key={r} value={r}>
                {titleCase(r)}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Temporary password" required error={f.password && !pw.success ? pw.error.issues[0]?.message : undefined} hint="At least 12 characters with upper- and lower-case letters and a number.">
          <Input type="password" value={f.password} onChange={(e) => setF({ ...f, password: e.target.value })} autoComplete="new-password" />
        </Field>
        {err && <Alert tone="danger">{err}</Alert>}
      </div>
    </Dialog>
  );
}

function ResetPasswordDialog({ user, onClose }: { user: User | null; onClose: () => void }) {
  const toast = useToast();
  const [pw, setPw] = useState("");
  useEffect(() => setPw(""), [user]);
  const valid = passwordSchema.safeParse(pw);
  const save = useMutation({
    mutationFn: () => api.patch(`/users/${user!.id}`, { password: pw }),
    onSuccess: () => {
      toast.success("Password reset", `${user?.name} was signed out everywhere and any lockout was cleared.`);
      onClose();
    },
    onError: (e) => toast.error("Could not reset password", errorMessage(e)),
  });
  return (
    <Dialog
      open={!!user}
      onClose={onClose}
      title={`Reset password for ${user?.name ?? ""}`}
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!valid.success} onClick={() => save.mutate()}>
            Reset password
          </Button>
        </>
      }
    >
      <Field label="New temporary password" error={pw && !valid.success ? valid.error.issues[0]?.message : undefined}>
        <Input type="password" value={pw} onChange={(e) => setPw(e.target.value)} autoComplete="new-password" />
      </Field>
    </Dialog>
  );
}

// ------------------------------------------------------------------ system
function SystemTab() {
  const q = useQuery({ queryKey: ["system-status"], queryFn: () => api.get<SystemStatus>("/system/status"), refetchInterval: 15_000 });
  if (q.isLoading) return <Skeleton className="h-72" />;
  if (q.error || !q.data) return <Alert tone="danger">{errorMessage(q.error)}</Alert>;
  const d = q.data;
  const queues = Object.entries(d.queues as Record<string, Record<string, number>>).filter(([, v]) => typeof v === "object");
  return (
    <div className="space-y-4">
      <Section title="Health" description={`Version ${d.version} · ${d.environment} · checked ${dateTime(d.time)}`}>
        <ul className="grid gap-2 sm:grid-cols-2">
          {[...d.checks.map((c) => ({ name: titleCase(c.name), ok: c.ok, detail: `${c.latencyMs ?? "–"} ms${c.detail ? ` · ${c.detail}` : ""}` })), { name: "Background workers", ok: d.worker.healthy, detail: d.worker.lastHeartbeat ? `Heartbeat ${relative(new Date(Number(d.worker.lastHeartbeat)).toISOString())}` : "No heartbeat" }].map((c) => (
            <li key={c.name} className="flex items-center gap-2.5 rounded-lg px-3 py-2.5 ring-1 ring-line">
              {c.ok ? <CheckCircle2 className="size-4 text-good" /> : <CircleX className="size-4 text-bad" />}
              <span className="text-sm font-medium text-ink">{c.name}</span>
              <span className="ml-auto text-xs text-muted">{c.detail}</span>
            </li>
          ))}
        </ul>
      </Section>
      <Section title="Advertising APIs">
        <KeyValue
          items={d.providers.map((p) => ({
            label: p.platform === "meta" ? "Meta Marketing API" : "Google Ads API",
            value: (
              <span className="flex flex-wrap items-center gap-2">
                <Badge tone={p.mode === "live" ? "success" : "warning"}>{p.mode === "live" ? "Live" : "Sandbox"}</Badge>
                {p.apiVersion}
                {!p.configured && <span className="text-xs text-bad">missing {p.missing.join(", ")}</span>}
              </span>
            ),
          }))}
        />
      </Section>
      <Section title="Job queues" description="Failed jobs are retried with exponential backoff. Jobs that exhaust their retries are copied to the dead-letter queue.">
        <div className="overflow-x-auto rounded-lg ring-1 ring-line">
          <table className="w-full text-sm">
            <thead className="bg-gray-50 text-xs text-muted">
              <tr>
                {["Queue", "Waiting", "Active", "Delayed", "Completed", "Failed"].map((h, i) => (
                  <th key={h} className={`px-3 py-2 font-medium ${i ? "text-right" : "text-left"}`}>
                    {h}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-line tabular-nums">
              {queues.map(([name, c]) => (
                <tr key={name}>
                  <td className="px-3 py-2 font-medium text-ink">{name}</td>
                  <td className="px-3 py-2 text-right">{c.waiting ?? 0}</td>
                  <td className="px-3 py-2 text-right">{c.active ?? 0}</td>
                  <td className="px-3 py-2 text-right">{c.delayed ?? 0}</td>
                  <td className="px-3 py-2 text-right text-muted">{c.completed ?? 0}</td>
                  <td className={`px-3 py-2 text-right ${c.failed ? "font-medium text-bad" : ""}`}>{c.failed ?? 0}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Section>
    </div>
  );
}

// ------------------------------------------------------------------ my account
function AccountTab() {
  const me = useSession();
  const toast = useToast();
  const qc = useQueryClient();
  const [f, setF] = useState({ currentPassword: "", newPassword: "", confirm: "" });
  const pw = passwordSchema.safeParse(f.newPassword);
  const mismatch = f.confirm && f.confirm !== f.newPassword;
  const save = useMutation({
    mutationFn: () => {
      const parsed = changePasswordSchema.safeParse({ currentPassword: f.currentPassword, newPassword: f.newPassword });
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid password");
      return api.post<Me>("/auth/password", parsed.data);
    },
    onSuccess: (r) => {
      if (r?.csrfToken) setCsrfToken(r.csrfToken);
      qc.setQueryData(["me"], r);
      setF({ currentPassword: "", newPassword: "", confirm: "" });
      toast.success("Password changed", "Your other sessions were signed out.");
    },
    onError: (e) => toast.error("Could not change password", errorMessage(e)),
  });
  return (
    <div className="space-y-4">
      <Section title="Profile">
        <KeyValue
          items={[
            { label: "Name", value: me.user.name },
            { label: "Email", value: me.user.email },
            { label: "Role", value: titleCase(me.user.role) },
          ]}
        />
      </Section>
      <Section
        title="Change password"
        description="Changing your password signs out every other session."
        footer={
          <Button variant="primary" loading={save.isPending} disabled={!f.currentPassword || !pw.success || f.confirm !== f.newPassword} onClick={() => save.mutate()}>
            Change password
          </Button>
        }
      >
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Current password">
            <Input type="password" value={f.currentPassword} onChange={(e) => setF({ ...f, currentPassword: e.target.value })} autoComplete="current-password" />
          </Field>
          <Field label="New password" error={f.newPassword && !pw.success ? pw.error.issues[0]?.message : undefined}>
            <Input type="password" value={f.newPassword} onChange={(e) => setF({ ...f, newPassword: e.target.value })} autoComplete="new-password" />
          </Field>
          <Field label="Confirm new password" error={mismatch ? "Passwords don't match" : undefined}>
            <Input type="password" value={f.confirm} onChange={(e) => setF({ ...f, confirm: e.target.value })} autoComplete="new-password" />
          </Field>
        </div>
      </Section>
    </div>
  );
}

"use client";

import { DATE_PRESET_LABELS, DATE_PRESETS, type DatePreset } from "@adcontrol/shared";
import { REPORT_DIMENSIONS, REPORT_METRICS, reportConfigSchema, savedReportSchema, type ReportConfig } from "@adcontrol/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { CalendarClock, Download, FileBarChart, Play, Plus, Save, Trash2, X } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { DataTable } from "@/components/data-table";
import { useAccounts, useBrands } from "@/components/filter-bar";
import { CurrencyNote } from "@/components/metrics";
import { Alert, Badge, Button, Card, CardHeader, Dialog, EmptyState, Field, Input, PageHeader, Segmented, Select, Skeleton, Textarea } from "@/components/ui/core";
import { MultiSelect } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, dateTime, money, num, pct, ratio, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { ReportResult, SavedReport } from "@/lib/types";

type Dim = (typeof REPORT_DIMENSIONS)[number];
type Metric = (typeof REPORT_METRICS)[number];
type Row = Record<string, string | number | null>;
type SavedDetail = SavedReport & { config: ReportConfig; versions: { version: number; createdAt: string }[] };

const DIM_LABELS: Record<Dim, string> = { date: "Day", week: "Week", month: "Month", platform: "Platform", brand: "Brand", account: "Ad account", campaign: "Campaign", objective: "Objective" };
const METRIC_LABELS: Record<Metric, string> = {
  spend: "Spend",
  impressions: "Impressions",
  clicks: "Clicks",
  conversions: "Conversions",
  conversionValue: "Conv. value",
  ctr: "CTR",
  cpc: "CPC",
  cpm: "CPM",
  cpa: "CPA",
  roas: "ROAS",
  conversionRate: "Conv. rate",
};
const MONEY = new Set<Metric>(["spend", "conversionValue", "cpc", "cpm", "cpa"]);
const PERCENT = new Set<Metric>(["ctr", "conversionRate"]);

const DEFAULT_CONFIG: ReportConfig = {
  dimensions: ["platform", "campaign"],
  metrics: ["spend", "clicks", "conversions", "cpa", "conversionValue", "roas"],
  preset: "last_30d",
  platforms: [],
  brandIds: [],
  accountIds: [],
  sortBy: "spend",
  sortDir: "desc",
  limit: 500,
};

function fmtMetric(m: Metric, v: number | null | undefined, currency: string) {
  if (MONEY.has(m)) return money(v, currency);
  if (PERCENT.has(m)) return pct(v);
  if (m === "roas") return ratio(v);
  if (m === "conversions") return num(v, false, 1);
  return num(v);
}

export default function ReportsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Reports />
    </Suspense>
  );
}

function Reports() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const toast = useToast();
  const canEdit = useCan("analyst");
  const savedId = params.get("r");
  const [config, setConfig] = useState<ReportConfig>(DEFAULT_CONFIG);
  const [ran, setRan] = useState<ReportConfig | null>(null);
  const [saveOpen, setSaveOpen] = useState<"new" | "update" | null>(null);
  const [deleting, setDeleting] = useState<SavedReport | null>(null);

  const list = useQuery({ queryKey: ["saved-reports"], queryFn: () => api.get<SavedReport[]>("/reports/saved") });
  const saved = useQuery({ queryKey: ["saved-report", savedId], queryFn: () => api.get<SavedDetail>(`/reports/saved/${savedId}`), enabled: !!savedId });

  useEffect(() => {
    if (saved.data?.config) {
      const c = { ...DEFAULT_CONFIG, ...saved.data.config };
      setConfig(c);
      setRan(c);
    }
  }, [saved.data]);
  useEffect(() => {
    if (!savedId) setRan((r) => r ?? DEFAULT_CONFIG);
  }, [savedId]);

  const valid = reportConfigSchema.safeParse(config);
  const result = useQuery({
    queryKey: ["report-run", ran],
    queryFn: () => api.post<ReportResult>("/reports/run", ran),
    enabled: !!ran,
    placeholderData: (p) => p,
  });
  const dirty = !!ran && JSON.stringify(ran) !== JSON.stringify(config);
  const savedDirty = !!saved.data && JSON.stringify({ ...DEFAULT_CONFIG, ...saved.data.config }) !== JSON.stringify(config);

  const set = (patch: Partial<ReportConfig>) => setConfig((c) => ({ ...c, ...patch }));
  const run = () => {
    if (!valid.success) return toast.error("Report is not valid", valid.error.issues[0]?.message);
    setRan(valid.data);
  };
  const exportCsv = async () => {
    try {
      if (savedId && !savedDirty) await api.download(`/reports/saved/${savedId}/export.csv`, undefined, `${saved.data?.name ?? "report"}.csv`, "GET");
      else await api.download("/reports/export", ran ?? config, "adcontrol-report.csv");
    } catch (e) {
      toast.error("Export failed", errorMessage(e));
    }
  };

  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/reports/saved/${id}`),
    onSuccess: (_d, id) => {
      toast.success("Report deleted");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["saved-reports"] });
      if (id === savedId) router.replace("/reports");
    },
    onError: (e) => toast.error("Could not delete", errorMessage(e)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Reports"
        description="Build a report from any dimensions and metrics, save it with its filters, schedule it, and export CSV. Money columns are converted to one reporting currency."
        actions={
          <Button icon={<Plus className="size-4" />} onClick={() => (router.replace("/reports"), setConfig(DEFAULT_CONFIG), setRan(DEFAULT_CONFIG))}>
            New report
          </Button>
        }
      />
      <div className="grid gap-5 xl:grid-cols-[260px_minmax(0,1fr)]">
        <Card className="h-fit overflow-hidden p-0">
          <div className="border-b border-line px-4 py-3 text-sm font-semibold text-ink">Saved reports</div>
          {list.isLoading && <Skeleton className="m-3 h-20" />}
          {list.data?.length === 0 && <p className="px-4 py-6 text-center text-xs text-muted">No saved reports yet. Build one and click Save.</p>}
          <ul className="max-h-[60vh] divide-y divide-line overflow-y-auto">
            {list.data?.map((r) => (
              <li key={r.id} className={cn("group relative", r.id === savedId && "bg-brand-50")}>
                <button className="block w-full px-4 py-2.5 pr-9 text-left hover:bg-gray-50" onClick={() => router.replace(`/reports?r=${r.id}`)}>
                  <span className="line-clamp-1 text-sm font-medium text-ink">{r.name}</span>
                  <span className="flex items-center gap-1 text-xs text-muted">
                    <span>v{r.version}</span>
                    {r.schedule && (
                      <>
                        <span>·</span>
                        <CalendarClock className="size-3" />
                        <span>{titleCase(r.schedule)}</span>
                      </>
                    )}
                    <span>·</span>
                    <span>{r.lastRunAt ? `run ${relative(r.lastRunAt)}` : "never run"}</span>
                  </span>
                </button>
                {canEdit && (
                  <button className="absolute right-2 top-3 hidden rounded p-1 text-muted hover:bg-gray-100 hover:text-bad group-hover:block focus:block" aria-label={`Delete ${r.name}`} onClick={() => setDeleting(r)}>
                    <Trash2 className="size-3.5" />
                  </button>
                )}
              </li>
            ))}
          </ul>
        </Card>

        <div className="min-w-0 space-y-4">
          <Card>
            <CardHeader
              title={saved.data ? saved.data.name : "Report builder"}
              subtitle={
                saved.data
                  ? `Version ${saved.data.version} · saved ${dateTime(saved.data.updatedAt)}${saved.data.schedule ? ` · runs ${saved.data.schedule}` : ""}${saved.data.description ? ` · ${saved.data.description}` : ""}`
                  : "Choose what to group by, which metrics to show and the filters to apply."
              }
              actions={
                <div className="flex gap-2">
                  {canEdit && saved.data && (
                    <Button size="sm" icon={<Save className="size-4" />} disabled={!valid.success} onClick={() => setSaveOpen("update")}>
                      {savedDirty ? "Save changes" : "Edit details"}
                    </Button>
                  )}
                  {canEdit && (
                    <Button size="sm" icon={<Save className="size-4" />} disabled={!valid.success} onClick={() => setSaveOpen("new")}>
                      {saved.data ? "Save as new" : "Save"}
                    </Button>
                  )}
                  <Button size="sm" variant="primary" icon={<Play className="size-4" />} disabled={!valid.success} onClick={run}>
                    {dirty ? "Run updated report" : "Run"}
                  </Button>
                </div>
              }
            />
            <Builder config={config} set={set} />
          </Card>

          {ran && (
            <ResultTable
              config={ran}
              result={result.data}
              loading={result.isLoading}
              error={result.error ? errorMessage(result.error) : null}
              stale={dirty}
              onExport={exportCsv}
            />
          )}
        </div>
      </div>

      <SaveDialog
        mode={saveOpen}
        onClose={() => setSaveOpen(null)}
        config={config}
        existing={saveOpen === "update" ? saved.data ?? null : null}
        onSaved={(id) => {
          qc.invalidateQueries({ queryKey: ["saved-reports"] });
          qc.invalidateQueries({ queryKey: ["saved-report", id] });
          router.replace(`/reports?r=${id}`);
        }}
      />

      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title="Delete saved report?"
        description={deleting?.name}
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
        <p className="text-sm text-muted">The report and its schedule are removed. Its version history is kept in the audit log.</p>
      </Dialog>
    </div>
  );
}

function Builder({ config, set }: { config: ReportConfig; set: (p: Partial<ReportConfig>) => void }) {
  const brands = useBrands();
  const accounts = useAccounts();
  const toggleDim = (d: Dim) => {
    const has = config.dimensions.includes(d);
    if (!has && config.dimensions.length >= 3) return;
    set({ dimensions: has ? config.dimensions.filter((x) => x !== d) : [...config.dimensions, d] });
  };
  const toggleMetric = (m: Metric) => {
    const has = config.metrics.includes(m);
    const next = has ? config.metrics.filter((x) => x !== m) : REPORT_METRICS.filter((x) => x === m || config.metrics.includes(x));
    set({ metrics: next, sortBy: has && config.sortBy === m ? next[0] : config.sortBy });
  };
  return (
    <div className="space-y-4 p-4">
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted">Group by (up to 3, in order)</p>
        <div className="flex flex-wrap gap-1.5">
          {REPORT_DIMENSIONS.map((d) => {
            const i = config.dimensions.indexOf(d);
            return (
              <button
                key={d}
                type="button"
                onClick={() => toggleDim(d)}
                aria-pressed={i >= 0}
                disabled={i < 0 && config.dimensions.length >= 3}
                className={cn(
                  "inline-flex items-center gap-1.5 rounded-full border px-3 py-1 text-sm transition disabled:opacity-40",
                  i >= 0 ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line bg-surface text-ink-2 hover:border-line-strong",
                )}
              >
                {i >= 0 && <span className="grid size-4 place-items-center rounded-full bg-brand-600 text-[10px] font-semibold text-white">{i + 1}</span>}
                {DIM_LABELS[d]}
              </button>
            );
          })}
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-xs font-medium text-muted">Metrics</p>
        <div className="flex flex-wrap gap-1.5">
          {REPORT_METRICS.map((m) => {
            const on = config.metrics.includes(m);
            return (
              <button
                key={m}
                type="button"
                onClick={() => toggleMetric(m)}
                aria-pressed={on}
                className={cn("rounded-full border px-3 py-1 text-sm transition", on ? "border-brand-500 bg-brand-50 text-brand-700" : "border-line bg-surface text-ink-2 hover:border-line-strong")}
              >
                {METRIC_LABELS[m]}
              </button>
            );
          })}
        </div>
        {config.metrics.length === 0 && <p className="mt-1 text-xs text-bad">Pick at least one metric.</p>}
        {config.dimensions.length === 0 && <p className="mt-1 text-xs text-bad">Pick at least one dimension.</p>}
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Field label="Date range">
          <Select value={config.preset} onChange={(e) => set({ preset: e.target.value as DatePreset })}>
            {DATE_PRESETS.map((p) => (
              <option key={p} value={p}>
                {DATE_PRESET_LABELS[p]}
              </option>
            ))}
          </Select>
        </Field>
        {config.preset === "custom" ? (
          <Field label="From – to">
            <div className="flex items-center gap-1.5">
              <Input type="date" value={config.from ?? ""} max={config.to} onChange={(e) => set({ from: e.target.value || undefined })} aria-label="From" />
              <Input type="date" value={config.to ?? ""} min={config.from} onChange={(e) => set({ to: e.target.value || undefined })} aria-label="To" />
            </div>
          </Field>
        ) : (
          <Field label="Platform">
            <Segmented
              value={config.platforms.length === 1 ? config.platforms[0]! : "all"}
              onChange={(v) => set({ platforms: v === "all" ? [] : [v], accountIds: [] })}
              options={[
                { id: "all", label: "All" },
                { id: "meta", label: "Meta" },
                { id: "google", label: "Google" },
              ]}
            />
          </Field>
        )}
        <Field label="Reporting currency" hint="Blank uses the workspace default">
          <Select value={config.reportingCurrency ?? ""} onChange={(e) => set({ reportingCurrency: e.target.value || undefined })}>
            <option value="">Workspace default</option>
            {["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD"].map((c) => (
              <option key={c} value={c}>
                {c}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Row limit">
          <Input type="number" min={1} max={5000} value={config.limit} onChange={(e) => set({ limit: Math.max(1, Math.min(5000, Number(e.target.value) || 1)) })} />
        </Field>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {config.preset === "custom" && (
          <Segmented
            value={config.platforms.length === 1 ? config.platforms[0]! : "all"}
            onChange={(v) => set({ platforms: v === "all" ? [] : [v], accountIds: [] })}
            options={[
              { id: "all", label: "All platforms" },
              { id: "meta", label: "Meta" },
              { id: "google", label: "Google" },
            ]}
          />
        )}
        <MultiSelect label="Brand" value={config.brandIds} onChange={(v) => set({ brandIds: v })} options={(brands.data ?? []).map((b) => ({ id: b.id, label: b.name, color: b.color }))} />
        <MultiSelect
          label="Account"
          value={config.accountIds}
          onChange={(v) => set({ accountIds: v })}
          options={(accounts.data ?? []).filter((a) => !config.platforms.length || config.platforms.includes(a.platform)).map((a) => ({ id: a.id, label: a.name, hint: a.currency }))}
        />
        <span className="ml-auto text-xs text-muted">Sort</span>
        <Select value={config.sortBy ?? ""} onChange={(e) => set({ sortBy: e.target.value || undefined })} className="h-8 w-40 py-0 text-sm" aria-label="Sort by">
          {config.metrics.map((m) => (
            <option key={m} value={m}>
              {METRIC_LABELS[m]}
            </option>
          ))}
        </Select>
        <Segmented
          value={config.sortDir}
          onChange={(v) => set({ sortDir: v })}
          options={[
            { id: "desc", label: "High → low" },
            { id: "asc", label: "Low → high" },
          ]}
        />
      </div>
    </div>
  );
}

function ResultTable({
  config,
  result,
  loading,
  error,
  stale,
  onExport,
}: {
  config: ReportConfig;
  result: ReportResult | undefined;
  loading: boolean;
  error: string | null;
  stale: boolean;
  onExport: () => void;
}) {
  const cur = result?.scope.reportingCurrency ?? "INR";
  // Columns follow the result actually on screen (a previous result stays visible while the next one loads).
  const dims = useMemo(() => (result ? (result.columns.filter((c) => (REPORT_DIMENSIONS as readonly string[]).includes(c)) as Dim[]) : config.dimensions), [result, config.dimensions]);
  const metrics = useMemo(() => (result ? (result.columns.filter((c) => (REPORT_METRICS as readonly string[]).includes(c)) as Metric[]) : config.metrics), [result, config.metrics]);
  const columns = useMemo<ColumnDef<Row, unknown>[]>(
    () => [
      ...dims.map(
        (d, i): ColumnDef<Row, unknown> => ({
          id: d,
          accessorFn: (r) => r[d],
          header: DIM_LABELS[d],
          meta: { sticky: i === 0, footer: i === 0 ? `Total (${cur})` : undefined },
          cell: ({ getValue }) => {
            const v = String(getValue() ?? "—");
            return d === "platform" ? (
              <span className="inline-flex items-center gap-1.5 font-medium">
                <PlatformIcon platform={v} className="size-3.5" /> {v === "meta" ? "Meta" : "Google"}
              </span>
            ) : (
              <span className={cn("whitespace-nowrap", i === 0 && "font-medium")}>{v}</span>
            );
          },
        }),
      ),
      ...metrics.map(
        (m): ColumnDef<Row, unknown> => ({
          id: m,
          accessorFn: (r) => r[m] ?? null,
          header: METRIC_LABELS[m],
          meta: { align: "right", footer: result ? fmtMetric(m, result.totals[m] as number | null, cur) : null },
          cell: ({ getValue }) => fmtMetric(m, getValue() as number | null, cur),
        }),
      ),
    ],
    [dims, metrics, result, cur],
  );
  const rows = result?.rows as Row[] | undefined;
  const truncated = rows && rows.length >= config.limit;
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-3">
        <FileBarChart className="size-4 text-brand-600" />
        <span className="text-sm font-semibold text-ink">Results</span>
        {result && (
          <span className="text-xs text-muted">
            {result.scope.range.from} → {result.scope.range.to} · {rows?.length.toLocaleString("en-US")} rows · money in {cur}
          </span>
        )}
        {stale && <Badge tone="warning">Filters changed: run to refresh</Badge>}
        <div className="flex-1" />
        <Button size="sm" icon={<Download className="size-4" />} onClick={onExport} disabled={!result}>
          Export CSV
        </Button>
      </div>
      {error && (
        <Alert tone="danger" title="Report failed" className="m-4">
          {error}
        </Alert>
      )}
      {result && (
        <div className="px-4 pt-3">
          <CurrencyNote disclosure={result.currency} />
        </div>
      )}
      <DataTable
        key={`${dims.join(",")}:${metrics.join(",")}:${config.sortBy}:${config.sortDir}`}
        data={rows}
        loading={loading}
        columns={columns}
        getRowId={(r) => dims.map((d) => String(r[d])).join("|")}
        initialSort={config.sortBy ? [{ id: config.sortBy, desc: config.sortDir === "desc" }] : undefined}
        footer
        maxHeight="65vh"
        empty={<EmptyState icon={<X className="size-5" />} title="No rows for these filters" description="Widen the date range or remove brand/account filters." />}
      />
      {(truncated || result?.attribution) && (
        <div className="space-y-1 border-t border-line px-4 py-2.5 text-xs text-muted">
          {truncated && <p>Showing the first {config.limit.toLocaleString("en-US")} rows by {METRIC_LABELS[(config.sortBy as Metric) ?? "spend"] ?? config.sortBy}. Totals cover all rows. Raise the row limit to see more.</p>}
          {result?.attribution && <p>{Object.values(result.attribution as Record<string, string>).join(" ")}</p>}
        </div>
      )}
    </Card>
  );
}

function SaveDialog({ mode, onClose, config, existing, onSaved }: { mode: "new" | "update" | null; onClose: () => void; config: ReportConfig; existing: SavedDetail | null; onSaved: (id: string) => void }) {
  const toast = useToast();
  const [name, setName] = useState("");
  const [description, setDescription] = useState("");
  const [schedule, setSchedule] = useState<"" | "daily" | "weekly" | "monthly">("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (!mode) return;
    setName(existing?.name ?? "");
    setDescription(existing?.description ?? "");
    setSchedule((existing?.schedule as "daily" | "weekly" | "monthly" | null) ?? "");
    setError(null);
  }, [mode, existing]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name, description: description || null, schedule: schedule || null, config };
      const parsed = savedReportSchema.safeParse(body);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid report");
      return existing ? api.put<SavedDetail>(`/reports/saved/${existing.id}`, parsed.data) : api.post<SavedDetail>("/reports/saved", parsed.data);
    },
    onSuccess: (r) => {
      toast.success(existing ? `Saved (version ${r.version})` : "Report saved");
      onClose();
      onSaved(r.id);
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog
      open={!!mode}
      onClose={onClose}
      title={existing ? "Save report" : "Save new report"}
      description={existing ? "Changing dimensions, metrics or filters creates a new version; earlier versions are kept." : "Saved reports keep their filters, date range and currency."}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!name.trim()} onClick={() => save.mutate()}>
            Save
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name" required>
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={200} placeholder="e.g. Weekly brand performance" autoFocus />
        </Field>
        <Field label="Description">
          <Textarea value={description} onChange={(e) => setDescription(e.target.value)} rows={2} maxLength={2000} />
        </Field>
        <Field label="Schedule" hint="Scheduled reports run in the background and post a notification (and the notification webhook, if set) with the headline totals.">
          <Segmented
            value={schedule || "none"}
            onChange={(v) => setSchedule(v === "none" ? "" : v)}
            options={[
              { id: "none", label: "Off" },
              { id: "daily", label: "Daily" },
              { id: "weekly", label: "Weekly" },
              { id: "monthly", label: "Monthly" },
            ]}
          />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}

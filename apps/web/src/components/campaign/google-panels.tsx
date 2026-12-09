"use client";

import { useMutation } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { ExternalLink, Plus, Trash2, X } from "lucide-react";
import { useState } from "react";
import { ConfiguredStatus } from "@/components/badges";
import { StatusToggle, useRefreshEntities } from "@/components/changes";
import { DataTable } from "@/components/data-table";
import { issueReasons, metricColumns, nameColumn, statusColumns } from "@/components/entity-columns";
import { Alert, Badge, Button, Card, Dialog, EmptyState, Field, Input, Select, Switch, Textarea } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, money, num, pct, ratio, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { AssetGroupRow, EntityRow, KeywordRow } from "@/lib/types";

const MATCH_TYPES = ["EXACT", "PHRASE", "BROAD"] as const;
type Match = (typeof MATCH_TYPES)[number];

/** Parse "one keyword per line"; [exact] and "phrase" notation override the default match type. */
function parseKeywords(text: string, fallback: Match) {
  return text
    .split(/\n/)
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => {
      if (/^\[.*\]$/.test(l)) return { text: l.slice(1, -1).trim(), matchType: "EXACT" as Match };
      if (/^".*"$/.test(l)) return { text: l.slice(1, -1).trim(), matchType: "PHRASE" as Match };
      return { text: l, matchType: fallback };
    });
}

function strengthTone(s: string | null | undefined) {
  const v = (s ?? "").toUpperCase();
  return v === "EXCELLENT" ? "success" : v === "GOOD" ? "info" : v === "AVERAGE" ? "warning" : v === "POOR" ? "danger" : "neutral";
}

// ------------------------------------------------------------------ ad groups
export function GoogleAdGroups({ campaignId, rows, totalsCurrency }: { campaignId: string; rows: EntityRow[]; totalsCurrency: string }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [open, setOpen] = useState(false);
  const [name, setName] = useState("");
  const [bid, setBid] = useState("");
  const create = useMutation({
    mutationFn: () => api.post("/google/ad-groups", { campaignId, name, cpcBid: bid ? Number(bid) : undefined, status: "PAUSED" }),
    onSuccess: () => {
      toast.success("Ad group created (paused)", "Enable it once ads and keywords are in place.");
      setOpen(false);
      setName("");
      setBid("");
      refresh();
    },
    onError: (e) => toast.error("Could not create ad group", errorMessage(e)),
  });
  const columns = [nameColumn({ showAccount: false }), ...statusColumns("ad_group"), ...metricColumns(null, totalsCurrency)];
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-sm font-medium">{rows.length} ad groups</p>
        {can && (
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Ad group
          </Button>
        )}
      </div>
      <DataTable data={rows} columns={columns} getRowId={(r) => r.id} initialSort={[{ id: "spend", desc: true }]} empty={<EmptyState title="No ad groups" />} />
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="New ad group"
        description="Created paused. Add ads and keywords before enabling."
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!name.trim()} loading={create.isPending} onClick={() => create.mutate()}>
              Create ad group
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Name">
            <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={255} autoFocus />
          </Field>
          <Field label="Default max CPC (optional)" hint="Only used by manual CPC bidding.">
            <Input type="number" min={0.01} step="any" value={bid} onChange={(e) => setBid(e.target.value)} />
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

// ------------------------------------------------------------------ responsive search ads
type RsaExtra = { adType?: string; approvalStatus?: string; reviewStatus?: string; adStrength?: string; headlines?: { text: string; pinnedField?: string | null }[]; descriptions?: { text: string; pinnedField?: string | null }[]; finalUrls?: string[]; path1?: string | null; path2?: string | null };

export function GoogleAds({ rows, adGroups }: { rows: EntityRow[]; adGroups: EntityRow[] }) {
  const can = useCan("admin");
  const [open, setOpen] = useState(false);
  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <p className="text-sm text-muted">{rows.length} ads · Responsive search ads are editable here; other formats are read-only.</p>
        {can && adGroups.length > 0 && (
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Responsive search ad
          </Button>
        )}
      </div>
      {rows.length === 0 && <EmptyState title="No ads in this campaign" />}
      <div className="grid gap-3 lg:grid-cols-2">
        {rows.map((r) => {
          const x = r.extra as RsaExtra;
          const url = x.finalUrls?.[0];
          let host = "";
          try {
            host = url ? new URL(url).host : "";
          } catch {
            host = url ?? "";
          }
          return (
            <Card key={r.id} className="space-y-3 p-4">
              <div className="flex items-start justify-between gap-3">
                <div className="min-w-0">
                  <p className="truncate text-sm font-medium">{r.parentName}</p>
                  <div className="mt-1 flex flex-wrap items-center gap-1.5">
                    <ConfiguredStatus status={r.configuredStatus} />
                    {x.approvalStatus && <Badge tone={x.approvalStatus === "APPROVED" ? "success" : x.approvalStatus.includes("DISAPPROVED") ? "danger" : "warning"}>{titleCase(x.approvalStatus)}</Badge>}
                    {x.adStrength && <Badge tone={strengthTone(x.adStrength)}>Ad strength: {titleCase(x.adStrength)}</Badge>}
                    <Badge>{titleCase(x.adType ?? "ad")}</Badge>
                  </div>
                </div>
                <StatusToggle level="ad" id={r.id} status={r.configuredStatus} name={r.name} />
              </div>
              <div className="rounded-lg border border-line bg-gray-50/60 p-3">
                <p className="text-xs text-good">
                  Sponsored · {host}
                  {x.path1 ? `/${x.path1}` : ""}
                  {x.path2 ? `/${x.path2}` : ""}
                </p>
                <p className="mt-1 text-[15px] font-medium leading-snug text-[#1a0dab]">{(x.headlines ?? []).slice(0, 3).map((h) => h.text).join(" | ") || r.name}</p>
                <p className="mt-1 text-sm text-ink-2">{(x.descriptions ?? []).slice(0, 2).map((d) => d.text).join(" ")}</p>
              </div>
              {(x.headlines?.length ?? 0) > 3 && <p className="text-xs text-muted">{x.headlines!.length} headlines, {x.descriptions?.length ?? 0} descriptions — Google combines them automatically.</p>}
              {issueReasons(r.deliveryReasons).length > 0 && <Alert tone="warning">{issueReasons(r.deliveryReasons).join(" · ")}</Alert>}
              <div className="grid grid-cols-4 gap-2 border-t border-line pt-3 text-xs">
                <Stat label="Spend" value={money(r.metrics.spend, r.currency)} />
                <Stat label="CTR" value={pct(r.metrics.ctr)} />
                <Stat label="Conv." value={num(r.metrics.conversions, false, 1)} />
                <Stat label="ROAS" value={ratio(r.metrics.roas)} />
              </div>
            </Card>
          );
        })}
      </div>
      <RsaDialog open={open} onClose={() => setOpen(false)} adGroups={adGroups} />
    </div>
  );
}

function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div>
      <p className="text-faint">{label}</p>
      <p className="tabular mt-0.5 font-medium text-ink">{value}</p>
    </div>
  );
}

export function LinesField({ label, values, onChange, max, min, limit }: { label: string; values: string[]; onChange: (v: string[]) => void; max: number; min: number; limit: number }) {
  return (
    <Field label={`${label} (${values.filter((v) => v.trim()).length}/${max}, at least ${min})`}>
      <div className="space-y-1.5">
        {values.map((v, i) => (
          <div key={i} className="flex items-center gap-2">
            <Input value={v} maxLength={limit} onChange={(e) => onChange(values.map((x, j) => (j === i ? e.target.value : x)))} placeholder={`${label.replace(/s$/, "")} ${i + 1}`} />
            <span className={cn("tabular w-12 shrink-0 text-right text-xs", v.length > limit - 3 ? "text-warn" : "text-faint")}>
              {v.length}/{limit}
            </span>
            {values.length > min && (
              <Button size="xs" variant="ghost" aria-label="Remove" onClick={() => onChange(values.filter((_, j) => j !== i))}>
                <X className="size-3.5" />
              </Button>
            )}
          </div>
        ))}
        {values.length < max && (
          <Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} onClick={() => onChange([...values, ""])}>
            Add
          </Button>
        )}
      </div>
    </Field>
  );
}

function RsaDialog({ open, onClose, adGroups }: { open: boolean; onClose: () => void; adGroups: EntityRow[] }) {
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [adGroupId, setAdGroupId] = useState(adGroups[0]?.id ?? "");
  const [headlines, setHeadlines] = useState(["", "", ""]);
  const [descriptions, setDescriptions] = useState(["", ""]);
  const [finalUrl, setFinalUrl] = useState("https://");
  const [path1, setPath1] = useState("");
  const [path2, setPath2] = useState("");
  const create = useMutation({
    mutationFn: () =>
      api.post("/google/ads", {
        adGroupId,
        status: "PAUSED",
        headlines: headlines.filter((h) => h.trim()).map((text) => ({ text: text.trim() })),
        descriptions: descriptions.filter((d) => d.trim()).map((text) => ({ text: text.trim() })),
        finalUrls: [finalUrl.trim()],
        path1: path1 || undefined,
        path2: path2 || undefined,
      }),
    onSuccess: () => {
      toast.success("Responsive search ad created (paused)", "Google reviews new ads before they serve.");
      onClose();
      refresh();
    },
    onError: (e) => toast.error("Could not create ad", errorMessage(e)),
  });
  const valid = adGroupId && headlines.filter((h) => h.trim()).length >= 3 && descriptions.filter((d) => d.trim()).length >= 2 && /^https?:\/\/.+\..+/.test(finalUrl);
  return (
    <Dialog
      open={open}
      onClose={onClose}
      size="lg"
      title="New responsive search ad"
      description="Created paused. Provide at least 3 headlines (30 characters) and 2 descriptions (90 characters)."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!valid} loading={create.isPending} onClick={() => create.mutate()}>
            Create ad
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Ad group">
          <Select value={adGroupId} onChange={(e) => setAdGroupId(e.target.value)}>
            {adGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </Field>
        <LinesField label="Headlines" values={headlines} onChange={setHeadlines} min={3} max={15} limit={30} />
        <LinesField label="Descriptions" values={descriptions} onChange={setDescriptions} min={2} max={4} limit={90} />
        <div className="grid gap-3 sm:grid-cols-3">
          <Field label="Final URL" className="sm:col-span-3">
            <Input value={finalUrl} onChange={(e) => setFinalUrl(e.target.value)} type="url" />
          </Field>
          <Field label="Path 1">
            <Input value={path1} onChange={(e) => setPath1(e.target.value)} maxLength={15} />
          </Field>
          <Field label="Path 2">
            <Input value={path2} onChange={(e) => setPath2(e.target.value)} maxLength={15} />
          </Field>
        </div>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ keywords
export function GoogleKeywords({ rows, adGroups }: { rows: KeywordRow[]; adGroups: EntityRow[] }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [open, setOpen] = useState(false);
  const remove = useMutation({
    mutationFn: (id: string) => api.delete(`/google/keywords/${id}`),
    onSuccess: () => {
      toast.success("Keyword removed");
      refresh();
    },
    onError: (e) => toast.error("Could not remove keyword", errorMessage(e)),
  });
  const columns: ColumnDef<KeywordRow, unknown>[] = [
    {
      id: "text",
      accessorFn: (k) => k.text,
      header: "Keyword",
      meta: { sticky: true, className: "min-w-56" },
      cell: ({ row }) => (
        <div>
          <p className="font-medium">{row.original.matchType === "EXACT" ? `[${row.original.text}]` : row.original.matchType === "PHRASE" ? `"${row.original.text}"` : row.original.text}</p>
          <p className="text-xs text-muted">{row.original.adGroupName}</p>
        </div>
      ),
    },
    { id: "on", header: "On", enableSorting: false, cell: ({ row }) => <StatusToggle level="keyword" id={row.original.id} status={row.original.configuredStatus} name={row.original.text} /> },
    { id: "match", accessorFn: (k) => k.matchType, header: "Match", cell: ({ getValue }) => <Badge>{titleCase(String(getValue()))}</Badge> },
    { id: "status", accessorFn: (k) => k.systemServingStatus ?? k.status, header: "Serving", cell: ({ row }) => <span className="text-xs text-muted">{titleCase(row.original.systemServingStatus ?? row.original.status)}</span> },
    {
      id: "qs",
      accessorFn: (k) => k.qualityScore ?? -1,
      header: "QS",
      meta: { align: "right" },
      cell: ({ row }) => {
        const k = row.original;
        const q = k.qualityScore;
        return (
          <span
            title={`Expected CTR: ${titleCase(k.searchPredictedCtr) || "—"}\nAd relevance: ${titleCase(k.creativeQuality) || "—"}\nLanding page: ${titleCase(k.postClickQuality) || "—"}`}
            className={cn("font-medium", q === null ? "text-faint" : q >= 7 ? "text-good" : q <= 4 ? "text-bad" : "text-warn")}
          >
            {q ?? "—"}
            {q !== null && <span className="text-xs font-normal text-faint">/10</span>}
          </span>
        );
      },
    },
    { id: "bid", accessorFn: (k) => k.cpcBid ?? k.effectiveCpcBid ?? -1, header: "Max CPC", meta: { align: "right" }, cell: ({ row }) => money(row.original.cpcBid ?? row.original.effectiveCpcBid, row.original.currency) },
    { id: "spend", accessorFn: (k) => k.metrics?.spend ?? 0, header: "Spend", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics?.spend, row.original.currency) },
    { id: "clicks", accessorFn: (k) => k.metrics?.clicks ?? 0, header: "Clicks", meta: { align: "right" }, cell: ({ row }) => num(row.original.metrics?.clicks) },
    { id: "ctr", accessorFn: (k) => k.metrics?.ctr ?? -1, header: "CTR", meta: { align: "right" }, cell: ({ row }) => pct(row.original.metrics?.ctr) },
    { id: "cpc", accessorFn: (k) => k.metrics?.cpc ?? -1, header: "Avg. CPC", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics?.cpc, row.original.currency) },
    { id: "conv", accessorFn: (k) => k.metrics?.conversions ?? 0, header: "Conv.", meta: { align: "right" }, cell: ({ row }) => num(row.original.metrics?.conversions, false, 1) },
    { id: "cpa", accessorFn: (k) => k.metrics?.cpa ?? Infinity, header: "CPA", meta: { align: "right" }, cell: ({ row }) => money(row.original.metrics?.cpa, row.original.currency) },
    { id: "roas", accessorFn: (k) => k.metrics?.roas ?? -1, header: "ROAS", meta: { align: "right" }, cell: ({ row }) => ratio(row.original.metrics?.roas) },
  ];
  if (can)
    columns.push({
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) => (
        <Button
          size="xs"
          variant="ghost"
          aria-label={`Remove ${row.original.text}`}
          onClick={() => confirm(`Remove keyword "${row.original.text}"? This cannot be undone on Google Ads.`) && remove.mutate(row.original.id)}
        >
          <Trash2 className="size-3.5 text-muted" />
        </Button>
      ),
    });
  return (
    <Card className="overflow-hidden p-0">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-sm font-medium">{rows.length} keywords</p>
        {can && adGroups.length > 0 && (
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Keywords
          </Button>
        )}
      </div>
      <DataTable data={rows} columns={columns} getRowId={(r) => r.id} initialSort={[{ id: "spend", desc: true }]} empty={<EmptyState title="No keywords" description="Performance Max, Shopping and Display campaigns do not use keywords." />} />
      <KeywordDialog open={open} onClose={() => setOpen(false)} adGroups={adGroups} />
    </Card>
  );
}

function KeywordDialog({ open, onClose, adGroups }: { open: boolean; onClose: () => void; adGroups: EntityRow[] }) {
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [adGroupId, setAdGroupId] = useState(adGroups[0]?.id ?? "");
  const [text, setText] = useState("");
  const [match, setMatch] = useState<Match>("PHRASE");
  const [bid, setBid] = useState("");
  const [enable, setEnable] = useState(false);
  const parsed = parseKeywords(text, match);
  const create = useMutation({
    mutationFn: () => api.post<{ created?: number; failures?: unknown[] }>("/google/keywords", { adGroupId, keywords: parsed, cpcBid: bid ? Number(bid) : undefined, status: enable ? "ENABLED" : "PAUSED" }),
    onSuccess: () => {
      toast.success(`${parsed.length} keyword(s) added`, enable ? "Enabled." : "Added paused — enable them when ready.");
      setText("");
      onClose();
      refresh();
    },
    onError: (e) => toast.error("Could not add keywords", errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Add keywords"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" disabled={!parsed.length || !adGroupId} loading={create.isPending} onClick={() => create.mutate()}>
            Add {parsed.length || ""} keyword{parsed.length === 1 ? "" : "s"}
          </Button>
        </>
      }
    >
      <div className="space-y-4">
        <Field label="Ad group">
          <Select value={adGroupId} onChange={(e) => setAdGroupId(e.target.value)}>
            {adGroups.map((g) => (
              <option key={g.id} value={g.id}>
                {g.name}
              </option>
            ))}
          </Select>
        </Field>
        <Field label="Keywords" hint='One per line. Use [keyword] for exact and "keyword" for phrase match; other lines use the default below.'>
          <Textarea rows={7} value={text} onChange={(e) => setText(e.target.value)} placeholder={"leather jacket men\n[brown leather jacket]\n\"biker jacket\""} />
        </Field>
        <div className="grid grid-cols-2 gap-3">
          <Field label="Default match type">
            <Select value={match} onChange={(e) => setMatch(e.target.value as Match)}>
              {MATCH_TYPES.map((m) => (
                <option key={m} value={m}>
                  {titleCase(m)}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Max CPC (optional)">
            <Input type="number" min={0.01} step="any" value={bid} onChange={(e) => setBid(e.target.value)} />
          </Field>
        </div>
        <label className="flex items-center gap-2 text-sm">
          <Switch size="sm" checked={enable} onChange={setEnable} /> Enable immediately (default: add paused)
        </label>
      </div>
    </Dialog>
  );
}

// ------------------------------------------------------------------ negatives
type NegativeRow = { id: string; level: string; text: string; criterionId: string; negative: boolean; matchType?: string; adGroupName?: string | null };

export function GoogleNegatives({ campaignId, rows, adGroups }: { campaignId: string; rows: NegativeRow[]; adGroups: EntityRow[] }) {
  const can = useCan("admin");
  const toast = useToast();
  const refresh = useRefreshEntities();
  const [open, setOpen] = useState(false);
  const [text, setText] = useState("");
  const [match, setMatch] = useState<Match>("PHRASE");
  const [target, setTarget] = useState<string>("campaign");
  const parsed = parseKeywords(text, match);
  const add = useMutation({
    mutationFn: () =>
      api.post("/google/negative-keywords", target === "campaign" ? { level: "campaign", campaignId, keywords: parsed } : { level: "ad_group", adGroupId: target, keywords: parsed }),
    onSuccess: () => {
      toast.success(`${parsed.length} negative keyword(s) added`);
      setOpen(false);
      setText("");
      refresh();
    },
    onError: (e) => toast.error("Could not add negatives", errorMessage(e)),
  });
  const remove = useMutation({
    mutationFn: (r: NegativeRow) => (r.level === "campaign" ? api.delete(`/google/campaign-negatives/${r.id}`) : api.delete(`/google/keywords/${r.id}`)),
    onSuccess: () => {
      toast.success("Negative keyword removed");
      refresh();
    },
    onError: (e) => toast.error("Could not remove", errorMessage(e)),
  });
  return (
    <Card className="p-0">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-sm font-medium">{rows.length} negative keywords</p>
        {can && (
          <Button size="sm" icon={<Plus className="size-4" />} onClick={() => setOpen(true)}>
            Negative keywords
          </Button>
        )}
      </div>
      {rows.length === 0 ? (
        <EmptyState title="No negative keywords" description="Add negatives to stop ads showing for irrelevant searches. The Search terms report in Analytics suggests candidates." />
      ) : (
        <ul className="divide-y divide-line">
          {rows.map((r) => (
            <li key={`${r.level}-${r.id}`} className="flex items-center gap-3 px-4 py-2.5 text-sm">
              <span className="font-medium">{r.matchType === "EXACT" ? `[${r.text}]` : r.matchType === "PHRASE" ? `"${r.text}"` : r.text}</span>
              <Badge tone={r.level === "campaign" ? "brand" : "neutral"}>{r.level === "campaign" ? "Campaign" : `Ad group${r.adGroupName ? `: ${r.adGroupName}` : ""}`}</Badge>
              <div className="flex-1" />
              {can && (
                <Button size="xs" variant="ghost" aria-label={`Remove ${r.text}`} loading={remove.isPending && remove.variables?.id === r.id} onClick={() => remove.mutate(r)}>
                  <Trash2 className="size-3.5 text-muted" />
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}
      <Dialog
        open={open}
        onClose={() => setOpen(false)}
        title="Add negative keywords"
        footer={
          <>
            <Button onClick={() => setOpen(false)}>Cancel</Button>
            <Button variant="primary" disabled={!parsed.length} loading={add.isPending} onClick={() => add.mutate()}>
              Add {parsed.length || ""}
            </Button>
          </>
        }
      >
        <div className="space-y-4">
          <Field label="Apply to">
            <Select value={target} onChange={(e) => setTarget(e.target.value)}>
              <option value="campaign">Whole campaign</option>
              {adGroups.map((g) => (
                <option key={g.id} value={g.id}>
                  Ad group: {g.name}
                </option>
              ))}
            </Select>
          </Field>
          <Field label="Negative keywords" hint='One per line; [exact] and "phrase" notation supported.'>
            <Textarea rows={6} value={text} onChange={(e) => setText(e.target.value)} placeholder={"free\ncheap\n[jobs]"} />
          </Field>
          <Field label="Default match type">
            <Select value={match} onChange={(e) => setMatch(e.target.value as Match)}>
              {MATCH_TYPES.map((m) => (
                <option key={m} value={m}>
                  {titleCase(m)}
                </option>
              ))}
            </Select>
          </Field>
        </div>
      </Dialog>
    </Card>
  );
}

// ------------------------------------------------------------------ PMax asset groups
type AssetExtra = { adStrength?: string | null; finalUrls?: string[]; assets?: { id: string; fieldType: string; type: string; text: string | null; imageUrl: string | null; youtubeVideoId: string | null; performanceLabel: string | null }[]; assetCounts?: Record<string, number> };

export function GoogleAssetGroups({ rows }: { rows: AssetGroupRow[] }) {
  if (!rows.length) return <EmptyState title="No asset groups" />;
  return (
    <div className="grid gap-3 lg:grid-cols-2">
      {rows.map((g) => {
        const x = g.extra as AssetExtra;
        const texts = (x.assets ?? []).filter((a) => a.text);
        const images = (x.assets ?? []).filter((a) => a.imageUrl).slice(0, 6);
        return (
          <Card key={g.id} className="space-y-3 p-4">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0">
                <p className="truncate font-medium">{g.name}</p>
                <div className="mt-1 flex flex-wrap gap-1.5">
                  <ConfiguredStatus status={g.configuredStatus} />
                  {x.adStrength && <Badge tone={strengthTone(x.adStrength)}>Ad strength: {titleCase(x.adStrength)}</Badge>}
                </div>
              </div>
              <StatusToggle level="asset_group" id={g.id} status={g.configuredStatus} name={g.name} />
            </div>
            {images.length > 0 && (
              <div className="flex gap-2 overflow-x-auto">
                {images.map((a) => (
                  // eslint-disable-next-line @next/next/no-img-element
                  <img key={a.id} src={a.imageUrl!} alt="" className="size-16 shrink-0 rounded-md border border-line object-cover" />
                ))}
              </div>
            )}
            <div className="flex flex-wrap gap-1.5">
              {Object.entries(x.assetCounts ?? {}).map(([k, v]) => (
                <Badge key={k}>
                  {titleCase(k)}: {v}
                </Badge>
              ))}
            </div>
            {texts.length > 0 && (
              <ul className="space-y-1 text-sm">
                {texts.slice(0, 5).map((a) => (
                  <li key={a.id} className="flex items-center gap-2">
                    <span className="w-28 shrink-0 text-xs text-faint">{titleCase(a.fieldType)}</span>
                    <span className="truncate">{a.text}</span>
                    {a.performanceLabel && a.performanceLabel !== "UNKNOWN" && (
                      <Badge tone={a.performanceLabel === "BEST" ? "success" : a.performanceLabel === "LOW" ? "danger" : "neutral"} className="ml-auto">
                        {titleCase(a.performanceLabel)}
                      </Badge>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {x.finalUrls?.[0] && (
              <a href={x.finalUrls[0]} target="_blank" rel="noreferrer noopener" className="inline-flex items-center gap-1 text-xs text-brand-700 hover:underline">
                {x.finalUrls[0]} <ExternalLink className="size-3" />
              </a>
            )}
            <div className="grid grid-cols-4 gap-2 border-t border-line pt-3 text-xs">
              <Stat label="Spend" value={money(g.metrics.spend, g.currency)} />
              <Stat label="Conv." value={num(g.metrics.conversions, false, 1)} />
              <Stat label="CPA" value={money(g.metrics.cpa, g.currency)} />
              <Stat label="ROAS" value={ratio(g.metrics.roas)} />
            </div>
          </Card>
        );
      })}
    </div>
  );
}

// ------------------------------------------------------------------ targeting criteria
type Criterion = { id: string; type: string; negative: boolean; displayValue: string | null; bidModifier: number | null; criterionId: string };

export function GoogleCriteria({ rows }: { rows: Criterion[] }) {
  const groups = new Map<string, Criterion[]>();
  for (const c of rows.filter((c) => c.type !== "KEYWORD")) groups.set(c.type, [...(groups.get(c.type) ?? []), c]);
  if (!groups.size) return <EmptyState title="No campaign-level targeting" description="Locations, languages, devices and audiences set on the campaign appear here." />;
  return (
    <div className="grid gap-3 md:grid-cols-2">
      {[...groups.entries()].map(([type, list]) => (
        <Card key={type} className="p-4">
          <p className="mb-2 text-sm font-medium">{titleCase(type)}</p>
          <ul className="space-y-1 text-sm">
            {list.map((c) => (
              <li key={c.id} className="flex items-center gap-2">
                <span className={cn(c.negative && "text-bad line-through")}>{c.displayValue ?? c.criterionId}</span>
                {c.negative && <Badge tone="danger">Excluded</Badge>}
                {c.bidModifier != null && c.bidModifier !== 1 && <span className="ml-auto text-xs text-muted">bid {c.bidModifier > 1 ? "+" : ""}{Math.round((c.bidModifier - 1) * 100)}%</span>}
              </li>
            ))}
          </ul>
        </Card>
      ))}
    </div>
  );
}

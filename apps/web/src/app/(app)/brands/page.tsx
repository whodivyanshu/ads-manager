"use client";

import { brandCreateSchema } from "@adcontrol/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import { ExternalLink, Pencil, Plus, Tags, Trash2, X } from "lucide-react";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { useAccounts, useBrands } from "@/components/filter-bar";
import { Delta } from "@/components/metrics";
import { Alert, Button, Card, Dialog, Drawer, EmptyState, Field, Input, PageHeader, Select, Skeleton, Textarea } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { formatExternalId, money, ratio } from "@/lib/format";
import { useFilters } from "@/lib/filters";
import { useCan } from "@/lib/session";
import type { Account, Brand, Overview } from "@/lib/types";

const SWATCHES = ["#4f46e5", "#0891b2", "#059669", "#d97706", "#dc2626", "#db2777", "#7c3aed", "#475569"];
const CURRENCIES = ["INR", "USD", "EUR", "GBP", "AED", "AUD", "CAD", "SGD"];
const TIMEZONES = ["Asia/Kolkata", "Asia/Dubai", "Asia/Singapore", "Europe/London", "Europe/Berlin", "America/New_York", "America/Chicago", "America/Los_Angeles", "Australia/Sydney", "UTC"];

type Draft = { name: string; color: string; websiteUrl: string; reportingCurrency: string; timezone: string; notes: string };
const EMPTY: Draft = { name: "", color: SWATCHES[0]!, websiteUrl: "", reportingCurrency: "", timezone: "", notes: "" };

export default function BrandsPage() {
  const isAdmin = useCan("admin");
  const router = useRouter();
  const { setFilters } = useFilters();
  const brands = useBrands();
  const accounts = useAccounts(false);
  const overview = useQuery({ queryKey: ["overview", "brands-30d"], queryFn: () => api.get<Overview>("/analytics/overview", { preset: "last_30d" }) });
  const [editing, setEditing] = useState<Brand | "new" | null>(null);
  const [deleting, setDeleting] = useState<Brand | null>(null);
  const [assigning, setAssigning] = useState<Brand | null>(null);
  const toast = useToast();
  const qc = useQueryClient();

  const perf = useMemo(() => new Map((overview.data?.byBrand ?? []).map((b) => [b.brandId, b])), [overview.data]);
  const cur = overview.data?.scope.reportingCurrency ?? "INR";
  const unassigned = (accounts.data ?? []).filter((a) => a.isManaged && !a.brandId);

  const remove = useMutation({
    mutationFn: (b: Brand) => api.delete(`/brands/${b.id}`),
    onSuccess: () => {
      toast.success("Brand deleted", "Its ad accounts are now unassigned.");
      setDeleting(null);
      qc.invalidateQueries({ queryKey: ["brands"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => toast.error("Could not delete brand", errorMessage(e)),
  });

  return (
    <div className="space-y-5">
      <PageHeader
        title="Brands"
        description="Group ad accounts by brand. Dashboards, reports and automations can filter by brand; an account belongs to at most one brand."
        actions={
          isAdmin && (
            <Button variant="primary" icon={<Plus className="size-4" />} onClick={() => setEditing("new")}>
              New brand
            </Button>
          )
        }
      />
      {unassigned.length > 0 && (
        <Alert tone="warning" title={`${unassigned.length} managed account${unassigned.length > 1 ? "s have" : " has"} no brand`}>
          {unassigned.map((a) => a.name).join(", ")}. Their spend still counts in totals but appears as &ldquo;Unassigned&rdquo; in brand breakdowns.
        </Alert>
      )}
      {brands.isLoading ? (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {[0, 1, 2].map((i) => (
            <Skeleton key={i} className="h-52" />
          ))}
        </div>
      ) : !brands.data?.length ? (
        <Card>
          <EmptyState icon={<Tags className="size-5" />} title="No brands yet" description="Create a brand, then assign ad accounts to it." action={isAdmin && <Button onClick={() => setEditing("new")}>New brand</Button>} className="py-12" />
        </Card>
      ) : (
        <div className="grid gap-4 md:grid-cols-2 xl:grid-cols-3">
          {brands.data.map((b) => {
            const p = perf.get(b.id);
            const linked = (accounts.data ?? []).filter((a) => a.brandId === b.id);
            return (
              <Card key={b.id} className="flex flex-col p-0">
                <div className="flex items-start gap-3 p-4">
                  <span className="mt-1 size-3 shrink-0 rounded-full" style={{ background: b.color }} />
                  <div className="min-w-0 flex-1">
                    <h2 className="truncate text-base font-semibold text-ink">{b.name}</h2>
                    <p className="flex flex-wrap items-center gap-x-2 text-xs text-muted">
                      {b.websiteUrl && (
                        <a href={b.websiteUrl} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-0.5 hover:text-ink">
                          {b.websiteUrl.replace(/^https?:\/\//, "").replace(/\/$/, "")} <ExternalLink className="size-3" />
                        </a>
                      )}
                      {b.reportingCurrency && <span>Reports in {b.reportingCurrency}</span>}
                      {b.timezone && <span>{b.timezone}</span>}
                    </p>
                  </div>
                  {isAdmin && (
                    <div className="flex gap-1">
                      <button className="rounded p-1.5 text-muted hover:bg-gray-100 hover:text-ink" aria-label={`Edit ${b.name}`} onClick={() => setEditing(b)}>
                        <Pencil className="size-4" />
                      </button>
                      <button className="rounded p-1.5 text-muted hover:bg-bad-soft hover:text-bad" aria-label={`Delete ${b.name}`} onClick={() => setDeleting(b)}>
                        <Trash2 className="size-4" />
                      </button>
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-3 gap-px border-y border-line bg-line">
                  {[
                    { label: "Spend · 30d", value: money(p?.metrics.spend ?? 0, cur, true), change: p?.change?.spend, metric: "spend" },
                    { label: "Revenue", value: money(p?.metrics.conversionValue ?? 0, cur, true), change: p?.change?.conversionValue, metric: "conversionValue" },
                    { label: "ROAS", value: ratio(p?.metrics.roas ?? null), change: p?.change?.roas, metric: "roas" },
                  ].map((s) => (
                    <div key={s.label} className="bg-surface px-3 py-2.5">
                      <p className="text-[11px] text-muted">{s.label}</p>
                      <p className="text-sm font-semibold tabular-nums text-ink">{overview.isLoading ? "…" : s.value}</p>
                      {s.change != null && <Delta value={s.change} metric={s.metric} className="text-[11px]" />}
                    </div>
                  ))}
                </div>
                <div className="flex-1 p-4">
                  {linked.length === 0 ? (
                    <p className="text-sm text-muted">No ad accounts assigned.</p>
                  ) : (
                    <ul className="space-y-1.5">
                      {linked.map((a) => (
                        <li key={a.id} className="flex items-center gap-2 text-sm">
                          <PlatformIcon platform={a.platform} className="size-3.5 shrink-0" />
                          <span className="min-w-0 flex-1 truncate text-ink">{a.name}</span>
                          <span className="text-xs text-muted">{a.currency}</span>
                          {!a.isManaged && <span className="text-xs text-warn">not managed</span>}
                        </li>
                      ))}
                    </ul>
                  )}
                  {b.notes && <p className="mt-3 line-clamp-2 text-xs text-muted">{b.notes}</p>}
                </div>
                <div className="flex gap-2 border-t border-line px-4 py-2.5">
                  {isAdmin && (
                    <Button size="sm" onClick={() => setAssigning(b)}>
                      Manage accounts
                    </Button>
                  )}
                  <button className="ml-auto self-center text-xs font-medium text-brand-600 hover:underline" onClick={() => (setFilters({ brandIds: [b.id], accountIds: [] }), router.push("/campaigns"))}>
                    View campaigns
                  </button>
                </div>
              </Card>
            );
          })}
        </div>
      )}
      <p className="text-xs text-muted">
        Performance covers managed accounts over the last 30 days in {cur}, converted at the stored exchange rates, compared with the previous 30 days.
      </p>

      <BrandDialog brand={editing} onClose={() => setEditing(null)} />
      <AssignDrawer brand={assigning} accounts={accounts.data ?? []} onClose={() => setAssigning(null)} />
      <Dialog
        open={!!deleting}
        onClose={() => setDeleting(null)}
        title={`Delete ${deleting?.name ?? "brand"}?`}
        description="Its ad accounts become unassigned. Campaign data, reports and audit history are kept."
        size="sm"
        footer={
          <>
            <Button onClick={() => setDeleting(null)}>Cancel</Button>
            <Button variant="danger" loading={remove.isPending} onClick={() => deleting && remove.mutate(deleting)}>
              Delete brand
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">{deleting?.accountCount ?? 0} ad account(s) are assigned to this brand.</p>
      </Dialog>
    </div>
  );
}

function BrandDialog({ brand, onClose }: { brand: Brand | "new" | null; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [d, setD] = useState<Draft>(EMPTY);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const existing = brand && brand !== "new" ? brand : null;
  useEffect(() => {
    if (!brand) return;
    setErrors({});
    setD(
      existing
        ? { name: existing.name, color: existing.color, websiteUrl: existing.websiteUrl ?? "", reportingCurrency: existing.reportingCurrency ?? "", timezone: existing.timezone ?? "", notes: existing.notes ?? "" }
        : EMPTY,
    );
  }, [brand, existing]);
  const save = useMutation({
    mutationFn: () => {
      const body = { name: d.name, color: d.color, websiteUrl: d.websiteUrl.trim() || null, reportingCurrency: d.reportingCurrency || null, timezone: d.timezone || null, notes: d.notes.trim() || null };
      const parsed = brandCreateSchema.safeParse(body);
      if (!parsed.success) {
        setErrors(Object.fromEntries(parsed.error.issues.map((i) => [String(i.path[0]), i.path[0] === "websiteUrl" ? "Enter a full URL, e.g. https://example.com" : i.message])));
        throw new Error("Check the highlighted fields");
      }
      return existing ? api.patch(`/brands/${existing.id}`, parsed.data) : api.post("/brands", parsed.data);
    },
    onSuccess: () => {
      toast.success(existing ? "Brand updated" : "Brand created");
      qc.invalidateQueries({ queryKey: ["brands"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
      onClose();
    },
    onError: (e) => {
      if (!(e instanceof Error && e.message === "Check the highlighted fields")) toast.error("Could not save brand", errorMessage(e));
    },
  });
  return (
    <Dialog
      open={!!brand}
      onClose={onClose}
      title={existing ? `Edit ${existing.name}` : "New brand"}
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={!d.name.trim()} onClick={() => save.mutate()}>
            {existing ? "Save" : "Create brand"}
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Name" required error={errors.name}>
          <Input value={d.name} onChange={(e) => setD({ ...d, name: e.target.value })} maxLength={120} autoFocus />
        </Field>
        <Field label="Colour" hint="Used for this brand in charts and filters.">
          <div className="flex flex-wrap items-center gap-2">
            {SWATCHES.map((c) => (
              <button
                key={c}
                type="button"
                aria-label={`Colour ${c}`}
                aria-pressed={d.color.toLowerCase() === c}
                onClick={() => setD({ ...d, color: c })}
                className="size-7 rounded-full ring-offset-2 aria-pressed:ring-2 aria-pressed:ring-ink"
                style={{ background: c }}
              />
            ))}
            <input type="color" value={d.color} onChange={(e) => setD({ ...d, color: e.target.value })} className="h-7 w-10 cursor-pointer rounded border border-line" aria-label="Custom colour" />
          </div>
        </Field>
        <Field label="Website" error={errors.websiteUrl}>
          <Input value={d.websiteUrl} onChange={(e) => setD({ ...d, websiteUrl: e.target.value })} placeholder="https://" inputMode="url" />
        </Field>
        <div className="grid gap-3 sm:grid-cols-2">
          <Field label="Reporting currency" hint="Optional brand default">
            <Select value={d.reportingCurrency} onChange={(e) => setD({ ...d, reportingCurrency: e.target.value })}>
              <option value="">Workspace default</option>
              {CURRENCIES.map((c) => (
                <option key={c}>{c}</option>
              ))}
            </Select>
          </Field>
          <Field label="Time zone">
            <Select value={d.timezone} onChange={(e) => setD({ ...d, timezone: e.target.value })}>
              <option value="">Workspace default</option>
              {TIMEZONES.map((t) => (
                <option key={t}>{t}</option>
              ))}
            </Select>
          </Field>
        </div>
        <Field label="Notes">
          <Textarea value={d.notes} onChange={(e) => setD({ ...d, notes: e.target.value })} rows={2} maxLength={2000} />
        </Field>
      </div>
    </Dialog>
  );
}

function AssignDrawer({ brand, accounts, onClose }: { brand: Brand | null; accounts: Account[]; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const assign = useMutation({
    mutationFn: ({ a, brandId }: { a: Account; brandId: string | null }) => api.patch(`/accounts/${a.id}`, { brandId }),
    onSuccess: (_r, { a, brandId }) => {
      toast.success(brandId ? `${a.name} assigned to ${brand?.name}` : `${a.name} removed from ${brand?.name}`);
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["brands"] });
      qc.invalidateQueries({ queryKey: ["overview"] });
    },
    onError: (e) => toast.error("Could not update account", errorMessage(e)),
  });
  if (!brand) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  const mine = accounts.filter((a) => a.brandId === brand.id);
  const others = accounts.filter((a) => a.brandId !== brand.id);
  const row = (a: Account, action: React.ReactNode) => (
    <li key={a.id} className="flex items-center gap-2.5 px-3 py-2">
      <PlatformIcon platform={a.platform} className="size-4 shrink-0" />
      <span className="min-w-0 flex-1">
        <span className="block truncate text-sm text-ink">{a.name}</span>
        <span className="block text-xs text-muted">
          {formatExternalId(a.platform, a.externalId)} · {a.currency}
          {a.brandName && a.brandId !== brand.id && ` · now in ${a.brandName}`}
          {!a.isManaged && " · not managed"}
        </span>
      </span>
      {action}
    </li>
  );
  return (
    <Drawer open onClose={onClose} title={`Accounts in ${brand.name}`} subtitle="Moving an account changes which brand its historical spend is reported under.">
      <div className="space-y-5">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-ink">Assigned ({mine.length})</h3>
          {mine.length ? (
            <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
              {mine.map((a) =>
                row(
                  a,
                  <Button size="sm" variant="ghost" icon={<X className="size-3.5" />} disabled={assign.isPending} onClick={() => assign.mutate({ a, brandId: null })}>
                    Remove
                  </Button>,
                ),
              )}
            </ul>
          ) : (
            <p className="text-sm text-muted">None yet.</p>
          )}
        </section>
        <section className="space-y-2">
          <h3 className="text-sm font-semibold text-ink">Other accounts</h3>
          {others.length ? (
            <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
              {others
                .sort((x, y) => Number(!!x.brandId) - Number(!!y.brandId) || x.name.localeCompare(y.name))
                .map((a) =>
                  row(
                    a,
                    <Button size="sm" icon={<Plus className="size-3.5" />} disabled={assign.isPending} onClick={() => assign.mutate({ a, brandId: brand.id })}>
                      {a.brandId ? "Move here" : "Add"}
                    </Button>,
                  ),
                )}
            </ul>
          ) : (
            <p className="text-sm text-muted">Every account is already in this brand.</p>
          )}
        </section>
      </div>
    </Drawer>
  );
}

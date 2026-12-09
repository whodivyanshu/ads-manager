"use client";

import { accountUpdateSchema, metaSystemTokenSchema } from "@adcontrol/validation";
import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import type { ColumnDef } from "@tanstack/react-table";
import { CheckCircle2, CircleAlert, CircleX, Info, KeyRound, Link2, Plug, RefreshCw, Search, Stethoscope, Unplug } from "lucide-react";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { DataTable } from "@/components/data-table";
import { useBrands } from "@/components/filter-bar";
import { SyncJobList, syncTone } from "@/components/sync-history";
import { Alert, Badge, Button, Card, CardHeader, Dialog, Drawer, EmptyState, Field, Input, KeyValue, PageHeader, Segmented, Select, Skeleton, Switch } from "@/components/ui/core";
import { Popover } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import { cn, dateLabel, dateTime, formatExternalId, relative, titleCase } from "@/lib/format";
import { useCan } from "@/lib/session";
import type { Account, Connection, Diagnostics, ProviderInfo, SyncJob } from "@/lib/types";

type ConnectionsResponse = { connections: Connection[]; providers: ProviderInfo[]; metaPermissions: { required: string[]; optional: string[] } };
type Check = Diagnostics["checks"][number];

const PLATFORM_NAME = { meta: "Meta Ads", google: "Google Ads" } as const;

export default function ConnectionsPage() {
  return (
    <Suspense fallback={<Skeleton className="h-96" />}>
      <Connections />
    </Suspense>
  );
}

function Connections() {
  const params = useSearchParams();
  const router = useRouter();
  const toast = useToast();
  const qc = useQueryClient();
  const isAdmin = useCan("admin");
  const [tokenOpen, setTokenOpen] = useState(false);
  const [diag, setDiag] = useState<Connection | null>(null);
  const [disconnecting, setDisconnecting] = useState<Connection | null>(null);
  const [account, setAccount] = useState<Account | null>(null);
  const [banner, setBanner] = useState<{ tone: "success" | "danger"; title: string; body?: string } | null>(null);

  const data = useQuery({ queryKey: ["connections"], queryFn: () => api.get<ConnectionsResponse>("/connections") });
  const accounts = useQuery({ queryKey: ["accounts", false], queryFn: () => api.get<Account[]>("/accounts") });
  const jobs = useQuery({ queryKey: ["sync-jobs"], queryFn: () => api.get<SyncJob[]>("/sync/jobs", { limit: 40 }), refetchInterval: 15_000 });

  // OAuth callback results arrive as query parameters.
  useEffect(() => {
    const connected = params.get("connected");
    const error = params.get("error");
    if (!connected && !error) return;
    if (connected) setBanner({ tone: "success", title: `${PLATFORM_NAME[connected as "meta" | "google"] ?? connected} connected`, body: `${params.get("accounts") ?? 0} ad account(s) discovered. Turn on "Managed" for the accounts AdControl should sync, then assign each to a brand.` });
    else setBanner({ tone: "danger", title: `Could not connect ${PLATFORM_NAME[params.get("platform") as "meta" | "google"] ?? ""}`.trim(), body: error ?? undefined });
    router.replace("/connections");
    qc.invalidateQueries({ queryKey: ["connections"] });
    qc.invalidateQueries({ queryKey: ["accounts"] });
  }, [params, router, qc]);

  // Notifications link to /connections?account=<id>: open that account's drawer once the list is loaded.
  const linkedAccount = params.get("account");
  useEffect(() => {
    if (!linkedAccount || !accounts.data) return;
    const found = accounts.data.find((a) => a.id === linkedAccount);
    if (found) setAccount(found);
    router.replace("/connections");
  }, [linkedAccount, accounts.data, router]);

  const start = useMutation({
    mutationFn: (platform: "meta" | "google") => api.post<{ url: string }>(`/connections/${platform}/start`, { redirectAfter: "/connections" }),
    onSuccess: (r) => {
      window.location.href = r.url;
    },
    onError: (e) => toast.error("Could not start sign-in", errorMessage(e)),
  });

  const discover = useMutation({
    mutationFn: (c: Connection) => api.post<{ accounts: number }>(`/connections/${c.id}/discover`),
    onSuccess: (r) => {
      toast.success("Accounts refreshed", `${r.accounts ?? 0} ad account(s) found.`);
      qc.invalidateQueries({ queryKey: ["connections"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error("Discovery failed", errorMessage(e)),
  });

  const disconnect = useMutation({
    mutationFn: (c: Connection) => api.delete(`/connections/${c.id}`),
    onSuccess: () => {
      toast.success("Disconnected", "Tokens were deleted. Historical data is kept; syncing stops.");
      setDisconnecting(null);
      qc.invalidateQueries({ queryKey: ["connections"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error("Could not disconnect", errorMessage(e)),
  });

  const providers = data.data?.providers ?? [];
  const conns = data.data?.connections ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Connections" description="Connect Meta and Google Ads, choose which ad accounts AdControl manages, assign them to brands and monitor sync." />

      {banner && (
        <Alert tone={banner.tone} title={banner.title} action={<Button size="sm" onClick={() => setBanner(null)}>Dismiss</Button>}>
          {banner.body}
        </Alert>
      )}

      <div className="grid gap-4 md:grid-cols-2">
        {(["meta", "google"] as const).map((platform) => {
          const p = providers.find((x) => x.platform === platform);
          const count = conns.filter((c) => c.platform === platform && c.status !== "disconnected").length;
          return (
            <Card key={platform} className="p-5">
              <div className="flex items-start gap-3">
                <span className={cn("grid size-10 place-items-center rounded-lg", platform === "meta" ? "bg-meta-soft" : "bg-google-soft")}>
                  <PlatformIcon platform={platform} className="size-5" />
                </span>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <h2 className="text-base font-semibold text-ink">{PLATFORM_NAME[platform]}</h2>
                    {p && <Badge tone={p.mode === "live" ? "success" : "warning"}>{p.mode === "live" ? "Live API" : "Sandbox"}</Badge>}
                    {p && <span className="text-xs text-muted">{platform === "meta" ? "Graph API" : "Google Ads API"} {p.apiVersion}</span>}
                  </div>
                  <p className="mt-1 text-sm text-muted">
                    {platform === "meta"
                      ? "Facebook Login for Business (OAuth) or a Business Manager system-user token. Needs ads_read; ads_management to make changes."
                      : "Google OAuth with offline access, a developer token, and optionally a manager (MCC) login customer ID."}
                  </p>
                  {p && !p.configured && (
                    <p className="mt-2 text-xs text-bad">
                      Server configuration missing: {p.missing.join(", ")}. Set these environment variables on the API server.
                    </p>
                  )}
                  <div className="mt-3 flex flex-wrap items-center gap-2">
                    <Button variant="primary" size="sm" icon={<Plug className="size-4" />} disabled={!isAdmin || !p?.configured} loading={start.isPending && start.variables === platform} onClick={() => start.mutate(platform)}>
                      {count ? "Connect another login" : platform === "meta" ? "Connect with Facebook" : "Connect Google Ads"}
                    </Button>
                    {platform === "meta" && (
                      <Button size="sm" icon={<KeyRound className="size-4" />} disabled={!isAdmin || !p?.configured} onClick={() => setTokenOpen(true)}>
                        Use system-user token
                      </Button>
                    )}
                    {!isAdmin && <span className="text-xs text-muted">Admins can add connections.</span>}
                  </div>
                </div>
              </div>
            </Card>
          );
        })}
      </div>

      <Card className="overflow-hidden p-0">
        <CardHeader title="Connections" subtitle="Credentials are encrypted at rest (AES-256-GCM) and never sent to the browser." />
        {data.isLoading ? (
          <Skeleton className="m-4 h-24" />
        ) : conns.length === 0 ? (
          <EmptyState icon={<Link2 className="size-5" />} title="No connections yet" description="Connect Meta or Google Ads above to discover your ad accounts." className="py-10" />
        ) : (
          <ul className="divide-y divide-line">
            {conns.map((c) => (
              <ConnectionRow
                key={c.id}
                c={c}
                isAdmin={isAdmin}
                onDiagnose={() => setDiag(c)}
                onDiscover={() => discover.mutate(c)}
                discovering={discover.isPending && discover.variables?.id === c.id}
                onDisconnect={() => setDisconnecting(c)}
                onReconnect={() => start.mutate(c.platform as "meta" | "google")}
              />
            ))}
          </ul>
        )}
      </Card>

      <AccountsTable accounts={accounts.data} loading={accounts.isLoading} onOpen={setAccount} isAdmin={isAdmin} />

      <Card className="p-0">
        <CardHeader title="Recent sync jobs" subtitle="Updates every 15 seconds. Failed jobs retry with backoff; jobs that exhaust retries go to the dead-letter queue." />
        <div className="max-h-[420px] overflow-y-auto p-4">
          <SyncJobList jobs={jobs.data} loading={jobs.isLoading} showAccount />
        </div>
      </Card>

      <SystemTokenDialog open={tokenOpen} onClose={() => setTokenOpen(false)} />
      <DiagnosticsDrawer connection={diag} onClose={() => setDiag(null)} />
      <AccountDrawer account={account} onClose={() => setAccount(null)} isAdmin={isAdmin} />

      <Dialog
        open={!!disconnecting}
        onClose={() => setDisconnecting(null)}
        title={`Disconnect ${disconnecting?.displayName ?? ""}?`}
        description="AdControl deletes the stored tokens and stops syncing these accounts. Historical data and reports stay. You can reconnect later."
        size="sm"
        footer={
          <>
            <Button onClick={() => setDisconnecting(null)}>Cancel</Button>
            <Button variant="danger" loading={disconnect.isPending} onClick={() => disconnecting && disconnect.mutate(disconnecting)}>
              Disconnect
            </Button>
          </>
        }
      >
        <p className="text-sm text-muted">
          {disconnecting?.accountCount ?? 0} ad account(s), {disconnecting?.managedAccountCount ?? 0} managed, use this connection.
        </p>
      </Dialog>
    </div>
  );
}

function statusTone(s: string) {
  return s === "active" ? "success" : s === "error" || s === "expired" || s === "revoked" ? "danger" : s === "disconnected" ? "neutral" : "warning";
}

function ConnectionRow({
  c,
  isAdmin,
  onDiagnose,
  onDiscover,
  discovering,
  onDisconnect,
  onReconnect,
}: {
  c: Connection;
  isAdmin: boolean;
  onDiagnose: () => void;
  onDiscover: () => void;
  discovering: boolean;
  onDisconnect: () => void;
  onReconnect: () => void;
}) {
  const expiresSoon = c.tokenExpiresAt && new Date(c.tokenExpiresAt).getTime() - Date.now() < 7 * 86400_000;
  const dataAccessSoon = c.dataAccessExpiresAt && new Date(c.dataAccessExpiresAt).getTime() - Date.now() < 14 * 86400_000;
  const disconnected = c.status === "disconnected";
  return (
    <li className="flex flex-wrap items-start gap-3 px-4 py-3.5">
      <PlatformIcon platform={c.platform} className="mt-0.5 size-5" />
      <div className="min-w-0 flex-1">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-sm font-medium text-ink">{c.displayName}</span>
          <Badge tone={statusTone(c.status)} dot>
            {titleCase(c.status)}
          </Badge>
          <span className="text-xs text-muted">{c.authMethod === "system_user" ? "System-user token" : "OAuth"}</span>
        </div>
        <div className="mt-1 flex flex-wrap gap-x-4 gap-y-0.5 text-xs text-muted">
          {c.googleEmail && <span>{c.googleEmail}</span>}
          {c.loginCustomerId && <span>MCC {formatExternalId("google", c.loginCustomerId)}</span>}
          <span>
            {c.managedAccountCount}/{c.accountCount} accounts managed
          </span>
          {c.platform === "meta" && <span>{(c.grantedPermissions as string[]).length} permissions granted</span>}
          {c.tokenExpiresAt ? <span className={cn(expiresSoon && "font-medium text-warn")}>Token expires {dateLabel(c.tokenExpiresAt)}</span> : c.platform === "meta" && <span>Token does not expire</span>}
          {c.dataAccessExpiresAt && <span className={cn(dataAccessSoon && "font-medium text-warn")}>Data access until {dateLabel(c.dataAccessExpiresAt)}</span>}
          <span>Checked {c.lastValidatedAt ? relative(c.lastValidatedAt) : "never"}</span>
        </div>
        {(c.declinedPermissions as string[]).length > 0 && <p className="mt-1 text-xs text-warn">Declined: {(c.declinedPermissions as string[]).join(", ")}</p>}
        {c.lastError && !disconnected && <p className="mt-1 text-xs text-bad">{c.lastError}</p>}
      </div>
      <div className="flex flex-wrap gap-2">
        <Button size="sm" icon={<Stethoscope className="size-4" />} onClick={onDiagnose} disabled={disconnected}>
          Diagnostics
        </Button>
        {isAdmin && !disconnected && (
          <Button size="sm" icon={<RefreshCw className="size-4" />} loading={discovering} onClick={onDiscover}>
            Refresh accounts
          </Button>
        )}
        {isAdmin && (disconnected || c.status !== "active") && c.authMethod !== "system_user" && (
          <Button size="sm" variant="primary" icon={<Plug className="size-4" />} onClick={onReconnect}>
            Reconnect
          </Button>
        )}
        {isAdmin && !disconnected && (
          <Button size="sm" variant="ghost" icon={<Unplug className="size-4" />} onClick={onDisconnect} className="text-bad hover:bg-bad-soft">
            Disconnect
          </Button>
        )}
      </div>
    </li>
  );
}

function SystemTokenDialog({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [token, setToken] = useState("");
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  useEffect(() => {
    if (open) {
      setToken("");
      setName("");
      setError(null);
    }
  }, [open]);
  const save = useMutation({
    mutationFn: () => {
      const parsed = metaSystemTokenSchema.safeParse({ accessToken: token.trim(), displayName: name.trim() || undefined });
      if (!parsed.success) throw new Error("Paste the full system-user access token (at least 20 characters).");
      return api.post<{ connection: { displayName: string }; permissions: { missingRequired: string[] }; discovered: { accounts: number } }>("/connections/meta/system-token", parsed.data);
    },
    onSuccess: (r) => {
      setToken("");
      toast.success(`Connected ${r.connection.displayName}`, `${r.discovered.accounts} ad account(s) discovered.${r.permissions.missingRequired.length ? ` Missing: ${r.permissions.missingRequired.join(", ")}.` : ""}`);
      qc.invalidateQueries({ queryKey: ["connections"] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
      onClose();
    },
    onError: (e) => setError(errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Connect a Meta system-user token"
      description="Recommended for agencies and businesses: tokens from a Business Manager system user don't expire with a person's login."
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} disabled={token.trim().length < 20} onClick={() => save.mutate()}>
            Validate and connect
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <ol className="list-decimal space-y-0.5 pl-5 text-xs text-muted">
          <li>Business Settings → Users → System users → add or pick a system user.</li>
          <li>Assign the ad accounts (and Pages) it should manage.</li>
          <li>Generate a token for your app with ads_read, ads_management and business_management.</li>
        </ol>
        <Field label="Access token" required hint="Validated with Meta, then encrypted. It is never shown again or sent back to the browser.">
          <Input type="password" autoComplete="off" spellCheck={false} value={token} onChange={(e) => setToken(e.target.value)} placeholder="EAAG…" />
        </Field>
        <Field label="Display name">
          <Input value={name} onChange={(e) => setName(e.target.value)} maxLength={120} placeholder="e.g. Agency system user" />
        </Field>
        {error && <Alert tone="danger">{error}</Alert>}
      </div>
    </Dialog>
  );
}

const CHECK_ICON = {
  pass: <CheckCircle2 className="size-4 text-good" />,
  warn: <CircleAlert className="size-4 text-warn" />,
  fail: <CircleX className="size-4 text-bad" />,
  info: <Info className="size-4 text-info" />,
} as const;

function DiagnosticsDrawer({ connection, onClose }: { connection: Connection | null; onClose: () => void }) {
  const q = useQuery({ queryKey: ["diagnostics", connection?.id], queryFn: () => api.get<Diagnostics>(`/connections/${connection!.id}/diagnostics`), enabled: !!connection, staleTime: 0 });
  const perms = q.data?.permissions;
  return (
    <Drawer open={!!connection} onClose={onClose} title="Connection diagnostics" subtitle={connection ? `${PLATFORM_NAME[connection.platform as "meta" | "google"]} · ${connection.displayName}` : undefined}>
      {q.isLoading || q.isFetching ? (
        <div className="space-y-2">
          <p className="text-sm text-muted">Running live checks against the provider…</p>
          <Skeleton className="h-48" />
        </div>
      ) : q.error ? (
        <Alert tone="danger" title="Diagnostics failed">
          {errorMessage(q.error)}
        </Alert>
      ) : (
        <div className="space-y-4">
          <ul className="divide-y divide-line rounded-lg ring-1 ring-line">
            {q.data?.checks.map((c: Check) => (
              <li key={c.id} className="flex gap-2.5 px-3 py-2.5">
                <span className="mt-0.5">{CHECK_ICON[c.status]}</span>
                <span className="min-w-0">
                  <span className="block text-sm font-medium text-ink">{c.label}</span>
                  <span className="block break-words text-xs text-muted">{c.detail}</span>
                </span>
              </li>
            ))}
          </ul>
          {perms && (
            <div className="space-y-2">
              <h3 className="text-sm font-semibold text-ink">Permissions</h3>
              <div className="flex flex-wrap gap-1.5">
                {perms.granted.map((p) => (
                  <Badge key={p} tone="success">
                    {p}
                  </Badge>
                ))}
                {perms.missingRequired.map((p) => (
                  <Badge key={p} tone="danger" title="Required">
                    {p} (missing)
                  </Badge>
                ))}
                {perms.missingOptional.map((p) => (
                  <Badge key={p} tone="neutral" title="Optional">
                    {p} (optional)
                  </Badge>
                ))}
              </div>
              {perms.missingRequired.length > 0 && <Alert tone="warning">Reconnect and grant the missing permissions, or regenerate the system-user token with them.</Alert>}
            </div>
          )}
          <Button size="sm" icon={<RefreshCw className="size-4" />} onClick={() => q.refetch()}>
            Run again
          </Button>
        </div>
      )}
    </Drawer>
  );
}

type AccountFilter = "all" | "managed" | "unmanaged" | "unassigned";

function AccountsTable({ accounts, loading, onOpen, isAdmin }: { accounts: Account[] | undefined; loading: boolean; onOpen: (a: Account) => void; isAdmin: boolean }) {
  const [filter, setFilter] = useState<AccountFilter>("all");
  const [platform, setPlatform] = useState<"all" | "meta" | "google">("all");
  const [search, setSearch] = useState("");
  const brands = useBrands();
  const update = useUpdateAccount();
  const sync = useSyncAccount();
  const rows = useMemo(
    () =>
      (accounts ?? []).filter(
        (a) =>
          (platform === "all" || a.platform === platform) &&
          (filter === "all" || (filter === "managed" && a.isManaged) || (filter === "unmanaged" && !a.isManaged) || (filter === "unassigned" && a.isManaged && !a.brandId)) &&
          (!search || `${a.name} ${a.externalId}`.toLowerCase().includes(search.toLowerCase())),
      ),
    [accounts, filter, platform, search],
  );
  const counts = {
    managed: accounts?.filter((a) => a.isManaged).length ?? 0,
    unassigned: accounts?.filter((a) => a.isManaged && !a.brandId).length ?? 0,
  };
  const columns: ColumnDef<Account, unknown>[] = [
    {
      id: "managed",
      header: "Managed",
      accessorFn: (a) => a.isManaged,
      meta: { className: "w-24" },
      cell: ({ row }) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Switch
            size="sm"
            checked={row.original.isManaged}
            disabled={!isAdmin || update.isPending || row.original.connectionStatus === "disconnected"}
            onChange={(v) => update.mutate({ a: row.original, patch: { isManaged: v } })}
            label={`Manage ${row.original.name}`}
          />
        </span>
      ),
    },
    {
      id: "name",
      header: "Ad account",
      accessorFn: (a) => a.name,
      meta: { sticky: true },
      cell: ({ row }) => (
        <span className="flex items-center gap-2">
          <PlatformIcon platform={row.original.platform} className="size-4 shrink-0" />
          <span className="min-w-0">
            <span className="block truncate font-medium text-ink">{row.original.name}</span>
            <span className="block whitespace-nowrap text-xs text-muted">
              {formatExternalId(row.original.platform, row.original.externalId)}
              {row.original.isTestAccount && " · test account"}
              {!/^(active|enabled)$/i.test(String(row.original.status ?? "")) && <span className="text-warn"> · {titleCase(String(row.original.status ?? "unknown"))}</span>}
            </span>
          </span>
        </span>
      ),
    },
    {
      id: "brand",
      header: "Brand",
      accessorFn: (a) => a.brandName ?? "",
      cell: ({ row }) => (
        <span onClick={(e) => e.stopPropagation()}>
          <Select
            value={row.original.brandId ?? ""}
            disabled={!isAdmin || update.isPending}
            onChange={(e) => update.mutate({ a: row.original, patch: { brandId: e.target.value || null } })}
            className={cn("h-8 w-48 py-0 text-sm", !row.original.brandId && row.original.isManaged && "border-warn/50 text-warn")}
            aria-label={`Brand for ${row.original.name}`}
          >
            <option value="">Unassigned</option>
            {brands.data?.map((b) => (
              <option key={b.id} value={b.id}>
                {b.name}
              </option>
            ))}
          </Select>
        </span>
      ),
    },
    {
      id: "currency",
      header: "Currency",
      accessorFn: (a) => a.currency,
      cell: ({ row }) => (
        <span className="whitespace-nowrap text-sm">
          {row.original.currency}
          <span className="block text-xs text-muted">{row.original.timezone}</span>
        </span>
      ),
    },
    {
      id: "parent",
      header: "Business / manager",
      accessorFn: (a) => a.businessName ?? a.managerName ?? "",
      cell: ({ row }) => (
        <span
          className="block max-w-52 truncate text-sm text-muted"
          title={row.original.managerCustomerId ? `MCC ${formatExternalId("google", row.original.managerCustomerId)}` : undefined}
        >
          {row.original.businessName ?? row.original.managerName ?? "—"}
        </span>
      ),
    },
    {
      id: "sync",
      header: "Last sync",
      accessorFn: (a) => a.lastSyncedAt ?? "",
      cell: ({ row }) => {
        const a = row.original;
        if (!a.isManaged) return <span className="text-xs text-muted">Not synced</span>;
        return (
          <span className="flex flex-col items-start gap-0.5">
            <Badge tone={syncTone(a.syncStatus)}>{titleCase(a.syncStatus ?? "never")}</Badge>
            <span className="whitespace-nowrap text-xs text-muted" title={a.lastSyncedAt ? dateTime(a.lastSyncedAt) : undefined}>
              {a.lastSyncedAt ? relative(a.lastSyncedAt) : "never"}
            </span>
          </span>
        );
      },
    },
    {
      id: "actions",
      header: "",
      enableSorting: false,
      cell: ({ row }) =>
        row.original.isManaged && (
          <span onClick={(e) => e.stopPropagation()}>
            <Button size="sm" variant="ghost" icon={<RefreshCw className="size-3.5" />} loading={sync.isPending && sync.variables?.a.id === row.original.id} onClick={() => sync.mutate({ a: row.original, scope: "full" })}>
              Sync
            </Button>
          </span>
        ),
    },
  ];
  return (
    <Card className="overflow-hidden p-0">
      <CardHeader
        title="Ad accounts"
        subtitle={accounts ? `${accounts.length} discovered · ${counts.managed} managed${counts.unassigned ? ` · ${counts.unassigned} managed without a brand` : ""}. Only managed accounts are synced and included in dashboards.` : undefined}
      />
      <div className="flex flex-wrap items-center gap-2 border-b border-line px-4 py-2.5">
        <Segmented
          value={filter}
          onChange={setFilter}
          options={[
            { id: "all", label: "All" },
            { id: "managed", label: "Managed" },
            { id: "unmanaged", label: "Not managed" },
            { id: "unassigned", label: `No brand${counts.unassigned ? ` (${counts.unassigned})` : ""}` },
          ]}
        />
        <Segmented
          value={platform}
          onChange={setPlatform}
          options={[
            { id: "all", label: "All platforms" },
            { id: "meta", label: "Meta" },
            { id: "google", label: "Google" },
          ]}
        />
        <div className="relative ml-auto">
          <Search className="pointer-events-none absolute left-2.5 top-2 size-4 text-faint" />
          <Input value={search} onChange={(e) => setSearch(e.target.value)} placeholder="Search name or ID" className="h-8 w-56 pl-8" aria-label="Search accounts" />
        </div>
      </div>
      <DataTable
        data={loading ? undefined : rows}
        loading={loading}
        columns={columns}
        getRowId={(a) => a.id}
        onRowClick={onOpen}
        initialSort={[{ id: "name", desc: false }]}
        maxHeight="60vh"
        empty={<EmptyState title={accounts?.length ? "No accounts match" : "No ad accounts yet"} description={accounts?.length ? undefined : "Connect Meta or Google Ads to discover accounts."} />}
      />
    </Card>
  );
}

function useUpdateAccount() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ a, patch }: { a: Account; patch: { brandId?: string | null; isManaged?: boolean; loginCustomerId?: string | null } }) => {
      const parsed = accountUpdateSchema.safeParse(patch);
      if (!parsed.success) throw new Error(parsed.error.issues[0]?.message ?? "Invalid value");
      return api.patch<{ initialSync: { syncJobId: string } | null }>(`/accounts/${a.id}`, parsed.data);
    },
    onSuccess: (r, { a, patch }) => {
      if (patch.isManaged !== undefined) toast.success(patch.isManaged ? `Managing ${a.name}` : `Stopped managing ${a.name}`, patch.isManaged && r.initialSync ? "Initial sync queued: structure, creatives and 30 days of insights." : undefined);
      else toast.success("Account updated");
      qc.invalidateQueries({ queryKey: ["accounts"] });
      qc.invalidateQueries({ queryKey: ["connections"] });
      qc.invalidateQueries({ queryKey: ["sync-jobs"] });
      qc.invalidateQueries({ queryKey: ["brands"] });
    },
    onError: (e) => toast.error("Could not update account", errorMessage(e)),
  });
}

function useSyncAccount() {
  const toast = useToast();
  const qc = useQueryClient();
  return useMutation({
    mutationFn: ({ a, scope, days }: { a: Account; scope: "full" | "structure" | "insights" | "creatives" | "reconciliation"; days?: number }) =>
      api.post<{ jobs: { jobType: string; deduplicated: boolean }[] }>(`/accounts/${a.id}/sync`, { scope, days }),
    onSuccess: (r, { a }) => {
      const dedup = r.jobs.filter((j) => j.deduplicated).length;
      toast.success(`Sync queued for ${a.name}`, dedup ? `${dedup} job(s) were already queued and were not duplicated.` : `${r.jobs.map((j) => titleCase(j.jobType)).join(", ")}`);
      qc.invalidateQueries({ queryKey: ["sync-jobs"] });
      qc.invalidateQueries({ queryKey: ["account-sync", a.id] });
      qc.invalidateQueries({ queryKey: ["accounts"] });
    },
    onError: (e) => toast.error("Could not queue sync", errorMessage(e)),
  });
}

function AccountDrawer({ account, onClose, isAdmin }: { account: Account | null; onClose: () => void; isAdmin: boolean }) {
  const canSync = useCan("analyst");
  const brands = useBrands();
  const update = useUpdateAccount();
  const sync = useSyncAccount();
  const [mcc, setMcc] = useState("");
  const history = useQuery({ queryKey: ["account-sync", account?.id], queryFn: () => api.get<SyncJob[]>(`/accounts/${account!.id}/sync-history`), enabled: !!account, refetchInterval: 10_000 });
  // Keep the drawer in step with the list after edits.
  const accounts = useQuery({ queryKey: ["accounts", false], queryFn: () => api.get<Account[]>("/accounts"), enabled: !!account });
  const a = accounts.data?.find((x) => x.id === account?.id) ?? account;
  useEffect(() => setMcc(account?.loginCustomerId ?? ""), [account]);
  if (!a) return <Drawer open={false} onClose={onClose} title="">{null}</Drawer>;
  return (
    <Drawer open={!!account} onClose={onClose} title={a.name} subtitle={`${PLATFORM_NAME[a.platform as "meta" | "google"]} · ${formatExternalId(a.platform, a.externalId)}`}>
      <div className="space-y-5">
        <KeyValue
          items={[
            { label: "Currency", value: a.currency },
            { label: "Time zone", value: a.timezone },
            { label: "Account status", value: titleCase(String(a.status ?? "unknown")) },
            { label: "Connection", value: `${a.connectionName ?? "—"} (${titleCase(a.connectionStatus ?? "unknown")})` },
            { label: a.platform === "meta" ? "Business" : "Manager (MCC)", value: a.businessName ?? a.managerName ?? "—" },
            { label: "Structure synced", value: a.lastStructureSyncAt ? dateTime(a.lastStructureSyncAt) : "never" },
            { label: "Insights synced", value: a.lastInsightsSyncAt ? dateTime(a.lastInsightsSyncAt) : "never" },
          ]}
        />
        {a.syncError && <Alert tone="danger" title="Last sync error">{a.syncError}</Alert>}

        <div className="space-y-3 rounded-lg p-3 ring-1 ring-line">
          <div className="flex items-center justify-between gap-3">
            <div>
              <p className="text-sm font-medium text-ink">Managed by AdControl</p>
              <p className="text-xs text-muted">Synced on schedule and included in dashboards, reports, automations and the assistant.</p>
            </div>
            <Switch checked={a.isManaged} disabled={!isAdmin || update.isPending} onChange={(v) => update.mutate({ a, patch: { isManaged: v } })} label="Managed" />
          </div>
          <Field label="Brand">
            <Select value={a.brandId ?? ""} disabled={!isAdmin || update.isPending} onChange={(e) => update.mutate({ a, patch: { brandId: e.target.value || null } })}>
              <option value="">Unassigned</option>
              {brands.data?.map((b) => (
                <option key={b.id} value={b.id}>
                  {b.name}
                </option>
              ))}
            </Select>
          </Field>
          {a.platform === "google" && (
            <Field label="Login customer ID (MCC)" hint="10 digits, no dashes. Needed when access to this account comes through a manager account.">
              <div className="flex gap-2">
                <Input value={mcc} onChange={(e) => setMcc(e.target.value.replace(/\D/g, "").slice(0, 10))} placeholder="1234567890" inputMode="numeric" disabled={!isAdmin} />
                <Button disabled={!isAdmin || mcc === (a.loginCustomerId ?? "")} loading={update.isPending} onClick={() => update.mutate({ a, patch: { loginCustomerId: mcc || null } })}>
                  Save
                </Button>
              </div>
            </Field>
          )}
        </div>

        {a.isManaged && canSync && (
          <div className="space-y-2">
            <h3 className="text-sm font-semibold text-ink">Sync now</h3>
            <div className="flex flex-wrap gap-2">
              <Button size="sm" variant="primary" icon={<RefreshCw className="size-4" />} loading={sync.isPending} onClick={() => sync.mutate({ a, scope: "full" })}>
                Full sync
              </Button>
              <Button size="sm" onClick={() => sync.mutate({ a, scope: "structure" })}>
                Structure
              </Button>
              <Popover
                trigger={() => <Button size="sm">Insights…</Button>}
              >
                {(close) => (
                  <div>
                    {[3, 7, 30, 90].map((d) => (
                      <button key={d} className="block w-full rounded px-2.5 py-1.5 text-left text-sm hover:bg-gray-50" onClick={() => (sync.mutate({ a, scope: "insights", days: d }), close())}>
                        Last {d} days
                      </button>
                    ))}
                  </div>
                )}
              </Popover>
              <Button size="sm" onClick={() => sync.mutate({ a, scope: "creatives" })}>
                Creatives
              </Button>
              <Button size="sm" onClick={() => sync.mutate({ a, scope: "reconciliation", days: 30 })} title="Re-fetch the last 30 days to pick up late conversions and corrections">
                Reconcile 30 days
              </Button>
            </div>
          </div>
        )}

        <div className="space-y-2">
          <h3 className="text-sm font-semibold text-ink">Sync history</h3>
          <SyncJobList jobs={history.data} loading={history.isLoading} />
        </div>
      </div>
    </Drawer>
  );
}

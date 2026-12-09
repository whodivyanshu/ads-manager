"use client";

import { useMutation, useQuery, useQueryClient } from "@tanstack/react-query";
import {
  BarChart3,
  Bell,
  Bot,
  CheckCheck,
  ClipboardCheck,
  FileBarChart,
  Image as ImageIcon,
  LayoutDashboard,
  LogOut,
  Megaphone,
  Menu,
  Plug,
  ScrollText,
  Settings,
  ShieldAlert,
  Tags,
  Workflow,
  X,
} from "lucide-react";
import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useState, type ReactNode } from "react";
import { Badge, Button, Dialog, Field, Input } from "@/components/ui/core";
import { Popover } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage, setCsrfToken } from "@/lib/api";
import { cn, relative } from "@/lib/format";
import { useSession } from "@/lib/session";
import type { Me, NotificationList, ProviderInfo, Settings as SettingsShape } from "@/lib/types";

const NAV: { section?: string; items: { href: string; label: string; icon: typeof LayoutDashboard; badge?: "approvals" }[] }[] = [
  {
    items: [
      { href: "/", label: "Dashboard", icon: LayoutDashboard },
      { href: "/campaigns", label: "Campaigns", icon: Megaphone },
      { href: "/analytics", label: "Analytics", icon: BarChart3 },
      { href: "/creatives", label: "Creatives", icon: ImageIcon },
    ],
  },
  {
    section: "Optimise",
    items: [
      { href: "/assistant", label: "AI assistant", icon: Bot },
      { href: "/automations", label: "Automations", icon: Workflow },
      { href: "/approvals", label: "Approvals", icon: ClipboardCheck, badge: "approvals" },
      { href: "/reports", label: "Reports", icon: FileBarChart },
    ],
  },
  {
    section: "Workspace",
    items: [
      { href: "/connections", label: "Connections", icon: Plug },
      { href: "/brands", label: "Brands", icon: Tags },
      { href: "/logs", label: "Activity log", icon: ScrollText },
      { href: "/settings", label: "Settings", icon: Settings },
    ],
  },
];

export function useAppSettings() {
  return useQuery({
    queryKey: ["settings"],
    queryFn: () => api.get<{ settings: SettingsShape; providers: ProviderInfo[]; environment: string }>("/settings"),
    staleTime: 60_000,
  });
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const pending = useQuery({ queryKey: ["proposals-count"], queryFn: () => api.get<{ pending: number }>("/proposals/count"), refetchInterval: 60_000 });
  return (
    <nav className="flex h-full flex-col gap-5 overflow-y-auto px-3 py-4">
      <Link href="/" className="flex items-center gap-2 px-2" onClick={onNavigate}>
        <img src="/icon.svg" alt="" className="size-7" />
        <span className="text-[15px] font-semibold tracking-tight text-white">AdControl</span>
      </Link>
      {NAV.map((group, gi) => (
        <div key={gi}>
          {group.section && <p className="mb-1 px-2 text-[11px] font-semibold tracking-wider text-slate-500 uppercase">{group.section}</p>}
          <ul className="space-y-0.5">
            {group.items.map((item) => {
              const active = item.href === "/" ? pathname === "/" : pathname.startsWith(item.href);
              const Icon = item.icon;
              const count = item.badge === "approvals" ? (pending.data?.pending ?? 0) : 0;
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onNavigate}
                    className={cn(
                      "flex items-center gap-2.5 rounded-md px-2 py-1.5 text-sm transition-colors",
                      active ? "bg-white/10 font-medium text-white" : "text-slate-300 hover:bg-white/5 hover:text-white",
                    )}
                  >
                    <Icon className="size-4 shrink-0" />
                    <span className="flex-1">{item.label}</span>
                    {count > 0 && <span className="rounded-full bg-amber-400 px-1.5 text-[11px] font-semibold text-gray-900">{count}</span>}
                  </Link>
                </li>
              );
            })}
          </ul>
        </div>
      ))}
    </nav>
  );
}

function Notifications() {
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ["notifications"], queryFn: () => api.get<NotificationList>("/notifications", { limit: 30 }), refetchInterval: 60_000 });
  const markAll = useMutation({ mutationFn: () => api.post("/notifications/read", { ids: "all" }), onSuccess: () => qc.invalidateQueries({ queryKey: ["notifications"] }) });
  const unread = q.data?.unread ?? 0;
  const tone = { critical: "bg-bad", warning: "bg-amber-500", info: "bg-blue-500", success: "bg-good" } as Record<string, string>;
  return (
    <Popover
      align="right"
      trigger={() => (
        <button className="relative rounded-md p-2 text-muted hover:bg-gray-100 hover:text-ink" aria-label="Notifications">
          <Bell className="size-4.5" />
          {unread > 0 && <span className="absolute top-1 right-1 flex min-w-4 items-center justify-center rounded-full bg-bad px-1 text-[10px] font-semibold text-white">{unread > 9 ? "9+" : unread}</span>}
        </button>
      )}
    >
      {(close) => (
        <div className="w-96">
          <div className="flex items-center justify-between px-2 py-1.5">
            <p className="text-sm font-semibold">Notifications</p>
            {unread > 0 && (
              <Button size="xs" variant="ghost" icon={<CheckCheck className="size-3.5" />} onClick={() => markAll.mutate()}>
                Mark all read
              </Button>
            )}
          </div>
          <div className="max-h-96 overflow-y-auto">
            {(q.data?.items ?? []).length === 0 && <p className="px-2 py-6 text-center text-sm text-muted">You're all caught up.</p>}
            {(q.data?.items ?? []).map((n) => (
              <Link key={n.id} href={n.link ?? "#"} onClick={close} className={cn("flex gap-2.5 rounded-md px-2 py-2 hover:bg-gray-50", !n.readAt && "bg-brand-50/40")}>
                <span className={cn("mt-1.5 size-2 shrink-0 rounded-full", tone[n.severity] ?? "bg-gray-400")} />
                <span className="min-w-0 flex-1">
                  <span className="block text-sm font-medium text-ink">{n.title}</span>
                  {n.body && <span className="mt-0.5 line-clamp-2 block text-xs text-muted">{n.body}</span>}
                  <span className="mt-0.5 block text-[11px] text-faint">{relative(n.createdAt)}</span>
                </span>
              </Link>
            ))}
          </div>
        </div>
      )}
    </Popover>
  );
}

function ChangePassword({ open, onClose }: { open: boolean; onClose: () => void }) {
  const toast = useToast();
  const qc = useQueryClient();
  const [current, setCurrent] = useState("");
  const [next, setNext] = useState("");
  const m = useMutation({
    mutationFn: () => api.post<Me>("/auth/password", { currentPassword: current, newPassword: next }),
    onSuccess: (me) => {
      setCsrfToken(me.csrfToken);
      qc.setQueryData(["me"], me);
      toast.success("Password changed", "Other sessions were signed out.");
      setCurrent("");
      setNext("");
      onClose();
    },
    onError: (e) => toast.error("Could not change password", errorMessage(e)),
  });
  return (
    <Dialog
      open={open}
      onClose={onClose}
      title="Change password"
      size="sm"
      footer={
        <>
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={m.isPending} onClick={() => m.mutate()} disabled={!current || next.length < 12}>
            Update password
          </Button>
        </>
      }
    >
      <div className="space-y-3">
        <Field label="Current password">
          <Input type="password" autoComplete="current-password" value={current} onChange={(e) => setCurrent(e.target.value)} />
        </Field>
        <Field label="New password" hint="12+ characters, upper- and lower-case letters and a number.">
          <Input type="password" autoComplete="new-password" value={next} onChange={(e) => setNext(e.target.value)} />
        </Field>
      </div>
    </Dialog>
  );
}

function UserMenu() {
  const { user } = useSession();
  const router = useRouter();
  const qc = useQueryClient();
  const [pw, setPw] = useState(false);
  const logout = async () => {
    await api.post("/auth/logout").catch(() => undefined);
    setCsrfToken(null);
    qc.clear();
    router.replace("/login");
  };
  return (
    <>
      <Popover
        align="right"
        trigger={() => (
          <button className="flex items-center gap-2 rounded-md py-1 pr-2 pl-1 hover:bg-gray-100">
            <span className="flex size-7 items-center justify-center rounded-full bg-brand-100 text-xs font-semibold text-brand-700">{user.name.slice(0, 1).toUpperCase()}</span>
            <span className="hidden text-left sm:block">
              <span className="block text-sm leading-tight font-medium">{user.name}</span>
              <span className="block text-[11px] leading-tight text-muted capitalize">{user.role}</span>
            </span>
          </button>
        )}
      >
        {(close) => (
          <div className="w-56">
            <p className="truncate px-2 py-1.5 text-xs text-muted">{user.email}</p>
            <button className="w-full rounded-md px-2 py-1.5 text-left text-sm hover:bg-gray-50" onClick={() => (close(), setPw(true))}>
              Change password
            </button>
            <button className="flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-sm text-bad hover:bg-bad-soft" onClick={logout}>
              <LogOut className="size-3.5" /> Sign out
            </button>
          </div>
        )}
      </Popover>
      <ChangePassword open={pw} onClose={() => setPw(false)} />
    </>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobile, setMobile] = useState(false);
  const settings = useAppSettings();
  const sandbox = settings.data?.providers.filter((p) => p.mode === "sandbox") ?? [];
  const killSwitch = settings.data?.settings["automation.killSwitch"];
  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-60 bg-slate-900 lg:block">
        <Sidebar />
      </aside>
      {mobile && (
        <div className="fixed inset-0 z-40 bg-black/40 lg:hidden" onClick={() => setMobile(false)}>
          <aside className="h-full w-64 bg-slate-900" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-60" style={{ ["--shell-banners" as string]: `${(sandbox.length > 0 ? 28 : 0) + (killSwitch ? 28 : 0)}px` }}>
        {sandbox.length > 0 && (
          <div className="bg-amber-400 px-4 py-1.5 text-center text-xs font-medium text-amber-950">
            Sandbox mode — {sandbox.map((s) => (s.platform === "meta" ? "Meta" : "Google Ads")).join(" and ")} data is simulated. No real advertising account is touched.
          </div>
        )}
        {killSwitch && (
          <Link href="/automations" className="flex items-center justify-center gap-2 bg-bad px-4 py-1.5 text-xs font-medium text-white">
            <ShieldAlert className="size-3.5" /> Automation kill switch is ON — automated and AI-initiated changes are blocked.
          </Link>
        )}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 border-b border-line bg-surface/90 px-4 backdrop-blur lg:px-6">
          <button className="rounded-md p-1.5 text-muted hover:bg-gray-100 lg:hidden" onClick={() => setMobile(true)} aria-label="Open menu">
            {mobile ? <X className="size-5" /> : <Menu className="size-5" />}
          </button>
          <div className="flex-1" />
          {settings.data && settings.data.environment !== "production" && <Badge tone="neutral">{settings.data.environment}</Badge>}
          <Notifications />
          <UserMenu />
        </header>
        <main className="min-w-0 flex-1 px-4 py-6 lg:px-6">{children}</main>
      </div>
    </div>
  );
}

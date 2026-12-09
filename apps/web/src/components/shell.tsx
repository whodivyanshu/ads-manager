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
  Sparkles,
  ChevronRight,
  FlaskConical,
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

function Logo() {
  return (
    <span className="flex items-center gap-2.5">
      <img src="/icon.svg" alt="" className="size-7 rounded-[9px] shadow-[0_1px_2px_rgb(0_0_0/0.2)]" />
      <span className="text-[15px] font-semibold tracking-[-0.02em] text-ink">AdControl</span>
    </span>
  );
}

function Sidebar({ onNavigate }: { onNavigate?: () => void }) {
  const pathname = usePathname();
  const pending = useQuery({ queryKey: ["proposals-count"], queryFn: () => api.get<{ pending: number }>("/proposals/count"), refetchInterval: 60_000 });
  return (
    <nav className="flex h-full flex-col overflow-y-auto px-3 pt-4 pb-3">
      <Link href="/" className="mb-6 px-2" onClick={onNavigate}>
        <Logo />
      </Link>
      <div className="flex-1 space-y-6">
        {NAV.map((group, gi) => (
          <div key={gi}>
            {group.section && <p className="mb-1.5 px-2.5 text-[11px] font-medium text-faint">{group.section}</p>}
            <ul className="space-y-px">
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
                        "group flex h-8 items-center gap-2.5 rounded-[10px] px-2.5 text-[13px] transition-[background-color,color,box-shadow] duration-150",
                        active ? "bg-surface font-medium text-ink shadow-card" : "text-ink-2 hover:bg-ink/[0.045] hover:text-ink",
                      )}
                    >
                      <Icon className={cn("size-[15px] shrink-0", active ? "text-ink" : "text-muted group-hover:text-ink-2")} strokeWidth={active ? 2.1 : 1.8} />
                      <span className="flex-1 truncate">{item.label}</span>
                      {count > 0 && <span className="tabular flex h-[18px] min-w-[18px] items-center justify-center rounded-full bg-ink px-1.5 text-[10px] font-semibold text-white">{count}</span>}
                    </Link>
                  </li>
                );
              })}
            </ul>
          </div>
        ))}
      </div>
      <Link
        href="/assistant"
        onClick={onNavigate}
        className="group relative mt-6 overflow-hidden rounded-2xl bg-ink p-3.5 text-white shadow-[0_8px_20px_-8px_rgb(0_0_0/0.45)]"
      >
        <span className="bg-dots-light absolute inset-0" />
        <span className="absolute -top-10 -right-8 size-28 rounded-full bg-[radial-gradient(circle,rgb(109_106_240/0.55),transparent_70%)] blur-md transition-transform duration-500 group-hover:scale-125" />
        <span className="relative flex items-center gap-2 text-[13px] font-medium">
          <Sparkles className="size-3.5 text-[#b9b7ff]" /> Ask the analyst
        </span>
        <span className="relative mt-1 block text-[11.5px] leading-snug text-white/60">Why did CPA rise this week? Which campaigns should get more budget?</span>
      </Link>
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
        <button className="relative flex size-8 items-center justify-center rounded-[10px] text-muted transition-colors hover:bg-ink/[0.05] hover:text-ink" aria-label="Notifications">
          <Bell className="size-4" strokeWidth={1.8} />
          {unread > 0 && <span className="absolute top-1 right-1 flex h-3.5 min-w-3.5 items-center justify-center rounded-full bg-bad px-1 text-[9px] font-semibold text-white ring-2 ring-canvas">{unread > 9 ? "9+" : unread}</span>}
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
          <button className="flex items-center gap-2 rounded-[10px] py-1 pr-2.5 pl-1 transition-colors hover:bg-ink/[0.05]">
            <span className="flex size-7 items-center justify-center rounded-full bg-[linear-gradient(135deg,#8f8cf5,#5b57e3)] text-[11px] font-semibold text-white shadow-[inset_0_1px_0_rgb(255_255_255/0.3)]">{user.name.slice(0, 1).toUpperCase()}</span>
            <span className="hidden text-left sm:block">
              <span className="block text-[13px] leading-tight font-medium">{user.name}</span>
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

function Breadcrumb() {
  const pathname = usePathname();
  const item = NAV.flatMap((g) => g.items).find((i) => (i.href === "/" ? pathname === "/" : pathname.startsWith(i.href)));
  const depth = pathname.split("/").filter(Boolean).length;
  return (
    <div className="flex min-w-0 items-center gap-1.5 text-[13px]">
      <span className="hidden text-muted sm:inline">Workspace</span>
      <ChevronRight className="hidden size-3.5 text-faint sm:inline" />
      <span className={cn("truncate", depth > 1 ? "text-muted" : "font-medium text-ink")}>{item?.label ?? "AdControl"}</span>
      {depth > 1 && (
        <>
          <ChevronRight className="size-3.5 text-faint" />
          <span className="truncate font-medium text-ink">{pathname.endsWith("/new") ? "New" : "Details"}</span>
        </>
      )}
    </div>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  const [mobile, setMobile] = useState(false);
  const settings = useAppSettings();
  const sandbox = settings.data?.providers.filter((p) => p.mode === "sandbox") ?? [];
  const killSwitch = settings.data?.settings["automation.killSwitch"];
  return (
    <div className="flex min-h-screen">
      <aside className="fixed inset-y-0 left-0 z-30 hidden w-[232px] lg:block">
        <Sidebar />
      </aside>
      {mobile && (
        <div className="fixed inset-0 z-40 bg-gray-950/25 backdrop-blur-[2px] lg:hidden" onClick={() => setMobile(false)}>
          <aside className="animate-fade-in h-full w-64 bg-canvas shadow-pop" onClick={(e) => e.stopPropagation()}>
            <Sidebar onNavigate={() => setMobile(false)} />
          </aside>
        </div>
      )}
      <div className="flex min-w-0 flex-1 flex-col lg:pl-[232px]" style={{ ["--shell-banners" as string]: `${killSwitch ? 36 : 0}px` }}>
        {killSwitch && (
          <Link href="/automations" className="mx-3 mt-3 flex items-center justify-center gap-2 rounded-xl bg-bad px-4 py-2 text-xs font-medium text-white shadow-button lg:mr-4 lg:ml-0">
            <ShieldAlert className="size-3.5" /> Automation kill switch is on. Automated and AI-initiated changes are blocked.
          </Link>
        )}
        <header className="sticky top-0 z-20 flex h-14 items-center gap-3 bg-canvas/80 px-4 backdrop-blur-xl backdrop-saturate-150 lg:px-8">
          <button className="flex size-8 items-center justify-center rounded-[10px] text-muted hover:bg-ink/[0.05] lg:hidden" onClick={() => setMobile(true)} aria-label="Open menu">
            {mobile ? <X className="size-4.5" /> : <Menu className="size-4.5" />}
          </button>
          <Breadcrumb />
          <div className="flex-1" />
          {sandbox.length > 0 && (
            <span
              className="hidden items-center gap-1.5 rounded-full bg-warn-soft px-2.5 py-1 text-[11px] font-medium text-warn ring-1 ring-warn/20 ring-inset sm:inline-flex"
              title={`${sandbox.map((p) => (p.platform === "meta" ? "Meta" : "Google Ads")).join(" and ")} data is simulated. No real advertising account is touched.`}
            >
              <FlaskConical className="size-3" /> Sandbox data
            </span>
          )}
          {settings.data && settings.data.environment !== "production" && <Badge tone="neutral">{settings.data.environment}</Badge>}
          <Notifications />
          <span className="h-5 w-px bg-line-strong" />
          <UserMenu />
        </header>
        <main className="min-w-0 flex-1 px-4 pt-3 pb-10 lg:px-8">
          <div className="mx-auto w-full max-w-[1480px]">{children}</div>
        </main>
      </div>
    </div>
  );
}

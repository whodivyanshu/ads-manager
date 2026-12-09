"use client";

import { useQuery, useQueryClient } from "@tanstack/react-query";
import { usePathname, useRouter } from "next/navigation";
import { createContext, useContext, useEffect, type ReactNode } from "react";
import { api, ApiError, setCsrfToken } from "./api";
import type { Me } from "./types";

const RANK = { viewer: 1, analyst: 2, admin: 3, owner: 4 } as const;
export type Role = keyof typeof RANK;

const Ctx = createContext<Me | null>(null);

/** Loads the signed-in user (and CSRF token); sends anonymous visitors to the login page. */
export function SessionGate({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const router = useRouter();
  const pathname = usePathname();
  const qc = useQueryClient();
  const me = useQuery({ queryKey: ["me"], queryFn: () => api.get<Me>("/auth/me"), staleTime: 5 * 60_000, retry: false });

  useEffect(() => {
    if (me.data) setCsrfToken(me.data.csrfToken);
  }, [me.data]);

  useEffect(() => {
    const onUnauth = () => {
      qc.clear();
      router.replace(`/login?next=${encodeURIComponent(pathname)}`);
    };
    window.addEventListener("adcontrol:unauthenticated", onUnauth);
    return () => window.removeEventListener("adcontrol:unauthenticated", onUnauth);
  }, [router, pathname, qc]);

  useEffect(() => {
    if (me.error instanceof ApiError && me.error.status === 401) router.replace(`/login?next=${encodeURIComponent(pathname)}`);
  }, [me.error, router, pathname]);

  if (!me.data) return <>{fallback}</>;
  setCsrfToken(me.data.csrfToken);
  return <Ctx.Provider value={me.data}>{children}</Ctx.Provider>;
}

export function useSession(): Me {
  const s = useContext(Ctx);
  if (!s) throw new Error("useSession outside SessionGate");
  return s;
}

export function useCan(min: Role): boolean {
  const s = useContext(Ctx);
  if (!s) return false;
  return (RANK[s.user.role as Role] ?? 0) >= RANK[min];
}

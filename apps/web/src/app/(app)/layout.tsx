"use client";

import type { ReactNode } from "react";
import { AppShell } from "@/components/shell";
import { Spinner } from "@/components/ui/core";
import { SessionGate } from "@/lib/session";

export default function AppLayout({ children }: { children: ReactNode }) {
  return (
    <SessionGate
      fallback={
        <div className="flex min-h-screen items-center justify-center">
          <Spinner className="size-6" />
        </div>
      }
    >
      <AppShell>{children}</AppShell>
    </SessionGate>
  );
}

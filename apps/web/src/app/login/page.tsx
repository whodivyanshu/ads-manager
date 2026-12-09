"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { loginSchema } from "@adcontrol/validation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { AuthLayout } from "@/components/auth-layout";
import { Alert, Button, Field, Input } from "@/components/ui/core";
import { api, errorMessage, setCsrfToken } from "@/lib/api";
import type { Me } from "@/lib/types";

type LoginForm = z.input<typeof loginSchema>;

function safeNext(next: string | null) {
  return next && next.startsWith("/") && !next.startsWith("//") ? next : "/";
}

function LoginInner() {
  const router = useRouter();
  const params = useSearchParams();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const setup = useQuery({ queryKey: ["setup-status"], queryFn: () => api.get<{ needsSetup: boolean }>("/auth/setup-status"), retry: false });
  useEffect(() => {
    if (setup.data?.needsSetup) router.replace("/setup");
  }, [setup.data, router]);

  const form = useForm<LoginForm>({ resolver: zodResolver(loginSchema), defaultValues: { email: "", password: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await api.post<Me>("/auth/login", values);
      setCsrfToken(me.csrfToken);
      qc.setQueryData(["me"], me);
      router.replace(safeNext(params.get("next")));
    } catch (e) {
      setError(errorMessage(e));
    }
  });

  return (
    <AuthLayout title="Sign in" subtitle="Use your AdControl account. Access is limited to your team.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="username" autoFocus {...form.register("email")} invalid={Boolean(form.formState.errors.email)} />
        </Field>
        <Field label="Password" error={form.formState.errors.password?.message}>
          <Input type="password" autoComplete="current-password" {...form.register("password")} invalid={Boolean(form.formState.errors.password)} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={form.formState.isSubmitting}>
          Sign in
        </Button>
        <p className="text-xs text-muted">After 5 failed attempts the account is locked for 15 minutes.</p>
      </form>
    </AuthLayout>
  );
}

export default function LoginPage() {
  return (
    <Suspense>
      <LoginInner />
    </Suspense>
  );
}

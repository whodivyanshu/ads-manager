"use client";

import { zodResolver } from "@hookform/resolvers/zod";
import { setupSchema } from "@adcontrol/validation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useRouter } from "next/navigation";
import { useEffect, useState } from "react";
import { useForm } from "react-hook-form";
import type { z } from "zod";
import { AuthLayout } from "@/components/auth-layout";
import { Alert, Button, Field, Input } from "@/components/ui/core";
import { api, errorMessage, setCsrfToken } from "@/lib/api";
import type { Me } from "@/lib/types";

type SetupForm = z.input<typeof setupSchema>;

export default function SetupPage() {
  const router = useRouter();
  const qc = useQueryClient();
  const [error, setError] = useState<string | null>(null);
  const status = useQuery({ queryKey: ["setup-status"], queryFn: () => api.get<{ needsSetup: boolean }>("/auth/setup-status"), retry: false });
  useEffect(() => {
    if (status.data && !status.data.needsSetup) router.replace("/login");
  }, [status.data, router]);
  const form = useForm<SetupForm>({ resolver: zodResolver(setupSchema), defaultValues: { name: "", email: "", password: "" } });
  const onSubmit = form.handleSubmit(async (values) => {
    setError(null);
    try {
      const me = await api.post<Me>("/auth/setup", values);
      setCsrfToken(me.csrfToken);
      qc.setQueryData(["me"], me);
      router.replace("/connections");
    } catch (e) {
      setError(errorMessage(e));
    }
  });
  return (
    <AuthLayout title="Create the owner account" subtitle="First-time setup. This account can invite teammates and manage connections.">
      <form onSubmit={onSubmit} className="space-y-4" noValidate>
        {error && <Alert tone="danger">{error}</Alert>}
        <Field label="Your name" error={form.formState.errors.name?.message}>
          <Input autoFocus {...form.register("name")} />
        </Field>
        <Field label="Work email" error={form.formState.errors.email?.message}>
          <Input type="email" autoComplete="username" {...form.register("email")} />
        </Field>
        <Field label="Password" hint="At least 12 characters with upper- and lower-case letters and a number." error={form.formState.errors.password?.message}>
          <Input type="password" autoComplete="new-password" {...form.register("password")} />
        </Field>
        <Button type="submit" variant="primary" className="w-full" loading={form.formState.isSubmitting}>
          Create account
        </Button>
      </form>
    </AuthLayout>
  );
}

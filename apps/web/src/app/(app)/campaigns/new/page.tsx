"use client";

import { ArrowLeft } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { PlatformIcon } from "@/components/badges";
import { GoogleCreate } from "@/components/campaign/google-create";
import { MetaCreate } from "@/components/campaign/meta-create";
import { useAccounts } from "@/components/filter-bar";
import { Alert, Button, EmptyState, Field, PageHeader, Select, Skeleton } from "@/components/ui/core";
import { cn } from "@/lib/format";
import { useCan } from "@/lib/session";

export default function NewCampaignPage() {
  const can = useCan("admin");
  const accounts = useAccounts(true);
  const [platform, setPlatform] = useState<"meta" | "google">("meta");
  const [accountId, setAccountId] = useState("");
  const list = (accounts.data ?? []).filter((a) => a.platform === platform);
  const account = list.find((a) => a.id === accountId) ?? list[0];

  if (!can) return <EmptyState title="You need admin access to create campaigns" />;

  return (
    <div className="space-y-5">
      <Link href="/campaigns" className="inline-flex items-center gap-1 text-sm text-muted hover:text-ink">
        <ArrowLeft className="size-4" /> Campaigns
      </Link>
      <PageHeader title="New campaign" description="Build a Meta or Google Ads campaign. It is created paused, verified by reading it back, and recorded in the audit log." />

      <div className="flex flex-wrap items-end gap-4 rounded-card border border-line bg-surface p-4 shadow-card">
        <div>
          <p className="mb-1 text-xs font-medium text-ink-2">Platform</p>
          <div className="flex gap-2">
            {(["meta", "google"] as const).map((p) => (
              <button
                key={p}
                type="button"
                onClick={() => (setPlatform(p), setAccountId(""))}
                className={cn("flex items-center gap-2 rounded-lg border px-4 py-2 text-sm font-medium", platform === p ? "border-brand-500 bg-brand-50 text-brand-700 ring-1 ring-brand-500" : "border-line hover:bg-gray-50")}
              >
                <PlatformIcon platform={p} />
                {p === "meta" ? "Meta Ads" : "Google Ads"}
              </button>
            ))}
          </div>
        </div>
        <Field label="Ad account" className="min-w-72">
          {accounts.isLoading ? (
            <Skeleton className="h-9 w-72" />
          ) : (
            <Select value={account?.id ?? ""} onChange={(e) => setAccountId(e.target.value)} disabled={!list.length}>
              {list.map((a) => (
                <option key={a.id} value={a.id}>
                  {a.name} · {a.currency}
                  {a.brandName ? ` · ${a.brandName}` : ""}
                </option>
              ))}
            </Select>
          )}
        </Field>
      </div>

      {!accounts.isLoading && !account && (
        <Alert
          tone="info"
          title={`No managed ${platform === "meta" ? "Meta" : "Google Ads"} account`}
          action={
            <Link href="/connections">
              <Button size="sm">Go to Connections</Button>
            </Link>
          }
        >
          Connect the platform and mark at least one ad account as managed first.
        </Alert>
      )}
      {account && (platform === "meta" ? <MetaCreate key={account.id} account={account} /> : <GoogleCreate key={account.id} account={account} />)}
    </div>
  );
}

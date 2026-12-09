"use client";

import { META_BID_STRATEGIES, META_CTA_TYPES, META_OBJECTIVES, META_OPTIMIZATION_GOALS } from "@adcontrol/provider-types";
import { metaAdCreateSchema, metaAdSetCreateSchema, metaCampaignCreateSchema } from "@adcontrol/validation";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { ImagePlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { MediaPicker, MediaThumbs } from "@/components/media-picker";
import { Alert, Button, Checkbox, Field, Input, Segmented, Select, Switch, Textarea } from "@/components/ui/core";
import { api } from "@/lib/api";
import { titleCase } from "@/lib/format";
import type { Account, MetaAssets } from "@/lib/types";
import { ChipToggle, COUNTRY_PRESETS, FieldGroup, type Issues, Section, StepList, useStepRunner, validate } from "./create-common";

const OBJECTIVE_LABELS: Record<string, string> = {
  OUTCOME_SALES: "Sales",
  OUTCOME_LEADS: "Leads",
  OUTCOME_TRAFFIC: "Traffic",
  OUTCOME_ENGAGEMENT: "Engagement",
  OUTCOME_AWARENESS: "Awareness",
  OUTCOME_APP_PROMOTION: "App promotion",
};
const DEFAULT_GOAL: Record<string, string> = {
  OUTCOME_SALES: "OFFSITE_CONVERSIONS",
  OUTCOME_LEADS: "LEAD_GENERATION",
  OUTCOME_TRAFFIC: "LANDING_PAGE_VIEWS",
  OUTCOME_ENGAGEMENT: "POST_ENGAGEMENT",
  OUTCOME_AWARENESS: "REACH",
  OUTCOME_APP_PROMOTION: "APP_INSTALLS",
};
const SPECIAL = ["EMPLOYMENT", "HOUSING", "FINANCIAL_PRODUCTS_SERVICES", "ISSUES_ELECTIONS_POLITICS"] as const;

type Form = {
  name: string;
  objective: string;
  cbo: boolean;
  campaignBudget: string;
  bidStrategy: string;
  special: string[];
  withAdSet: boolean;
  adSetName: string;
  adSetBudget: string;
  optimizationGoal: string;
  countries: string[];
  ageMin: number;
  ageMax: number;
  gender: "all" | "1" | "2";
  pixelId: string;
  eventType: string;
  withAd: boolean;
  adName: string;
  pageId: string;
  primaryText: string;
  headline: string;
  link: string;
  cta: string;
};

export function MetaCreate({ account }: { account: Account }) {
  const qc = useQueryClient();
  const runner = useStepRunner();
  const [issues, setIssues] = useState<Issues>({});
  const [media, setMedia] = useState<string[]>([]);
  const [picker, setPicker] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const assets = useQuery({ queryKey: ["meta-assets", account.id], queryFn: () => api.get<MetaAssets>(`/accounts/${account.id}/meta-assets`), staleTime: 5 * 60_000 });
  const { register, watch, setValue, getValues } = useForm<Form>({
    defaultValues: {
      name: "",
      objective: "OUTCOME_SALES",
      cbo: true,
      campaignBudget: "",
      bidStrategy: "LOWEST_COST_WITHOUT_CAP",
      special: [],
      withAdSet: true,
      adSetName: "",
      adSetBudget: "",
      optimizationGoal: "OFFSITE_CONVERSIONS",
      countries: [account.currency === "INR" ? "IN" : "US"],
      ageMin: 18,
      ageMax: 65,
      gender: "all",
      pixelId: "",
      eventType: "PURCHASE",
      withAd: true,
      adName: "",
      pageId: "",
      primaryText: "",
      headline: "",
      link: "https://",
      cta: "SHOP_NOW",
    },
  });
  const f = watch();
  const ids = { campaign: "", adSet: "" };

  function payloads(v: Form) {
    const campaign = {
      adAccountId: account.id,
      name: v.name,
      objective: v.objective,
      status: "PAUSED",
      specialAdCategories: v.special,
      budgetMode: v.cbo ? "campaign" : "adset",
      dailyBudget: v.cbo && v.campaignBudget ? Number(v.campaignBudget) : undefined,
      bidStrategy: v.bidStrategy || undefined,
    };
    const conversionGoal = v.optimizationGoal === "OFFSITE_CONVERSIONS" || v.optimizationGoal === "VALUE";
    const adSet = {
      campaignId: "00000000-0000-4000-8000-000000000000",
      name: v.adSetName || `${v.name} – Ad set`,
      status: "PAUSED",
      dailyBudget: !v.cbo && v.adSetBudget ? Number(v.adSetBudget) : undefined,
      optimizationGoal: v.optimizationGoal,
      billingEvent: "IMPRESSIONS",
      targeting: { countries: v.countries, ageMin: Number(v.ageMin), ageMax: Number(v.ageMax), genders: v.gender === "all" ? [] : [Number(v.gender)], advantageAudience: true },
      promotedObject: conversionGoal && v.pixelId ? { pixelId: v.pixelId, customEventType: v.eventType } : v.objective === "OUTCOME_ENGAGEMENT" && v.pageId ? { pageId: v.pageId } : undefined,
    };
    const ad = {
      adSetId: "00000000-0000-4000-8000-000000000000",
      name: v.adName || `${v.name} – Ad 1`,
      status: "PAUSED",
      creative: {
        format: "image",
        name: `${v.adName || v.name} – creative`,
        pageId: v.pageId,
        instagramUserId: assets.data?.pages.find((p) => p.id === v.pageId)?.instagram?.id,
        primaryText: v.primaryText || undefined,
        headline: v.headline || undefined,
        callToAction: v.cta,
        link: v.link,
        mediaAssetId: media[0],
      },
    };
    return { campaign, adSet, ad };
  }

  async function submit() {
    const v = getValues();
    const p = payloads(v);
    const found: Issues = {
      ...validate(metaCampaignCreateSchema, p.campaign),
      ...(v.withAdSet ? validate(metaAdSetCreateSchema, p.adSet, "adSet.") : {}),
      ...(v.withAdSet && v.withAd ? validate(metaAdCreateSchema, p.ad, "ad.") : {}),
    };
    if (v.withAdSet && (v.optimizationGoal === "OFFSITE_CONVERSIONS" || v.optimizationGoal === "VALUE") && !v.pixelId) found["adSet.promotedObject"] = "Choose the pixel and conversion event to optimise for";
    setIssues(found);
    if (Object.keys(found).length) return;
    await runner.run([
      {
        id: "campaign",
        label: `Create campaign “${v.name}” (paused)`,
        exec: async (confirm) => {
          const r = await api.post<{ id: string }>("/meta/campaigns", { ...p.campaign, confirm });
          ids.campaign = r.id;
          setCreatedId(r.id);
          return "Created on Meta and saved.";
        },
      },
      {
        id: "adset",
        label: "Create ad set (paused)",
        skip: !v.withAdSet,
        exec: async (confirm) => {
          const r = await api.post<{ id: string }>("/meta/ad-sets", { ...p.adSet, campaignId: ids.campaign || createdId, confirm });
          ids.adSet = r.id;
          return undefined;
        },
      },
      {
        id: "ad",
        label: "Create creative and ad (paused)",
        skip: !v.withAdSet || !v.withAd,
        exec: async () => {
          await api.post("/meta/ads", { ...p.ad, adSetId: ids.adSet });
          return "Meta reviews new ads before they can deliver.";
        },
      },
    ]);
    qc.invalidateQueries({ queryKey: ["campaigns"] });
  }

  const err = (k: string) => issues[k];
  const conversionGoal = f.optimizationGoal === "OFFSITE_CONVERSIONS" || f.optimizationGoal === "VALUE";
  const busy = runner.running || runner.steps.some((s) => s.status === "done");

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
      <div className="space-y-5">
        <Section title="Campaign" description="Everything is created paused; nothing spends until you enable it.">
          <Field label="Campaign name" required error={err("name")}>
            <Input {...register("name")} placeholder="BC | Prospecting | Winter Sale" maxLength={400} />
          </Field>
          <FieldGroup label="Objective" error={err("objective")}>
            <Segmented
              value={f.objective}
              onChange={(v) => {
                setValue("objective", v);
                setValue("optimizationGoal", DEFAULT_GOAL[v] ?? "LINK_CLICKS");
              }}
              options={META_OBJECTIVES.map((o) => ({ id: o, label: OBJECTIVE_LABELS[o] ?? o }))}
            />
          </FieldGroup>
          <div className="flex items-center justify-between rounded-lg border border-line p-3">
            <div>
              <p className="text-sm font-medium">Advantage campaign budget</p>
              <p className="text-xs text-muted">One budget on the campaign, distributed across ad sets by Meta. Off = budgets on each ad set.</p>
            </div>
            <Switch checked={f.cbo} onChange={(v) => setValue("cbo", v)} label="Advantage campaign budget" />
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {f.cbo && (
              <Field label={`Daily budget (${account.currency})`} required error={err("dailyBudget")}>
                <Input type="number" min={1} step="any" {...register("campaignBudget")} />
              </Field>
            )}
            <Field label="Bid strategy" error={err("bidStrategy")}>
              <Select {...register("bidStrategy")}>
                {META_BID_STRATEGIES.map((b) => (
                  <option key={b} value={b}>
                    {titleCase(b)}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <FieldGroup label="Special ad categories" hint="Required by Meta for credit, employment, housing and political ads.">
            <div className="flex flex-wrap gap-4">
              {SPECIAL.map((s) => (
                <Checkbox key={s} text={titleCase(s)} checked={f.special.includes(s)} onChange={(on) => setValue("special", on ? [...f.special, s] : f.special.filter((x) => x !== s))} />
              ))}
            </div>
          </FieldGroup>
        </Section>

        <Section title="Ad set" description="Audience, placements and optimisation." aside={<Switch checked={f.withAdSet} onChange={(v) => setValue("withAdSet", v)} label="Create an ad set" />}>
          {f.withAdSet ? (
            <>
              <div className="grid gap-4 sm:grid-cols-2">
                <Field label="Ad set name" error={err("adSet.name")}>
                  <Input {...register("adSetName")} placeholder={f.name ? `${f.name} – Ad set` : "Broad – 18-45"} />
                </Field>
                {!f.cbo && (
                  <Field label={`Daily budget (${account.currency})`} required error={err("adSet.dailyBudget")}>
                    <Input type="number" min={1} step="any" {...register("adSetBudget")} />
                  </Field>
                )}
                <Field label="Optimisation goal" error={err("adSet.optimizationGoal")}>
                  <Select {...register("optimizationGoal")}>
                    {META_OPTIMIZATION_GOALS.map((g) => (
                      <option key={g} value={g}>
                        {titleCase(g)}
                      </option>
                    ))}
                  </Select>
                </Field>
              </div>
              {conversionGoal && (
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Pixel / dataset" required error={err("adSet.promotedObject")}>
                    <Select {...register("pixelId")}>
                      <option value="">Choose a pixel…</option>
                      {assets.data?.pixels.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name} ({p.id})
                        </option>
                      ))}
                    </Select>
                  </Field>
                  <Field label="Conversion event">
                    <Select {...register("eventType")}>
                      {["PURCHASE", "ADD_TO_CART", "INITIATED_CHECKOUT", "LEAD", "COMPLETE_REGISTRATION", "CONTENT_VIEW"].map((e) => (
                        <option key={e} value={e}>
                          {titleCase(e)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
              )}
              <FieldGroup label="Countries" error={err("adSet.targeting.countries")}>
                <ChipToggle options={COUNTRY_PRESETS.map((c) => ({ id: c.code, label: c.label }))} value={f.countries} onChange={(v) => setValue("countries", v)} />
              </FieldGroup>
              <div className="grid gap-4 sm:grid-cols-3">
                <Field label="Minimum age" error={err("adSet.targeting.ageMin")}>
                  <Input type="number" min={13} max={65} {...register("ageMin", { valueAsNumber: true })} />
                </Field>
                <Field label="Maximum age">
                  <Input type="number" min={13} max={65} {...register("ageMax", { valueAsNumber: true })} />
                </Field>
                <Field label="Gender">
                  <Select {...register("gender")}>
                    <option value="all">All</option>
                    <option value="1">Men</option>
                    <option value="2">Women</option>
                  </Select>
                </Field>
              </div>
              <p className="text-xs text-muted">Placements: Advantage+ placements (automatic). Advantage+ audience is on; the ages and genders above are suggestions Meta may expand beyond.</p>
            </>
          ) : (
            <p className="text-sm text-muted">Only the campaign will be created. You can add ad sets later in Meta Ads Manager.</p>
          )}
        </Section>

        {f.withAdSet && (
          <Section title="Ad" description="Single-image ad using an image from the creative library." aside={<Switch checked={f.withAd} onChange={(v) => setValue("withAd", v)} label="Create an ad" />}>
            {f.withAd ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Ad name" error={err("ad.name")}>
                    <Input {...register("adName")} placeholder={f.name ? `${f.name} – Ad 1` : ""} />
                  </Field>
                  <Field label="Facebook Page" required error={err("ad.creative.pageId")}>
                    <Select {...register("pageId")}>
                      <option value="">{assets.isLoading ? "Loading pages…" : "Choose a Page…"}</option>
                      {assets.data?.pages.map((p) => (
                        <option key={p.id} value={p.id}>
                          {p.name}
                          {p.instagram?.username ? ` · @${p.instagram.username}` : ""}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <FieldGroup label="Image" error={err("ad.creative.mediaAssetId")}>
                  <div className="flex items-center gap-3">
                    <MediaThumbs ids={media} onRemove={() => setMedia([])} />
                    <Button size="sm" icon={<ImagePlus className="size-4" />} onClick={() => setPicker(true)}>
                      {media.length ? "Change image" : "Choose image"}
                    </Button>
                  </div>
                </FieldGroup>
                <Field label="Primary text" error={err("ad.creative.primaryText")}>
                  <Textarea rows={3} {...register("primaryText")} maxLength={2200} placeholder="Winter drop is live — premium leather, made to last." />
                </Field>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Headline" error={err("ad.creative.headline")}>
                    <Input {...register("headline")} maxLength={255} />
                  </Field>
                  <Field label="Call to action">
                    <Select {...register("cta")}>
                      {META_CTA_TYPES.map((c) => (
                        <option key={c} value={c}>
                          {titleCase(c)}
                        </option>
                      ))}
                    </Select>
                  </Field>
                </div>
                <Field label="Destination URL" required error={err("ad.creative.link")}>
                  <Input type="url" {...register("link")} />
                </Field>
              </>
            ) : (
              <p className="text-sm text-muted">No ad will be created.</p>
            )}
          </Section>
        )}
      </div>

      <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <div className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-sm font-semibold">Summary</p>
          <ul className="space-y-1 text-sm text-ink-2">
            <li>Account: {account.name}</li>
            <li>Objective: {OBJECTIVE_LABELS[f.objective]}</li>
            <li>Budget: {f.cbo ? (f.campaignBudget ? `${account.currency} ${f.campaignBudget}/day on the campaign` : "not set") : f.adSetBudget ? `${account.currency} ${f.adSetBudget}/day on the ad set` : "set on ad sets"}</li>
            <li>Status after creation: Paused</li>
          </ul>
          {Object.keys(issues).length > 0 && <Alert tone="danger">Fix the highlighted fields ({Object.keys(issues).length}).</Alert>}
          <Button variant="primary" className="w-full" loading={runner.running} disabled={busy} onClick={submit}>
            Create paused
          </Button>
          <p className="text-xs text-muted">Budgets are checked against your safety limits; large budgets need confirmation. Every step is written to the audit log.</p>
        </div>
        <StepList
          runner={runner}
          onDone={
            createdId ? (
              <Link href={`/campaigns/${createdId}`}>
                <Button className="w-full">Open campaign</Button>
              </Link>
            ) : null
          }
        />
        {runner.steps.some((s) => s.status === "done") && createdId && !runner.running && runner.steps.some((s) => s.status === "failed") && (
          <Link href={`/campaigns/${createdId}`} className="block text-center text-xs text-brand-700 underline">
            Open the created campaign
          </Link>
        )}
      </div>
      <MediaPicker open={picker} onClose={() => setPicker(false)} onPick={setMedia} initial={media} />
    </div>
  );
}

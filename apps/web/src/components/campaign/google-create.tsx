"use client";

import { googleCampaignCreateSchema, googleKeywordsCreateSchema, googleRsaSchema } from "@adcontrol/validation";
import { useQueryClient } from "@tanstack/react-query";
import { CheckCircle2, ImagePlus } from "lucide-react";
import Link from "next/link";
import { useState } from "react";
import { useForm } from "react-hook-form";
import { MediaPicker, MediaThumbs } from "@/components/media-picker";
import { Alert, Button, Checkbox, Field, Input, Segmented, Select, Switch, Textarea } from "@/components/ui/core";
import { useToast } from "@/components/ui/toast";
import { api, ApiError, errorMessage } from "@/lib/api";
import { titleCase } from "@/lib/format";
import type { Account } from "@/lib/types";
import { apiIssues, ChipToggle, COUNTRY_PRESETS, FieldGroup, type Issues, LANGUAGE_PRESETS, Section, StepList, useStepRunner, validate } from "./create-common";
import { LinesField } from "./google-panels";

type Channel = "SEARCH" | "PERFORMANCE_MAX" | "SHOPPING" | "DISPLAY" | "DEMAND_GEN";
const CHANNELS: { id: Channel; label: string }[] = [
  { id: "SEARCH", label: "Search" },
  { id: "PERFORMANCE_MAX", label: "Performance Max" },
  { id: "SHOPPING", label: "Shopping" },
  { id: "DISPLAY", label: "Display" },
  { id: "DEMAND_GEN", label: "Demand Gen" },
];
const STRATEGIES: Record<Channel, string[]> = {
  SEARCH: ["MAXIMIZE_CONVERSIONS", "MAXIMIZE_CONVERSION_VALUE", "TARGET_CPA", "TARGET_ROAS", "MAXIMIZE_CLICKS", "MANUAL_CPC"],
  PERFORMANCE_MAX: ["MAXIMIZE_CONVERSION_VALUE", "MAXIMIZE_CONVERSIONS", "TARGET_ROAS", "TARGET_CPA"],
  SHOPPING: ["MANUAL_CPC", "MAXIMIZE_CLICKS", "TARGET_ROAS"],
  DISPLAY: ["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "MAXIMIZE_CLICKS", "MANUAL_CPC"],
  DEMAND_GEN: ["MAXIMIZE_CONVERSIONS", "TARGET_CPA", "MAXIMIZE_CLICKS"],
};

type Form = {
  name: string;
  dailyBudget: string;
  strategy: string;
  targetCpa: string;
  targetRoas: string;
  startDate: string;
  endDate: string;
  searchPartners: boolean;
  displayNetwork: boolean;
  merchantId: string;
  feedLabel: string;
  agName: string;
  agBusinessName: string;
  agFinalUrl: string;
  withAdGroup: boolean;
  adGroupName: string;
  cpcBid: string;
  keywords: string;
  matchType: "EXACT" | "PHRASE" | "BROAD";
  finalUrl: string;
  path1: string;
  path2: string;
};

function lines(text: string, match: Form["matchType"]) {
  return text
    .split("\n")
    .map((l) => l.trim())
    .filter(Boolean)
    .map((l) => (/^\[.*\]$/.test(l) ? { text: l.slice(1, -1).trim(), matchType: "EXACT" as const } : /^".*"$/.test(l) ? { text: l.slice(1, -1).trim(), matchType: "PHRASE" as const } : { text: l, matchType: match }));
}

export function GoogleCreate({ account }: { account: Account }) {
  const qc = useQueryClient();
  const toast = useToast();
  const runner = useStepRunner();
  const [channel, setChannel] = useState<Channel>("SEARCH");
  const [locations, setLocations] = useState<string[]>([account.currency === "INR" ? "2356" : "2840"]);
  const [languages, setLanguages] = useState<string[]>(["1000"]);
  const [issues, setIssues] = useState<Issues>({});
  const [validated, setValidated] = useState(false);
  const [validating, setValidating] = useState(false);
  const [createdId, setCreatedId] = useState<string | null>(null);
  const [headlines, setHeadlines] = useState(["", "", ""]);
  const [descriptions, setDescriptions] = useState(["", ""]);
  const [pmaxHeadlines, setPmaxHeadlines] = useState(["", "", ""]);
  const [pmaxLong, setPmaxLong] = useState([""]);
  const [pmaxDesc, setPmaxDesc] = useState(["", ""]);
  const [images, setImages] = useState<{ marketing: string[]; square: string[]; logo: string[] }>({ marketing: [], square: [], logo: [] });
  const [picker, setPicker] = useState<null | keyof typeof images>(null);
  const { register, watch, getValues, setValue } = useForm<Form>({
    defaultValues: {
      name: "",
      dailyBudget: "",
      strategy: "MAXIMIZE_CONVERSIONS",
      targetCpa: "",
      targetRoas: "",
      startDate: "",
      endDate: "",
      searchPartners: false,
      displayNetwork: false,
      merchantId: "",
      feedLabel: "",
      agName: "Asset group 1",
      agBusinessName: "",
      agFinalUrl: "https://",
      withAdGroup: true,
      adGroupName: "",
      cpcBid: "",
      keywords: "",
      matchType: "PHRASE",
      finalUrl: "https://",
      path1: "",
      path2: "",
    },
  });
  const f = watch();

  function campaignPayload(v: Form) {
    const base = {
      adAccountId: account.id,
      name: v.name,
      dailyBudget: Number(v.dailyBudget) || 0,
      status: "PAUSED",
      startDate: v.startDate || undefined,
      endDate: v.endDate || undefined,
      bidding: {
        strategy: v.strategy,
        targetCpa: v.strategy === "TARGET_CPA" && v.targetCpa ? Number(v.targetCpa) : undefined,
        targetRoas: v.strategy === "TARGET_ROAS" && v.targetRoas ? Number(v.targetRoas) : undefined,
      },
      locationIds: locations,
      languageIds: languages,
      channelType: channel,
    };
    if (channel === "SEARCH") return { ...base, networks: { googleSearch: true, searchNetwork: v.searchPartners, contentNetwork: v.displayNetwork } };
    if (channel === "SHOPPING") return { ...base, merchantId: v.merchantId, feedLabel: v.feedLabel || undefined, campaignPriority: 0, enableLocal: false };
    if (channel === "PERFORMANCE_MAX")
      return {
        ...base,
        merchantId: v.merchantId || undefined,
        feedLabel: v.feedLabel || undefined,
        assetGroup: {
          name: v.agName,
          finalUrl: v.agFinalUrl,
          businessName: v.agBusinessName,
          headlines: pmaxHeadlines.map((h) => h.trim()).filter(Boolean),
          longHeadlines: pmaxLong.map((h) => h.trim()).filter(Boolean),
          descriptions: pmaxDesc.map((h) => h.trim()).filter(Boolean),
          marketingImageAssetIds: images.marketing,
          squareMarketingImageAssetIds: images.square,
          logoAssetIds: images.logo,
          youtubeVideoIds: [],
        },
      };
    return base;
  }

  const searchExtras = channel === "SEARCH" && f.withAdGroup;
  function check() {
    const v = getValues();
    const found: Issues = { ...validate(googleCampaignCreateSchema, campaignPayload(v)) };
    if (searchExtras) {
      if (!v.adGroupName.trim()) found["ag.name"] = "Ad group name is required";
      const kws = lines(v.keywords, v.matchType);
      if (kws.length) Object.assign(found, validate(googleKeywordsCreateSchema, { adGroupId: "00000000-0000-4000-8000-000000000000", keywords: kws }, "kw."));
      Object.assign(
        found,
        validate(
          googleRsaSchema,
          {
            adGroupId: "00000000-0000-4000-8000-000000000000",
            headlines: headlines.filter((h) => h.trim()).map((text) => ({ text })),
            descriptions: descriptions.filter((d) => d.trim()).map((text) => ({ text })),
            finalUrls: [v.finalUrl],
            path1: v.path1 || undefined,
            path2: v.path2 || undefined,
          },
          "rsa.",
        ),
      );
    }
    setIssues(found);
    return Object.keys(found).length === 0;
  }

  async function validateWithGoogle() {
    if (!check()) return;
    setValidating(true);
    try {
      await api.post("/google/campaigns?validateOnly=1", { ...campaignPayload(getValues()), confirm: true });
      setValidated(true);
      toast.success("Google Ads accepted the campaign settings", "Nothing was created (validate-only request).");
    } catch (e) {
      setValidated(false);
      setIssues(apiIssues(e));
      toast.error("Google Ads rejected the settings", errorMessage(e));
    } finally {
      setValidating(false);
    }
  }

  async function submit() {
    if (!check()) return;
    const v = getValues();
    const ids = { campaign: "", adGroup: "" };
    const kws = lines(v.keywords, v.matchType);
    await runner.run([
      {
        id: "campaign",
        label: `Create ${titleCase(channel)} campaign “${v.name}” (paused)`,
        exec: async (confirm) => {
          const r = await api.post<{ id: string | null; verified?: boolean }>("/google/campaigns", { ...campaignPayload(v), confirm });
          if (!r.id) throw new ApiError(500, "NOT_SAVED", "Created on Google Ads, but it could not be read back yet — run a sync.");
          ids.campaign = r.id;
          setCreatedId(r.id);
          return r.verified ? "Created and verified by read-back." : "Created; read-back pending.";
        },
      },
      {
        id: "adgroup",
        label: "Create ad group (paused)",
        skip: !searchExtras,
        exec: async () => {
          const r = await api.post<{ id: string }>("/google/ad-groups", { campaignId: ids.campaign, name: v.adGroupName, status: "PAUSED", type: "SEARCH_STANDARD", cpcBid: v.cpcBid ? Number(v.cpcBid) : undefined });
          ids.adGroup = r.id;
        },
      },
      {
        id: "keywords",
        label: `Add ${kws.length} keyword(s) (paused)`,
        skip: !searchExtras || kws.length === 0,
        exec: async () => {
          await api.post("/google/keywords", { adGroupId: ids.adGroup, keywords: kws, status: "PAUSED" });
        },
      },
      {
        id: "rsa",
        label: "Create responsive search ad (paused)",
        skip: !searchExtras,
        exec: async () => {
          await api.post("/google/ads", {
            adGroupId: ids.adGroup,
            status: "PAUSED",
            headlines: headlines.filter((h) => h.trim()).map((text) => ({ text: text.trim() })),
            descriptions: descriptions.filter((d) => d.trim()).map((text) => ({ text: text.trim() })),
            finalUrls: [v.finalUrl],
            path1: v.path1 || undefined,
            path2: v.path2 || undefined,
          });
          return "Google reviews new ads before they serve.";
        },
      },
    ]);
    qc.invalidateQueries({ queryKey: ["campaigns"] });
  }

  const err = (k: string) => issues[k];
  const busy = runner.running || runner.steps.some((s) => s.status === "done");
  const strategies = STRATEGIES[channel];

  return (
    <div className="grid gap-5 xl:grid-cols-[1fr_320px]">
      <div className="space-y-5">
        <Section title="Campaign type">
          <Segmented
            value={channel}
            onChange={(c) => {
              setChannel(c);
              setValidated(false);
              if (!STRATEGIES[c].includes(f.strategy)) setValue("strategy", STRATEGIES[c][0]!);
            }}
            options={CHANNELS}
          />
          <p className="text-xs text-muted">
            {channel === "SEARCH" && "Text ads on Google Search results, driven by keywords."}
            {channel === "PERFORMANCE_MAX" && "One campaign across Search, Shopping, YouTube, Display, Discover, Gmail and Maps, driven by assets and (optionally) your product feed."}
            {channel === "SHOPPING" && "Standard Shopping: product ads from your Merchant Center feed."}
            {channel === "DISPLAY" && "Image ads across the Google Display Network. Ad groups and responsive display ads are added in Google Ads."}
            {channel === "DEMAND_GEN" && "YouTube, Discover and Gmail placements. Ad groups and ads are added in Google Ads."}
          </p>
        </Section>

        <Section title="Campaign settings" description="Created paused. Validate first to have Google Ads check everything without creating anything.">
          <Field label="Campaign name" required error={err("name")}>
            <Input {...register("name")} maxLength={255} placeholder="WL – Search – Leather Jackets" />
          </Field>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label={`Average daily budget (${account.currency})`} required error={err("dailyBudget")}>
              <Input type="number" min={1} step="any" {...register("dailyBudget")} />
            </Field>
            <Field label="Bidding" error={err("bidding.strategy")}>
              <Select {...register("strategy")}>
                {strategies.map((s) => (
                  <option key={s} value={s}>
                    {titleCase(s)}
                  </option>
                ))}
              </Select>
            </Field>
            {f.strategy === "TARGET_CPA" && (
              <Field label={`Target CPA (${account.currency})`} required error={err("bidding.targetCpa")}>
                <Input type="number" min={0.01} step="any" {...register("targetCpa")} />
              </Field>
            )}
            {f.strategy === "TARGET_ROAS" && (
              <Field label="Target ROAS (e.g. 4 = 400%)" required error={err("bidding.targetRoas")}>
                <Input type="number" min={0.01} step="any" {...register("targetRoas")} />
              </Field>
            )}
            <Field label="Start date (optional)" error={err("startDate")}>
              <Input type="date" {...register("startDate")} />
            </Field>
            <Field label="End date (optional)" error={err("endDate")}>
              <Input type="date" {...register("endDate")} />
            </Field>
          </div>
          <FieldGroup label="Locations" error={err("locationIds")}>
            <ChipToggle options={COUNTRY_PRESETS.map((c) => ({ id: c.geo, label: c.label }))} value={locations} onChange={setLocations} />
          </FieldGroup>
          <FieldGroup label="Languages" error={err("languageIds")}>
            <ChipToggle options={LANGUAGE_PRESETS} value={languages} onChange={setLanguages} />
          </FieldGroup>
          {channel === "SEARCH" && (
            <FieldGroup label="Networks">
              <div className="flex flex-wrap gap-5">
                <Checkbox text="Google Search (always on)" checked disabled onChange={() => {}} />
                <Checkbox text="Search partners" checked={f.searchPartners} onChange={(v) => setValue("searchPartners", v)} />
                <Checkbox text="Display Network" checked={f.displayNetwork} onChange={(v) => setValue("displayNetwork", v)} />
              </div>
            </FieldGroup>
          )}
          {(channel === "SHOPPING" || channel === "PERFORMANCE_MAX") && (
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label={`Merchant Center ID${channel === "SHOPPING" ? "" : " (optional, for a product feed)"}`} required={channel === "SHOPPING"} error={err("merchantId")}>
                <Input inputMode="numeric" {...register("merchantId")} />
              </Field>
              <Field label="Feed label (optional)" error={err("feedLabel")}>
                <Input {...register("feedLabel")} placeholder="IN" />
              </Field>
            </div>
          )}
        </Section>

        {channel === "PERFORMANCE_MAX" && (
          <Section title="Asset group" description="Google mixes these assets into ads for every channel. More, varied assets usually mean better ad strength.">
            <div className="grid gap-4 sm:grid-cols-2">
              <Field label="Asset group name" error={err("assetGroup.name")}>
                <Input {...register("agName")} />
              </Field>
              <Field label="Business name" required error={err("assetGroup.businessName")}>
                <Input {...register("agBusinessName")} maxLength={25} />
              </Field>
            </div>
            <Field label="Final URL" required error={err("assetGroup.finalUrl")}>
              <Input type="url" {...register("agFinalUrl")} />
            </Field>
            <LinesField label="Headlines" values={pmaxHeadlines} onChange={setPmaxHeadlines} min={3} max={15} limit={30} />
            {err("assetGroup.headlines") && <p className="text-xs text-bad">{err("assetGroup.headlines")}</p>}
            <LinesField label="Long headlines" values={pmaxLong} onChange={setPmaxLong} min={1} max={5} limit={90} />
            <LinesField label="Descriptions" values={pmaxDesc} onChange={setPmaxDesc} min={2} max={5} limit={90} />
            {(
              [
                ["marketing", "Landscape images (1.91:1)", "assetGroup.marketingImageAssetIds"],
                ["square", "Square images (1:1)", "assetGroup.squareMarketingImageAssetIds"],
                ["logo", "Logos (1:1)", "assetGroup.logoAssetIds"],
              ] as const
            ).map(([k, label, path]) => (
              <FieldGroup key={k} label={label} error={err(path)}>
                <div className="flex flex-wrap items-center gap-3">
                  <MediaThumbs ids={images[k]} onRemove={(id) => setImages((s) => ({ ...s, [k]: s[k].filter((x) => x !== id) }))} />
                  <Button size="sm" icon={<ImagePlus className="size-4" />} onClick={() => setPicker(k)}>
                    Choose
                  </Button>
                </div>
              </FieldGroup>
            ))}
          </Section>
        )}

        {channel === "SEARCH" && (
          <Section title="Ad group, keywords and ad" description="Optional — you can also add these later on the campaign page." aside={<Switch checked={f.withAdGroup} onChange={(v) => setValue("withAdGroup", v)} label="Create an ad group" />}>
            {f.withAdGroup ? (
              <>
                <div className="grid gap-4 sm:grid-cols-2">
                  <Field label="Ad group name" required error={err("ag.name")}>
                    <Input {...register("adGroupName")} placeholder="Leather Jackets – Men" />
                  </Field>
                  <Field label="Default max CPC (manual CPC only)">
                    <Input type="number" min={0.01} step="any" {...register("cpcBid")} />
                  </Field>
                </div>
                <div className="grid gap-4 sm:grid-cols-[1fr_180px]">
                  <Field label="Keywords" hint='One per line; [exact] and "phrase" notation supported. Added paused.' error={Object.entries(issues).find(([k]) => k.startsWith("kw."))?.[1]}>
                    <Textarea rows={6} {...register("keywords")} placeholder={"leather jacket men\n[brown leather jacket]"} />
                  </Field>
                  <Field label="Default match type">
                    <Select {...register("matchType")}>
                      <option value="EXACT">Exact</option>
                      <option value="PHRASE">Phrase</option>
                      <option value="BROAD">Broad</option>
                    </Select>
                  </Field>
                </div>
                <LinesField label="Headlines" values={headlines} onChange={setHeadlines} min={3} max={15} limit={30} />
                {err("rsa.headlines") && <p className="text-xs text-bad">{err("rsa.headlines")}</p>}
                <LinesField label="Descriptions" values={descriptions} onChange={setDescriptions} min={2} max={4} limit={90} />
                {err("rsa.descriptions") && <p className="text-xs text-bad">{err("rsa.descriptions")}</p>}
                <div className="grid gap-4 sm:grid-cols-[1fr_140px_140px]">
                  <Field label="Final URL" required error={err("rsa.finalUrls.0") ?? err("rsa.finalUrls")}>
                    <Input type="url" {...register("finalUrl")} />
                  </Field>
                  <Field label="Path 1" error={err("rsa.path1")}>
                    <Input maxLength={15} {...register("path1")} />
                  </Field>
                  <Field label="Path 2" error={err("rsa.path2")}>
                    <Input maxLength={15} {...register("path2")} />
                  </Field>
                </div>
              </>
            ) : (
              <p className="text-sm text-muted">Only the campaign will be created.</p>
            )}
          </Section>
        )}
      </div>

      <div className="space-y-4 xl:sticky xl:top-4 xl:self-start">
        <div className="space-y-3 rounded-card border border-line bg-surface p-4 shadow-card">
          <p className="text-sm font-semibold">Summary</p>
          <ul className="space-y-1 text-sm text-ink-2">
            <li>Account: {account.name}</li>
            <li>Type: {CHANNELS.find((c) => c.id === channel)?.label}</li>
            <li>Budget: {f.dailyBudget ? `${account.currency} ${f.dailyBudget}/day` : "not set"}</li>
            <li>Bidding: {titleCase(f.strategy)}</li>
            <li>Status after creation: Paused</li>
          </ul>
          {Object.keys(issues).length > 0 && (
            <Alert tone="danger">
              Fix the highlighted fields:
              <ul className="mt-1 list-disc pl-4 text-xs">
                {Object.entries(issues)
                  .slice(0, 6)
                  .map(([k, m]) => (
                    <li key={k}>{m}</li>
                  ))}
              </ul>
            </Alert>
          )}
          {validated && (
            <p className="flex items-center gap-1.5 text-xs text-good">
              <CheckCircle2 className="size-3.5" /> Validated by Google Ads
            </p>
          )}
          <Button className="w-full" loading={validating} disabled={busy} onClick={validateWithGoogle}>
            Validate with Google
          </Button>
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
      </div>
      <MediaPicker
        open={picker !== null}
        onClose={() => setPicker(null)}
        multiple
        initial={picker ? images[picker] : []}
        onPick={(ids) => picker && setImages((s) => ({ ...s, [picker]: ids }))}
        title="Choose images"
        hint="Images are uploaded to the Google Ads account as image assets when the campaign is created."
      />
    </div>
  );
}

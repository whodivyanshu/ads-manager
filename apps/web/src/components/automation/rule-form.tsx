"use client";

import { AUTOMATION_METRICS, AUTOMATION_OPERATORS, automationRuleSchema, OPERATOR_LABELS } from "@adcontrol/validation";
import { useMutation, useQueryClient } from "@tanstack/react-query";
import { Plus, ShieldAlert, X } from "lucide-react";
import { useState } from "react";
import { apiIssues, type Issues, validate } from "@/components/campaign/create-common";
import { useAccounts, useBrands } from "@/components/filter-bar";
import { Alert, Button, Drawer, Field, Input, Segmented, Select, Switch, Textarea } from "@/components/ui/core";
import { MultiSelect } from "@/components/ui/popover";
import { useToast } from "@/components/ui/toast";
import { api, errorMessage } from "@/lib/api";
import type { Rule } from "@/lib/types";

type Condition = { metric: string; operator: string; value: string };
export type RuleDraft = {
  name: string;
  description: string;
  enabled: boolean;
  mode: "suggest" | "auto";
  platform: "" | "meta" | "google";
  brandId: string;
  adAccountIds: string[];
  level: "campaign" | "ad_set" | "ad_group" | "ad" | "keyword";
  nameContains: string;
  conditionLogic: "and" | "or";
  conditions: Condition[];
  actionType: "pause" | "enable" | "notify" | "increase_budget" | "decrease_budget";
  percent: string;
  maxBudget: string;
  minBudget: string;
  lookbackPreset: "today" | "yesterday" | "last_7d" | "last_14d" | "last_30d";
  evaluationIntervalMinutes: string;
  minSpend: string;
  minImpressions: string;
  minClicks: string;
  cooldownMinutes: string;
  maxActionsPerRun: string;
};

export const EMPTY_RULE: RuleDraft = {
  name: "",
  description: "",
  enabled: false,
  mode: "suggest",
  platform: "",
  brandId: "",
  adAccountIds: [],
  level: "campaign",
  nameContains: "",
  conditionLogic: "and",
  conditions: [{ metric: "cpa", operator: "gt", value: "" }],
  actionType: "pause",
  percent: "15",
  maxBudget: "",
  minBudget: "",
  lookbackPreset: "last_7d",
  evaluationIntervalMinutes: "60",
  minSpend: "",
  minImpressions: "",
  minClicks: "",
  cooldownMinutes: "1440",
  maxActionsPerRun: "10",
};

export const RULE_TEMPLATES: { id: string; label: string; description: string; draft: Partial<RuleDraft> }[] = [
  {
    id: "high_cpa",
    label: "Pause high-CPA campaigns",
    description: "Suggest pausing campaigns whose 7-day CPA is above a threshold after meaningful spend.",
    draft: { name: "Pause campaigns with high CPA", level: "campaign", conditions: [{ metric: "cpa", operator: "gt", value: "1500" }], actionType: "pause", minSpend: "5000", lookbackPreset: "last_7d" },
  },
  {
    id: "scale",
    label: "Scale winners (bounded)",
    description: "Suggest +15% budget for campaigns with ROAS above 4, never above a ceiling.",
    draft: { name: "Scale high-ROAS campaigns", level: "campaign", conditions: [{ metric: "roas", operator: "gt", value: "4" }], actionType: "increase_budget", percent: "15", maxBudget: "20000", minSpend: "3000", cooldownMinutes: "4320" },
  },
  {
    id: "no_conv",
    label: "Stop spend without conversions",
    description: "Ads that spent but never converted in the last 14 days.",
    draft: { name: "Pause ads with spend and no conversions", level: "ad", conditions: [{ metric: "spend", operator: "gt", value: "3000" }, { metric: "conversions", operator: "eq", value: "0" }], actionType: "pause", lookbackPreset: "last_14d" },
  },
  {
    id: "disapproved",
    label: "Alert on disapproved ads",
    description: "Notify when an enabled ad is disapproved.",
    draft: { name: "Alert: disapproved ads", level: "ad", conditions: [{ metric: "is_disapproved", operator: "eq", value: "1" }], actionType: "notify", lookbackPreset: "today", evaluationIntervalMinutes: "60" },
  },
  {
    id: "fatigue",
    label: "Creative fatigue (Meta)",
    description: "Notify when frequency is high and CTR has dropped.",
    draft: { name: "Creative fatigue alert", platform: "meta", level: "ad", conditions: [{ metric: "frequency", operator: "gt", value: "3.5" }, { metric: "ctr_change_pct", operator: "lt", value: "-25" }], actionType: "notify", lookbackPreset: "last_7d" },
  },
];

export function draftFromRule(r: Rule): RuleDraft {
  const a = r.action as { type: RuleDraft["actionType"]; percent?: number; maxBudget?: number; minBudget?: number };
  const s = (v: number | null | undefined) => (v === null || v === undefined ? "" : String(v));
  return {
    name: r.name,
    description: r.description ?? "",
    enabled: r.enabled,
    mode: r.mode as RuleDraft["mode"],
    platform: (r.platform ?? "") as RuleDraft["platform"],
    brandId: r.brandId ?? "",
    adAccountIds: (r.adAccountIds as string[]) ?? [],
    level: r.level as RuleDraft["level"],
    nameContains: r.nameContains ?? "",
    conditionLogic: r.conditionLogic as RuleDraft["conditionLogic"],
    conditions: r.conditions.map((c) => ({ metric: c.metric, operator: c.operator, value: String(c.value) })),
    actionType: a.type,
    percent: s(a.percent),
    maxBudget: s(a.maxBudget),
    minBudget: s(a.minBudget),
    lookbackPreset: r.lookbackPreset as RuleDraft["lookbackPreset"],
    evaluationIntervalMinutes: String(r.evaluationIntervalMinutes),
    minSpend: s(r.minSpend === null ? null : Number(r.minSpend)),
    minImpressions: s(r.minImpressions),
    minClicks: s(r.minClicks),
    cooldownMinutes: String(r.cooldownMinutes),
    maxActionsPerRun: String(r.maxActionsPerRun),
  };
}

function payload(d: RuleDraft) {
  const n = (v: string) => (v.trim() === "" ? undefined : Number(v));
  const budget = d.actionType === "increase_budget" || d.actionType === "decrease_budget";
  return {
    name: d.name,
    description: d.description || null,
    enabled: d.enabled,
    mode: d.mode,
    platform: d.platform || null,
    brandId: d.brandId || null,
    adAccountIds: d.adAccountIds,
    level: d.level,
    nameContains: d.nameContains || null,
    conditionLogic: d.conditionLogic,
    conditions: d.conditions.map((c) => ({ metric: c.metric, operator: c.operator, value: Number(c.value) })),
    action: { type: d.actionType, percent: budget ? n(d.percent) : undefined, maxBudget: budget ? n(d.maxBudget) : undefined, minBudget: budget ? n(d.minBudget) : undefined },
    lookbackPreset: d.lookbackPreset,
    evaluationIntervalMinutes: n(d.evaluationIntervalMinutes) ?? 60,
    minSpend: n(d.minSpend) ?? null,
    minImpressions: n(d.minImpressions) ?? null,
    minClicks: n(d.minClicks) ?? null,
    cooldownMinutes: n(d.cooldownMinutes) ?? 1440,
    maxActionsPerRun: n(d.maxActionsPerRun) ?? 10,
  };
}

const LEVELS = [
  { id: "campaign", label: "Campaigns" },
  { id: "ad_set", label: "Ad sets (Meta)" },
  { id: "ad_group", label: "Ad groups (Google)" },
  { id: "ad", label: "Ads" },
  { id: "keyword", label: "Keywords (Google)" },
] as const;

export function RuleForm({ open, onClose, ruleId, initial }: { open: boolean; onClose: () => void; ruleId: string | null; initial: RuleDraft }) {
  const qc = useQueryClient();
  const toast = useToast();
  const brands = useBrands();
  const accounts = useAccounts(true);
  const [d, setD] = useState<RuleDraft>(initial);
  const [issues, setIssues] = useState<Issues>({});
  const set = <K extends keyof RuleDraft>(k: K, v: RuleDraft[K]) => setD((x) => ({ ...x, [k]: v }));
  const save = useMutation({
    mutationFn: () => (ruleId ? api.put(`/automations/rules/${ruleId}`, payload(d)) : api.post("/automations/rules", payload(d))),
    onSuccess: () => {
      toast.success(ruleId ? "Rule updated" : "Rule created", d.enabled ? `Runs every ${d.evaluationIntervalMinutes} minutes in ${d.mode === "auto" ? "auto" : "suggest"} mode.` : "It is disabled — use Test to preview, then enable it.");
      qc.invalidateQueries({ queryKey: ["rules"] });
      onClose();
    },
    onError: (e) => {
      setIssues(apiIssues(e));
      toast.error("Could not save the rule", errorMessage(e));
    },
  });
  const submit = () => {
    const found = validate(automationRuleSchema, payload(d));
    d.conditions.forEach((c, i) => {
      if (c.value.trim() === "" || !Number.isFinite(Number(c.value))) found[`conditions.${i}.value`] = "Enter a number";
    });
    setIssues(found);
    if (!Object.keys(found).length) save.mutate();
  };
  const budgetAction = d.actionType === "increase_budget" || d.actionType === "decrease_budget";
  const err = (k: string) => issues[k];
  const accountOptions = (accounts.data ?? []).filter((a) => !d.platform || a.platform === d.platform).map((a) => ({ id: a.id, label: `${a.platform === "meta" ? "Meta" : "Google"} · ${a.name}` }));
  return (
    <Drawer
      open={open}
      onClose={onClose}
      width="max-w-2xl"
      title={ruleId ? "Edit rule" : "New automation rule"}
      subtitle="Rules evaluate synced metrics on a schedule. Suggest mode creates approval requests; auto mode acts within your safety limits."
      footer={
        <>
          {Object.keys(issues).length > 0 && <span className="mr-auto text-xs text-bad">{Object.values(issues)[0]}</span>}
          <Button onClick={onClose}>Cancel</Button>
          <Button variant="primary" loading={save.isPending} onClick={submit}>
            {ruleId ? "Save rule" : "Create rule"}
          </Button>
        </>
      }
    >
      <div className="space-y-6">
        <div className="space-y-3">
          <Field label="Rule name" required error={err("name")}>
            <Input value={d.name} onChange={(e) => set("name", e.target.value)} maxLength={200} />
          </Field>
          <Field label="Description (optional)">
            <Textarea rows={2} value={d.description} onChange={(e) => set("description", e.target.value)} />
          </Field>
        </div>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-semibold">Apply to</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Platform" error={err("platform")}>
              <Select value={d.platform} onChange={(e) => (set("platform", e.target.value as RuleDraft["platform"]), set("adAccountIds", []))}>
                <option value="">Meta and Google</option>
                <option value="meta">Meta only</option>
                <option value="google">Google only</option>
              </Select>
            </Field>
            <Field label="Level" error={err("level")}>
              <Select value={d.level} onChange={(e) => set("level", e.target.value as RuleDraft["level"])}>
                {LEVELS.map((l) => (
                  <option key={l.id} value={l.id}>
                    {l.label}
                  </option>
                ))}
              </Select>
            </Field>
            <Field label="Brand">
              <Select value={d.brandId} onChange={(e) => set("brandId", e.target.value)}>
                <option value="">All brands</option>
                {brands.data?.map((b) => (
                  <option key={b.id} value={b.id}>
                    {b.name}
                  </option>
                ))}
              </Select>
            </Field>
          </div>
          <div className="grid gap-3 sm:grid-cols-2">
            <div>
              <p className="mb-1 text-xs font-medium text-ink-2">Ad accounts</p>
              <MultiSelect label="Accounts" options={accountOptions} value={d.adAccountIds} onChange={(v) => set("adAccountIds", v)} />
              <p className="mt-1 text-xs text-muted">None selected = every managed account.</p>
            </div>
            <Field label="Name contains (optional)" hint="Only entities whose name contains this text.">
              <Input value={d.nameContains} onChange={(e) => set("nameContains", e.target.value)} placeholder="e.g. Prospecting" />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 flex items-center gap-2 text-sm font-semibold">
            When
            <Segmented
              size="xs"
              value={d.conditionLogic}
              onChange={(v) => set("conditionLogic", v)}
              options={[
                { id: "and", label: "all match" },
                { id: "or", label: "any matches" },
              ]}
            />
          </legend>
          {d.conditions.map((c, i) => (
            <div key={i} className="flex items-start gap-2">
              <Select className="flex-1" value={c.metric} onChange={(e) => set("conditions", d.conditions.map((x, j) => (j === i ? { ...x, metric: e.target.value } : x)))} aria-label="Metric">
                {AUTOMATION_METRICS.map((m) => (
                  <option key={m.key} value={m.key}>
                    {m.label}
                  </option>
                ))}
              </Select>
              <Select className="w-20" value={c.operator} onChange={(e) => set("conditions", d.conditions.map((x, j) => (j === i ? { ...x, operator: e.target.value } : x)))} aria-label="Operator">
                {AUTOMATION_OPERATORS.map((o) => (
                  <option key={o} value={o}>
                    {OPERATOR_LABELS[o]}
                  </option>
                ))}
              </Select>
              <div className="w-36">
                <Input type="number" step="any" value={c.value} onChange={(e) => set("conditions", d.conditions.map((x, j) => (j === i ? { ...x, value: e.target.value } : x)))} aria-label="Value" />
                {err(`conditions.${i}.value`) && <p className="mt-1 text-xs text-bad">{err(`conditions.${i}.value`)}</p>}
              </div>
              <Button variant="ghost" size="sm" aria-label="Remove condition" disabled={d.conditions.length === 1} onClick={() => set("conditions", d.conditions.filter((_, j) => j !== i))}>
                <X className="size-4" />
              </Button>
            </div>
          ))}
          <div className="flex items-center justify-between">
            <Button size="xs" variant="ghost" icon={<Plus className="size-3.5" />} disabled={d.conditions.length >= 10} onClick={() => set("conditions", [...d.conditions, { metric: "spend", operator: "gt", value: "" }])}>
              Add condition
            </Button>
            <p className="text-xs text-muted">Money values are in the reporting currency; percentages as numbers (2 = 2%).</p>
          </div>
          <div className="grid gap-3 sm:grid-cols-4">
            <Field label="Lookback">
              <Select value={d.lookbackPreset} onChange={(e) => set("lookbackPreset", e.target.value as RuleDraft["lookbackPreset"])}>
                <option value="today">Today</option>
                <option value="yesterday">Yesterday</option>
                <option value="last_7d">Last 7 days</option>
                <option value="last_14d">Last 14 days</option>
                <option value="last_30d">Last 30 days</option>
              </Select>
            </Field>
            <Field label="Min. spend">
              <Input type="number" min={0} value={d.minSpend} onChange={(e) => set("minSpend", e.target.value)} />
            </Field>
            <Field label="Min. impressions">
              <Input type="number" min={0} value={d.minImpressions} onChange={(e) => set("minImpressions", e.target.value)} />
            </Field>
            <Field label="Min. clicks">
              <Input type="number" min={0} value={d.minClicks} onChange={(e) => set("minClicks", e.target.value)} />
            </Field>
          </div>
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-semibold">Then</legend>
          <Segmented
            value={d.actionType}
            onChange={(v) => set("actionType", v)}
            options={[
              { id: "pause", label: "Pause" },
              { id: "enable", label: "Enable" },
              { id: "increase_budget", label: "Increase budget" },
              { id: "decrease_budget", label: "Decrease budget" },
              { id: "notify", label: "Notify only" },
            ]}
          />
          {err("action.type") && <p className="text-xs text-bad">{err("action.type")}</p>}
          {budgetAction && (
            <div className="grid gap-3 sm:grid-cols-3">
              <Field label="By %" required error={err("action.percent")}>
                <Input type="number" min={1} max={100} value={d.percent} onChange={(e) => set("percent", e.target.value)} />
              </Field>
              {d.actionType === "increase_budget" ? (
                <Field label="Never above (daily, account currency)" required error={err("action.maxBudget")}>
                  <Input type="number" min={1} value={d.maxBudget} onChange={(e) => set("maxBudget", e.target.value)} />
                </Field>
              ) : (
                <Field label="Never below (optional)" error={err("action.minBudget")}>
                  <Input type="number" min={1} value={d.minBudget} onChange={(e) => set("minBudget", e.target.value)} />
                </Field>
              )}
            </div>
          )}
          {d.actionType === "increase_budget" && <p className="text-xs text-muted">Budget increases always need a ceiling. The global maximum increase %, campaign budget cap and account daily cap from Settings also apply.</p>}
        </fieldset>

        <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-semibold">Schedule and safety</legend>
          <div className="grid gap-3 sm:grid-cols-3">
            <Field label="Evaluate every (minutes)" error={err("evaluationIntervalMinutes")}>
              <Input type="number" min={15} max={10080} value={d.evaluationIntervalMinutes} onChange={(e) => set("evaluationIntervalMinutes", e.target.value)} />
            </Field>
            <Field label="Cooldown per entity (minutes)" error={err("cooldownMinutes")}>
              <Input type="number" min={15} max={43200} value={d.cooldownMinutes} onChange={(e) => set("cooldownMinutes", e.target.value)} />
            </Field>
            <Field label="Max actions per run" error={err("maxActionsPerRun")}>
              <Input type="number" min={1} max={100} value={d.maxActionsPerRun} onChange={(e) => set("maxActionsPerRun", e.target.value)} />
            </Field>
          </div>
          <div className="rounded-lg border border-line p-3">
            <div className="flex items-center justify-between gap-3">
              <div>
                <p className="text-sm font-medium">Mode</p>
                <p className="text-xs text-muted">Suggest: every action waits in Approvals. Auto: applied immediately (still bounded by safety limits and the kill switch).</p>
              </div>
              <Segmented
                value={d.mode}
                onChange={(v) => set("mode", v)}
                options={[
                  { id: "suggest", label: "Suggest" },
                  { id: "auto", label: "Auto" },
                ]}
              />
            </div>
            {d.mode === "auto" && (
              <Alert tone="warning" className="mt-3" title="Auto mode changes live campaigns">
                <span className="inline-flex items-start gap-1">
                  <ShieldAlert className="mt-0.5 size-3.5 shrink-0" /> Test the rule first. Changes above the confirmation threshold are turned into approval requests instead of being applied.
                </span>
              </Alert>
            )}
          </div>
          <label className="flex items-center gap-2 text-sm">
            <Switch checked={d.enabled} onChange={(v) => set("enabled", v)} label="Enabled" /> Enabled
          </label>
        </fieldset>
      </div>
    </Drawer>
  );
}

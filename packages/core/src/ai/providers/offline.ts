import { runTool, type AgentResult, type AgentRunOptions, type AiProvider, type ToolCallRecord } from "./types";

/** Markdown table cell: names such as "BC | Prospecting" must not split the row. */
const cell = (v: unknown) => String(v ?? "–").replace(/\|/g, "\\|").replace(/\n/g, " ");

/**
 * Built-in offline analyst (development / sandbox only). It is NOT an LLM: it routes the question to one of the
 * read-only data tools and renders the real tool output as a structured summary. It never invents numbers and
 * never creates proposals. It exists so the assistant UI is usable before an AI provider key is configured.
 */
export class OfflineAnalystProvider implements AiProvider {
  readonly id = "offline" as const;
  readonly defaultModel = "offline-analyst";

  async run(opts: AgentRunOptions): Promise<AgentResult> {
    const q = [...opts.history].reverse().find((h) => h.role === "user")?.content.toLowerCase() ?? "";
    const log: ToolCallRecord[] = [];
    const preset = /yesterday/.test(q) ? "yesterday" : /today/.test(q) ? "today" : /7|week/.test(q) ? "last_7d" : /14/.test(q) ? "last_14d" : /month/.test(q) ? "this_month" : "last_30d";
    const platforms = /google/.test(q) && !/meta|facebook|instagram/.test(q) ? ["google"] : /meta|facebook|instagram/.test(q) && !/google/.test(q) ? ["meta"] : undefined;
    const base = { preset, ...(platforms ? { platforms } : {}) };
    let tool = "get_performance_overview";
    let args: Record<string, unknown> = base;
    if (/search term/.test(q)) tool = "get_search_terms";
    else if (/keyword|quality score/.test(q)) tool = "get_keywords";
    else if (/recommend|optimi[sz]|improve|what should|suggest|waste/.test(q)) tool = "get_recommendations";
    else if (/\bage\b|gender|demograph/.test(q)) [tool, args] = ["get_meta_breakdown", { ...base, dimension: "age,gender" }];
    else if (/placement|instagram|reels|stories/.test(q)) [tool, args] = ["get_meta_breakdown", { ...base, dimension: "publisher_platform,platform_position" }];
    else if (/country|region|geo/.test(q)) [tool, args] = ["get_meta_breakdown", { ...base, dimension: "country" }];
    else if (/impression share|lost/.test(q)) tool = "get_impression_share";
    else if (/campaign|worst|best|top|pause|budget/.test(q)) [tool, args] = ["list_campaigns", { ...base, sort: /worst|lowest/.test(q) ? "roas" : "spend", direction: /worst|lowest/.test(q) ? "asc" : "desc", limit: 10 }];
    const r = await runTool(opts.executeTool, tool, args, log);
    let data: Record<string, unknown> = {};
    try {
      data = JSON.parse(r.content);
    } catch {
      /* ignore */
    }
    const text = r.isError ? `I could not load that data: ${String(data.error ?? r.content)}` : render(tool, data);
    return {
      provider: this.id,
      model: this.defaultModel,
      text: `${text}\n\n_Offline analyst (no AI provider configured): answers are generated from AdControl's synced data with fixed templates. Configure an Anthropic, OpenAI or Gemini API key and model ID (see docs/ai-assistant.md) for conversational analysis and change proposals._`,
      toolCalls: log,
      usage: { inputTokens: 0, outputTokens: 0 },
      stopReason: "end_turn",
    };
  }
}

const fmt = (n: unknown, d = 2) => (typeof n === "number" ? n.toLocaleString("en-US", { maximumFractionDigits: d }) : "–");
const pct = (n: unknown) => (typeof n === "number" ? `${n > 0 ? "+" : ""}${n.toFixed(1)}%` : "–");

function render(tool: string, d: Record<string, unknown>): string {
  const lines: string[] = [];
  if (tool === "get_performance_overview") {
    const scope = d.scope as { range: { from: string; to: string }; reportingCurrency: string };
    const t = d.totals as Record<string, number>;
    const ch = (d.changeVsPreviousPct ?? {}) as Record<string, number>;
    const cur = scope.reportingCurrency;
    lines.push(`**Performance ${scope.range.from} → ${scope.range.to}** (all amounts in ${cur})`, "");
    lines.push(`| Metric | Value | vs previous |`, `|---|---|---|`);
    lines.push(`| Spend | ${fmt(t.spend)} | ${pct(ch.spend)} |`, `| Conversions | ${fmt(t.conversions)} | ${pct(ch.conversions)} |`, `| Conversion value | ${fmt(t.conversionValue)} | ${pct(ch.conversionValue)} |`);
    lines.push(`| ROAS | ${fmt(t.roas)} | ${pct(ch.roas)} |`, `| CPA | ${fmt(t.cpa)} | ${pct(ch.cpa)} |`, `| CTR | ${fmt(t.ctrPct)}% | ${pct(ch.ctr)} |`, "");
    const byPlatform = (d.byPlatform as Record<string, unknown>[]) ?? [];
    if (byPlatform.length) lines.push("**By platform:** " + byPlatform.map((p) => `${p.platform === "meta" ? "Meta" : "Google"} ${fmt(p.spend)} spend, ROAS ${fmt(p.roas)}`).join(" · "));
    const top = (d.topCampaigns as Record<string, unknown>[]) ?? [];
    if (top.length) lines.push("", "**Best ROAS campaigns:**", ...top.slice(0, 3).map((c) => `- ${c.name} (${c.platform}) – ROAS ${fmt(c.roas)}, spend ${fmt(c.spend)}`));
    const worst = (d.worstCampaigns as Record<string, unknown>[]) ?? [];
    if (worst.length) lines.push("", "**Weakest ROAS campaigns:**", ...worst.slice(0, 3).map((c) => `- ${c.name} (${c.platform}) – ROAS ${fmt(c.roas)}, spend ${fmt(c.spend)}`));
    const currency = d.currency as { ratesUsed: { base: string; quote: string; rate: number; rateDate: string }[]; incomplete: boolean };
    if (currency?.ratesUsed?.length) lines.push("", `_Exchange rates: ${currency.ratesUsed.map((r) => `1 ${r.base} = ${r.rate} ${r.quote} (${r.rateDate})`).join("; ")}_`);
    if (currency?.incomplete) lines.push("_Warning: some amounts could not be converted (missing rates)._");
    return lines.join("\n");
  }
  if (tool === "list_campaigns") {
    const rows = (d.campaigns as Record<string, unknown>[]) ?? [];
    const range = d.range as { from: string; to: string };
    lines.push(`**Campaigns ${range.from} → ${range.to}** (amounts in each account's currency)`, "", "| Campaign | Platform | Status | Spend | Conv. | ROAS | CPA |", "|---|---|---|---|---|---|---|");
    for (const c of rows) lines.push(`| ${cell(c.name)} | ${c.platform} | ${c.status} / ${c.delivery ?? "–"} | ${fmt(c.spend)} ${c.currency} | ${fmt(c.conversions)} | ${fmt(c.roas)} | ${fmt(c.cpa)} |`);
    return lines.join("\n");
  }
  if (tool === "get_recommendations") {
    const items = (d.items as Record<string, unknown>[]) ?? [];
    if (!items.length) return "No recommendations right now – nothing stands out in the synced data for this period.";
    lines.push(`**${items.length} recommendation(s)**`, "");
    for (const i of items.slice(0, 10)) lines.push(`- **[${String(i.severity).toUpperCase()}] ${i.title}** – ${i.description}`);
    lines.push("", "Open **Recommendations** on the dashboard to act on them (changes always need your approval).");
    return lines.join("\n");
  }
  if (tool === "get_search_terms" || tool === "get_keywords") {
    const rows = (d.rows as Record<string, unknown>[]) ?? [];
    lines.push(tool === "get_search_terms" ? "**Top search terms by cost**" : "**Top keywords by cost**", "", "| Term | Campaign | Clicks | Cost | Conv. | QS |", "|---|---|---|---|---|---|");
    for (const r of rows.slice(0, 15)) lines.push(`| ${cell(r.term ?? r.text)} | ${cell(r.campaign)} | ${fmt(r.clicks, 0)} | ${fmt(r.spend)} ${r.currency} | ${fmt(r.conversions)} | ${r.qualityScore ?? "–"} |`);
    return lines.join("\n");
  }
  if (tool === "get_meta_breakdown") {
    const rows = (d.rows as Record<string, unknown>[]) ?? [];
    if (!rows.length) return String(d.note ?? "No breakdown data synced for this period.");
    lines.push("**Meta breakdown**", "", "| Segment | Spend | Conv. | ROAS | CTR |", "|---|---|---|---|---|");
    for (const r of rows.slice(0, 15)) lines.push(`| ${cell(r.segment)} | ${fmt(r.spend)} | ${fmt(r.conversions)} | ${fmt(r.roas)} | ${fmt(r.ctrPct)}% |`);
    return lines.join("\n");
  }
  if (tool === "get_impression_share") {
    const rows = (d.rows as Record<string, unknown>[]) ?? [];
    lines.push("**Search impression share**", "", "| Campaign | IS | Lost (budget) | Lost (rank) |", "|---|---|---|---|");
    for (const r of rows) lines.push(`| ${cell(r.name)} | ${fmt(Number(r.searchImpressionShare) * 100, 1)}% | ${fmt(Number(r.budgetLost) * 100, 1)}% | ${fmt(Number(r.rankLost) * 100, 1)}% |`);
    return lines.join("\n");
  }
  return "```json\n" + JSON.stringify(d, null, 2).slice(0, 3000) + "\n```";
}

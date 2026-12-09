# AI assistant

The assistant answers questions about your ad accounts, such as "Why did DayOnes' CPA rise last week?" or "Which
Google search terms are wasting budget?". It uses **tools** that read AdControl's synced data, and it can **propose**
changes. It cannot change anything by itself. Every proposed change waits for a person to approve it, and then goes
through the same safety checks as any other change.

Three providers are supported and can be switched at any time: **Claude (Anthropic)**, **OpenAI** and **Gemini
(Google)**.

---

## 1. Configure a provider

Each provider needs an **API key** and a **model ID**. AdControl ships **no default model ID**: model names change
often, so you choose one from the provider's current model list and set it yourself.

| Provider | API key variable | Model variable | Where to get the key |
|---|---|---|---|
| Claude (Anthropic) | `ANTHROPIC_API_KEY` | `ANTHROPIC_MODEL` | Anthropic Console → API keys |
| OpenAI | `OPENAI_API_KEY` | `OPENAI_MODEL` | OpenAI platform → API keys |
| Gemini | `GEMINI_API_KEY` | `GEMINI_MODEL` | Google AI Studio → API keys |

Choose a current model that supports **tool (function) calling**. Pick from the provider's model list. Do not copy
a model name from an old example.

1. Put the key and model in the server environment (`.env` / `/etc/adcontrol/adcontrol.env`), then restart the API.
2. In **Settings → AI** (admin), pick the **workspace provider**. You can also override its **model ID** there
   without a restart. The override applies only to the selected provider.
3. In the assistant, a person can switch the provider for a conversation. Providers that are not configured are
   shown with the variables they are missing.

API keys stay on the server. The browser only learns whether a provider is configured, never the key.

If the selected provider fails (outage, quota, invalid model), AdControl tries the other configured providers in
order. The answer then shows which provider replied.

The **offline analyst** is a rule-based stand-in that needs no LLM. It is available only outside production, for
development and tests. In production it is never offered.

---

## 2. What the assistant can read

The assistant has the tools below. Each one reads **AdControl's database**, which holds the synced provider data.
The model never calls Meta or Google directly and never sees provider tokens.

| Tool | Returns |
|---|---|
| `list_accounts_and_brands` | brands, ad accounts, currencies and when each account was last synced |
| `get_performance_overview` | totals and trend for a period (spend, conversions, revenue, ROAS, CPA, CTR…), converted to the reporting currency with the rates disclosed |
| `list_campaigns` | campaigns with metrics, filterable by brand, platform, account and status |
| `get_campaign_details` | one campaign with its budget, status, settings and daily series |
| `get_report_by_dimension` | metrics grouped by date, week, month, platform, brand, account, campaign or objective |
| `get_meta_breakdown` | Meta breakdowns: age, gender, country, region, device and placement |
| `get_search_terms` | Google search terms with cost and conversions |
| `get_keywords` | Google keywords with quality score and metrics |
| `get_impression_share` | Google search impression share and the share lost to budget or rank |
| `get_recommendations` | AdControl's rule-based recommendations, with their evidence |
| `propose_status_change` | creates a proposal to pause or enable a campaign, ad set, ad group or ad |
| `propose_budget_change` | creates a proposal to change a daily or lifetime budget |
| `propose_negative_keywords` | creates a proposal to add negative keywords to a Google campaign |

The system prompt sets these rules for the model:

- Use only numbers returned by the tools. Never estimate or invent metrics.
- Never add amounts in different currencies.
- Say when data is missing or stale.
- Keep proposed budget changes moderate.

The model should follow these rules, but rules alone cannot guarantee correct output. Every number in an answer can
be checked against the Analytics pages.

Limits:

- Messages are at most 8,000 characters.
- Each request includes the last 20 messages of the conversation.
- The model can make up to 8 tool rounds per answer.
- The chat endpoint is rate limited to 20 requests per minute.

**Data sent to the AI provider.** The provider receives your messages and the tool results: campaign names, metrics
and settings. Choose a provider whose data terms are acceptable for that data. Provider tokens, API keys and user
passwords are never part of a request.

---

## 3. Proposals and approval

1. When the assistant proposes a change, it creates a **proposal**. The proposal records the target, the change and
   the rationale, and it expires after **72 hours**.
2. Proposals appear in **Approvals** and inline in the conversation. A new proposal for the same target and change
   type updates the pending one instead of adding a duplicate.
3. An **admin** or **owner** approves or rejects it. Viewers and analysts can chat, but cannot approve.
4. On approval, the change runs through the **change service** with every safety check (see
   [safety-and-automation.md](safety-and-automation.md)):
   - **Hard caps always block**: maximum daily budget per campaign, maximum daily account spend.
   - **Soft limits ask the approver to confirm**: a large percentage change or a large absolute budget. The proposal
     stays pending until the approver confirms.
   - When the **kill switch** is on, AI proposals cannot be approved at all.
   - The change is verified against the provider after it is applied, and is **audited** with the approver and the
     proposal. The proposal's creation is audited separately, with the AI provider and model that suggested it.
5. Expired proposals cannot be approved. Ask the assistant again for a fresh analysis based on current data.

Budget changes the AI suggests directly, without a person approving them, are **refused** by the safety service.
This rule is enforced in code and tested, not left to the model's instructions.

---

## 4. Troubleshooting

| Symptom | Cause |
|---|---|
| "No AI provider is configured" | no provider has both a key and a model ID. Check **Settings → AI** for the missing variables. |
| "AI provider request failed: … model …" | the model ID is wrong or retired. Set a current one in Settings → AI, or in `*_MODEL`. |
| Answers say data is missing | the accounts are not managed or not synced yet. Check **Connections** (Managed toggle) and **Activity log → Sync jobs**. |
| The proposal approval asks for confirmation | a soft safety limit was reached. Read the reason, then confirm or reject. |

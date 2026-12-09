# Safety limits, automation and approvals

Every change to a live campaign goes through one code path: the **change service**. This covers changes from the
UI, from bulk edits, from automation rules and from approved AI proposals. The change service runs the safety
checks, applies the change at Meta or Google, reads the change back to verify it, and writes an audit entry. There
is no other way for AdControl to change a budget or a status.

---

## 1. Where a change comes from

| Origin | Example | Soft limits | Hard limits | Kill switch |
|---|---|---|---|---|
| **manual** | a person edits a budget; a person approves a proposal | ask for confirmation | block | not affected |
| **automation** | an *auto*-mode rule acts on its own | **block** | block | **blocks** |
| **ai** | the assistant tries to change something directly | **block** | block | **blocks** |

The assistant never calls the change service directly. It can only create proposals, which a person approves.
The AI row is a second safety layer, enforced in code and covered by tests, in case anything ever tries.

## 2. Safety settings

These are set in **Settings → Safety limits** (admin). Amounts are in the **reporting currency**. Account
currencies are converted using the stored exchange rates.

| Setting | Default | Effect |
|---|---|---|
| Max budget increase % (`safety.maxBudgetIncreasePercent`) | 50 | An increase above this: **manual** changes must be confirmed; **automation/AI** changes are blocked. |
| Confirm changes above % (`safety.confirmChangesAbovePercent`) | 20 | A budget change (up or down) larger than this must be confirmed. |
| Confirm budgets above (`safety.confirmBudgetAbove`) | off | A new budget above this amount must be confirmed. |
| Max campaign daily budget (`safety.maxCampaignDailyBudget`) | off | **Hard cap.** A daily budget above this is always blocked, whoever makes the change. |
| Max daily account spend (`safety.maxDailyAccountSpend`) | off | The sum of the active daily budgets in one ad account. Above it: manual changes must be confirmed; automation/AI changes are blocked. |

Other checks always run:

- **Positive amount.** The budget must be a positive, finite number.
- **Missing exchange rate.** Without a rate to the reporting currency, the limits cannot be checked. Manual changes
  must be confirmed; automation/AI changes are blocked.
- **Unknown current budget.** If the budget was never synced, manual changes must be confirmed and automation/AI
  changes are blocked. Sync first.
- **Shared Google budgets.** A change affects every campaign that uses the budget. Manual changes must be
  confirmed; automation/AI changes are blocked.

**"Must be confirmed"** means the API answers `409 CONFIRMATION_REQUIRED` and lists the checks. The UI shows them
and asks again, then the person resends the change with `confirm: true`.

**"Blocked"** means `422 SAFETY_BLOCKED`. Nothing is sent to the provider, and the attempt is written to the audit
log as **blocked**, with the reasons.

Use **Preview** (`POST /api/entities/:level/:id/budget/preview`) to see the checks before you change anything.

## 3. Kill switch

On the **Automations** page (admin), or with `POST /api/automations/kill-switch`:

- Every **automation** and **AI** change is refused at once with `423 AUTOMATION_KILL_SWITCH_ACTIVE`. This includes
  approving pending AI or automation proposals.
- Auto-mode rules are not evaluated at all. Suggest-mode rules can still create proposals, but those proposals
  cannot be approved while the switch is on.
- Manual changes by people still work, so you can fix things by hand.
- Turning the switch on or off is audited, with the reason.

## 4. Automation rules

Rules are managed on the **Automations** page. Admins create, edit, enable and run them. Analysts can run a
dry-run **Test**.

A rule has these parts:

- **Scope:**
  - Platform (or both), brand, specific ad accounts, and an optional name filter.
  - Level: campaign, ad set (Meta), ad group (Google), ad, or keyword (Google only).
- **Conditions:** 1–10 conditions joined by AND or OR. Each condition is a metric, an operator (`> ≥ < ≤ = ≠`) and
  a value. Available metrics:
  - delivery: spend, impressions, clicks, conversions, conversion value
  - rates and costs: CTR, CPC, CPM, CPA, ROAS, conversion rate
  - platform-specific: frequency (Meta), search impression share (Google)
  - trends: the % change of CTR, CPA, ROAS or CPC against the previous period
  - flags: disapproved, and enabled but not delivering
- **Lookback:** today, yesterday, or the last 7, 14 or 30 days.
- **Minimum data:** minimum spend, impressions and clicks. Entities with too little data are skipped, so that a
  rule never acts on noise.
- **Action:**
  - `notify`: a notification only.
  - `pause` / `enable`.
  - `increase_budget` by N%. This **requires a maximum budget ceiling**: a rule without one is rejected when you save
    it, and is skipped at run time if the ceiling cannot be converted to the account currency.
  - `decrease_budget` by N%, with an optional minimum (the floor).
  - Budget actions are available on campaigns and ad sets.
- **Mode:**
  - **suggest** (the default) creates a proposal for a person to approve.
  - **auto** applies the change through the change service as an *automation* origin. Soft limits then **block**
    instead of asking for confirmation.
- **Timing:**
  - Evaluation interval: 15 min to 7 days, default 60 min. The worker checks every minute for rules that are due.
  - **Cooldown:** default 24 h. The same entity is not acted on again by the same rule within the cooldown.
  - **Max actions per run:** default 10.

New rules start **disabled**. **Test** shows exactly what the rule would do, with the matched entities, the planned
actions and the skip reasons, without writing anything. Every run is recorded in **executions**: what matched, what
was done, and what was blocked or failed, with the reason. You get a notification when a run applies changes or
hits blocked or failed changes.

## 5. Proposals and approvals

Proposals come from suggest-mode rules and from the AI assistant. They are listed under **Approvals**.

- A proposal has the target entity, the change, the rationale and its source. Proposals made by a rule expire
  after 6–72 h (depending on the rule's cooldown); AI proposals expire after **72 h**.
- At most one pending proposal exists per target, change type and source. A newer one updates it.
- **Approve** (admin or owner) runs the change through the change service as a **manual** change made by the
  approver. Hard caps still block. Soft limits ask the approver to confirm, and the proposal stays pending until
  they do.
- An expired proposal cannot be approved: the data it was based on may be out of date. Its status becomes `expired`.
- Approvals, rejections and their outcomes are audited. The audit entry links the proposal, the approver and, for
  rule proposals, the rule execution that produced it.

## 6. Audit trail

The **Activity log** records every change attempt through AdControl, whether it succeeded, failed or was blocked.
Each entry has:

- the actor (user, rule or AI), with the IP address for people
- the platform, account and entity
- the previous and new values, and the result (success, failed or blocked)
- the provider's request ID, or the error
- the linked proposal or rule execution, when there is one

Provider API calls are logged separately, with their secrets removed.

## 7. What safety cannot catch

- **Changes made directly in Meta Ads Manager or the Google Ads UI** bypass AdControl. They appear on the next
  structure sync, every 15 min.
- **Spend pacing.** Platforms may spend above the daily budget on a given day. Meta allows up to 75% above, and
  Google up to 2× (averaged over the month). The limits apply to the budgets you set, not to actual daily spend.
- **Lifetime budgets** are checked for positive amounts, the increase limits and the confirmation thresholds. The
  daily caps (max campaign daily budget, max daily account spend) do not apply to them.

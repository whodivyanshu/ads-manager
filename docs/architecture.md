# Architecture

AdControl is a monorepo with three processes and a shared core library. There are no microservices: the API and the
workers are thin shells around `@adcontrol/core`, which holds all business logic and every provider call.

```
Browser ──HTTPS──> Nginx ──/api──> API (Fastify) ──┐
                     └───/──────> Web (Next.js)    ├──> PostgreSQL (state, insights, audit)
                                                   ├──> Redis (sessions cache, rate limits, BullMQ queues)
                     Workers (BullMQ) ─────────────┘
                     │
                     └──> Meta Graph API / Google Ads API / FX feed / AI providers
```

## Packages

| Package | Responsibility |
|---|---|
| `packages/core` | Services (accounts, sync, analytics, changes, safety, automation, AI, reports, creatives, FX, audit), provider clients, sandbox simulator, crypto, logging, queues, storage |
| `packages/core/src/integrations/meta` | Meta Graph API only: client, OAuth, resources, insights (sync + async report runs), creatives, mutations |
| `packages/core/src/integrations/google` | Google Ads API only: REST client, OAuth (PKCE), GAQL builder, sync, mutations |
| `packages/core/src/integrations/sandbox` | A deterministic simulated Meta and Google universe, used only in sandbox mode (refused in production) |
| `packages/database` | Drizzle schema, SQL migrations (`migrations/`), idempotent seed (brands and default settings only) |
| `packages/shared` | Pure helpers used by the server and the UI: money (micros, Meta minor units), currency conversion, metrics, dates |
| `packages/validation` | Zod schemas for every API input (also used by the UI forms) |
| `packages/provider-types` | Typed shapes of Meta and Google API resources and enums |
| `apps/api` | HTTP layer: sessions, CSRF, roles, rate limits, request IDs, error envelope; routes call services |
| `apps/workers` | BullMQ processors and schedulers: sync, automation, scheduled reports, FX refresh, maintenance |
| `apps/web` | Next.js App Router UI; talks only to `/api` and never sees provider credentials |

Provider-specific code never leaves `integrations/meta` and `integrations/google`. Services work with internal UUIDs and
look up the provider-specific references (`getEntityRef`) when they need to call a platform.

## Data model principles

- **Internal UUID primary keys; external IDs kept separately.** For example, `google_campaigns.external_id` plus
  `resource_name`, and `meta_campaigns.external_id`. They are unique per ad account.
- **Each platform keeps its own structure.** Meta has campaigns → ad sets → ads and creatives. Google has
  campaigns → ad groups → ads, keywords, asset groups, criteria and search terms. These are not forced into one fake
  shared shape. Raw provider snapshots are kept in JSONB (`raw`).
- **Configured status is separate from delivery status.** `status` is what the advertiser set (ACTIVE/PAUSED/ENABLED…).
  `effective_status`, `primary_status` and delivery reasons are what the platform reports. The UI shows both.
- **Money:**
  - Reporting values are `NUMERIC` in the account's native currency.
  - Budgets keep the platform unit: Google micros (`BIGINT`) and Meta minor units, using the currency offset.
  - Conversion helpers live in `packages/shared/src/money.ts`.
- **Time zones.** Each ad account keeps its time zone. "Today" and "yesterday" are computed in the account's time zone,
  and reporting ranges in the workspace reporting time zone.
- **Bookkeeping columns.** Every row has `created_at` and `updated_at`. Synced rows have `last_synced_at`. Soft deletion
  (`deleted_at`) is used where history matters.

Main tables:

| Area | Tables |
|---|---|
| Accounts and brands | `ad_accounts`, `brands`, `brand_ad_accounts`, `meta_businesses`, `google_manager_accounts` |
| Connections | `advertising_connections`, `meta_connections`, `google_connections` (tokens encrypted) |
| Meta structure | `meta_campaigns`, `meta_ad_sets`, `meta_ads`, `meta_creatives`, `meta_audiences` |
| Google structure | `google_campaigns`, `google_ad_groups`, `google_ads`, `google_keywords`, `google_campaign_criteria`, `google_asset_groups`, `google_assets`, `google_asset_group_assets`, `google_audiences`, `google_search_terms` |
| Performance | `daily_insights` (level + breakdown key), `conversion_metrics` |
| Operations | `sync_jobs`, `sync_logs`, `api_request_logs`, `audit_logs`, `notifications` |
| Automation and AI | `automation_rules`, `automation_conditions`, `automation_executions`, `action_proposals`, `ai_conversations`, `ai_messages` |
| Other | `media_assets` (+ tags, platform uploads), `saved_reports`, `report_configurations`, `currency_exchange_rates`, `app_settings`, `users`, `sessions`, `oauth_states` |

## Sync engine

Sync jobs are rows in `sync_jobs` plus BullMQ jobs on the `meta-sync` and `google-sync` queues (structure and insights alike). The rules:

- **Deduplication.** A request for an account and job type that is already queued or running is collapsed. BullMQ's
  job ID dedupe and a database check both enforce this.
- **Per-account lock.** A Redis lock with a 30-minute TTL means two jobs never write the same account at once.
- **Retries.**
  - Jobs get 5 attempts with exponential back-off.
  - Provider clients retry transient errors and rate limits themselves, honouring `Retry-After`, Google `RetryInfo`
    and Meta's business-use-case regain time.
  - Auth, permission and validation errors are not retried. The job fails at once, auth errors mark the connection
    `expired` or `revoked`, and a critical notification is raised.
- **Dead letter.** Jobs that exhaust their attempts are copied to the `dead-letter` queue for inspection.
- **Job types and windows** (computed in the account's time zone):
  - `initial`: structure plus 90 days of insights
  - `structure`: every 15 min (default)
  - `creatives`: every 6 h
  - `insights_today` and `insights_yesterday`: every 3 h
  - `insights_recent`: last 7 days, every 6 h
  - `reconciliation`: the last N days (default 28), daily, to catch late conversions
  - `account_status`: daily
  - `discovery`: on connect

  All schedules are configurable in **Settings → Sync**.
- **Meta insights.**
  - Small ranges use the synchronous insights endpoint; large ones use async report runs, polled until complete.
  - Breakdowns (age, gender, country, region, placement, device) are stored with a `breakdown_key`, so they never
    mix with the unbroken rows.
  - Purchases use one action type per row, in priority order (`omni_purchase` → `purchase` → pixel purchase …), so
    the same purchase is not counted twice.
- **Google reporting.** It is GAQL through `googleAds:search` (paginated). Queries are built with a strict builder:
  validated field names and escaped literals. Search terms, keywords with Quality Score, impression share and
  Shopping and Performance Max reporting are separate queries.
- **After a write.** Every change schedules a refresh of that account, so the local copy catches up with the platform.

## No double counting

Dashboard and report totals are computed only from **campaign-level, unbroken** rows of `daily_insights`. Ad set, ad
group, ad, keyword and breakdown rows are for drill-downs and never add to totals. Two things are counted once only:

- Shared Google budgets, when budget totals are computed.
- A Meta campaign budget (CBO), when budget totals are computed; ad set budgets under it are not added again.

Conversions remain *platform-reported*. Each platform attributes independently, so the same order can appear in both.
The dashboard says so, and notes the attribution setting of each platform.

## Currency

- Rates are stored per day as "1 BASE = rate QUOTE" (`currency_exchange_rates`). They come from the ECB reference feed
  (`FX_RATES_URL`, refreshed every 6 h) or are entered manually.
- Every conversion uses the latest rate on or before the row's date. Inverse and one-hop triangulation (via USD or EUR)
  are allowed.
- If a currency cannot be converted, its rows are **excluded** from converted totals and the response is flagged
  `incomplete` with the missing currencies. Amounts in different currencies are never added together.
- Every analytics response discloses the reporting currency and the rates and dates used. The UI shows them next to
  the totals.

## Changes and safety

Every write goes through `changes.service` or the platform manage services. The sequence is:

1. Resolve the entity and its platform reference.
2. Evaluate the safety rules (see [safety-and-automation.md](safety-and-automation.md)).
3. Call the provider.
4. **Read the entity back** from the provider and compare it with the request: `verified: true|false`.
5. Update the local copy.
6. Write an `audit_logs` row with previous and new values, actor, origin (manual, automation or AI) and the provider
   request ID.
7. Schedule a refresh.

Blocked attempts are audited too, with `result: blocked`.

New campaigns, ad sets, ads and keywords are created **PAUSED** unless the request explicitly asks for active,
and duplicates are always created paused.

Provider clients never repeat a *create* after a timeout or 5xx, because the first attempt may have been applied. The
error says the outcome is unknown and asks for a refresh. Reads and absolute-value updates are retried normally.

## Security model

- **Sessions.**
  - The session token is random, sent in an HttpOnly cookie that is `SameSite=Lax` and `Secure` in production, with
    the `__Host-` prefix.
  - Only the token's SHA-256 hash is stored.
  - Sessions expire, and a password change revokes all of them.
- **CSRF.** Every unsafe method needs the per-session `x-csrf-token` header and a same-origin `Origin` header.
  `Sec-Fetch-Site: cross-site` is refused.
- **Roles.** viewer < analyst < admin < owner. Writes default to admin. Routes lower the requirement explicitly, for
  example analysts may run syncs and reports.
- **Passwords.**
  - Hashed with scrypt and a per-user salt.
  - A strong-password policy applies.
  - Accounts lock out after repeated failures.
  - Login is rate limited in the API and again in Nginx.
- **Provider tokens.**
  - Encrypted with AES-256-GCM (`enc:v1:<keyId>:…`). The AAD binds each ciphertext to its column.
  - Keys can be rotated (`ENCRYPTION_PREVIOUS_KEYS`).
  - Tokens never leave the server: there is no endpoint that returns them, and the UI only sees connection metadata.
- **OAuth.**
  - The `state` is single-use, bound to the signed-in user and expires.
  - Google uses PKCE, and Meta calls carry `appsecret_proof`.
  - Redirect targets are restricted to app paths.
- **Logs.**
  - Pino redaction covers cookies, auth headers and token fields.
  - Provider URLs are stored without credentials (`sanitizeUrl`), and error messages are scrubbed of token patterns.
  - Sentry events drop cookies, auth and CSRF headers, and query strings.
- **Headers.**
  - Helmet sets CSP, frame-ancestors none, nosniff and HSTS (when secure) on the API.
  - Next sets the frame and referrer policies on the web app.
  - Nginx is the single source of the shared headers.
- **Uploads.** File types are detected from the bytes, not from the client's claim. Size is limited by `MAX_UPLOAD_MB`.
- **AI.** The assistant reads data through server-side tools only, and can only create *proposals*. A signed-in user
  must approve each proposal, and approval runs the same safety checks as a manual change.

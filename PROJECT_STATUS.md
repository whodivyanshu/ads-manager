# AdControl: project status

_Last updated: 2026-12-09_

AdControl is an internal platform that manages the Meta Ads and Google Ads accounts of **Balloon Clothing**,
**Wintage Leather** and **DayOnes** in one place. It has an AI assistant that can use Claude, OpenAI or Gemini.

## How to read this file

| Mark | Meaning |
|---|---|
| ✅ | Implemented **and** covered by automated tests (unit or integration), or verified end to end in the sandbox |
| 🟡 | Implemented, but only partly tested (see the note) |
| ⏳ | Waiting on something outside the code: credentials, provider review, a live account |
| ❌ | Not implemented (see [docs/unsupported.md](docs/unsupported.md)) |

> **Important:** nothing has been run against **live** Meta or Google Ads accounts yet. That needs the
> credentials described in [docs/meta-setup.md](docs/meta-setup.md) and
> [docs/google-ads-setup.md](docs/google-ads-setup.md).
>
> The integrations follow the official APIs. They were tested against:
> - a built-in **sandbox simulator** that speaks the same HTTP shapes as the Graph API and Google Ads REST API
> - scripted fake HTTP responses (errors, rate limits, timeouts)
>
> The first live connection must follow the go-live checklist below.

---

## Phases

### Phase 1: Foundation ✅

- ✅ pnpm monorepo:
  - apps: API (Fastify), workers (BullMQ), web (Next.js)
  - packages: core, database, shared, validation, provider-types
- ✅ PostgreSQL schema with Drizzle migrations. The migration count matches the journal (tested).
- ✅ Environment validation that refuses unsafe production configs: sandbox mode, insecure cookies, a weak encryption key (tested).
- ✅ Auth:
  - first-owner setup (once only), scrypt password hashes, session cookies (`__Host-`, HttpOnly, SameSite)
  - CSRF header plus Origin check, roles viewer < analyst < admin < owner, account lockout
  - tested: setup once, wrong password, CSRF, foreign Origin, roles
- ✅ AES-256-GCM token encryption with key IDs, rotation, and a re-encryption CLI (tested, including rotation end to end).
- ✅ Structured logging with secrets redacted; provider URLs and errors scrubbed before storage (tested).

### Phase 2–3: Integrations, sync engine, workers ✅ (sandbox) · ⏳ (live)

- ✅ **Meta**:
  - Facebook Login for Business: single-use state, long-lived token exchange, `debug_token` and permission diagnostics
  - System-user tokens
  - `appsecret_proof` on every server call
  - Business Portfolio and ad account discovery
  - Tested: OAuth connect, encrypted storage, tokens never returned
- ✅ **Google Ads**:
  - OAuth with PKCE and offline access
  - Developer token and login-customer-id headers; MCC discovery (`customer_client`)
  - Access-token refresh, revocation on disconnect
  - Tested: OAuth and replayed state, MCC login-customer-id, encrypted refresh token
- ✅ **Provider clients**:
  - typed errors (auth, permission, rate limit, quota, validation, partial failure)
  - Meta usage headers and Google `RetryInfo`
  - **Creates are never retried blindly** after a timeout or 5xx; the outcome is reported as unknown (tested)
- ✅ **Sync engine**:
  - Per-account Redis lock; job deduplication; 5 attempts with exponential backoff; dead-letter queue (tested)
  - Schedules:
    - structure every 15 min
    - creatives every 6 h
    - today and yesterday every 3 h
    - last 7 days every 6 h
    - 28-day reconciliation daily
    - account status daily
  - An initial 90-day backfill
  - Tested: structure and insights sync, native currency kept, campaign-level totals (no double counting), duplicate jobs collapsed
- ✅ **Failure handling** (tested):
  - a revoked token marks the connection revoked and raises a critical notification; changes are refused
  - rate limits are retried
  - quota exhaustion is not retried
  - partial failures are reported
  - an hourly cleanup closes sync jobs that are stuck
- ✅ Meta token or data-access expiry: a warning 7 days ahead, deduplicated daily (tested).
- ⏳ **Live verification** against real accounts.

### Phase 4–5: Dashboard, analytics, currency, campaign management ✅

- ✅ **Dashboard:**
  - KPIs with comparison to the previous period
  - daily performance by platform, spend by brand, funnel, ROAS trend
  - per-platform attribution notes
  - verified in a browser against the sandbox
- ✅ **Analytics:**
  - report by dimension (up to 3), Meta breakdowns
  - Google search terms (add as keyword or negative), keywords with Quality Score, impression share
  - recommendations
  - verified in a browser
- ✅ **Currency:**
  - daily FX rates (fetched, plus manual overrides) and one-hop triangulation
  - rows that cannot be converted are **excluded and disclosed** (`incomplete`, `missingCurrencies`, `ratesUsed`)
  - tested, including a missing rate
- ✅ **Campaigns:**
  - a unified Meta + Google list with filters, sorting, CSV export and bulk status and budget changes
  - a detail page with children: ad sets and ads, or ad groups, ads, keywords, negatives and asset groups
  - verified in a browser
- ✅ **Change service:**
  - every change goes through safety checks, then the provider call, a read-back verification and an audit entry
  - tested for Google and Meta:
    - budget change verified
    - confirmation threshold
    - hard cap blocks even when confirmed
    - blocked attempts audited
    - Meta minor-unit budgets
    - status changes audited
- ✅ **Creation:**
  - Meta campaigns (CBO or ad set budgets), ad sets (targeting, placements, optimization), creatives (image, video, carousel, existing post), ads
  - Google Search, Display, Shopping, Performance Max (with the first asset group) and Demand Gen campaigns; ad groups, RSAs, keywords, negatives
  - Duplication: Meta copies; Google Search campaigns
  - Everything is **PAUSED** unless explicitly activated
  - Tested: Google Search create; Meta create with budget placement validation; unsupported combinations refused before any API call
  - 🟡 Display, Shopping, PMax and Demand Gen creation, and the Meta ad set, creative and ad creation endpoints, were built against the API docs and the simulator but have **no automated tests** yet.

### Phase 6–8: Creatives, automation, AI assistant ✅

- ✅ **Creative library:**
  - upload (type and size checked), tags, brands
  - local or S3-compatible storage
  - push to a Meta account (image hash or video) or as a Google image asset
  - 🟡 verified in a browser; no automated upload test
- ✅ **Automation rules:**
  - conditions over 19 metrics, including trend metrics and delivery flags
  - minimum-data guards, cooldown, max actions per run, suggest or auto mode
  - **budget increases require a ceiling** (rejected without one)
  - dry-run test, run history
  - tested: operators, metric computation (no match on non-computable metrics), period-over-period change, unbounded increases rejected by the schema
- ✅ **Kill switch:** blocks automation and AI changes and proposal approvals; manual changes still work (tested).
- ✅ **Approvals:**
  - proposals have a TTL, are deduplicated per target, and are executed as a manual change by the approver with every safety check
  - expired proposals are refused (tested)
- ✅ **AI assistant:**
  - Claude, OpenAI and Gemini adapters with tool calling, switchable per workspace or conversation, with server-side fallback
  - 13 read-only and proposal tools; AI-originated budget changes past soft limits are **blocked** (tested)
  - keys never reach the browser; model IDs are configured, not hard-coded
  - 🟡 the provider adapters have not been called against the live Anthropic, OpenAI or Gemini APIs here (no keys
    in this environment); provider configuration and selection are unit-tested
  - the tool and proposal pipeline was exercised end to end with the dev-only offline analyst
- ✅ **Reports:** saved, versioned and scheduled reports; CSV export (tested: RFC 4180 escaping, spreadsheet-formula neutralisation, report config bounds).
- ✅ **Notifications:** in-app notifications plus an optional webhook (with a masked URL for viewers; tested).
- ✅ **Activity log:** an audit trail with before and after values, the provider API call log, sync jobs with per-job logs.

### Phase 9: Hardening, deployment, docs ✅

- ✅ Rate limits (global plus per route), security headers, health checks (`live`, `ready`, `system/status` with the worker heartbeat).
- ✅ Docker images (api, workers, web), Docker Compose (Postgres, Redis, API, workers, web, Nginx, plus optional MinIO and backups), a PM2 ecosystem, and Nginx configs (Docker and host with TLS).
  - Verified: images build; the stack ran in production mode behind Nginx; PM2 start and reload.
- ✅ Backup and restore scripts (`pg_dump` custom format, verified; storage tarball; retention; optional S3). A restore was verified.
- ✅ CI workflow: typecheck, tests with Postgres and Redis service containers, builds and image builds.
- ✅ Documentation: [README](README.md), [architecture](docs/architecture.md), [deployment](docs/deployment.md),
  [Meta setup](docs/meta-setup.md), [Google Ads setup](docs/google-ads-setup.md), [AI assistant](docs/ai-assistant.md),
  [safety and automation](docs/safety-and-automation.md), [API](docs/api.md), [unsupported](docs/unsupported.md).
- ✅ Browser smoke test: every page (25 routes plus campaign details) renders against the sandbox with no console
  errors and no failed API calls. It was run manually with Playwright and is not part of CI.

---

## Tests

`pnpm test` runs **146 tests in 19 files**. Typecheck passes for every package.

| Area | File(s) | What it covers |
|---|---|---|
| Money, FX, metrics, dates, labels | `packages/shared/src/*.test.ts` | minor and micro units, rounding, FX inversion and triangulation (no infinite recursion), derived metrics with zero denominators, account time zones, enum labels |
| Encryption | `crypto/encryption.test.ts` | AES-GCM round trip, fresh IVs, AAD binding, tamper detection, key rotation, password hashing, PKCE |
| Config | `config/env.test.ts`, `ai/providers/index.test.ts` | production refuses sandbox and insecure cookies; blank values count as unset; AI providers need a key and a model |
| Provider clients | `provider-clients.test.ts`, `google.client.test.ts`, `meta.client.test.ts`, `google.gaql.test.ts`, `http/retry.test.ts` | mocked HTTP: retries, `RetryInfo`, quota vs rate limit, auth and permission errors, partial failure, **no blind create retries**, headers, Meta usage headers, GAQL building, tokens kept out of logs |
| Validation | `validation.test.ts` | campaign, rule, budget and report schemas (e.g. budget increases without a ceiling are rejected) |
| Automation, reports | `automation/engine.test.ts`, `reports.service.test.ts` | condition operators, metric computation, period-over-period change; CSV escaping and formula neutralisation |
| API integration | `apps/api/src/app.test.ts` | auth, CSRF, roles, audit; Google and Meta OAuth; discovery; create; budget and status changes; confirmation; hard cap; kill switch; AI limits |
| Sync and failures | `apps/workers/src/sync.test.ts` | migrations; job deduplication; sync and currency (missing rate → excluded and disclosed); proposals (dedupe, expiry); revoked token; rate limit; key rotation; Meta expiry warning; unsupported Google combinations |

The integration tests use a throwaway database (`adcontrol_test`) and Redis DB 15. They talk only to the sandbox:
**no real advertising account is used in any test.**

**Not covered by automated tests yet:**

- React component tests
- an automated browser end-to-end suite in CI
- load tests
- live-provider contract tests (these need test accounts)

---

## Known limitations

See [docs/unsupported.md](docs/unsupported.md) for the full list. The main ones:

- Hourly metrics are not synced. The table exists; reports are daily.
- Google: duplication supports Search campaigns only. No ad group or ad creation in Demand Gen or Video campaigns.
  Only RSAs can be edited in place.
- Meta targeting editor: countries, age, gender, Advantage+ audience, placements, devices and custom audiences.
  Detailed targeting is preserved but cannot be edited.
- Cross-platform conversion totals add up conversions attributed differently by each platform (this is disclosed in the UI).
- The workspace serves one organization. It is not multi-tenant.

---

## Go-live checklist

1. Create the Meta app and Facebook Login for Business configuration ([docs/meta-setup.md](docs/meta-setup.md)).
   Request Advanced Access if people without app roles will connect.
2. Create the Google Cloud OAuth client and apply for **Basic** developer-token access
   ([docs/google-ads-setup.md](docs/google-ads-setup.md)). Until it is approved, only Google **test accounts** work.
3. Optionally, set an AI provider key **and a model ID** ([docs/ai-assistant.md](docs/ai-assistant.md)).
4. Deploy with `NODE_ENV=production`, HTTPS and `COOKIE_SECURE=true` ([docs/deployment.md](docs/deployment.md)). Set up backups.
5. Create the owner. Set the **safety limits** (max campaign daily budget, max account daily spend) **before** connecting accounts.
6. Connect Meta and Google, mark the brand accounts **Managed**, assign brands, and let the initial 90-day sync finish.
7. Compare a week of spend and conversions in AdControl with Ads Manager and Google Ads for each account (see the
   attribution notes in [docs/unsupported.md](docs/unsupported.md)).
8. Do the first write test on a **new paused test campaign**: create it, change its budget, pause it, check it in
   the native UI, then delete it there. Do not experiment on live campaigns.
9. Enable automation rules in **suggest** mode first. Move a rule to **auto** only after its proposals have been
   reviewed for a while.

## Suggested next steps

- Live contract tests against Google test accounts and a Meta sandbox ad account, run in CI with secrets.
- Playwright end-to-end suite in CI; React component tests for the change dialogs.
- Hourly insights sync for intraday pacing; spend-pacing alerts.
- Demand Gen / Video ad creation; Meta detailed targeting editor.

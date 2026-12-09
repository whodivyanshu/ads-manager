# AdControl

AdControl is an internal platform for running **Meta Ads** (Facebook and Instagram) and **Google Ads** from one place. It is built for the brands Balloon Clothing, Wintage Leather and DayOnes, and for any others you add.

- **One dashboard for every account.** Spend, revenue, ROAS, CPA, CTR and CPM across all brands and accounts. Every currency is converted explicitly into your reporting currency, and the rate and its date are always shown.
- **Campaign management on both platforms.** See [What you can change](#what-you-can-change) for the full list.
- **Safety rails on money.** There are budget caps, confirmation thresholds and a maximum percentage increase. A kill switch stops automation and AI. Every change is read back from the platform to verify it, and recorded in an audit trail with its before and after values.
- **Automation rules.** Rules run in *suggest* mode (the default: they propose changes for a person to approve) or *auto* mode. Auto mode is bounded by ceilings, cooldowns and per-run limits.
- **An AI assistant (Claude, OpenAI or Gemini).** It answers questions from your synced data through structured tools. It can only *propose* changes, and a person must approve them.
- **Reports.** A report builder, saved and scheduled reports, and CSV export.
- **A creative library and an activity log.** The creative library holds uploaded images and videos, which you can push to Meta or Google. The activity log covers the audit trail, provider API calls and sync jobs.

Nothing in the product is hardcoded or fabricated. Every metric comes from the platforms' APIs through the sync engine. For development and tests there is a **sandbox** provider mode: a simulated Meta and Google Ads world, clearly labelled in the UI. The app refuses to start with the sandbox when `NODE_ENV=production`.

## What you can change

| | Meta | Google Ads |
|---|---|---|
| Create (starts **PAUSED** unless you choose to launch it) | Campaigns, ad sets, ads, creatives | Search, Display, Shopping, Performance Max and Demand Gen campaigns; ad groups; responsive search ads; keywords; negatives |
| Edit | Status, budgets, names, bid strategy, schedule, targeting | Status, budgets, bidding, networks, dates, keyword bids, responsive search ad text |
| Duplicate | Campaigns, ad sets, ads (Meta copies API) | Search campaigns |
| Bulk | Status and budget changes across many entities | Same |
| Search | — | Search terms: add as keyword or as negative |

[docs/unsupported.md](docs/unsupported.md) lists what is intentionally not supported, and why.

## Architecture

```
apps/
  web/        Next.js (App Router) UI – Tailwind, TanStack Query/Table, Recharts, React Hook Form + Zod
  api/        Fastify REST API – sessions, CSRF, roles, rate limits; thin routes over @adcontrol/core
  workers/    BullMQ workers – sync, automation, reports, FX rates, maintenance
packages/
  core/          business logic: services, provider clients (meta/, google/), sandbox, automation, AI, crypto
  database/      Drizzle schema, SQL migrations, seed
  shared/        money/currency/metrics/date helpers shared by server and UI
  validation/    Zod schemas for every input
  provider-types/ typed Meta Graph and Google Ads API shapes
docker/ deploy/ scripts/ docs/ tests/
```

[docs/architecture.md](docs/architecture.md) explains the data model, sync engine, currency handling and security model.

## Quick start (development, sandbox providers)

Requirements: Node 22+, pnpm 10, Docker (for Postgres and Redis).

```bash
pnpm install
```

```bash
docker compose -f docker-compose.dev.yml up -d
```

Create `.env` with development values. The two sandbox lines simulate Meta and Google Ads:

```bash
cat > .env <<'EOF'
NODE_ENV=development
DATABASE_URL=postgres://adcontrol:adcontrol@localhost:5432/adcontrol
REDIS_URL=redis://localhost:6379
ENCRYPTION_KEY=REPLACE_WITH_OUTPUT_OF_openssl_rand_-base64_32
APP_URL=http://localhost:3000
META_PROVIDER_MODE=sandbox
GOOGLE_ADS_PROVIDER_MODE=sandbox
EOF
```

Then run the migrations, seed the database and start all three apps:

```bash
set -a; . ./.env; set +a; pnpm db:migrate && pnpm db:seed
```

```bash
set -a; . ./.env; set +a; pnpm dev
```

Open http://localhost:3000. The first visit asks you to create the owner account. Then:

1. Go to **Connections → Connect Google Ads / Meta** and approve on the sandbox consent screen.
2. Choose which discovered accounts AdControl should manage, and assign them to brands.
3. The first sync runs automatically.

To try the AI assistant, add a provider API key and a model ID. See [docs/ai-assistant.md](docs/ai-assistant.md).

## Scripts

| Command | What it does |
|---|---|
| `pnpm dev` | API on :4000, workers, and web on :3000 (watch mode) |
| `pnpm typecheck` | Type-checks every package |
| `pnpm test` | Unit and integration tests. Needs Postgres and Redis; uses a throwaway `adcontrol_test` database and Redis DB 15 |
| `pnpm build` | Production builds: tsup bundles for the API and workers, Next standalone for web |
| `pnpm db:generate` / `pnpm db:migrate` / `pnpm db:seed` | Drizzle migrations and the idempotent seed (brands and default settings, never metrics) |
| `pnpm user:create --email … --name … --role owner` | Creates a user from the CLI (the password is read from a prompt or `ADCONTROL_NEW_PASSWORD`) |

## Tests

`pnpm test` runs 146 tests (see [PROJECT_STATUS.md](PROJECT_STATUS.md) for the coverage map):

- **Unit tests:**
  - money, micros and Meta minor units
  - FX lookup and triangulation, and metrics and impression-share maths
  - time zones, AES-256-GCM token encryption (tamper and AAD checks, key rotation)
  - GAQL injection escaping, Meta and Google error classification, retry and back-off
  - secret scrubbing, rule comparisons, CSV formula-injection guard
  - environment validation, AI provider configuration, and every Zod schema
- **Provider adapter tests** against scripted HTTP: rate limits with server delays, exhausted quota, expired or revoked tokens, missing permissions, timeouts, partial failure, and **no blind retry of creates**, which prevents duplicate campaigns.
- **API integration tests** run the real Fastify app on a throwaway database with sandbox providers:
  - sessions, CSRF tokens, Origin checks and role checks
  - Google OAuth with state and PKCE, and Meta Facebook Login with permission checks; tokens stored encrypted and never returned to the browser
  - account discovery under a manager (MCC) account
  - campaigns created PAUSED and verified by read-back; Meta budget placement (campaign or ad set) enforced
  - budget changes that are allowed, need confirmation, or are blocked, with before/after values in the audit trail
  - the kill switch, and AI changes that cannot override limits
- **Sync worker tests:**
  - every migration applied, and duplicate jobs collapsed
  - insights stored at campaign level with no double counting
  - currencies never summed without a rate, and the rate always disclosed
  - duplicate and stale proposals, revoked access, and retryable rate limits
  - encryption key rotation with re-encryption, Meta token expiry warnings, and unsupported Google combinations refused before any API call

CI (`.github/workflows/ci.yml`) runs the typecheck, all tests against Postgres and Redis service containers, all three builds, and the Docker image builds.

## Deployment

The project ships two deployment paths:

- **Docker Compose:** `docker-compose.yml` runs Postgres, Redis, the API, workers, web and Nginx, with optional MinIO and backup profiles.
- **VM with PM2 and host Nginx with TLS:** `deploy/pm2`, `deploy/nginx` and `scripts/deploy.sh`.

[docs/deployment.md](docs/deployment.md) covers:

- environment variables (`.env.example`), SSL, migrations and health checks
- backups and restores, and worker restarts
- log management, monitoring and key rotation

## Documentation

- [PROJECT_STATUS.md](PROJECT_STATUS.md): phase checklist, what is verified, and known limitations
- [docs/architecture.md](docs/architecture.md): system design, data model, sync engine, currencies, security
- [docs/deployment.md](docs/deployment.md): production setup and operations
- [docs/meta-setup.md](docs/meta-setup.md): creating the Meta app, permissions, OAuth and system-user tokens
- [docs/google-ads-setup.md](docs/google-ads-setup.md): Google Cloud OAuth client, developer token, manager accounts
- [docs/ai-assistant.md](docs/ai-assistant.md): providers, model configuration, tools and approval flow
- [docs/safety-and-automation.md](docs/safety-and-automation.md): safety limits, kill switch, rules, proposals, audit
- [docs/api.md](docs/api.md): REST API conventions and endpoint reference
- [docs/unsupported.md](docs/unsupported.md): what is deliberately not supported, and why

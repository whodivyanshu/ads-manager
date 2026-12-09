# HTTP API

The web app uses this API, and you can use it for scripts and integrations. All routes are served under `/api`.
There is no separate public API with API keys: callers authenticate with a user session.

## Conventions

**Authentication**

- `POST /api/auth/login` sets an HttpOnly session cookie: `__Host-adc_session` in production, `adc_session` in
  development.
- `GET /api/auth/me` returns the user and a **CSRF token**.
- Every request with an unsafe method (`POST`, `PUT`, `PATCH`, `DELETE`) must send that token as the
  `x-csrf-token` header. If the request carries an `Origin`, it must equal the app origin.

**Roles.** The roles are `viewer` < `analyst` < `admin` < `owner`:

- Reads need `viewer`.
- Writes need `admin` unless a route says otherwise (see the tables below).
- Managing users needs `owner`.

**Responses**

- Success: `{ "data": … }`, sometimes with `"meta": { … }`.
- Error: `{ "error": { "code", "message", "details"?, "requestId" } }`. Every response has an `x-request-id` header.

**Money.** Budgets and amounts are in the account's currency, in major units (e.g. `1500.50`). Analytics totals are
in the reporting currency. Each total says which rates were used and whether data had to be excluded
(`incomplete`, `missingCurrencies`).

**Rate limits.** Every route is limited to `RATE_LIMIT_MAX` requests per minute (default 600). Some routes are
stricter: login, sync, upload, AI chat.

### Error codes

| Code | HTTP | Meaning |
|---|---|---|
| `VALIDATION_ERROR` | 400 | the input failed schema validation (`details` lists the fields) |
| `UNAUTHENTICATED` | 401 | no valid session |
| `FORBIDDEN` | 403 | the role is too low |
| `CSRF_INVALID` | 403 | missing or wrong `x-csrf-token`, or a cross-origin request |
| `NOT_FOUND` | 404 | |
| `CONFLICT` | 409 | e.g. the proposal was already decided or has expired; the OAuth state was reused |
| `CONFIRMATION_REQUIRED` | 409 | a soft safety limit was reached: resend with `"confirm": true` (`details.checks`) |
| `SAFETY_BLOCKED` | 422 | a hard safety limit, or an automation/AI soft limit, blocked the change |
| `NOT_SUPPORTED` | 422 | the provider API does not support this operation (see [unsupported.md](unsupported.md)) |
| `AUTOMATION_KILL_SWITCH_ACTIVE` | 423 | an automation or AI change was attempted while the kill switch is on |
| `RATE_LIMITED` | 429 | too many requests to AdControl |
| `PROVIDER_AUTH_ERROR` | 502 | the Meta or Google token is expired or revoked: reconnect |
| `PROVIDER_PERMISSION_ERROR` | 403 | the connected user lacks access to that account or asset |
| `PROVIDER_RATE_LIMIT` | 429 | the provider's rate limit or quota was reached |
| `PROVIDER_ERROR` | 422/502 | the provider rejected the request (422, its message included) or failed (502) |
| `CONFIGURATION_ERROR` | 503 | a provider or AI integration is not configured on the server |
| `INTERNAL_ERROR` | 500 | an unexpected error (it is logged with the request ID) |

---

## Endpoints

Each table lists the required role. "default" means viewer for reads and admin for writes.

### Health and system

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/health/live` | public | the process is up |
| GET | `/health/ready` | public | database, Redis and storage are reachable (503 otherwise) |
| GET | `/system/status` | analyst | readiness, version, provider configuration, queues, worker heartbeat |
| GET/PATCH | `/settings` | default (PATCH: admin) | workspace settings (safety, AI, sync schedule, FX, notifications) |
| GET | `/notifications` · POST `/notifications/read` | viewer | in-app notifications |
| GET | `/audit-logs` | analyst | audit trail (filters: platform, account, action, result, actor, dates) |
| GET | `/api-logs` | admin | provider API call log (with secrets removed) |
| GET/POST/DELETE | `/fx/rates`, `/fx/rates/:id`, POST `/fx/refresh` | default (writes: admin) | exchange rates: manual overrides and refreshing from `FX_RATES_URL` |

### Auth and users

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/auth/setup-status` | public | whether the first owner still needs to be created |
| POST | `/auth/setup` | public, once | create the first owner |
| POST | `/auth/login` · `/auth/logout` | public · viewer | session |
| GET | `/auth/me` | viewer | the current user and CSRF token |
| POST | `/auth/password` | viewer | change your own password |
| GET | `/users` | admin | list users |
| POST · PATCH · DELETE | `/users`, `/users/:id` | owner | manage users and roles |

### Brands, connections and accounts

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET/POST, GET/PATCH/DELETE | `/brands`, `/brands/:id` | default | brands |
| GET | `/connections` | viewer | connections, without any token material |
| POST | `/connections/meta/start` · `/connections/google/start` | admin | start OAuth; returns `{ url }` |
| GET | `/meta/callback` · `/google/callback` | signed-in user | OAuth callbacks (single-use state bound to the user; PKCE for Google). Without a session they redirect to login. |
| POST | `/connections/meta/system-token` | admin | connect with a Meta system-user token |
| POST | `/connections/:id/discover` | admin | discover ad accounts again |
| GET | `/connections/:id/diagnostics` | analyst | token, permission and quota checks |
| DELETE | `/connections/:id` | admin | disconnect (the Google token is revoked at Google) |
| GET | `/accounts` · PATCH `/accounts/:id` | default | ad accounts; set managed, brand, display name |
| POST | `/accounts/:id/sync` | analyst | queue a sync of a managed account (`scope`: full, structure, insights, creatives, reconciliation) |
| GET | `/accounts/:id/sync-history` · `/sync/jobs` · `/sync/jobs/:id/logs` | viewer | sync jobs and their logs |
| GET | `/accounts/:id/meta-assets` | analyst | Pages, Instagram accounts, pixels and audiences for ad creation |

### Analytics and reports

Common query filters:

- `preset` (e.g. `last_7d`, `last_30d`, `custom`), with `from` and `to` (YYYY-MM-DD) for custom ranges
- `brandIds`, `platforms`, `accountIds`, `campaignIds` (comma-separated)
- `objective`, `reportingCurrency`, `compare`

| Method | Path | Purpose |
|---|---|---|
| GET | `/analytics/overview` | KPIs, the comparison period and a daily series |
| GET | `/analytics/report` | metrics grouped by up to 3 dimensions |
| GET | `/analytics/meta-breakdown` · `/analytics/meta-breakdown/sets` | Meta age, gender, geo and placement breakdowns |
| GET | `/analytics/search-terms` · `/analytics/keywords` · `/analytics/impression-share` | Google search reports |
| GET | `/recommendations` | rule-based recommendations, with their evidence |
| POST | `/reports/run` · `/reports/export` | run a report config, or download it as CSV (viewer) |
| GET/POST/PUT/DELETE | `/reports/saved…` | saved and scheduled reports (writes: analyst) |
| GET | `/reports/saved/:id/run` · `/reports/saved/:id/export.csv` | run or export a saved report |

### Campaigns and entities

| Method | Path | Purpose |
|---|---|---|
| GET | `/campaigns` · `/campaigns/:id` | the campaign list (with metrics) and a campaign's details |
| GET | `/campaigns/:id/ad-sets` · `/meta-ads` · `/ad-groups` · `/google-ads` · `/keywords` · `/negatives` · `/criteria` · `/asset-groups` | children of a campaign |
| GET | `/entities/:level/:id` · `/entities/:level/:id/series` | any entity and its daily metrics |
| POST | `/entities/:level/:id/status` | pause or enable (admin) |
| POST | `/entities/:level/:id/budget/preview` | run the safety checks without changing anything (admin) |
| POST | `/entities/:level/:id/budget` | change a budget (admin; `confirm` for soft limits) |
| POST | `/bulk/status` · `/bulk/budget` | bulk changes (admin); each item is checked and reported separately |

`:level` is one of `campaign`, `ad_set`, `ad`, `ad_group` or `keyword`, depending on the platform.

### Meta management (admin)

| Method | Path | Purpose |
|---|---|---|
| POST · PATCH | `/meta/campaigns`, `/meta/campaigns/:id` | create (PAUSED unless `status: "ACTIVE"`) and edit campaigns: objective, CBO budget, bid strategy, special ad categories |
| POST · PATCH | `/meta/ad-sets`, `/meta/ad-sets/:id` | targeting, placements, optimization goal, schedule, budget |
| POST · PATCH | `/meta/ads`, `/meta/ads/:id` | ads that reference a creative |
| GET · POST | `/meta/creatives` | list and create creatives (image or video, link, carousel) |
| GET | `/meta/creatives/:id/preview` | ad preview (analyst) |
| POST | `/meta/:level/:id/duplicate` | duplicate a campaign, ad set or ad (copies are created PAUSED) |

### Google Ads management (admin)

| Method | Path | Purpose |
|---|---|---|
| POST · PATCH | `/google/campaigns`, `/google/campaigns/:id` | create Search, Display, Shopping, Performance Max or Demand Gen campaigns (PAUSED unless `status: "ENABLED"`); edit name, dates, bidding, networks, budget |
| POST | `/google/campaigns/:id/duplicate` | duplicate a Search campaign |
| POST · PATCH | `/google/ad-groups`, `/google/ad-groups/:id` | ad groups |
| POST · PATCH · DELETE | `/google/ads`, `/google/ads/:id` | responsive search ads |
| POST · PATCH · DELETE | `/google/keywords`, `/google/keywords/:id` | keywords (match type, status, CPC bid) |
| POST · DELETE | `/google/negative-keywords`, `/google/campaign-negatives/:id` | campaign and ad group negatives |
| POST | `/google/search-terms/action` | add a search term as a keyword or a negative |

### Creatives library

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET | `/creatives/media` · `/creatives/media/:id` · `/creatives/media/:id/file` · `/creatives/tags` | viewer | the library, file downloads, tags |
| POST | `/creatives/media` | analyst | multipart upload (images and videos; type and size are checked) |
| PATCH · DELETE | `/creatives/media/:id` | analyst | tags, brand, name; delete |
| POST | `/creatives/media/:id/push` | admin | upload the file to an ad account: a Meta image hash or video ID, or a Google image asset |

### Automation, approvals and AI

| Method | Path | Role | Purpose |
|---|---|---|---|
| GET/POST, GET/PUT/DELETE | `/automations/rules`, `/automations/rules/:id` | default | rules |
| POST | `/automations/rules/:id/enabled` · `/run` | admin | enable or disable; run now |
| POST | `/automations/rules/:id/test` | analyst | dry run: what the rule would do |
| GET | `/automations/executions` | viewer | run history |
| GET/POST | `/automations/kill-switch` | default (POST: admin) | kill switch state; turn it on or off with a reason |
| GET | `/proposals` · `/proposals/count` | viewer | pending and decided proposals |
| POST | `/proposals/:id/decision` | admin | `{ decision: "approve" \| "reject", note?, confirm? }` |
| GET | `/ai/status` | viewer | configured AI providers (never their keys) |
| POST | `/ai/chat` | viewer | `{ message, conversationId?, provider?, model? }` |
| GET · DELETE | `/ai/conversations`, `/ai/conversations/:id` | viewer | your own conversations |

### Development only

`/sandbox/meta/oauth`, `/sandbox/google/oauth` and `/sandbox/media/:key` exist only when a provider runs in
sandbox mode outside production. They serve the simulator's consent screen and placeholder media.

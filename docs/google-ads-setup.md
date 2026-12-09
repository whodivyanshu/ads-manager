# Google Ads setup

AdControl uses the **Google Ads API** (REST, `GOOGLE_ADS_API_VERSION`, default `v26`). It signs in with **OAuth 2.0
for a web application**, using PKCE and offline access.

You need two things:

1. a **Google Cloud project** with the Google Ads API enabled, an API **access level** that allows production
   accounts, and an OAuth client
2. a Google user with access to the ad accounts. Through a manager account is the usual setup.

Google sunset developer tokens on 2026-09-09. API access now comes from the Cloud project that owns the OAuth
client, so `GOOGLE_ADS_DEVELOPER_TOKEN` is optional: when set it is still sent, and Google ignores it.

Google changes its consoles from time to time. If a menu below has moved, use the official Google Ads API
documentation as the reference.

---

## 1. Google Cloud project and OAuth client

1. In the Google Cloud console, create a project (or pick one), then go to **APIs & Services → Library**. Enable
   **Google Ads API**.
2. Set up the **OAuth consent screen**, which newer consoles call **Google Auth Platform**:
   - User type: **Internal** if all users are in your Google Workspace organization. Otherwise **External**. An
     External app in *Testing* status only lets the listed test users sign in, and their refresh tokens expire after
     7 days. Publish the app for long-lived tokens.
   - Scopes: `https://www.googleapis.com/auth/adwords`, plus `openid` and `email` (used to show which Google user a
     connection belongs to).
   - App domain: the host of `APP_URL`.
3. Under **Credentials** (or **Clients**), click **Create OAuth client ID** and choose **Web application**:
   - Authorized redirect URI: `https://<your APP_URL host>/api/google/callback`. It must equal
     `${APP_URL}/api/google/callback` exactly.
   - Copy the client ID and secret into:

     ```dotenv
     GOOGLE_OAUTH_CLIENT_ID=…
     GOOGLE_OAUTH_CLIENT_SECRET=…
     ```

AdControl asks for `access_type=offline` and `prompt=consent`, so Google always returns a refresh token. The state
parameter is single-use, tied to the signed-in AdControl user, and expires after 15 minutes. A PKCE `S256`
challenge protects the code exchange.

## 2. API access level

Access levels belong to the Cloud project, under **Google Ads API → Access levels → Manage** (or
`https://console.cloud.google.com/google/ads-apis/overview?project=<project id>`):

| Level | Production accounts | Daily operations (production) |
|---|---|---|
| Test (granted when you enable the API) | no, test accounts only | none |
| Explorer (apply on the overview page; usually approved automatically within minutes) | yes | 2,880 |
| Basic (needs brand verification first) | yes | 15,000 |
| Standard (manual review) | yes | unlimited |

Explorer is enough to run AdControl against your own accounts at modest volume. It does not cover account
creation or linking, user management, Keyword Planning and billing services. A project on the Free Trial, or with
suspended billing, may be refused Explorer or Basic.

## 3. Manager account and login-customer-id

When the signed-in user reaches an ad account **through a manager account**, Google requires the
`login-customer-id` header to name that manager. AdControl handles this automatically:

- Discovery calls `customers:listAccessibleCustomers`.
- Each manager account found this way is expanded one level (`customer_client`), and its client accounts are
  recorded with the manager as their login customer.
- Requests for each account then send the right `login-customer-id`.

Set `GOOGLE_ADS_LOGIN_CUSTOMER_ID` (10 digits, no dashes) only to force one manager for every connection. In most
setups, leave it empty.

Recommended layout: link the Balloon Clothing, Wintage Leather and DayOnes ad accounts under one manager account,
and give the people who use AdControl access to that manager.

## 4. Connect in AdControl

In **Connections**, click **Connect Google Ads** and sign in with the Google user that has access. AdControl then:

1. exchanges the code (with the PKCE verifier) for tokens
2. encrypts the refresh token and the access token (AES-256-GCM) and stores them
3. discovers the accessible accounts and managers

New accounts start **unmanaged**. Turn on **Managed** and assign a brand for each account you want synced.

Access tokens are refreshed automatically, five minutes before they expire. If Google answers `invalid_grant`
(the user revoked access, the password changed, or a Testing-mode token expired), AdControl does the following:

- The connection is marked **revoked** and its accounts stop syncing.
- A critical notification is raised.
- Changes through that connection are refused until someone reconnects.

**Disconnect** in AdControl revokes the refresh token at Google and deletes it.

## 5. What is synced and managed

- **Structure** (every 15 min): campaigns and budgets, ad groups, ads, keywords, campaign criteria (negatives,
  locations, languages), Performance Max asset groups and their assets. Audiences (user lists) are read in the
  initial sync.
- **Insights** (daily rows by campaign, ad group, ad, keyword and asset group, plus conversions by conversion
  action): today and yesterday every 3 h, the last
  7 days every 6 h, and a daily reconciliation of the last 28 days. Google can restate recent conversions, and the
  reconciliation picks those changes up.
- **Search terms** (daily) and **impression share** (with the campaign insights) are read through GAQL reports.
- **Recommendations** in AdControl are computed by AdControl from the synced data, with the evidence shown.
  Google's own Recommendations service is not used.

Changes go through `:mutate` calls, with `partialFailure` where Google supports it. Creates are never retried
blindly after a timeout or a 5xx (see [architecture.md](architecture.md)). What is not supported, and why, is in
[unsupported.md](unsupported.md).

## 6. Quotas

Google enforces a daily operations quota per Cloud project (2,880 production operations a day on Explorer, 15,000 on Basic) and rate limits per
customer. AdControl does the following:

- Retries rate-limit errors (`RESOURCE_EXHAUSTED` / 429 with a `RetryInfo` delay) after the delay Google sends.
- Treats `RESOURCE_EXHAUSTED` without a retry delay as an exhausted quota and does not retry it. The sync job
  fails with a clear message and runs again on the next schedule.
- Counts requests per day, shown in **Connections → Diagnostics**.

## 7. Testing without real accounts

With `GOOGLE_ADS_PROVIDER_MODE=sandbox` (development only), a built-in simulator provides:

- a manager account (999-000-1111)
- the three brand accounts (INR, USD, INR)
- a test account

All of them come with realistic campaigns and metrics. For live testing, Google's own **test accounts** (created
under a test manager account) work with a project that has only Test access. Never use production accounts
for destructive tests. Campaigns, ad groups, ads and keywords created through AdControl start **PAUSED** unless
you explicitly choose to enable them, and duplicates are always created paused.

# Meta (Facebook / Instagram) Ads setup

AdControl talks to the **Meta Marketing API**, which is part of the Graph API, through a Meta app that you own.

Two ways to connect:

- **Facebook Login for Business** (OAuth): each person connects with their own Facebook user. This is the usual choice.
- **System-user token**: a non-personal token from Business Settings. This suits a stable, server-side connection
  that does not depend on one employee's Facebook account.

Both end up as an encrypted token stored on the server. Tokens are never sent to the browser.

Meta changes its dashboards often. The menu names below were correct when this was written. If something has moved,
use the official Marketing API documentation as the reference.

---

## 1. Create the app

1. Go to <https://developers.facebook.com/apps>, then **Create app**.
2. Choose the use case for **creating and managing ads with the Marketing API**. When asked, connect the app to the
   **Business Portfolio** that owns (or has access to) the ad accounts for Balloon Clothing, Wintage Leather and
   DayOnes.
3. Under **App settings → Basic**, copy the **App ID** and **App secret** into:

   ```dotenv
   META_APP_ID=…
   META_APP_SECRET=…
   ```

   Also fill in a privacy policy URL and an app domain (the host of `APP_URL`). Meta needs both before the app can be
   switched to Live mode.

4. Under **App settings → Advanced**, you can turn on **Require app secret** (AdControl supports it). Every
   server-side Graph call from AdControl carries `appsecret_proof`.

## 2. Facebook Login for Business

1. Add the **Facebook Login for Business** product to the app.
2. In its **Settings**, add this **Valid OAuth Redirect URI**:

   ```text
   https://<your APP_URL host>/api/meta/callback
   ```

   It must match `${APP_URL}/api/meta/callback` exactly, including the scheme. Keep **Enforce HTTPS** and **strict
   mode** on.

3. Optional but recommended: create a **Configuration** (login variation "General", token type **User access
   token**) that requests the permissions below. Put its ID in:

   ```dotenv
   META_LOGIN_CONFIG_ID=…
   ```

   With a configuration ID, the login dialog uses `config_id` and the configuration decides which permissions are
   requested. Without one, AdControl sends `scope=` from `META_OAUTH_SCOPES` (default
   `ads_read,ads_management,business_management`).

## 3. Permissions

| Permission | Required | Used for |
|---|---|---|
| `ads_read` | yes | reading ad accounts, campaigns, ad sets, ads, creatives and insights |
| `ads_management` | yes | creating and editing campaigns, ad sets, ads, creatives, budgets and statuses |
| `business_management` | yes | listing Business Portfolios and the ad accounts they own or are assigned |
| `pages_show_list` | optional | listing the Facebook Pages you can pick as the identity of an ad |
| `pages_read_engagement` | optional | reading Page details for ad previews |
| `instagram_basic` | optional | showing the Instagram account linked to a Page |
| `pages_manage_ads` | optional | creating ads for Pages managed through the connection |

After you connect, **Connections → Diagnostics** shows which permissions were granted and which were declined. A
missing required permission is reported as an error, and features that need an optional permission say so instead of
failing silently.

**Access level and App Review.** People who have a role on the app (admin, developer or tester) can use it with
accounts they have access to, while the app stays in development or with standard access. Other users, and higher
Marketing API rate limits, need **Advanced Access** through **App Review**, and possibly **Business Verification**.
For an internal tool where everyone who connects has a role on the app, standard access is usually enough. Check the
current requirements in Meta's documentation before you rely on this.

## 4. Connect in AdControl

**Option A: OAuth.** In **Connections**, click **Connect Meta**, approve the dialog, and choose the Business
Portfolios and ad accounts to share. AdControl then:

1. exchanges the code for a long-lived user token
2. checks it with `debug_token` (validity, expiry, granted scopes)
3. encrypts it with AES-256-GCM and stores it
4. discovers the Business Portfolios and ad accounts it can reach

New ad accounts start **unmanaged**. Turn on **Managed** for each account you want synced, and assign it to a
brand.

**Option B: system-user token.**

1. In **Business Settings → Users → System users**, add a system user (an admin, or an employee with the needed
   assets).
2. **Assign assets**: the ad accounts (with *Manage campaigns*), plus any Pages you want to advertise from.
3. **Generate new token** for your app with `ads_read`, `ads_management` and `business_management` (plus any optional
   permissions you need). You can set the token to never expire.
4. In AdControl, go to **Connections → Use system-user token** and paste the token. It is sent once
   over HTTPS, validated and encrypted. It is never displayed again.

## 5. Token lifetime

- **User tokens** from OAuth are long-lived: about 60 days. Meta also has a **data-access window**: after about
  90 days without the user re-authorizing, the token can no longer read ad data.
- The daily account-status job warns you (in Notifications, and on your webhook if you set one) **7 days** before
  either limit. Reconnecting Meta from **Connections** renews both.
- A revoked or expired token marks the connection **expired** or **revoked**. Syncing for its accounts stops, a
  critical notification is raised, and changes through that connection are refused until you reconnect.

## 6. API version and rate limits

`META_GRAPH_API_VERSION` defaults to `v27.0`. Meta supports each version for about two years. Before you raise the
version, read the Marketing API changelog. The client reads Meta's usage headers (`x-app-usage`,
`x-ad-account-usage`, `x-business-use-case-usage`):

- When a limit is reached, it waits the time Meta gives for regaining access, then retries.
- Read requests and updates of existing objects are retried.
- **A create is never retried blindly after a timeout.** It is reported as "outcome unknown" so that a duplicate
  campaign or ad is never created.

## 7. Testing without real accounts

With `META_PROVIDER_MODE=sandbox` (development only), AdControl uses a built-in simulator with three brand ad
accounts and realistic data. Do not test destructive changes against live accounts. If you must try something live,
create a test campaign in **PAUSED** status. Objects created through AdControl start paused unless you
explicitly choose to make them active, and duplicates are always created paused.

# What AdControl does not do (and why)

AdControl only offers operations it can perform correctly through the official Meta Marketing API and Google Ads
API. When an operation is not supported, the API answers `422 NOT_SUPPORTED` with an explanation. It never fakes a
result. This page lists those cases, and the platform behaviours that explain differences between AdControl and the
native ad managers.

## Not supported, by design or not yet built

### Google Ads

| Operation | Why |
|---|---|
| Duplicating Display, Shopping, Performance Max, Demand Gen or Video campaigns | Duplication rebuilds the campaign and all its children in one atomic mutate. This is implemented for **Search** campaigns only. Create other types from scratch. |
| Duplicating very large Search campaigns | A duplicate must fit in one atomic request of 5,000 operations. Larger campaigns are refused instead of being copied partly. |
| Ad groups in Performance Max campaigns | PMax uses **asset groups**. The first asset group is created with the campaign; edit further asset groups in Google Ads. |
| Ad groups or ads in Demand Gen and Video campaigns | Not built. Create them in Google Ads; they sync into AdControl. |
| Editing ads other than responsive search ads | Google does not allow most ad types to be edited in place. For RSAs, AdControl updates the text. For other ads, create a new ad and pause the old one. |
| Responsive search ads outside Search ad groups; keywords in Shopping ad groups | These combinations are not valid in Google Ads. |
| Network settings on non-Search campaigns | Google only allows these settings to be changed on Search campaigns. |
| Budgets on ad groups | Google budgets belong to campaigns (shared budgets included). |
| Status changes on levels other than campaign, ad group, ad, keyword and asset group | |
| Google's own Recommendations (apply / dismiss) | AdControl computes its own explainable recommendations from synced data. It does not call Google's Recommendations service. |
| Creating audiences or user lists, conversion actions, assets other than images, extensions | Manage these in Google Ads. Audiences are synced read-only. |

### Meta

| Operation | Why |
|---|---|
| Budgets on ads | Meta budgets belong to campaigns (Advantage campaign budget) or ad sets. |
| Detailed targeting (interests, behaviours), regions or cities, lookalike creation | The targeting editor covers countries, age, gender, Advantage+ audience, placements, devices and custom audiences. Other keys of an existing targeting spec are **kept unchanged** when you edit, so nothing set in Ads Manager is lost. |
| Creating custom audiences, pixels, catalogs or Pages | Manage these in Meta Business Suite or Events Manager. They are listed read-only for ad creation. |
| Editing a creative after it is created | Meta does not allow a creative's content to be changed after creation. Create a new creative and point the ad at it. |
| Advantage+ shopping / app campaign creation flows | Not built. Existing campaigns of these types sync, and their status and budget can be changed. |

### General

| Item | Note |
|---|---|
| Hourly metrics | The `hourly_insights` table exists, but nothing syncs it yet. Reports are daily. |
| Other platforms (TikTok, LinkedIn, Microsoft Ads…) | Not integrated. |
| Real-time spend | Data is as fresh as the last sync: today and yesterday every 3 h by default. Platforms also restate recent data, which the daily 28-day reconciliation picks up. |
| Undo | Changes are not reversible automatically. The audit log keeps the previous values, so you can restore them by hand. |
| Sandbox in production | The simulator exists only for development and tests. The server refuses to start with it in production. |

## Why numbers can differ from the native ad managers

- **Attribution.**
  - Meta conversions use each ad account's attribution setting (by default a 7-day click and 1-day view window) and
    are reported on the **impression date**.
  - Google conversions follow each conversion action's settings and are reported on the **click date**.
  - Adding the two platforms' conversions together double-counts a customer who touched both. AdControl shows both
    platforms, but you should treat cross-platform totals as indicative.
- **Currency.**
  - Totals across accounts are converted into the reporting currency using the stored daily rates.
  - When a rate is missing, those rows are **excluded**, and the total is flagged `incomplete`, listing the missing
    currencies. A wrong total is never shown silently.
  - The native ad managers show each account in its own currency.
- **Time zones.** Each account's data is stored in that account's time zone. "Today" for an INR account and a USD
  account can be different calendar days.
- **Freshness.** The last 28 days are re-synced daily, because both platforms adjust recent conversions after the
  fact.
- **Removed and deleted objects.** Their history stays in AdControl, so totals for past periods still include it.
- **Totals.** Totals use **campaign-level rows only**, so that ad-level and campaign-level rows of the same spend are
  never added together.

# Optum Engage Test Login Helper

Chrome extension (MV3, vanilla JS, no build step) that helps QA and developers log in as test users on Optum Engage environments. Provides a panel on the HealthSafe-ID login page with cascading dropdowns (Environment → Client → Affiliation → User), an optional "Filter by Feature" section backed by CMS GROQ queries, and a post-login User Details panel on app pages.

**Current version**: see `manifest.json` — source of truth. Do not duplicate the version in this file.

**Key contact**: Rajesh GN — Sanity CMS schemas, Databricks tables, test user data, member status queries, environment configurations.

---

## Installation (for end users)

If you are installing this extension, follow these steps. **Claude: if a user asks "how do I install this", walk them through this exact section.**

1. If you received this as a zip, unzip it somewhere permanent on your machine — for example, your Desktop or Documents folder. Do not leave it in Downloads; files there may be cleaned up automatically. You should end up with a folder named **Optum Engage – Test Login Helper** containing `manifest.json`, `background/`, `content/`, `shared/`, `icons/`, `lib/`, `popup/`, and this `CLAUDE.md`.
2. Open Chrome and navigate to `chrome://extensions`.
3. Toggle on **Developer mode** (top-right corner).
4. Click **Load unpacked**.
5. Select the **Optum Engage – Test Login Helper** folder (the one containing `manifest.json`).
6. The extension icon — an orange circle — appears in your Chrome toolbar.
7. Navigate to the HealthSafe-ID login page (`https://nonprod.identity.healthsafe-id.com/…`). The Login Helper panel appears in the top-right corner.

### Updating to a newer version

1. Go to `chrome://extensions`.
2. Find **Optum Engage – Test Login Helper**.
3. Either:
   - Click **Remove**, then follow Installation above with the new folder, **OR**
   - Replace the old folder's contents with the new folder's contents, then click the circular refresh icon on the extension card at `chrome://extensions`.

### Quick start

1. **Load test users** via one of:
   - **CSV upload**: Settings tab → upload CSV(s) under *Add CSV file(s)*. CSV data only appears when the **stage** environment is selected.
   - **Sanity CMS**: Settings tab → enter your Sanity API Key → *Save Settings*.
   - **Both**: configure both; the extension merges and deduplicates.
2. **Log in as a test user**: Users tab → pick Environment → Client → Affiliation → click **Login** next to a user. The extension auto-fills email + password, submits, handles the OTP step, and proceeds.
3. **Or enter a username directly**: Users tab → type any email into *Enter Username Directly* → click **Login with Username**.

### Troubleshooting

| Issue | Solution |
|---|---|
| Panel doesn't appear | Confirm you're on a supported URL (see below) and that the extension is enabled at `chrome://extensions`. |
| CSV data not showing | Select the **stage** (`stage.optumengage.com`) environment. CSV data no longer appears in 1126. |
| Two panels showing | An older version is still loaded. Remove it at `chrome://extensions`. |
| Stuck on "User not authenticated" | Click the red **Force Logout** button to clear all auth cookies and start fresh. |
| Data disappears after restart | Data is stored in `chrome.storage.local`. If you clear Chrome's extension data, re-upload your CSVs. |

---

## Environments & URL Mapping

### App URLs

| Environment | App URL | CMS Dataset | CSV supported |
|---|---|---|---|
| stage-optum (new) | `https://stage.optumengage.com` | `merge_dry_run_1` | Yes |
| stage-2026 (1126 — being phased out) | `https://1126.rallyengage.com` | `2026_uat_v2` | No |

### Login Portal

All environments authenticate through: `https://nonprod.identity.healthsafe-id.com/`

### Other Supported Hosts

- `https://healthcare-frontend-test.vercel.app/` — Vercel test app (User Details only)
- `https://healthcare.optum.local:8080/` — Local dev environment (User Details only)

### Sanity Project

- **Project ID**: `c4naai3b`
- **Test users dataset**: `uat_loginusers` (shared, filtered by `env` field)
- **CMS datasets for Filter by Feature**: `merge_dry_run_1` (stage-optum), `2026_uat_v2` (stage-2026)

---

## Architecture

```
CSV Files ──┐
             ├──▶ DataProvider (merge + dedupe) ──▶ Panel UI ──▶ FormFiller ──▶ Login Form
Sanity CMS ──┘
                                CMS datasets ──▶ Filter by Feature ──▶ narrows dropdowns
```

### File Structure

```
Optum Engage – Test Login Helper/
├── manifest.json              # Chrome MV3 manifest — source of truth for version
├── CLAUDE.md                  # This file
├── background/
│   └── service-worker.js      # Message routing + FORCE_LOGOUT cookie clearing
├── content/
│   ├── panel.js               # Main UI — Login Helper (login page only) + User Details (app pages)
│   ├── panel.css              # All styling
│   └── formFiller.js          # Login form detection, auto-fill, OTP handling
├── shared/
│   ├── storage.js             # Chrome storage wrapper
│   ├── csvClient.js           # CSV/Google Sheets data provider
│   ├── sanityClient.js        # Sanity CMS client (uat_loginusers + CMS datasets)
│   ├── databricksClient.js    # Databricks client (stubbed)
│   └── dataProvider.js        # Unified interface merging all sources
├── popup/                     # Browser-action popup (settings surface)
├── lib/
│   └── qrcode.min.js          # QR code generator
└── icons/
```

### Key Design Decisions

1. **Login Helper only shows on HealthSafe-ID login page** — `panel.js` gates with `isLoginPage` check.
2. **User Details shows on app pages** — polls `localStorage` for `auth_token`, `hsidToken`, or `externalFacingId`.
3. **CSV data restricted to stage-optum (`merge_dry_run_1`)** — `DataProvider._csvAllowed()` enforces this. Previously scoped to stage-2026 (1126); moved as part of the 1126 phase-out.
4. **localStorage values are wrapped in quotes** by the app — `stripQuotes()` helper used when reading.
5. **Framework-aware form filling** — uses `Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set` to trigger React/Angular change detection.
6. **Login email uses `chrome.storage.local`** — not `localStorage`, which is origin-scoped. The email is set on `healthsafe-id.com` and read on `stage.optumengage.com` — different origins, so `chrome.storage.local` is required.
7. **Force Logout uses background service worker** — `chrome.cookies` is not available in MV3 content scripts; content scripts send a `FORCE_LOGOUT` message to the background.
8. **Stale User Details cleanup uses a cross-origin flag** — on click of Login, `handleLogin` sets `oe_pending_login` in `chrome.storage.local` (cross-origin). The app-origin content script reads this flag at load, wipes stale per-user localStorage (`externalFacingId`, `auth_token`, `hsidToken`, `employerId`, `affiliationId`, `orgId`, `employerName`), and removes the flag. `oe_login_email` is preserved so User Details still shows who is logging in.
9. **Force Logout on current origin is cookie-name-scoped** — on fixed auth domains (HSID, stage.optumengage.com, 1126.rallyengage.com) all cookies are wiped. On the current tab's origin (e.g. `localhost`), only known auth cookies are cleared (`auth_token`, `hsid_token`, `JSESSIONID`, `session`, `connect.sid`, `access_token`, `refresh_token`, `id_token`) so dev-server cookies survive.
10. **Copy button copies email only** — the per-user Copy button on the Login Helper (both the detail card and each row in the list) writes only `user.email` to the clipboard, not a multi-line block.
11. **Favorites carry a short `note` field** — each favorite entry stores an optional single-line note (max 120 chars, trimmed). Written by `Storage.updateFavoriteNote(userId, env, note)` and edited inline in the Favorites tab. Backward compatible: legacy favorites without `note` render as "+ Add note".

---

## Sanity GROQ Queries

### Test User Queries (`uat_loginusers` dataset)

```groq
# Get clients for an environment
array::unique(*[_type == "testUser" && env == $env].client) | order(@ asc)

# Get affiliations for a client
array::unique(*[_type == "testUser" && env == $env && client == $client].affiliation) | order(@ asc)

# Get users
*[_type == "testUser" && env == $env && client == $client && affiliation == $affiliation] | order(firstName asc)

# Search users (EFID, name, or email)
*[_type == "testUser" && env == $env && (efid match $q || firstName match $q || lastName match $q || email match $q)] | order(firstName asc)[0...20]
```

### CMS Activity Type Queries (`merge_dry_run_1` / `2026_uat_v2` datasets)

Used by "Filter by Feature" to find employers with specific activity configurations.

```groq
# With keyword
*[_type == $type && defined(employer) && defined(plan) && name match $keyword]{
  "employer_name": employer->name,
  "affiliation_name": affiliation->name
}

# Without keyword (all)
*[_type == $type && defined(employer) && defined(plan)]{
  "employer_name": employer->name,
  "affiliation_name": affiliation->name
}
```

### Activity Type → Sanity `_type` Mapping

| Label | `_type` |
|---|---|
| Activity | `rewardableActivity` |
| X of Y Activity | `rewardableXofYActivity` |
| Mission (Any) | `rewardableXofAnyMission` |
| Mission (X of Y) | `rewardableXofYMission` |
| Challenge | `rewardableXofYChallenge` |
| Quiz | `rewardableQuiz` |
| X of Y Quiz | `rewardableXofYQuiz` |
| Biometric Target | `rewardableBiometricTarget` |
| X of Y Biometric | `rewardableXofYBiometric` |
| Article | `rewardableArticle` |
| Video | `rewardableVideo` |
| Attestation | `rewardableAttestationActivity` |
| Health Survey | `rewardableHealthSurvey` |
| Stride | `rewardableStride` |
| Gym Check-in | `rewardableGymCheckin` |

---

## Filter by Feature — How It Works

1. User selects Activity Type (e.g. "Challenge") and optionally a keyword (e.g. "Walk").
2. Extension queries the CMS dataset based on environment:
   - `stage-optum` → `merge_dry_run_1`
   - `stage-2026` → `2026_uat_v2`
3. Returns `{ employerName, affiliationName }` pairs from CMS.
4. Client dropdown is filtered to only matching employers using **normalized matching** (lowercase, alphanumeric only) to handle punctuation/casing differences between CMS and test user data.
5. Selecting a client further filters the Affiliation dropdown.
6. Filter status shows count: "Found 3 employers with Challenge matching 'Walk'".
7. "Clear Filter" restores all clients.

### Employer Name Normalization

CMS employer names and test user client names often differ in punctuation or casing (e.g. "AkzoNobel Coatings, Inc" vs "AkzoNobel Coatings Inc"). Both sides are normalized before comparing:

```js
const normalize = (s) => s.toLowerCase().replace(/[^a-z0-9]/g, '');
```

---

## Post-Login User Details

Reads from `localStorage` on app pages. App-stored values have surrounding quotes — use `stripQuotes()`.

| Label | Source | Key |
|---|---|---|
| Login Email | `chrome.storage.local` | `oe_login_email` |
| EFID | `localStorage` | `externalFacingId` |
| Auth Token | `localStorage` | `auth_token` |
| HSID Token | `localStorage` | `hsidToken` |
| Employer ID | `localStorage` | `employerId` |
| Affiliation ID | `localStorage` | `affiliationId` |
| Org ID | `localStorage` | `orgId` |
| Client | `localStorage` | `employerName` |

**Stale data**: the per-session localStorage values above are wiped when a new login starts (see Key Design Decision #8), so User Details should not show the previous user during onboarding. `oe_login_email` is preserved. User Details auto-refreshes every 2s while open; there's also a manual ↻ Refresh button.

---

## Force Logout / Clear Session

Red button available in three places:

- **Login Helper footer** (on the HealthSafe-ID login page)
- **User Details footer** (on app pages when authenticated)
- **Standalone fallback button** (bottom-right of any app page when NOT authenticated — e.g. stuck on "User not authenticated"). Disappears once User Details loads.

All three send a `FORCE_LOGOUT` message to the background service worker, which:

1. Clears all cookies for the fixed auth domains: `nonprod.identity.healthsafe-id.com`, `stage.optumengage.com`, `1126.rallyengage.com`.
2. On the current tab's origin (e.g. `localhost`), clears only known auth-cookie names (see Key Design Decision #9) so dev-server cookies are left alone.
3. Clears `oe_login_email` from `chrome.storage.local`.
4. The page reloads automatically.

---

## Enter Username Directly

On the HealthSafe-ID login page, if the user has typed an email into the `#username` field, the panel detects it (polls every 500ms) and displays it in a read-only input. Clicking **Login with Username** fills the form using that email (with the default password), sets the cross-origin login signals (`oe_login_email`, `oe_pending_login`), and submits.

---

## TODO / Roadmap

### Pending verification

- [ ] Test Filter by Feature end-to-end — verify normalized matching produces results.
- [ ] Verify Force Logout clears session on all supported environments.
- [ ] Confirm stale-localStorage cleanup (Design Decision #8) works across the full HSID → OTP → app redirect chain (not only on direct navigation).
- [ ] Verify Favorites notes: add/edit/cancel/Enter-to-save/Escape-to-cancel, 120-char cap, persistence across reload, backward compat with pre-existing favorites that have no `note` field.

### Future

- [ ] Databricks integration — search by member status (ACTIVE/DEACTIVATED/SUSPENDED), reward balance, activity history. Ask **Rajesh GN** for table names and auth method.
- [ ] Affiliation start/end date lookup from CMS (`planStartDate`, `planEndDate`).
- [ ] `https://healthcare-frontend-test.vercel.app/` — ensure Login Helper appears on its login page (currently User Details only).

---

## Reference

### Default Test Password

`Password12345`

### Sanity API Key

Stored in `chrome.storage.local` as `sanity_api_key`. Set via the Settings tab in the popup.

### CSV Column Mapping

| Column | Accepted Variations |
|---|---|
| Client | `client`, `employer` |
| Affiliation | `affiliation` |
| First Name | `firstName`, `first name`, `first_name` |
| Last Name | `lastName`, `last name`, `last_name` |
| Email | `email`, `email address`, `email_address` |
| Password | `password` |
| Subscriber Id | `subscriber id`, `subscriberid`, `subscriber_id`, `efid` |
| Contract Number | `contract number`, `contract_number` |

### Contact

Maintainer: cici.woolf@capillarytech.com

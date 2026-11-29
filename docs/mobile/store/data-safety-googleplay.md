# Google Play Console → App content → Data safety — answers

Same evidence as `privacy-appstore.md` (code locations are listed there). Google's terms:

- **Collected** = sent off the device (to us or a service provider).
- **Shared** = given to a *third party*. Transfers to **service providers** that process data on our
  behalf (Sentry, Expo Push / FCM, Cloudinary, hosting) are **not** "sharing". Hence: nothing is shared.
- **Ephemeral** = kept only in memory for the request. Nothing below is ephemeral.

## Section 1 — Data collection and security

| Question | Answer |
|---|---|
| Does your app collect or share any of the required user data types? | **Yes** |
| Is all of the user data collected by your app encrypted in transit? | **Yes** — HTTPS only: API `https://futureup.az`, Sentry, Expo push, Cloudinary (`secure_url`). Release builds have no cleartext HTTP (the `http://localhost` URL exists only in the development profile of `eas.json`). |
| Which of the following methods of account creation does your app support? | Accounts are **not** created in the app; the school creates them. Pick the option for apps without in-app sign-up (wording in the console: *"My app does not allow users to create an account"*), and mention in the free-text/clarification that users log in with accounts issued by the school. If the console insists on a method, choose **Username and password**. |
| Do you provide a way for users to request that their data is deleted? | **Yes** |
| Account deletion URL | `https://futureup.az/account-deletion` |
| Can users request that some or all of their data is deleted without deleting their account? | **No** (we only offer full account deletion; partial deletion is handled manually by email — answer "Yes" only if the school commits to that) |

> Google requires the deletion web link from apps that let users create accounts. Ours does not, but
> providing it is harmless and protects us if the reviewer considers "accounts from the school" as account
> creation. The page names the app and the developer, works without the app, and explains what is kept.

## Section 2 — Data types

Required = the user cannot use the app without it; Optional = the user chooses (e.g. allows a permission,
attaches a file).

| Category → type | Collected | Shared | Required / optional | Purposes |
|---|---|---|---|---|
| Location → Approximate / Precise | No | | | |
| **Personal info → Name** | Yes | No | Required | App functionality, Account management |
| **Personal info → Email address** | Yes | No | Required | App functionality, Account management, Fraud prevention, security, and compliance (failed-login log) |
| **Personal info → User IDs** | Yes | No | Required | App functionality, Account management, Analytics (Sentry crash grouping per user), Fraud prevention, security, and compliance |
| Personal info → Address, Phone number, Race and ethnicity, Political or religious beliefs, Sexual orientation, Other info | No | | | |
| Financial info (all) | No | | | |
| Health and fitness (all) | No | | | |
| Messages → Emails, SMS or MMS, Other in-app messages | No (1.0) — **Yes when phase-2 teacher messaging ships** | | | |
| **Photos and videos → Photos** | Yes | No | Optional | App functionality (assignment attachments) |
| Photos and videos → Videos | No (picker is images only) | | | |
| Audio files (all) | No | | | |
| **Files and docs** | Yes | No | Optional | App functionality (documents attached to assignments) |
| Calendar, Contacts | No | | | |
| **App activity → App interactions** | Yes | No | Required | App functionality (progress, streak, daily goal), Analytics (study time seen by the school) |
| App activity → In-app search history, Installed apps | No | | | |
| **App activity → Other user-generated content** | Yes | No | Optional | App functionality (assignment text/links, quiz answers) |
| App activity → Other actions | No (covered by App interactions) | | | |
| Web browsing → Web browsing history | No | | | |
| **App info and performance → Crash logs** | Yes | No | Required | Analytics (Google counts "diagnose and fix crashes" as Analytics) |
| **App info and performance → Diagnostics** | Yes | No | Required | Analytics |
| App info and performance → Other app performance data | No | | | |
| **Device or other IDs** | Yes | No | Optional (only after notifications are allowed) | App functionality (push notifications) |

"Required" for crash logs/diagnostics is honest because the app has no opt-out switch. If an in-app
"Send crash reports" toggle is added later, change it to Optional.

## Section 3 — Preview (what users will see)

- **No data shared with third parties.**
- **Data collected:** Personal info, Photos and videos, Files and docs, App activity, App info and
  performance, Device or other IDs.
- **Security practices:** Data is encrypted in transit · You can request that data be deleted.

## Other "App content" declarations (same console page)

| Declaration | Answer |
|---|---|
| Privacy policy | `https://futureup.az/privacy` |
| Ads | **No, my app does not contain ads** |
| App access | **All or some functionality is restricted** → add the demo student login (see `review-notes.md`; owner fills it in), instructions: "Sign in with these credentials; no 2-step verification." |
| Content rating | IARC questionnaire, see `age-rating.md` |
| Target audience and content | **16–17 and 18+** only; "unintentionally appeal to children" → **No** (owner decision 30.11.2026, `age-rating.md` §3). Not designed for children → the Families policy does not apply. |
| News app | No |
| COVID-19 contact tracing/status | No |
| Data safety | this document |
| Government app | No |
| Financial features | My app doesn't provide any financial features |
| Health | No health features |
| Advertising ID | **No** — the app does not use the advertising ID. Make sure the release manifest does not contain `com.google.android.gms.permission.AD_ID` (check the merged manifest of the first AAB; if a library adds it, remove it with `tools:node="remove"` via a config plugin). |
| Photo and video permissions (Android 13+) | The app uses the system **Photo Picker** (expo-image-picker) for one-time selection, so it should **not** request `READ_MEDIA_IMAGES` / `READ_MEDIA_VIDEO`. If the merged manifest has them, remove them or Play will require a "Photo and video permissions" declaration that a homework upload does not qualify for. |

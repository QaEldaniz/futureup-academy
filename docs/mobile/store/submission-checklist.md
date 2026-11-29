# Submission checklist — App Store and Google Play (owner)

Everything here needs account access, money or a legal signature, so it is done by the owner
(or by someone the owner adds to the accounts). Times are calendar estimates: *work* = your hands-on
time, *wait* = waiting for Apple/Google/D&B.

Repository material used along the way (all in `docs/mobile/store/`):
`listing-appstore.md`, `listing-googleplay.md` (+ `check-listing.mjs`), `privacy-appstore.md`,
`data-safety-googleplay.md`, `age-rating.md`, `export-compliance.md`, `review-notes.md`,
`permissions-texts.md`, `privacy-policy-mobile-section.md`.

## 0. Owner decisions (confirmed 30.11.2026)

- [x] **Audience: students aged 16 and over**, not designed for children → App Store rating **16+**
      (override after the questionnaire), Play target audience **16–17, 18+**, no Families policy
      (`age-rating.md`).
- [x] **Deletion within 30 days**; kept after deletion: certificate records, contracts/payments as required
      by law, grades/attendance only if required by law or the contract (published on the site).
- [x] **Contacts**: `info@futureup.az`, `+994 55 333 85 75`.
- [ ] Who processes deletion requests and confirms them by email (admins get a notification per request).
- [ ] Home-screen widget in 1.0 or not (if not, remove the widget line from the listings).

## 1. Company accounts (start immediately — longest wait)

| Step | Work | Wait |
|---|---|---|
| [ ] **D-U-N-S number** for the legal entity FutureUp Academy (free via Apple's D-U-N-S lookup/request form or dnb.com; legal name and address exactly as in the state register) | 30 min | **5–14 business days** (up to 30 in some countries) |
| [ ] **Apple Developer Program — Organization** (developer.apple.com/programs/enroll): Apple ID of the owner with 2FA, D-U-N-S, legal entity name, website `https://futureup.az` with the company name visible, a person with signing authority, $99/year | 1 h | 2–7 days (Apple may call to verify) |
| [ ] App Store Connect → **Agreements, Tax and Banking**: accept the Free Apps agreement (paid agreement and banking are not needed — the app is free) | 15 min | — |
| [ ] App Store Connect → Business → **EU Digital Services Act trader status**: declare whether the school is a trader. A trader's address, phone and email are shown on the EU App Store page; if you prefer not to, either declare non-trader (only if true) or exclude EU storefronts | 15 min | — |
| [ ] **Google Play Console — Organization account** ($25 once): Google account of the company, D-U-N-S, organization verification (documents), contact phone/email verification. Organization accounts are **not** subject to the "12 testers for 14 days" closed-test rule that applies to new personal accounts | 1 h | 2–7 days for verification |
| [ ] Add the developer/executor to both accounts with the least role needed (Apple: *App Manager* or *Developer*; Play: *Release manager* for this app) | 15 min | — |
| [ ] **Expo**: organization account, EAS project for `apps/mobile` (`eas init`), set `EAS_PROJECT_ID`; Expo access token for the API's push sending (`EXPO_ACCESS_TOKEN`, optional but recommended) | 30 min | — |
| [ ] **Sentry**: organization + React Native project; DSN into EAS secrets (`EXPO_PUBLIC_SENTRY_DSN`), `SENTRY_ORG`/`SENTRY_PROJECT`/`SENTRY_AUTH_TOKEN` for source maps; Project Settings → Security & Privacy → **Prevent Storing of IP Addresses** = on; data scrubbing on | 30 min | — |

## 2. Server and website before the first store build (with an explicit "yes" for each deploy)

- [ ] Phase-1 API deployed (account deletion, devices/push, uploads, app config) — store reviewers use prod.
- [ ] Website deployed with the privacy policy "Mobile application" section and `/account-deletion`;
      check `https://futureup.az/account-deletion`, `/ru/account-deletion`, `/en/account-deletion` open without login.
- [ ] Universal links / App Links (the app declares `applinks:futureup.az` and Android `autoVerify`):
      publish `https://futureup.az/.well-known/apple-app-site-association` (needs the **Apple Team ID**) and
      `https://futureup.az/.well-known/assetlinks.json` (needs the **SHA-256 of the Play app signing key** from
      Play Console → Setup → App integrity). Both must be served as `application/json` without redirects.
      Not needed for review, but links from emails/push open the app only after this.
- [ ] Cloudinary configured on prod (`UPLOAD_NOT_CONFIGURED` otherwise).
- [ ] **Demo student account** for reviewers created in the admin panel with the demo course
      (requirements in `review-notes.md`). Password goes only into the consoles.

## 3. App Store Connect — app record (1–2 h)

- [ ] My Apps → **+ New App**: platform iOS, name **FutureUp Academy**, primary language **Azerbaijani**,
      bundle ID **az.futureup.app** (register it first in Certificates, IDs & Profiles → Identifiers, or let
      EAS create it), SKU `futureup-academy-ios`, user access: full.
      If the name is taken, use e.g. "FutureUp Academy LMS" (≤ 30 chars, re-run `check-listing.mjs`).
- [ ] App Information: category **Education**, content rights (Yes / Yes), age rating questionnaire
      (`age-rating.md` §1) then raise the rating to **16+**, privacy policy URL per language.
- [ ] **App Privacy**: answers from `privacy-appstore.md` → Publish.
- [ ] Pricing and Availability: Free; countries (all, or Azerbaijan + where students are).
- [ ] Version 1.0 page per language (az, ru, en): promotional text, description, keywords, support URL,
      marketing URL, what's new — copy from `listing-appstore.md`.
- [ ] **Screenshots** (PNG/JPG, no alpha, portrait):
  - iPhone **6.9"**: 1320 × 2868 (or 1290 × 2796) — **required**, 3–10 per language;
  - iPhone **6.5"**: 1284 × 2778 (or 1242 × 2688) — provide too (asked for; Apple can scale 6.9" down, but
    having both avoids letterboxing on older devices);
  - **iPad 13"**: 2064 × 2752 (or 2048 × 2732) — **required because `supportsTablet: true`** in
    `apps/mobile/app.config.ts`. Either make iPad screenshots (and check the layout on iPad) or set
    `supportsTablet: false` before the first build (Apple does not let an update drop iPad support once a version with it is released).
  - Suggested set: Home (progress + continue), course with lessons, lesson with slides, quiz question,
    quiz result, assignment with "Camera / Photo / File", grades, streak/goal (+ widget).
- [ ] App icon: 1024 × 1024 comes from the build (`assets/images/icon.png`, no transparency).
- [ ] App Review Information: sign-in credentials, contact name/phone/email, notes from `review-notes.md`.
- [ ] Version release: **Manually release** this version (release when the site and API are confirmed),
      later updates can use phased release (7 days).

## 4. iOS build, TestFlight, review

Minimum OS is set by Expo SDK 58 and shows up in the store listings automatically: **iOS 16.4**
(`IPHONEOS_DEPLOYMENT_TARGET`) and **Android 7.0 / API 24** (`minSdkVersion`).
Do not promise older versions in descriptions, review notes or replies to users.

| Step | Work | Wait |
|---|---|---|
| [ ] App Store Connect API key (Users and Access → Integrations → Keys, role App Manager) stored in EAS (`eas credentials` / `eas submit` prompts) — never in the repo | 15 min | — |
| [ ] `eas build -p ios --profile production` (EAS manages certificates and the provisioning profile; push key for APNs is created/uploaded by `eas credentials` → Push Notifications) | 10 min | 20–40 min build |
| [ ] `eas submit -p ios --profile production` (add `ascAppId` to `eas.json → submit.production.ios` after the app record exists) | 5 min | 10–30 min processing |
| [ ] Build has no "Missing Compliance" (key `ITSAppUsesNonExemptEncryption=false`, `export-compliance.md`) | — | — |
| [ ] **TestFlight internal**: add team members (up to 100, App Store Connect users), no review needed; run the acceptance checklist (PLAN §6) on real iPhones | 1–3 days testing | — |
| [ ] **TestFlight external** (beta students, up to 10 000, public link possible): first build needs **Beta App Review**; fill "What to test", beta contact email, the same demo account | 30 min | ~1 day review |
| [ ] Submit version 1.0 for **App Review** | 15 min | usually 1–3 days (can be longer on first submission or rejection) |
| [ ] After approval: **Release** manually | 5 min | appears in the store within ~24 h |

## 5. Google Play Console — app record and content (2–3 h)

- [ ] **Create app**: name FutureUp Academy, default language az-AZ, App, Free, accept declarations.
- [ ] Main store listing per language (az-AZ, ru-RU, en-US): title, short and full description from
      `listing-googleplay.md`; app icon 512 × 512; **feature graphic 1024 × 500**; **phone screenshots**
      2–8 per language, 9:16 (e.g. 1080 × 1920 / 1080 × 2400), each side 320–3840 px.
- [ ] Store settings: category **Education**, tags, contact email/phone/website.
- [ ] **App content** (Policy → App content): privacy policy, ads (No), **app access** (demo account),
      **content rating** (IARC, `age-rating.md` §2), **target audience** 16–17 and 18+ (`age-rating.md` §3),
      **data safety** (`data-safety-googleplay.md`, deletion URL `https://futureup.az/account-deletion`),
      news app (No), government app (No), financial features (None), health (No), **advertising ID** (No).
- [ ] Setup → **App integrity → Play App Signing**: keep "Google manages the app signing key" (EAS uploads
      with the upload key). Copy the **app signing key SHA-256** for `assetlinks.json`.

## 6. Android build and release tracks

| Step | Work | Wait |
|---|---|---|
| [ ] `eas build -p android --profile production` (AAB; EAS generates and stores the upload keystore — back it up via `eas credentials`) | 10 min | 15–30 min build |
| [ ] **First upload is manual**: Play Console → Testing → Internal testing → Create release → upload the AAB (the Play API cannot create the first release). Check the merged manifest: no `AD_ID`, no `READ_MEDIA_IMAGES/VIDEO`, no cleartext traffic | 30 min | minutes |
| [ ] Google Cloud **service account** with Play Console access (release manager for this app); JSON key stored in EAS (never in the repo); later builds: `eas submit -p android --profile production` (track `internal` per `eas.json`) | 30 min | — |
| [ ] **Internal testing**: up to 100 testers by email list, available within minutes, no review | 1–3 days testing | — |
| [ ] **Closed testing** (beta with 5–10 students, as PLAN M5-03): create a closed track, testers list or Google Group, promote the internal build; first closed release goes through review | 30 min | review up to ~1–3 days (first app review can take up to 7 days) |
| [ ] Production access: organization accounts can apply directly; (personal accounts created after Nov 2023 would need a closed test with ≥ 12 testers for 14 days first) | — | — |
| [ ] **Production** release: promote the tested build, release notes (az, ru, en), countries, **staged rollout 10 % → 25 % → 50 % → 100 %** over ~1 week watching Sentry crash-free rate and Play Android vitals; halt the rollout if crashes appear | 30 min + monitoring | review 1–7 days for the first production release |

## 7. After release

- [ ] Put the store links into the app config (admin → settings `app.config`: `storeUrls.ios`, `storeUrls.android`)
      so "Update the app" works.
- [ ] Add store badges/links on the website if wanted (separate task).
- [ ] Watch Sentry and store reviews; answer reviews in both consoles.
- [ ] For every update that adds data collection (AI tutor, messages, analytics): update
      `privacy-appstore.md`, `data-safety-googleplay.md`, the privacy policy and the age rating **before**
      submitting that build.
- [ ] Apple: re-answer the age-rating questionnaire when Apple adds questions (it blocks updates until
      answered); Google: complete new policy declarations shown in the Policy status inbox.

## Overall timeline (if started today)

| Week | What |
|---|---|
| 1–2 | D-U-N-S (wait), then Apple/Google organization enrollment (wait); meanwhile the open items of §0, demo account, screenshots |
| 2–3 | App records, content forms, first builds to TestFlight internal / Play internal testing |
| 3–4 | Closed beta (TestFlight external + Play closed), fixes |
| 4–5 | Store review (1–7 days), manual release on iOS, staged rollout on Android |

Fastest realistic path from "accounts approved" to "public in both stores": **~1 week** if the beta is skipped;
**2–3 weeks** with the planned 1–2 week closed beta.

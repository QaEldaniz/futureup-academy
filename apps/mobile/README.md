# FutureUp Academy — student app (iOS + Android)

Expo SDK 58 · React Native 0.88 · TypeScript strict · Expo Router · TanStack Query.
Minimum OS (set by Expo SDK 58): **iOS 16.4** (iPhone only in 1.0), **Android 7.0** (API 24).
Plan and API contract: `docs/mobile/PLAN.md`, `docs/mobile/API-CONTRACT.md`.

## Run

```sh
npm install                       # from the repo root (npm workspaces)
cd apps/mobile
EXPO_PUBLIC_API_URL=http://localhost:4000 npx expo run:ios      # dev build on the iOS simulator (needs CocoaPods)
EXPO_PUBLIC_API_URL=http://10.0.2.2:4000 npx expo run:android   # Android emulator
npx expo start                    # Metro only, for an already installed dev build
```

| Command | What |
|---|---|
| `npm run typecheck -w apps/mobile` | `tsc --noEmit` |
| `npm test -w apps/mobile` | Jest + React Native Testing Library |
| `npm run e2e -w apps/mobile` | Maestro flows in `.maestro/` (see its README) |

Environment (all optional): `EXPO_PUBLIC_API_URL`, `EXPO_PUBLIC_SENTRY_DSN` (Sentry off when empty),
`EAS_PROJECT_ID` (EAS Update + Expo push tokens), `SENTRY_ORG`/`SENTRY_PROJECT` (source maps plugin),
`APP_VARIANT` (`development` | `preview` | `production`, set by `eas.json`).

## Builds and updates

`eas.json` has three profiles: `development` (dev client, simulator), `preview` (internal, APK),
`production` (stores, auto-increment). Channels have the same names. Runtime version policy is
`appVersion`: JS-only fixes go out with `eas update --channel production`, native changes through the
stores. Nothing is built or published from this repo automatically.

## Structure

```
src/app/            Expo Router screens (tabs: dashboard, courses, grades, notifications, profile)
src/lib/api/        API client (single-flight refresh, error codes) + endpoint helpers + types
src/lib/            session, i18n, theme, deep links, quiz answer buffer, drafts, habit logic, push, activity ping
src/components/     UI kit, material viewer (Slides WebView), celebration, habit card
packages/shared/i18n  LMS dictionary shared with the website + mobile-only texts
```

## Local iOS builds with Xcode 26.3 (Swift 6.2.4)

`expo-modules-jsi@58.0.24` fails to compile on Xcode 26.3 with
`sending 'slot' risks causing data races` (JavaScriptObject.swift:946). Until Expo ships a fix, apply the
one-line patch after `npm install` (from the repo root):

```sh
git apply apps/mobile/patches/expo-modules-jsi-xcode26-swift62.patch
```

Simulator build without a signing team: `npx expo prebuild -p ios`, then
`xcodebuild -workspace ios/FutureUpDev.xcworkspace -scheme FutureUpDev -sdk iphonesimulator CODE_SIGN_IDENTITY=- CODE_SIGN_STYLE=Manual DEVELOPMENT_TEAM=`
(ad-hoc signing is required for Keychain / SecureStore on the simulator), install the `.app` and run
`npx expo start --dev-client`.

## Home-screen widget (M4-04)

iOS: `expo-widgets` (WidgetKit extension `ExpoWidgetsTarget`, App Group `group.az.futureup.app`).
Layout in `src/widgets/StudyWidget.tsx` (`'widget'` directive, @expo/ui SwiftUI components); the app
pushes streak / goal ring / next lesson with `updateSnapshot()` after the dashboard loads and clears it
on logout. Tapping opens `futureup://course/:id/lesson/:id`. The App Group must be enabled for both
bundle ids in the Apple Developer account before a signed build.
Android: not configured yet (`android: null` in the plugin config) — needs a Jetpack Compose layout
(`@expo/ui/jetpack-compose`) and `enableAndroid: true`.
Note: after adding `expo-widgets`, restart Metro with `--clear` (the Babel widget transform is enabled
only when the package is present at Metro start).

## Store readiness

- iPhone only for 1.0 (`ios.supportsTablet: false`).
- `ios.privacyManifests` in app.config.ts declares the collected data (name, e-mail, photos/files/text of
  assignments, push token, study activity — app functionality, linked; crash/performance — not linked)
  and the required-reason APIs. Nothing is used for tracking. Sentry gets no user context.
- Universal links (`applinks:futureup.az`, Android `autoVerify` intent filters) only work once
  `https://futureup.az/.well-known/apple-app-site-association` and `/.well-known/assetlinks.json` are
  served (needs the Apple Team ID and the Android signing certificate SHA-256). Until then links open the
  website; `futureup://` links and push links work regardless.

## Security

Tokens only in SecureStore (Keychain / Keystore); drafts and settings in a local SQLite
key-value store that is wiped on logout; no cookies, no secrets in the bundle; Sentry without PII.

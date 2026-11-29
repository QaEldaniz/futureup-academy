# App Store Connect → App Privacy ("nutrition label") — answers

Derived from the code, not from intentions. Sources:

- **API (phase 1)** — branch `worktree-agent-a8c3c21ea890a89e9` (to be merged into `main`), plus existing `main` code.
- **App** — `apps/mobile` as written in the parallel mobile work (not merged yet at the time of writing).
  Re-check the "Code" column against the final app before submitting; any new SDK (analytics, ads,
  AI tutor, messages in phase 2) changes the answers.

## Step 1 — "Do you or your third-party partners collect data from this app?" → **Yes**

Third-party partners that receive data from the app: **Sentry** (crash/performance), **Expo Push Service**
(push token + notification text, forwards to APNs/FCM), **Cloudinary** (uploaded assignment files),
the hosting provider (all API traffic). All act on our behalf; none uses the data for its own purposes.

## Step 2 — data types

Legend: **Linked** = linked to the user's identity; **Tracking** = used for tracking (always **No** here).
Purposes use Apple's names: *App Functionality*, *Analytics*, *Product Personalization*,
*Developer's Advertising or Marketing*, *Third-Party Advertising*, *Other Purposes*.

| Apple data type | Collected | Linked | Tracking | Purposes | What exactly / code |
|---|---|---|---|---|---|
| **Contact Info → Name** | Yes | Yes | No | App Functionality | Not typed in the app: comes with the school-created account (`GET /api/auth/me`, shown in Profile). Declared because the account the app signs into holds it and every request is tied to it. |
| **Contact Info → Email Address** | Yes | Yes | No | App Functionality | Typed at sign-in and for "forgot password" (`apps/mobile/src/lib/api/index.ts` → `login`, `forgotPassword`). Stored with the account; written to the security log on login/failed login (`apps/api/src/routes/auth.routes.ts` → `auditLog(... email)`). |
| Contact Info → Phone Number, Physical Address, Other | **No** | | | | The app neither asks for nor sends them. |
| Health & Fitness, Financial Info, Sensitive Info, Contacts | **No** | | | | |
| Location → Precise / Coarse | **No** | | | | No location APIs. The IP address is stored in the security log (`apps/api/src/utils/audit.ts`, `utils/events.ts`) but **no location is derived from it** — keep it that way, otherwise declare Coarse Location. The time zone the student picks for the streak (`PUT /api/student/habit {timezone}`) is a setting, not Location. |
| **User Content → Photos or Videos** | Yes | Yes | No | App Functionality | Photo from the camera or the library attached to an assignment, images only (`apps/mobile/src/app/assignment/[assignmentId].tsx` → `ImagePicker.launchCameraAsync / launchImageLibraryAsync`, `mediaTypes: ['images']`), uploaded by `POST /api/student/uploads` (`apps/api/src/routes/student-uploads.routes.ts`) to Cloudinary `futureup/student-uploads/<studentId>/`. |
| User Content → Audio Data | **No** | | | | `microphonePermission: false` in `apps/mobile/app.config.ts`; no recording. |
| User Content → Emails or Text Messages | **No** (1.0) | | | | Teacher messages are off in 1.0 (`features.messages: false`, `apps/api/src/routes/app-config.routes.ts`). **Change to Yes when phase-2 messaging ships.** |
| User Content → Gameplay Content, Customer Support | **No** | | | | Delete-account request is sent without a reason text (`endpoints.deleteAccountRequest()` in `profile.tsx`). |
| **User Content → Other User Content** | Yes | Yes | No | App Functionality | Assignment answers (text, links, documents via `DocumentPicker.getDocumentAsync`) → `POST /api/assignments/student/courses/:courseId/:assignmentId/submit`; quiz answers → `POST /api/quizzes/student/attempts/:id/answer`. |
| Browsing History, Search History | **No** | | | | Lesson presentations open in a WebView/browser, nothing is recorded. No search in 1.0. |
| **Identifiers → User ID** | Yes | Yes | No | App Functionality, Analytics | Student account id: every API call (Bearer token), Sentry user context (`apps/mobile/src/lib/session.tsx` → `setUserContext(u.id)`; `apps/mobile/src/lib/sentry.ts`). |
| **Identifiers → Device ID** | Yes | Yes | No | App Functionality | Expo push token of the installation + platform, app version, locale (`apps/mobile/src/lib/push.ts` → `POST /api/devices`; model `DeviceToken` in `apps/api/prisma/schema.prisma`). Only after the student allows notifications. Not the advertising identifier (IDFA is never read). |
| Purchases | **No** | | | | No in-app purchases. |
| **Usage Data → Product Interaction** | Yes | Yes | No | App Functionality, Analytics | Time in the app: active/passive seconds per section, course and lesson, every 60 s (`apps/mobile/src/lib/activity.ts` → `POST /api/student/activity/ping`, stored in `StudentActivity`, `StudyDay`); lesson progress (`POST …/lessons/:id/progress`); server-side journal of logins, quiz starts, uploads (`ActivityEvent` via `logServerEvent`, `apps/api/src/utils/events.ts`). Analytics = the school looks at engagement to help students who fall behind and to improve courses (privacy policy, "Why we use the data"). |
| Usage Data → Advertising Data, Other Usage Data | **No** | | | | |
| **Diagnostics → Crash Data** | Yes | **Yes** | No | App Functionality | Sentry (`apps/mobile/src/lib/sentry.ts`): `sendDefaultPii: false`, headers/bodies/cookies stripped, but the **student id is attached** → Linked. |
| **Diagnostics → Performance Data** | Yes | **Yes** | No | App Functionality | Sentry tracing, `tracesSampleRate: 0.2`, session tracking. |
| **Diagnostics → Other Diagnostic Data** | Yes | Yes | No | App Functionality | Device model, OS version, app version, breadcrumbs (screen names, request URLs without query) in Sentry; `X-App-Version` + User-Agent in the security log (`clientAuditMeta`, `apps/api/src/utils/audit.ts`). |
| Surroundings, Body, Other Data | **No** | | | | Face ID / fingerprint: only a success/failure result from the OS (`expo-local-authentication`, `session.tsx`); biometric data never reaches the app. |

### Want Diagnostics to show as "Not Linked to You"?
Remove `setUserContext(...)` calls from `apps/mobile/src/lib/session.tsx` (and the function in
`sentry.ts`). Then Crash Data / Performance Data / Other Diagnostic Data can be declared **Not linked**.
Trade-off: you can no longer find the crashes of a specific student. Either way, also switch on
Sentry → Project Settings → Security & Privacy → **"Prevent Storing of IP Addresses"** (owner, needs
Sentry access) so the label stays true regardless of SDK defaults.

## Step 3 — "Used for tracking?" → **No** for every type

The app has no ads SDK, does not read IDFA, does not combine data with other companies' data and does not
share it with data brokers. Therefore: no App Tracking Transparency prompt, `NSUserTrackingUsageDescription`
must **not** be added, and the privacy manifest says `NSPrivacyTracking = false`.

## Resulting label (what users will see)

- **Data Used to Track You:** none.
- **Data Linked to You:** Contact Info (name, email), User Content (photos, other user content),
  Identifiers (user ID, device ID), Usage Data (product interaction), Diagnostics (crash, performance, other).
- **Data Not Linked to You:** none (or Diagnostics, if you remove the Sentry user id — see above).

## Privacy manifest (PrivacyInfo.xcprivacy) — action for the app

The current prebuild output (`apps/mobile/ios/<App>/PrivacyInfo.xcprivacy`) has an **empty
`NSPrivacyCollectedDataTypes`**. Apple compares the manifest with the label in the privacy report, so add the
same data to `apps/mobile/app.config.ts` (Expo merges it into the generated manifest):

```ts
ios: {
  privacyManifests: {
    NSPrivacyTracking: false,
    NSPrivacyTrackingDomains: [],
    NSPrivacyCollectedDataTypes: [
      // [type, linked, purposes]
      ...([
        ['NSPrivacyCollectedDataTypeName', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypeEmailAddress', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypePhotosorVideos', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypeOtherUserContent', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypeUserID', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality', 'NSPrivacyCollectedDataTypePurposeAnalytics']],
        ['NSPrivacyCollectedDataTypeDeviceID', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypeProductInteraction', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality', 'NSPrivacyCollectedDataTypePurposeAnalytics']],
        ['NSPrivacyCollectedDataTypeCrashData', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypePerformanceData', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
        ['NSPrivacyCollectedDataTypeOtherDiagnosticData', true, ['NSPrivacyCollectedDataTypePurposeAppFunctionality']],
      ] as const).map(([type, linked, purposes]) => ({
        NSPrivacyCollectedDataType: type,
        NSPrivacyCollectedDataTypeLinked: linked,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: [...purposes],
      })),
    ],
    // keep the required-reason API entries Expo already generates (UserDefaults CA92.1,
    // FileTimestamp C617.1, SystemBootTime 35F9.1)
  },
},
```

After an EAS build, open the `.ipa` privacy report (Xcode → Organizer → Generate Privacy Report) and
compare it with this table.

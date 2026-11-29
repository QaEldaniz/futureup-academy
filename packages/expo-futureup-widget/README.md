# expo-futureup-widget

Android home-screen widget of the FutureUp Academy student app (task M4-04): streak with a flame,
today's goal ring with the goal label, and the next lesson. Tapping it opens the next lesson deep
link (`futureup://course/<id>/lesson/<id>`), or the app when there is none.

The iOS widget is built in `apps/mobile` with `expo-widgets` (`src/widgets/StudyWidget.tsx`); this
package is the Android counterpart and takes the same `WidgetSnapshot`.

- `AppWidgetProvider` + `RemoteViews` (Kotlin), two picker entries: 2x2 and 4x2, both resizable;
  the wide layout is used from 250 dp width (Android 12+ switches live while resizing).
- Local Expo module (autolinked), no config plugin: the `<receiver>`s, layouts,
  `appwidget-provider` info and resources live in this module's Android library and Gradle merges
  them into the app manifest/resources.
- Expo SDK 58 / React Native 0.88, `minSdk` 24 (covers the ТЗ's Android 8+).

```
app (JS)  setWidgetSnapshot(snapshot)            ─┐
native module "FutureUpWidget" (Android)          │ JSON in SharedPreferences "futureup_widget",
  ACTION_APPWIDGET_UPDATE → both providers        │ key "widget.snapshot"
widget renders the snapshot (no network, no JS)  ─┘
```

## Why not expo-widgets on Android

`expo-widgets@58` can render Android widgets (Glance, layout evaluated in a Hermes runtime), but a
tap can only trigger a button "interaction" that re-runs the layout and emits an event to JS. There
is no "open URL / open app" action on Android, so the widget could not open the next lesson. It also
has no arc/ring drawing beyond the stock progress indicator. A plain `AppWidgetProvider` does both.

## API

```ts
import { setWidgetSnapshot, clearWidgetSnapshot, isWidgetSupported, type WidgetSnapshot } from 'expo-futureup-widget';

type WidgetSnapshot = {
  streak: number;
  goalRatio: number;            // 0..1
  goalMet: boolean;
  goalLabel: string;            // already localized, e.g. "10 dəqiqədən 6"
  nextLessonTitle: string | null;
  nextLessonUrl: string | null; // null opens the app
  updatedAt: string;            // ISO
  locale?: string | null;       // optional app language az | ru | en
};

setWidgetSnapshot(snapshot); // never throws; no-op on iOS, web, Expo Go, Jest
clearWidgetSnapshot();       // logout: the widget shows "Open FutureUp to start"
isWidgetSupported();         // true on Android builds with the module (launcher supports widgets)
```

The input is validated and trimmed (ratio clamped to 0..1, texts shortened); a call with the same
content on the same day is skipped, so it can run on every data refresh.

## Wiring into apps/mobile

1. `apps/mobile/package.json` → `"expo-futureup-widget": "*"`, then `npm install` at the repo root
   (workspace link; updates `package-lock.json`). No `app.config.ts` change is needed.
2. `apps/mobile/src/lib/widgetBridge.ts` — keep the iOS branch, add Android:

   ```ts
   import { clearWidgetSnapshot, setWidgetSnapshot } from 'expo-futureup-widget';

   export function pushWidgetSnapshot(s: WidgetSnapshot): void {
     if (Platform.OS === 'android') {
       setWidgetSnapshot({ ...s, locale: getCurrentLocale() });
       return;
     }
     if (Platform.OS !== 'ios') return;
     // ... existing expo-widgets code ...
   }

   /** Logout: Android widget back to "Open FutureUp to start". */
   export function clearAndroidWidget(): void {
     clearWidgetSnapshot();
   }
   ```

   `locale` keeps the widget's own labels ("Next lesson", "streak") in the app language so they do
   not mix with `goalLabel`.
3. Call `clearWidgetSnapshot()` (e.g. via `clearAndroidWidget`) in `wipeLocal` in
   `src/lib/session.tsx`, so the lesson title is not left on the home screen after logout.
4. Native rebuild: `npx expo prebuild --clean` / `npx expo run:android` / EAS build. Ships with the
   next store build, not as an EAS Update.

## Behaviour

- **Refresh** — redrawn after every new snapshot (update broadcast); `updatePeriodMillis` = 3 h as
  a safety net.
- **Day change** — if `updatedAt` is from an earlier day, the ring is drawn empty and a label with
  progress is replaced by "Today's goal" (applied at the next update after midnight). The streak
  number stays as last written.
- **No data** (never opened, logged out) — empty ring, grey flame, "Open FutureUp to start"; tap
  opens the app.
- **Language** — `snapshot.locale` if az / ru / en; otherwise the phone's language list through
  resource qualifiers (`values` = AZ default like the app, `values-ru`, `values-en`).
- **Tap** — `ACTION_VIEW` with `nextLessonUrl` limited to this app's package; falls back to the
  launch intent when no activity handles the link.
- **Style** — navy gradient (#1B2A4A → #0B1224), red #CC2030 ring (green #34D399 when the goal is
  met), orange-to-red flame, red pill; system corner radius on Android 12+. Picker previews with
  sample data on Android 12+.

## Files

```
src/index.ts                                   JS bridge
android/src/main/AndroidManifest.xml           two <receiver>s (2x2 and 4x2 defaults)
android/src/main/java/.../FutureUpWidgetModule.kt    Expo module: store + update broadcast
android/src/main/java/.../FutureUpWidgetProvider.kt  providers + RemoteViews renderer (ring bitmap)
android/src/main/java/.../FutureUpWidgetStore.kt     snapshot parsing, day-change rule, SharedPreferences
android/src/main/res/                          layouts (small, medium, picker previews), provider info,
                                               flame/ring/background drawables, AZ/RU/EN strings
```

## Limitations

- The widget only shows what the app wrote last (no network): after a missed day the streak may be
  stale until the app is opened. "Background refresh" (PLAN M4-04) needs a background task in the
  app (e.g. `expo-background-task`) that refetches and calls `setWidgetSnapshot`.
- One tap target (the whole widget); the "Continue" pill is visual.
- On Android < 12 the layout is chosen by width at update time (after a resize it changes on the
  next options-changed callback, which launchers send on resize).

/**
 * JS bridge of the FutureUp Android home-screen widget (M4-04).
 *
 * The app writes a small snapshot after it loads fresh data; the native side stores it in
 * SharedPreferences and asks the widget providers to redraw. The iOS widget is rendered by
 * expo-widgets in apps/mobile, so on iOS (and web, Expo Go, Jest) every function here is a no-op.
 * Nothing here ever throws.
 */
import { Platform, requireOptionalNativeModule } from 'expo';

/** What the widget renders. Matches `WidgetSnapshot` in apps/mobile/src/lib/habit.ts. */
export type WidgetSnapshot = {
  /** Current streak in days. */
  streak: number;
  /** Today's goal progress, 0..1. */
  goalRatio: number;
  goalMet: boolean;
  /** Already localized, e.g. "10 dəqiqədən 6". */
  goalLabel: string;
  nextLessonTitle: string | null;
  /** Opened on tap, e.g. futureup://course/<id>/lesson/<id>. `null` opens the app. */
  nextLessonUrl: string | null;
  /** ISO time the data was fresh. The widget resets today's ring when the day changes. */
  updatedAt: string;
  /**
   * Optional app language (`az` | `ru` | `en`). The widget's own labels ("Next lesson", ...) use
   * it so they match `goalLabel`; without it they follow the phone's language.
   */
  locale?: string | null;
};

type NativeWidgetModule = {
  isSupported(): boolean;
  setSnapshot(json: string): void;
  clearSnapshot(): void;
};

const LOCALES = ['az', 'ru', 'en'];

let nativeModule: NativeWidgetModule | null | undefined;
let lastWritten: string | null = null;

function getNativeModule(): NativeWidgetModule | null {
  if (nativeModule === undefined) {
    try {
      nativeModule =
        Platform.OS === 'android' ? requireOptionalNativeModule<NativeWidgetModule>('FutureUpWidget') : null;
    } catch {
      nativeModule = null;
    }
  }
  return nativeModule ?? null;
}

function cleanText(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null;
  const text = value.replace(/\s+/g, ' ').trim();
  return text ? text.slice(0, max) : null;
}

/** Validates and trims the snapshot so the native side only ever sees well-formed JSON. */
function normalize(snapshot: WidgetSnapshot) {
  const streak = Number(snapshot.streak);
  const ratio = Number(snapshot.goalRatio);
  const updated = new Date(snapshot.updatedAt);
  const locale = cleanText(snapshot.locale, 8)?.slice(0, 2).toLowerCase() ?? null;
  return {
    streak: Number.isFinite(streak) && streak > 0 ? Math.floor(streak) : 0,
    goalRatio: Number.isFinite(ratio) ? Math.min(1, Math.max(0, ratio)) : 0,
    goalMet: snapshot.goalMet === true,
    goalLabel: cleanText(snapshot.goalLabel, 60) ?? '',
    nextLessonTitle: cleanText(snapshot.nextLessonTitle, 160),
    nextLessonUrl: cleanText(snapshot.nextLessonUrl, 2048),
    updatedAt: Number.isNaN(updated.getTime()) ? new Date().toISOString() : updated.toISOString(),
    locale: locale && LOCALES.includes(locale) ? locale : null,
  };
}

/**
 * Saves the snapshot for the widget and redraws it. Repeated calls with the same content on the
 * same day are skipped, so it is safe to call on every data refresh.
 */
export function setWidgetSnapshot(snapshot: WidgetSnapshot): void {
  try {
    const native = getNativeModule();
    if (!native || !snapshot) return;
    const data = normalize(snapshot);
    const { updatedAt, ...content } = data;
    const key = `${JSON.stringify(content)}|${new Date(updatedAt).toDateString()}`;
    if (key === lastWritten) return;
    native.setSnapshot(JSON.stringify(data));
    lastWritten = key;
  } catch {
    // The widget is best-effort: never break the screen that refreshes it.
  }
}

/** Removes the stored snapshot (call on logout): the widget falls back to "Open FutureUp to start". */
export function clearWidgetSnapshot(): void {
  lastWritten = null;
  try {
    getNativeModule()?.clearSnapshot();
  } catch {
    // best-effort
  }
}

/**
 * True on Android builds that include the native widget (and a launcher that supports widgets).
 * False on iOS, in Expo Go, on web and in tests.
 */
export function isWidgetSupported(): boolean {
  try {
    return getNativeModule()?.isSupported() === true;
  } catch {
    return false;
  }
}

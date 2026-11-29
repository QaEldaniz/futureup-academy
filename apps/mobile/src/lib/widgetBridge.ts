import { Platform } from 'react-native';
import type { WidgetSnapshot } from './habit';
import { getCurrentLocale } from './i18n';
import { clearWidgetSnapshot, setWidgetSnapshot } from 'expo-futureup-widget';

const NEXT_LABEL = { az: 'Növbəti dərs', ru: 'Следующий урок', en: 'Next lesson' } as const;

/**
 * Pushes the snapshot to the home-screen widget: iOS via expo-widgets (WidgetKit), Android via the
 * local `expo-futureup-widget` module (AppWidgetProvider). In Expo Go / tests both are no-ops.
 */
export function pushWidgetSnapshot(s: WidgetSnapshot): void {
  if (Platform.OS === 'android') {
    setWidgetSnapshot({ ...s, locale: getCurrentLocale() });
    return;
  }
  if (Platform.OS !== 'ios') return;
  try {
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const widget = require('../widgets/StudyWidget').default as typeof import('../widgets/StudyWidget').default;
    widget.updateSnapshot({
      streak: s.streak,
      goalRatio: s.goalRatio,
      goalLabel: s.goalLabel,
      nextTitle: s.nextLessonTitle ?? '—',
      nextLabel: NEXT_LABEL[getCurrentLocale()],
      url: s.nextLessonUrl ?? 'futureup://',
    });
  } catch {
    /* widget extension not available in this build */
  }
}

/** Logout: the widget must not keep the previous student's data. */
export function clearWidget(): void {
  if (Platform.OS === 'android') clearWidgetSnapshot();
}

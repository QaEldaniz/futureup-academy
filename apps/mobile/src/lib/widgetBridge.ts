import { Platform } from 'react-native';
import type { WidgetSnapshot } from './habit';
import { getCurrentLocale } from './i18n';

const NEXT_LABEL = { az: 'Növbəti dərs', ru: 'Следующий урок', en: 'Next lesson' } as const;

/**
 * Pushes the snapshot to the iOS home-screen widget (expo-widgets / WidgetKit). Android widget is
 * not configured yet; in Expo Go / tests the native module is missing and this is a no-op.
 */
export function pushWidgetSnapshot(s: WidgetSnapshot): void {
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

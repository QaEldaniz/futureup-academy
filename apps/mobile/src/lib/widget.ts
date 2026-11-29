/**
 * Home-screen widget data (M4-04). The app writes a small snapshot (streak, goal ring, next lesson
 * deep link) after it loads fresh data; the native widget renders it. The native side is wired in
 * widgetBridge.ts; without it (Expo Go, tests) only the local snapshot is kept.
 */
import type { Enrollment, Habit } from './api/types';
import { goalProgress, type WidgetSnapshot } from './habit';
import { setJSON } from './kv';
import { pushWidgetSnapshot } from './widgetBridge';

const KEY = 'widget.snapshot';

export function buildWidgetSnapshot(args: {
  habit: Habit | null;
  resume: Enrollment | null;
  tField: (item: object | null | undefined, field: string) => string;
  t: (key: string, params?: Record<string, string | number>) => string;
  now?: Date;
}): WidgetSnapshot {
  const { habit, resume, tField, t } = args;
  const g = habit ? goalProgress(habit) : null;
  const next = resume?.nextLesson ?? null;
  return {
    streak: habit?.streak ?? 0,
    goalRatio: g?.ratio ?? 0,
    goalMet: g?.met ?? false,
    goalLabel: g
      ? (g.unit === 'minutes' ? t('mGoalMinutesProgress', { done: g.done, target: g.target }) : t('mGoalLessonsProgress', { done: g.done, target: g.target }))
      : t('continueLearning'),
    nextLessonTitle: next ? tField(next, 'title') : null,
    nextLessonUrl: next && resume ? `futureup://course/${resume.course.id}/lesson/${next.id}` : null,
    updatedAt: (args.now ?? new Date()).toISOString(),
  };
}

export function updateWidget(args: Parameters<typeof buildWidgetSnapshot>[0]) {
  try {
    const snap = buildWidgetSnapshot(args);
    setJSON(KEY, snap);
    pushWidgetSnapshot(snap);
  } catch {
    /* the widget is best-effort */
  }
}

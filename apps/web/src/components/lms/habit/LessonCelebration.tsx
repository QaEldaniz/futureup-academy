'use client';

import { useEffect } from 'react';
import { Flame, Sparkles, Target, X, CheckCircle2 } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { dayCount } from './format';

/** `data.celebration` of POST /api/student/courses/:courseId/lessons/:lessonId/progress (first completion only). */
export interface Celebration {
  xpAwarded: number;
  totalXp: number;
  streak: number;
  goalMet: boolean;
  lessonNumber: string | null;
}

const SHOW_MS = 7000;
// Confetti pieces: angle (deg), distance (px), colour — fixed, so server and client render the same
const PIECES = [
  [0, 70, '#F97316'], [30, 84, '#FBBF24'], [60, 66, '#CC2030'], [95, 80, '#22C55E'], [125, 70, '#38BDF8'],
  [155, 86, '#F97316'], [185, 68, '#FBBF24'], [215, 82, '#CC2030'], [245, 72, '#22C55E'], [275, 86, '#38BDF8'],
  [305, 66, '#F97316'], [335, 80, '#FBBF24'],
] as const;

/**
 * Short, tasteful toast after a lesson is completed for the first time:
 * "+10 XP · Lesson 1.5 · Streak: 12 days". CSS-only animation, none with prefers-reduced-motion.
 */
export function LessonCelebration({ data, onClose }: { data: Celebration; onClose: () => void }) {
  const { t, locale } = useLmsT();

  useEffect(() => {
    const timer = setTimeout(onClose, SHOW_MS);
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    document.addEventListener('keydown', onKey);
    return () => { clearTimeout(timer); document.removeEventListener('keydown', onKey); };
  }, [onClose]);

  return (
    <div className="pointer-events-none fixed inset-x-0 top-20 z-[70] flex justify-center px-4 lg:pl-68" data-testid="lesson-celebration">
      <style>{`
        @keyframes fu-cel-in { from { opacity: 0; transform: translateY(-12px) scale(.96); } to { opacity: 1; transform: none; } }
        @keyframes fu-cel-flame { 0%, 100% { transform: scale(1); } 40% { transform: scale(1.25) rotate(-6deg); } 70% { transform: scale(.95) rotate(4deg); } }
        @keyframes fu-cel-burst { 0% { opacity: 1; transform: translate(-50%, -50%) rotate(var(--a)) translateY(0) scale(1); }
          100% { opacity: 0; transform: translate(-50%, -50%) rotate(var(--a)) translateY(calc(-1 * var(--d))) scale(.4); } }
        @keyframes fu-cel-bar { from { transform: scaleX(1); } to { transform: scaleX(0); } }
        .fu-cel-card { animation: fu-cel-in .35s cubic-bezier(.2,.9,.3,1.2) both; }
        .fu-cel-flame { animation: fu-cel-flame .9s ease-in-out .2s 2; }
        .fu-cel-piece { animation: fu-cel-burst .9s ease-out .1s both; }
        .fu-cel-bar { animation: fu-cel-bar ${SHOW_MS}ms linear both; transform-origin: left; }
        @media (prefers-reduced-motion: reduce) {
          .fu-cel-card, .fu-cel-flame, .fu-cel-bar { animation: none; }
          .fu-cel-piece { display: none; }
        }
      `}</style>
      <div
        role="status"
        aria-live="polite"
        className="fu-cel-card pointer-events-auto relative w-full max-w-sm overflow-hidden rounded-2xl border border-accent-500/30 bg-white dark:bg-gray-900 shadow-2xl shadow-accent-500/10"
      >
        <div className="flex items-start gap-3 p-4">
          <div className="relative shrink-0">
            {PIECES.map(([a, d, c], i) => (
              <span
                key={i}
                aria-hidden="true"
                className="fu-cel-piece absolute left-1/2 top-1/2 h-1.5 w-1.5 rounded-sm"
                style={{ background: c, ['--a' as string]: `${a}deg`, ['--d' as string]: `${d / 2}px` } as React.CSSProperties}
              />
            ))}
            <div className="w-12 h-12 rounded-2xl bg-gradient-to-br from-accent-400 to-secondary-500 flex items-center justify-center shadow-lg shadow-accent-500/30">
              <Flame className="fu-cel-flame w-6 h-6 text-white" aria-hidden="true" />
            </div>
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-bold text-gray-900 dark:text-white">{t('celTitle')}</p>
            <p className="mt-1 flex flex-wrap items-center gap-x-1.5 gap-y-0.5 text-sm text-gray-700 dark:text-gray-200">
              <span className="inline-flex items-center gap-1 font-semibold text-accent-600 dark:text-accent-400">
                <Sparkles className="w-3.5 h-3.5" aria-hidden="true" />+{data.xpAwarded} XP
              </span>
              {data.lessonNumber && (
                <>
                  <span aria-hidden="true" className="text-gray-500 dark:text-gray-400">·</span>
                  <span className="inline-flex items-center gap-1"><CheckCircle2 className="w-3.5 h-3.5 text-green-700 dark:text-green-500" aria-hidden="true" />{t('celLesson', { n: data.lessonNumber })}</span>
                </>
              )}
              {data.streak > 0 && (
                <>
                  <span aria-hidden="true" className="text-gray-500 dark:text-gray-400">·</span>
                  <span>{t('celStreak', { days: dayCount(t, locale, data.streak) })}</span>
                </>
              )}
            </p>
            {data.goalMet && (
              <p className="mt-1 inline-flex items-center gap-1 text-xs font-semibold text-green-700 dark:text-green-400">
                <Target className="w-3.5 h-3.5" aria-hidden="true" />{t('celGoalMet')}
              </p>
            )}
            <p className="mt-1 text-xs text-gray-500 dark:text-gray-400">{t('celTotal', { n: data.totalXp })}</p>
          </div>
          <button type="button" onClick={onClose} aria-label={t('close')} className="shrink-0 rounded-lg p-1 text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-800 hover:text-gray-600 dark:hover:text-gray-200">
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="fu-cel-bar h-0.5 bg-gradient-to-r from-accent-400 to-secondary-500" aria-hidden="true" />
      </div>
    </div>
  );
}

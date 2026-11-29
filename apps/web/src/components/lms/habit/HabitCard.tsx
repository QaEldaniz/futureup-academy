'use client';

import { useEffect, useRef, useState } from 'react';
import { Flame, Snowflake, TreePalm, Settings2, Check, X } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { useHabit, goalProgress, onVacation, MAX_FREEZES, type HabitView } from './useHabit';
import { GoalRing } from './GoalRing';
import { HabitSettings } from './HabitSettings';
import { dayCount, shortDate, weekdayShort } from './format';

/**
 * Dashboard card: streak, today's goal ring, last 7 days, settings dialog.
 * Renders nothing when the habit endpoint is unavailable (e.g. 404 on an older API).
 */
export function HabitCard() {
  const state = useHabit();
  const { habit, status } = state;
  const { t, locale } = useLmsT();
  const readOnly = useViewAsReadOnly();
  const [open, setOpen] = useState(false);

  if (status === 'unavailable') return null;
  if (status === 'loading' || !habit) {
    return <div className="h-[184px] sm:h-[132px] rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 animate-pulse" aria-hidden="true" />;
  }

  const g = goalProgress(habit);
  const vacation = onVacation(habit);
  const left = g.target - g.done;

  return (
    <section aria-labelledby="habit-card-title" data-testid="habit-card" className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-4 sm:p-5">
      <div className="flex items-center justify-between gap-3 mb-4">
        <h2 id="habit-card-title" className="text-base font-bold text-gray-900 dark:text-white">{t('habTitle')}</h2>
        <button
          type="button"
          onClick={() => setOpen(true)}
          aria-haspopup="dialog"
          data-testid="habit-settings-open"
          className="inline-flex items-center gap-1.5 rounded-xl px-2.5 py-1.5 text-sm font-medium text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors"
        >
          <Settings2 className="w-4 h-4" />
          <span className="hidden sm:inline">{t('habSettings')}</span>
          <span className="sr-only sm:hidden">{t('habSettings')}</span>
        </button>
      </div>

      <div className="grid grid-cols-2 gap-4 sm:flex sm:items-center sm:gap-8">
        {/* Streak */}
        <div className="flex items-center gap-3 min-w-0" data-testid="habit-streak">
          <div className={`w-12 h-12 shrink-0 rounded-2xl flex items-center justify-center ${habit.streak > 0 ? 'bg-gradient-to-br from-accent-400 to-secondary-500 shadow-lg shadow-accent-500/20' : 'bg-gray-100 dark:bg-gray-800'}`}>
            <Flame className={`w-6 h-6 ${habit.streak > 0 ? 'text-white' : 'text-gray-400'}`} aria-hidden="true" />
          </div>
          <div className="min-w-0">
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('habStreak')}</p>
            <p className="text-xl font-bold text-gray-900 dark:text-white whitespace-nowrap">{dayCount(t, locale, habit.streak)}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{t('habBest', { n: habit.bestStreak })}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 inline-flex items-center gap-1" title={t('habFreezesHint')} data-testid="habit-freezes">
              <Snowflake className="w-3.5 h-3.5 shrink-0 text-sky-400" aria-hidden="true" />
              <span className="whitespace-nowrap">{t('habFreezes', { n: habit.freezes, max: MAX_FREEZES })}</span>
              <span className="sr-only">. {t('habFreezesHint')}</span>
            </p>
          </div>
        </div>

        {/* Today's goal */}
        <div className="flex items-center gap-3 min-w-0" data-testid="habit-goal">
          <GoalRing ratio={g.ratio} met={g.met} size={60} stroke={7}>
            {g.met ? (
              <Check className="w-6 h-6 text-green-500" aria-hidden="true" />
            ) : (
              <>
                <span className="text-sm font-bold text-gray-900 dark:text-white">{g.done}/{g.target}</span>
                <span className="text-[10px] text-gray-500 dark:text-gray-400">{habit.dailyGoal.type === 'lessons' ? t('habUnitLesson') : t('habUnitMin')}</span>
              </>
            )}
          </GoalRing>
          <div className="min-w-0">
            <p className="text-xs text-gray-500 dark:text-gray-400">{t('habGoalToday')}</p>
            <p className={`text-sm font-semibold ${g.met ? 'text-green-600 dark:text-green-400' : 'text-gray-900 dark:text-white'}`}>
              {g.met ? t('habGoalMet') : habit.dailyGoal.type === 'lessons' ? t('habGoalLeftLesson') : t('habGoalLeftMin', { n: left })}
            </p>
          </div>
        </div>

        {/* Last 7 days */}
        <Last7 habit={habit} />
      </div>

      {vacation && habit.vacationUntil && (
        <p className="mt-4 flex items-start gap-2 rounded-xl bg-sky-50 dark:bg-sky-500/10 px-3 py-2 text-sm text-sky-700 dark:text-sky-300" data-testid="habit-vacation">
          <TreePalm className="w-4 h-4 mt-0.5 shrink-0" aria-hidden="true" />
          <span><span className="font-semibold">{t('habVacationUntil', { date: shortDate(locale, habit.vacationUntil) })}</span> — {t('habVacationSafe')}</span>
        </p>
      )}

      {open && (
        <Dialog title={t('habSettings')} onClose={() => setOpen(false)}>
          <HabitSettings state={state} readOnly={readOnly} />
        </Dialog>
      )}
    </section>
  );
}

function Last7({ habit }: { habit: HabitView }) {
  const { t, locale } = useLmsT();
  return (
    <div className="col-span-2 sm:ml-auto" data-testid="habit-last7">
      <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('habLast7')}</p>
      <ol className="flex justify-between gap-1.5 sm:justify-start sm:gap-2">
        {habit.last7.map((d) => {
          const isToday = d.date === habit.today.date;
          const state = d.goalMet ? t('habDayMet') : d.frozen ? t('habDayFrozen') : t('habDayMissed');
          return (
            <li key={d.date} className="flex flex-col items-center gap-1" title={`${shortDate(locale, d.date)}: ${state}`}>
              <span
                className={`w-8 h-8 rounded-full flex items-center justify-center ${
                  d.goalMet
                    ? 'bg-accent-500 text-white'
                    : d.frozen
                    ? 'bg-sky-500/20 text-sky-400'
                    : 'bg-gray-100 dark:bg-gray-800 text-gray-400'
                } ${isToday ? 'ring-2 ring-offset-2 ring-offset-white dark:ring-offset-gray-900 ring-accent-400' : ''}`}
              >
                {d.goalMet ? <Flame className="w-4 h-4" aria-hidden="true" /> : d.frozen ? <Snowflake className="w-4 h-4" aria-hidden="true" /> : null}
                <span className="sr-only">{`${shortDate(locale, d.date)}: ${state}`}</span>
              </span>
              <span className={`text-[10px] ${isToday ? 'font-bold text-gray-900 dark:text-white' : 'text-gray-500 dark:text-gray-400'}`}>
                {weekdayShort(locale, d.date)}
              </span>
            </li>
          );
        })}
      </ol>
    </div>
  );
}

/** Small modal: centered on desktop, bottom sheet on phones. Escape / backdrop close it. */
export function Dialog({ title, onClose, children }: { title: string; onClose: () => void; children: React.ReactNode }) {
  const { t } = useLmsT();
  const ref = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const prevFocus = document.activeElement as HTMLElement | null;
    ref.current?.focus();
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') close.current(); };
    document.addEventListener('keydown', onKey);
    const overflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = overflow;
      prevFocus?.focus?.();
    };
  }, []);
  return (
    <div className="fixed inset-0 z-[80] flex items-end sm:items-center justify-center bg-black/60 sm:p-4" onMouseDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        ref={ref}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        tabIndex={-1}
        className="w-full sm:max-w-lg max-h-[90vh] overflow-y-auto rounded-t-2xl sm:rounded-2xl border border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 p-5 shadow-2xl focus:outline-none"
      >
        <div className="flex items-center justify-between gap-3 mb-5">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{title}</h2>
          <button type="button" onClick={onClose} aria-label={t('close')} className="rounded-lg p-1.5 text-gray-500 hover:bg-gray-100 dark:hover:bg-gray-800">
            <X className="w-5 h-5" />
          </button>
        </div>
        {children}
      </div>
    </div>
  );
}

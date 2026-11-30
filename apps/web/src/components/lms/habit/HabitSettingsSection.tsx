'use client';

import { Target } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { useHabit } from './useHabit';
import { HabitSettings } from './HabitSettings';

/** Profile section with the daily goal / reminder settings (hidden when the habit API is unavailable). */
export function HabitSettingsSection() {
  const state = useHabit();
  const { t } = useLmsT();
  const readOnly = useViewAsReadOnly();
  if (state.status !== 'ready') return null;
  return (
    <section aria-labelledby="habit-settings-title" className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6">
      <h2 id="habit-settings-title" className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white mb-5">
        <Target className="w-5 h-5 text-accent-700 dark:text-accent-500" aria-hidden="true" />
        {t('habSettingsSection')}
      </h2>
      <HabitSettings state={state} readOnly={readOnly} />
    </section>
  );
}

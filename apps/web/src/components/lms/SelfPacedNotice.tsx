'use client';

import { Compass } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';

/** Empty state of Schedule / Attendance for self-paced students (no live lessons, no teacher). */
export function SelfPacedNotice({ titleKey }: { titleKey: string }) {
  const { t } = useLmsT();
  return (
    <div className="space-y-6">
      <h1 className="text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white">{t(titleKey)}</h1>
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-100 dark:border-gray-800 p-10 text-center">
        <Compass className="w-10 h-10 mx-auto text-primary-500 mb-3" />
        <h3 className="font-semibold text-gray-900 dark:text-white mb-1">{t('selfPacedNoLiveTitle')}</h3>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto">{t('selfPacedNoLiveText')}</p>
      </div>
    </div>
  );
}

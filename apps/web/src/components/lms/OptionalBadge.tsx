'use client';

import { useLmsT } from '@/hooks/useLmsT';

/** «Доп. / Əlavə / Optional» badge of an optional (extra, not required) assignment. */
export function OptionalBadge({ className = '' }: { className?: string }) {
  const { t } = useLmsT();
  return (
    <span
      data-testid="asg-optional"
      title={t('asgOptionalBadgeHint')}
      className={`inline-flex items-center px-2 py-0.5 rounded-full text-[11px] font-semibold whitespace-nowrap border border-violet-300 dark:border-violet-700 bg-violet-50 dark:bg-violet-900/30 text-violet-800 dark:text-violet-200 ${className}`}
    >
      {t('asgOptionalBadge')}
    </span>
  );
}

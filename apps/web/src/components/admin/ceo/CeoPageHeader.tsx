'use client';

import { Eye } from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { isFullAdmin } from './shared';

/** Title + hint of a CEO dashboard page, with a "read-only" badge for the CEO role. */
export function CeoPageHeader({ title, hint, children }: { title: string; hint?: string; children?: React.ReactNode }) {
  const { adminLocale, user } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  return (
    <div className="flex flex-col sm:flex-row sm:items-end gap-3">
      <div className="flex-1 min-w-0">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2 flex-wrap">
          {title}
          {!isFullAdmin(user) && (
            <span className="inline-flex items-center gap-1 text-[11px] font-medium px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">
              <Eye className="w-3 h-3" /> {t.readOnly}
            </span>
          )}
        </h1>
        {hint && <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{hint}</p>}
      </div>
      {children}
    </div>
  );
}

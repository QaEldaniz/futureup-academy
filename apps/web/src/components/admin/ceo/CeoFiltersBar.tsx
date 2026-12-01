'use client';

import { useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { Search } from 'lucide-react';
import type { CeoFilters } from './shared';

export interface FilterState { courseId: string; groupId: string; status: string; search: string; debt: boolean }

export const filterQuery = (f: FilterState) => {
  const p = new URLSearchParams();
  if (f.courseId) p.set('courseId', f.courseId);
  if (f.groupId) p.set('groupId', f.groupId);
  if (f.status) p.set('status', f.status);
  if (f.search.trim()) p.set('search', f.search.trim());
  if (f.debt) p.set('debt', '1');
  return p.toString();
};

const sel = 'text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white w-full sm:w-auto';

/** Course / group / status / search (+ "debtors only") filters of the CEO lists. */
export function CeoFiltersBar({ value, onChange, withDebt }: { value: FilterState; onChange: (f: FilterState) => void; withDebt?: boolean }) {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [filters, setFilters] = useState<CeoFilters | null>(null);
  const [search, setSearch] = useState(value.search);

  useEffect(() => {
    api.get<{ success: boolean; data: CeoFilters }>('/admin/ceo/filters', { token: token || undefined })
      .then((r) => setFilters(r.data)).catch(() => setFilters({ courses: [] }));
  }, [token]);

  // Debounced search
  useEffect(() => {
    if (search === value.search) return;
    const id = setTimeout(() => onChange({ ...value, search }), 350);
    return () => clearTimeout(id);
  }, [search, value, onChange]);

  const groups = filters?.courses.find((c) => c.id === value.courseId)?.groups || [];

  return (
    <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
      <select className={sel} value={value.courseId} onChange={(e) => onChange({ ...value, courseId: e.target.value, groupId: '' })} aria-label={t.course}>
        <option value="">{t.allCourses}</option>
        {filters?.courses.map((c) => <option key={c.id} value={c.id}>{getLocalized(c, 'title', adminLocale)}</option>)}
      </select>
      {groups.length > 0 && (
        <select className={sel} value={value.groupId} onChange={(e) => onChange({ ...value, groupId: e.target.value })} aria-label={t.group}>
          <option value="">{t.allGroups}</option>
          <option value="none">{t.noGroup}</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
        </select>
      )}
      <select className={sel} value={value.status} onChange={(e) => onChange({ ...value, status: e.target.value })} aria-label={t.statusFilter}>
        <option value="">{t.statusActive}</option>
        <option value="COMPLETED">{t.statusCompleted}</option>
        <option value="DROPPED">{t.statusDropped}</option>
        <option value="all">{t.statusAll}</option>
      </select>
      <div className="relative flex-1 min-w-[180px]">
        <Search className="w-4 h-4 text-gray-500 dark:text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
        <input
          type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t.searchPlaceholder}
          className="w-full text-sm pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
        />
      </div>
      {withDebt && (
        <label className="inline-flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1 select-none">
          <input type="checkbox" checked={value.debt} onChange={(e) => onChange({ ...value, debt: e.target.checked })} className="rounded" />
          {t.onlyDebtors}
        </label>
      )}
    </div>
  );
}

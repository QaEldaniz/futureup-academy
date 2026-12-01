'use client';

import { useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';
import { CeoPageHeader } from '@/components/admin/ceo/CeoPageHeader';
import { CeoFiltersBar, filterQuery, type FilterState } from '@/components/admin/ceo/CeoFiltersBar';
import { scoreClass, type CeoStudent, type LocalizedTitle } from '@/components/admin/ceo/shared';

interface GradeRow {
  student: CeoStudent;
  course: LocalizedTitle;
  group: { id: string; name: string } | null;
  quizAvg: number | null;
  quizzesDone: number;
  quizzesTotal: number;
  assignmentAvg: number | null;
  assignmentsSubmitted: number;
  assignmentsGraded: number;
  assignmentsTotal: number;
  journalAvg: number | null;
  journalCount: number;
  overall: number | null;
}

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

function Score({ v, sub, big }: { v: number | null; sub?: string; big?: boolean }) {
  return (
    <div>
      <span className={cn('font-semibold', big ? 'text-lg' : 'text-sm', scoreClass(v))}>{pct(v)}</span>
      {sub && <span className="block text-[11px] text-gray-500 dark:text-gray-400">{sub}</span>}
    </div>
  );
}

export default function CeoGradesPage() {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [filter, setFilter] = useState<FilterState>({ courseId: '', groupId: '', status: '', search: '', debt: false });
  const [sort, setSort] = useState<'name' | 'low' | 'high'>('name');
  const [rows, setRows] = useState<GradeRow[] | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setRows(null);
    api.get<{ success: boolean; data: GradeRow[] }>(`/admin/ceo/grades?${filterQuery(filter)}`, { token: token || undefined })
      .then((r) => { setRows(r.data); setError(''); })
      .catch((e) => { setError((e as Error).message || t.error); setRows([]); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, token]);

  const sorted = useMemo(() => {
    if (!rows) return null;
    const list = [...rows];
    if (sort === 'name') return list;
    const val = (r: GradeRow) => r.overall ?? (sort === 'low' ? Infinity : -Infinity);
    return list.sort((a, b) => (sort === 'low' ? val(a) - val(b) : val(b) - val(a)));
  }, [rows, sort]);

  const quizSub = (r: GradeRow) => `${r.quizzesDone}/${r.quizzesTotal} ${t.done}`;
  const asgSub = (r: GradeRow) => `${r.assignmentsSubmitted}/${r.assignmentsTotal} ${t.done}`;
  const journalSub = (r: GradeRow) => (r.journalCount ? String(r.journalCount) : '');

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <CeoPageHeader title={t.gradesTitle} hint={t.gradesHint}>
        <select
          value={sort} onChange={(e) => setSort(e.target.value as typeof sort)} aria-label={t.sortBy}
          className="text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white"
        >
          <option value="name">{t.sortName}</option>
          <option value="low">{t.sortLow}</option>
          <option value="high">{t.sortHigh}</option>
        </select>
      </CeoPageHeader>
      <CeoFiltersBar value={filter} onChange={setFilter} />
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {sorted === null ? (
        <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : sorted.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t.noStudents}</p>
      ) : (
        <>
          {/* Desktop: table */}
          <div className="hidden md:block bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl overflow-hidden">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-900/60 text-xs text-gray-500 dark:text-gray-400 text-left">
                <tr>
                  <th className="px-4 py-3 font-medium">{t.student}</th>
                  <th className="px-4 py-3 font-medium">{t.course}</th>
                  <th className="px-4 py-3 font-medium">{t.quizzes}</th>
                  <th className="px-4 py-3 font-medium">{t.assignments}</th>
                  <th className="px-4 py-3 font-medium">{t.journal}</th>
                  <th className="px-4 py-3 font-medium">{t.overall}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {sorted.map((r) => (
                  <tr key={`${r.student.id}-${r.course.id}`}>
                    <td className="px-4 py-3 text-gray-900 dark:text-white">{r.student.name}</td>
                    <td className="px-4 py-3">
                      <span className="text-gray-700 dark:text-gray-300">{getLocalized(r.course, 'title', adminLocale)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">{r.group?.name || t.noGroup}</span>
                    </td>
                    <td className="px-4 py-3"><Score v={r.quizAvg} sub={quizSub(r)} /></td>
                    <td className="px-4 py-3"><Score v={r.assignmentAvg} sub={asgSub(r)} /></td>
                    <td className="px-4 py-3"><Score v={r.journalAvg} sub={journalSub(r)} /></td>
                    <td className="px-4 py-3"><Score v={r.overall} big /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: cards */}
          <div className="md:hidden space-y-3">
            {sorted.map((r) => (
              <div key={`${r.student.id}-${r.course.id}`} className="bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-4">
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 dark:text-white">{r.student.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{getLocalized(r.course, 'title', adminLocale)} · {r.group?.name || t.noGroup}</p>
                  </div>
                  <Score v={r.overall} big />
                </div>
                <div className="grid grid-cols-3 gap-2 mt-3 text-xs text-gray-500 dark:text-gray-400">
                  <div>{t.quizzes}<Score v={r.quizAvg} sub={quizSub(r)} /></div>
                  <div>{t.assignments}<Score v={r.assignmentAvg} sub={asgSub(r)} /></div>
                  <div>{t.journal}<Score v={r.journalAvg} sub={journalSub(r)} /></div>
                </div>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

'use client';

import { Suspense, useCallback, useEffect, useState } from 'react';
import { useSearchParams } from 'next/navigation';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { cn } from '@/lib/utils';
import { Loader2 } from 'lucide-react';
import { CeoPageHeader } from '@/components/admin/ceo/CeoPageHeader';
import { CeoFiltersBar, filterQuery, type FilterState } from '@/components/admin/ceo/CeoFiltersBar';
import { EnrollmentPayments } from '@/components/admin/ceo/EnrollmentPayments';
import { azn, isFullAdmin, type StudentPaymentsRow } from '@/components/admin/ceo/shared';

function StudentsPayments() {
  const params = useSearchParams();
  const { token, adminLocale, user } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const canWrite = isFullAdmin(user);
  const [filter, setFilter] = useState<FilterState>({
    courseId: params.get('courseId') || '', groupId: '', status: '', search: '', debt: params.get('debt') === '1',
  });
  const [rows, setRows] = useState<StudentPaymentsRow[] | null>(null);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ success: boolean; data: { students: StudentPaymentsRow[] } }>(
        `/admin/ceo/students?${filterQuery(filter)}`, { token: token || undefined });
      setRows(res.data.students);
      setError('');
    } catch (e) {
      setError((e as Error).message || t.error);
      setRows([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [filter, token]);

  useEffect(() => { load(); }, [load]);

  const totalDebt = rows?.reduce((s, r) => s + r.debtAmount, 0) || 0;

  return (
    <div className="max-w-6xl mx-auto space-y-5">
      <CeoPageHeader title={t.studentsTitle} hint={t.studentsHint}>
        {rows && rows.length > 0 && (
          <div className="text-sm text-gray-500 dark:text-gray-400 sm:text-right">
            {rows.length} · {t.debt}: <b className={totalDebt > 0 ? 'text-red-600 dark:text-red-500' : 'text-emerald-700 dark:text-emerald-500'}>{azn(Math.round(totalDebt * 100) / 100)}</b>
          </div>
        )}
      </CeoPageHeader>
      <CeoFiltersBar value={filter} onChange={setFilter} withDebt />
      {error && <p className="text-sm text-red-600 dark:text-red-500">{error}</p>}
      {rows === null ? (
        <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t.noStudents}</p>
      ) : (
        <div className="space-y-3">
          {rows.map((r) => (
            <div
              key={r.student.id}
              className={cn(
                'bg-white dark:bg-[#141927]/60 border rounded-2xl px-4 sm:px-5 py-3',
                r.debtMonths > 0 ? 'border-red-500/40' : 'border-gray-200 dark:border-gray-800/50',
              )}
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <div className="min-w-0">
                  <p className="font-semibold text-gray-900 dark:text-white">{r.student.name}</p>
                  <p className="text-xs text-gray-500 dark:text-gray-400 break-all">{[r.student.phone, r.student.email].filter(Boolean).join(' · ')}</p>
                </div>
                {r.debtMonths > 0 && (
                  <span className="text-sm font-bold text-red-600 dark:text-red-500">{t.debt}: {azn(r.debtAmount)}</span>
                )}
              </div>
              <div className="divide-y divide-gray-100 dark:divide-gray-800">
                {r.enrollments.map((e) => (
                  <EnrollmentPayments key={e.courseId} studentId={r.student.id} enrollment={e} canWrite={canWrite} onChanged={load} />
                ))}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

export default function CeoStudentsPage() {
  return (
    <Suspense fallback={<Loader2 className="w-6 h-6 animate-spin text-primary-500" />}>
      <StudentsPayments />
    </Suspense>
  );
}

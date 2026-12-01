'use client';

import { useCallback, useEffect, useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { Banknote, Loader2 } from 'lucide-react';
import { EnrollmentPayments } from './EnrollmentPayments';
import { isFullAdmin, type StudentPaymentsRow } from './shared';

/** Admin student page: monthly fee and paid / unpaid months of every enrollment (ADMIN / SUPER_ADMIN). */
export function StudentPayments({ studentId }: { studentId: string }) {
  const { token, adminLocale, user } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const tg = getAdminT('groups', adminLocale);
  const canWrite = isFullAdmin(user);
  const [row, setRow] = useState<StudentPaymentsRow | null | undefined>(undefined);
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ success: boolean; data: { students: StudentPaymentsRow[] } }>(
        `/admin/ceo/students?studentId=${encodeURIComponent(studentId)}&status=all`, { token: token || undefined });
      setRow(res.data.students[0] || null);
    } catch (e) {
      setError((e as Error).message || t.error);
      setRow(null);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, token]);

  useEffect(() => { if (canWrite) load(); }, [load, canWrite]);
  if (!canWrite) return null;

  return (
    <div className="bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6 space-y-2">
      <div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Banknote className="w-5 h-5 text-primary-500" /> {t.paymentsTitle}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.paymentsHint}</p>
      </div>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {row === undefined ? (
        <Loader2 className="w-5 h-5 animate-spin text-primary-500" />
      ) : !row || row.enrollments.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{tg.noCourses}</p>
      ) : (
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {row.enrollments.map((e) => (
            <EnrollmentPayments key={e.courseId} studentId={studentId} enrollment={e} canWrite={canWrite} onChanged={load} />
          ))}
        </div>
      )}
    </div>
  );
}

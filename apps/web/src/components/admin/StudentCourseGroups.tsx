'use client';

import { useEffect, useState, useCallback } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getLocalized } from '@/lib/admin-locale';
import { getAdminT } from '@/lib/admin-translations';
import { Loader2, Users, Check } from 'lucide-react';

interface Row {
  course: { id: string; titleAz: string; titleRu: string; titleEn: string };
  status: string;
  /** null = not in a group of the course (sees no lessons) */
  groupId: string | null;
  groups: Array<{ id: string; name: string; isDefault: boolean; studentCount: number }>;
}

/** Admin student page: the student's courses with a group picker in each course (StudentCourse.groupId). */
export function StudentCourseGroups({ studentId }: { studentId: string }) {
  const { token, adminLocale, user } = useAuthStore();
  const t = getAdminT('groups', adminLocale);
  const canWrite = user?.type === 'admin' && (user?.role === 'ADMIN' || user?.role === 'SUPER_ADMIN');
  const [rows, setRows] = useState<Row[] | null>(null);
  const [busy, setBusy] = useState<string>('');
  const [saved, setSaved] = useState<string>('');
  const [error, setError] = useState('');

  const load = useCallback(async () => {
    try {
      const res = await api.get<{ success: boolean; data: Row[] }>(`/admin/groups/students/${studentId}`, { token: token || undefined });
      if (res.success) setRows(res.data);
    } catch (e) {
      setError((e as Error).message || t.error);
      setRows([]);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [studentId, token]);

  useEffect(() => { load(); }, [load]);

  const change = async (courseId: string, groupId: string) => {
    setBusy(courseId);
    setError('');
    setSaved('');
    try {
      await api.put(`/admin/groups/courses/${courseId}/students/${studentId}`, { groupId: groupId || null }, { token: token || undefined });
      await load();
      setSaved(courseId);
    } catch (e) {
      setError((e as Error).message || t.error);
    } finally {
      setBusy('');
    }
  };

  return (
    <div className="bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-6 space-y-4">
      <div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Users className="w-5 h-5 text-primary-500" /> {t.courseGroups}</h2>
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.courseGroupsHint}</p>
      </div>
      {error && <p className="text-sm text-red-600 dark:text-red-500">{error}</p>}
      {rows === null ? (
        <Loader2 className="w-5 h-5 animate-spin text-primary-500" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t.noCourses}</p>
      ) : (
        <div className="divide-y divide-gray-100 dark:divide-gray-800">
          {rows.map((r) => (
            <div key={r.course.id} className="flex flex-col sm:flex-row sm:items-center gap-2 py-3">
              <div className="flex-1 min-w-0">
                <Link href={`/admin/courses/${r.course.id}/groups`} className="text-sm font-medium text-gray-900 dark:text-white hover:text-primary-500 truncate block">
                  {getLocalized(r.course, 'title', adminLocale)}
                </Link>
                {r.status !== 'ACTIVE' && <span className="text-xs text-gray-500 dark:text-gray-400">{r.status}</span>}
              </div>
              <div className="flex items-center gap-2">
                {!r.groupId && (
                  <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">{t.noGroup}</span>
                )}
                <select
                  value={r.groupId ?? ''}
                  disabled={!canWrite || busy === r.course.id}
                  onChange={(e) => change(r.course.id, e.target.value)}
                  className="text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white min-w-[220px]"
                >
                  <option value="">— {t.noGroup} —</option>
                  {r.groups.filter((g) => !g.isDefault).map((g) => (
                    <option key={g.id} value={g.id}>{g.name} ({g.studentCount})</option>
                  ))}
                </select>
                {busy === r.course.id && <Loader2 className="w-4 h-4 animate-spin text-primary-500" />}
                {saved === r.course.id && <Check className="w-4 h-4 text-emerald-700 dark:text-emerald-500" aria-label={t.saved} />}
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

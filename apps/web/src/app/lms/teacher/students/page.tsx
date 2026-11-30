'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { Users, Search, Clock } from 'lucide-react';
import { ActivityCell, LastSeenCell } from '@/components/lms/insights/StudentActivityCard';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export default function TeacherStudentsPage() {
  const router = useRouter();
  const { token } = useAuthStore();
  const { t, tField } = useLmsT();
  const [students, setStudents] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);
  const [search, setSearch] = useState('');

  useEffect(() => {
    if (!token) return;
    authFetch(`${API_URL}/api/teacher/students?limit=50`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { if (d.success) setStudents(d.data || []); })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [token]);

  const filtered = search
    ? students.filter((s) =>
        s.name?.toLowerCase().includes(search.toLowerCase()) ||
        s.email?.toLowerCase().includes(search.toLowerCase())
      )
    : students;

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('allStudents')}</h1>

      <div className="relative">
        <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-5 h-5 text-gray-500 dark:text-gray-400" />
        <input
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder={t('searchStudents')}
          className="w-full pl-10 pr-4 py-3 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm outline-none focus:ring-2 focus:ring-primary-500"
        />
      </div>

      {loading ? (
        <div className="space-y-2">{[1, 2, 3].map((i) => <div key={i} className="h-16 bg-gray-200 dark:bg-gray-700 rounded-xl animate-pulse" />)}</div>
      ) : filtered.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-12 text-center">
          <Users className="w-12 h-12 text-gray-700 dark:text-gray-300 mx-auto mb-4" />
          <h3 className="font-semibold text-gray-900 dark:text-white">{t('noStudentsFound')}</h3>
        </div>
      ) : (
        <div className="space-y-2">
          {filtered.map((s: any) => (
            <div key={s.id} className="flex items-center gap-3 sm:gap-4 bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4">
              <div className="w-10 h-10 shrink-0 rounded-full bg-gradient-to-br from-primary-400 to-primary-600 flex items-center justify-center text-white font-bold text-sm">
                {(tField(s, 'name') || 'S').charAt(0).toUpperCase()}
              </div>
              <div className="flex-1 min-w-0">
                <p className="font-semibold text-gray-900 dark:text-white text-sm truncate">{tField(s, 'name')}</p>
                <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{s.email}</p>
              </div>
              <div className="hidden sm:block text-right text-xs text-gray-500 dark:text-gray-400" title={t('tsCol7')}>
                <p className="flex items-center gap-1 justify-end"><Clock className="w-3 h-3" /> <ActivityCell activity={s.activity} /></p>
                <p className="text-[11px] text-gray-500 dark:text-gray-400">{t('tsLastVisit')}: <LastSeenCell activity={s.activity} /></p>
              </div>
              <span className="shrink-0 whitespace-nowrap text-xs text-gray-500 dark:text-gray-400">{s.courses?.length || 0} {t('courses')}</span>
              {s.courses?.[0]?.course?.id && (
                <button
                  onClick={() => router.push(`/lms/teacher/courses/${s.courses[0].course.id}/students/${s.id}`)}
                  className="shrink-0 -my-2 py-3 px-1 text-xs text-primary-600 dark:text-primary-300 hover:underline"
                >
                  {t('view')}
                </button>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

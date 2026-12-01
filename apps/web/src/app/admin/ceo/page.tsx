'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { Activity, Banknote, CalendarDays, ClipboardList, GraduationCap, Loader2, AlertTriangle, ChevronRight } from 'lucide-react';
import { CeoPageHeader } from '@/components/admin/ceo/CeoPageHeader';
import { azn, monthLabel, type CeoStudent, type LocalizedTitle } from '@/components/admin/ceo/shared';

interface Overview {
  month: string;
  activeStudents: number;
  activeEnrollments: number;
  expectedThisMonth: number;
  paidThisMonth: number;
  dueCountThisMonth: number;
  paidCountThisMonth: number;
  debtTotal: number;
  debtorsCount: number;
  debtors: Array<{ student: CeoStudent; debtAmount: number; debtMonths: number }>;
  courses: Array<{ course: LocalizedTitle; students: number }>;
  lessonsToday: number;
  lessonsWeek: number;
}

const card = 'bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-5';

export default function CeoOverviewPage() {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [data, setData] = useState<Overview | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    api.get<{ success: boolean; data: Overview }>('/admin/ceo/overview', { token: token || undefined })
      .then((r) => setData(r.data))
      .catch((e) => setError((e as Error).message || t.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token]);

  return (
    <div className="max-w-6xl mx-auto space-y-6">
      <CeoPageHeader title={t.overviewTitle} hint={t.overviewHint} />
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {!data ? (
        !error && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : (
        <>
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <Link href="/admin/ceo/students" className={`${card} hover:border-primary-500/40 transition-colors`}>
              <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400"><GraduationCap className="w-4 h-4 text-primary-500" /> {t.activeStudents}</div>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-2">{data.activeStudents}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{data.activeEnrollments} {t.enrollments}</p>
            </Link>
            <Link href="/admin/ceo/students" className={`${card} hover:border-primary-500/40 transition-colors`}>
              <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400"><Banknote className="w-4 h-4 text-emerald-700 dark:text-emerald-500" /> {t.paidThisMonth} · {monthLabel(data.month, adminLocale)}</div>
              <p className="text-3xl font-bold text-emerald-700 dark:text-emerald-500 mt-2">{azn(data.paidThisMonth)}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                {t.ofExpected} {azn(data.expectedThisMonth)} · {data.paidCountThisMonth}/{data.dueCountThisMonth} {t.paidCount}
              </p>
              {data.expectedThisMonth > 0 && (
                <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 mt-3 overflow-hidden">
                  <div className="h-full bg-emerald-500" style={{ width: `${Math.min(100, (data.paidThisMonth / data.expectedThisMonth) * 100)}%` }} />
                </div>
              )}
            </Link>
            <Link href="/admin/ceo/students?debt=1" className={`${card} hover:border-red-500/40 transition-colors`}>
              <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400"><AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400" /> {t.debtTotal}</div>
              <p className={`text-3xl font-bold mt-2 ${data.debtTotal > 0 ? 'text-red-700 dark:text-red-400' : 'text-gray-900 dark:text-white'}`}>{azn(data.debtTotal)}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t.debtors}: {data.debtorsCount}</p>
            </Link>
            <Link href="/admin/ceo/schedule" className={`${card} hover:border-primary-500/40 transition-colors`}>
              <div className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400"><CalendarDays className="w-4 h-4 text-primary-500" /> {t.lessonsToday}</div>
              <p className="text-3xl font-bold text-gray-900 dark:text-white mt-2">{data.lessonsToday}</p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{data.lessonsWeek} {t.lessonsWeek}</p>
            </Link>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className={card}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-gray-900 dark:text-white">{t.topDebtors}</h2>
                <Link href="/admin/ceo/students?debt=1" className="text-xs text-primary-600 dark:text-primary-300 py-2.5 -my-2.5 inline-flex items-center">{t.openAll} <ChevronRight className="w-3.5 h-3.5" /></Link>
              </div>
              {data.debtors.length === 0 ? (
                <p className="text-sm text-emerald-700 dark:text-emerald-500">{t.noDebtors}</p>
              ) : (
                <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                  {data.debtors.map((d) => (
                    <li key={d.student.id} className="flex items-center justify-between py-2 gap-3">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-900 dark:text-white truncate">{d.student.name}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{d.student.phone || d.student.email}</p>
                      </div>
                      <div className="text-right shrink-0">
                        <p className="text-sm font-semibold text-red-700 dark:text-red-400">{azn(d.debtAmount)}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">{d.debtMonths} {t.months}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              )}
            </div>
            <div className={card}>
              <div className="flex items-center justify-between mb-3">
                <h2 className="font-semibold text-gray-900 dark:text-white">{t.studentsByCourse}</h2>
                <div className="flex items-center gap-3">
                  <Link href="/admin/ceo/activity" className="text-xs text-primary-600 dark:text-primary-300 py-2.5 -my-2.5 inline-flex items-center gap-1"><Activity className="w-3.5 h-3.5" /> {t.navActivity}</Link>
                  <Link href="/admin/ceo/grades" className="text-xs text-primary-600 dark:text-primary-300 py-2.5 -my-2.5 inline-flex items-center gap-1"><ClipboardList className="w-3.5 h-3.5" /> {t.navGrades}</Link>
                </div>
              </div>
              <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                {data.courses.map((c) => (
                  <li key={c.course.id} className="flex items-center justify-between py-2 gap-3">
                    <Link href={`/admin/ceo/students?courseId=${c.course.id}`} className="text-sm text-gray-900 dark:text-white hover:text-primary-500 truncate">
                      {getLocalized(c.course, 'title', adminLocale)}
                    </Link>
                    <span className="text-sm font-semibold text-gray-700 dark:text-gray-300">{c.students}</span>
                  </li>
                ))}
              </ul>
            </div>
          </div>
        </>
      )}
    </div>
  );
}

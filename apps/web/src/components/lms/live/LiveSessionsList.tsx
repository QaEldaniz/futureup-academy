'use client';

import { useEffect, useState } from 'react';
import Link from 'next/link';
import { FileBarChart } from 'lucide-react';
import { liveFetch } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

/** Past live sessions of a lesson with links to their reports. */
export default function LiveSessionsList({ courseId, lessonId }: { courseId: string; lessonId: string }) {
  const { t, locale } = useLmsT();
  const [rows, setRows] = useState<any[] | null>(null);
  useEffect(() => { liveFetch<any[]>(`/lessons/${lessonId}/sessions`).then((r) => setRows(r.data || [])); }, [lessonId]);
  if (!rows || rows.length === 0) return null;
  const dl = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';
  return (
    <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6" data-testid="live-sessions">
      <h2 className="font-semibold text-gray-900 dark:text-white flex items-center gap-2 mb-2"><FileBarChart className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveRepSessions')}</h2>
      <div className="space-y-1">
        {rows.map((s) => (
          <Link key={s.id} href={`/lms/teacher/courses/${courseId}/lessons/${lessonId}/report/${s.id}`} data-testid="live-session-report-link"
            className="flex flex-wrap items-center gap-x-2 text-sm text-primary-600 dark:text-primary-300 hover:underline">
            {new Date(s.startedAt).toLocaleString(dl, { dateStyle: 'medium', timeStyle: 'short' })}
            <span className="text-gray-500 dark:text-gray-400">· {s.groupName} · {t('liveStudentsN', { n: s.participants })}{s.endedAt ? '' : ` · ${t('liveNowLive')}`}</span>
          </Link>
        ))}
      </div>
    </div>
  );
}

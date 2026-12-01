'use client';

import { Fragment, useEffect, useState } from 'react';
import { ChevronDown, ChevronRight, FileQuestion } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet, card, fmtDuration, fmtDateTime, scoreColor } from './shared';

/** All quizzes of a course with one student's attempts (teacher / admin student page). */
export function StudentQuizSummary({ courseId, studentId }: { courseId: string; studentId: string }) {
  const { t } = useLmsT();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<string | null>(null);

  useEffect(() => {
    apiGet(`/api/quizzes/courses/${courseId}/students/${studentId}/attempts`)
      .then((r) => setData(r.data)).catch((e) => setError(e.message));
  }, [courseId, studentId]);

  const pct = (v: number | null) => (v === null || v === undefined ? '—' : `${v}%`);
  const dur = (s: number) => fmtDuration(s, t('tsH'), t('tsM'));

  if (error) return <div className={`${card} p-6 text-sm text-red-700 dark:text-red-400`}>{error}</div>;
  if (!data) return <div className={`${card} p-6`}><div className="h-24 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" /></div>;

  return (
    <div className={`${card} p-6`}>
      <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><FileQuestion className="w-5 h-5" /> {t('qsStudentQuizzes')}</h2>
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t('qsQuizzesTaken', { t: data.summary.taken, n: data.summary.quizzes, p: data.summary.passed })} · {t('qsAvgBest')}: {pct(data.summary.avgBestScore)}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead>
            <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
              <th className="pb-2 font-medium">{t('qsQuiz')}</th>
              <th className="pb-2 font-medium">{t('qsFirst')}</th>
              <th className="pb-2 font-medium">{t('qsBest')}</th>
              <th className="pb-2 font-medium">{t('qsLast')}</th>
              <th className="pb-2 font-medium">{t('qsTries')}</th>
              <th className="pb-2 font-medium">{t('qsTime')}</th>
              <th className="pb-2 font-medium">{t('qsPassedCol')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
            {data.quizzes.map((q: any) => (
              <Fragment key={q.id}>
                <tr className={`${q.attemptsCount ? 'cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/50' : 'opacity-60'}`} onClick={() => q.attemptsCount && setOpen(open === q.id ? null : q.id)}>
                  <td className="py-2 text-xs text-gray-900 dark:text-white">
                    <span className="inline-flex items-center gap-1">
                      {q.attemptsCount ? (open === q.id ? <ChevronDown className="w-3 h-3" /> : <ChevronRight className="w-3 h-3" />) : <span className="w-3" />}
                      {q.title}
                      {q.kind !== 'LESSON' && <span className="ml-1 px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-[10px] text-gray-600 dark:text-gray-400">{q.kind}</span>}
                    </span>
                  </td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(q.firstScore)}`}>{pct(q.firstScore)}</td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(q.bestScore)}`}>{pct(q.bestScore)}</td>
                  <td className={`py-2 text-xs font-semibold ${scoreColor(q.lastScore)}`}>{pct(q.lastScore)}</td>
                  <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{q.attemptsCount}</td>
                  <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{q.totalTimeSec ? dur(q.totalTimeSec) : '—'}</td>
                  <td className="py-2 text-xs">{q.passed === null ? '—' : q.passed ? <span className="text-green-700 dark:text-green-400">{t('qsYes')}</span> : <span className="text-red-700 dark:text-red-400">{t('qsNo')}</span>}</td>
                </tr>
                {open === q.id && q.attempts.map((a: any, i: number) => (
                  <tr key={a.id} className="text-[11px] text-gray-500 dark:text-gray-400 bg-gray-50 dark:bg-gray-800/40">
                    <td className="py-1 pl-6">#{i + 1} · {fmtDateTime(a.startedAt)}</td>
                    <td className={`py-1 font-semibold ${scoreColor(a.score)}`} colSpan={2}>{pct(a.score)}</td>
                    <td className="py-1" colSpan={2}>{t(`qsStatus_${a.status}`)}</td>
                    <td className="py-1" colSpan={2}>{a.timeSpentSec ? dur(a.timeSpentSec) : '—'}</td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

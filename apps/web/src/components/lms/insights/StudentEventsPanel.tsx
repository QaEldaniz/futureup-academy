'use client';

import { useCallback, useEffect, useState } from 'react';
import { Activity, Download } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet, card, downloadFromApi, fmtDateTime } from './shared';

const TYPES = [
  'page_view', 'click', 'submit', 'lesson_view', 'quiz_start', 'quiz_answer', 'quiz_complete',
  'assignment_submit', 'ai_message', 'ai_chat_clear', 'video', 'download', 'material_open',
  'presentation_open', 'link_open', 'copy', 'visibility', 'error', 'login', 'logout', 'password_change',
];

/** "Actions" tab: activity journal of a user — aggregates, day timeline and a paged event feed. */
export function StudentEventsPanel({
  userId, userType = 'student', canExport = false,
}: { userId: string; userType?: string; canExport?: boolean }) {
  const { t, tField } = useLmsT();
  const [days, setDays] = useState(30);
  const [type, setType] = useState('');
  const [summary, setSummary] = useState<any>(null);
  const [events, setEvents] = useState<any[]>([]);
  const [page, setPage] = useState(1);
  const [totalPages, setTotalPages] = useState(1);
  const [error, setError] = useState('');

  useEffect(() => {
    setSummary(null);
    apiGet(`/api/activity/users/${userId}/summary?userType=${userType}&days=${days}`)
      .then((r) => setSummary(r.data)).catch((e) => setError(e.message));
  }, [userId, userType, days]);

  const loadEvents = useCallback((p: number) => {
    const qs = new URLSearchParams({ userType, days: String(days), page: String(p), limit: '50' });
    if (type) qs.set('type', type);
    apiGet(`/api/activity/users/${userId}/events?${qs}`)
      .then((r) => {
        setEvents((prev) => (p === 1 ? r.data : [...prev, ...r.data]));
        setPage(p);
        setTotalPages(r.totalPages);
      })
      .catch((e) => setError(e.message));
  }, [userId, userType, days, type]);

  useEffect(() => { loadEvents(1); }, [loadEvents]);

  const exportCsv = () => {
    const qs = new URLSearchParams({ userType, days: String(days) });
    if (type) qs.set('type', type);
    downloadFromApi(`/api/activity/users/${userId}/events.csv?${qs}`, `activity-${userId}.csv`).catch((e) => alert(e.message));
  };

  const select = 'px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-300';

  return (
    <div className={`${card} p-6 space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Activity className="w-5 h-5" /> {t('evTitle')}</h2>
        <div className="flex items-center gap-2">
          <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={select} aria-label={t('evPeriod')}>
            {[1, 7, 30, 90, 365].map((d) => <option key={d} value={d}>{t('evDays', { n: d })}</option>)}
          </select>
          <select value={type} onChange={(e) => setType(e.target.value)} className={select} aria-label={t('type')}>
            <option value="">{t('evAllTypes')}</option>
            {TYPES.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          {canExport && (
            <button onClick={exportCsv} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800">
              <Download className="w-3.5 h-3.5" /> CSV
            </button>
          )}
        </div>
      </div>

      {error && <p className="text-sm text-red-600 dark:text-red-500">{error}</p>}

      {summary && (
        <>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {[
              [t('evSessions'), summary.sessions],
              [t('evEvents'), summary.totalEvents],
              [t('evPageViews'), summary.byType.page_view || 0],
              [t('evErrors'), summary.byType.error || 0],
            ].map(([l, v]) => (
              <div key={String(l)} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
                <div className="text-[11px] text-gray-500 dark:text-gray-400">{l}</div>
                <div className="text-lg font-bold text-gray-900 dark:text-white">{v}</div>
              </div>
            ))}
          </div>

          <div className="grid md:grid-cols-2 gap-5">
            <div>
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('evTopPages')}</p>
              <ul className="space-y-1">
                {summary.topPages.map((p: any) => (
                  <li key={p.path} className="flex justify-between gap-2 text-xs"><span className="truncate text-gray-700 dark:text-gray-300">{p.path}</span><span className="text-gray-500 dark:text-gray-400">{p.count}</span></li>
                ))}
                {summary.topPages.length === 0 && <li className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</li>}
              </ul>
            </div>
            <div>
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('evTopLessons')}</p>
              <ul className="space-y-1">
                {summary.topLessons.map((l: any) => (
                  <li key={l.lessonId} className="flex justify-between gap-2 text-xs"><span className="truncate text-gray-700 dark:text-gray-300">{l.lesson ? tField(l.lesson, 'title') : l.lessonId}</span><span className="text-gray-500 dark:text-gray-400">{l.count}</span></li>
                ))}
                {summary.topLessons.length === 0 && <li className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</li>}
              </ul>
            </div>
          </div>

          {summary.errors.length > 0 && (
            <div>
              <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('evErrors')}</p>
              <ul className="space-y-1">
                {summary.errors.slice(0, 5).map((e: any, i: number) => (
                  <li key={i} className="text-xs text-red-600 dark:text-red-500 truncate">{fmtDateTime(e.at)} · {e.path} · {e.target}</li>
                ))}
              </ul>
            </div>
          )}

          <div>
            <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('evTimeline')}</p>
            {summary.days.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('evNone')}</p> : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                    {summary.days.map((d: any) => (
                      <tr key={d.date} className="text-gray-600 dark:text-gray-400">
                        <td className="py-1.5 pr-3 font-medium text-gray-900 dark:text-white">{d.date}</td>
                        <td className="py-1.5 pr-3">{new Date(d.firstAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}–{new Date(d.lastAt).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}</td>
                        <td className="py-1.5 pr-3">{d.sessions} {t('evSessions').toLowerCase()}</td>
                        <td className="py-1.5 pr-3">{d.pageViews} {t('evPageViews')}</td>
                        <td className="py-1.5 pr-3">{d.clicks} {t('evClicks')}</td>
                        <td className="py-1.5 pr-3">{d.lessons} {t('evLessons')}</td>
                        <td className="py-1.5 pr-3">{d.quiz} {t('evQuiz')}</td>
                        <td className="py-1.5 pr-3">{d.ai} {t('evAi')}</td>
                        <td className={`py-1.5 ${d.errors ? 'text-red-600 dark:text-red-500' : ''}`}>{d.errors ? `${d.errors} err` : ''}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </div>
        </>
      )}

      <div>
        <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('evFeed')}</p>
        {events.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('evNone')}</p> : (
          <div className="max-h-96 overflow-y-auto">
            <table className="w-full text-xs">
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {events.map((e) => (
                  <tr key={e.id} className="text-gray-600 dark:text-gray-400 align-top">
                    <td className="py-1 pr-3 whitespace-nowrap">{fmtDateTime(e.createdAt)}</td>
                    <td className="py-1 pr-3"><span className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-[10px]">{e.type}</span></td>
                    <td className="py-1 pr-3 max-w-[240px] truncate">{e.path}</td>
                    <td className="py-1 max-w-[260px] truncate text-gray-900 dark:text-gray-200">
                      {e.target}{e.meta ? <span className="text-gray-500 dark:text-gray-400"> {Object.entries(e.meta).map(([k, v]) => `${k}=${v}`).join(' ').slice(0, 80)}</span> : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
        {page < totalPages && (
          <button onClick={() => loadEvents(page + 1)} className="mt-2 text-xs text-primary-600 dark:text-primary-300 hover:underline">{t('evMore')}</button>
        )}
      </div>
    </div>
  );
}

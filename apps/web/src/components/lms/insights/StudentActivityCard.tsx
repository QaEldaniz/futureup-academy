'use client';

import { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { Clock } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet, card, fmtDuration, fmtDateTime } from './shared';

type Totals = { active: number; passive: number; total: number };

/** Time-on-site block (admin / teacher): totals, 30-day stacked chart, sections and courses. */
export function StudentActivityCard({ studentId }: { studentId: string }) {
  const { t, tField } = useLmsT();
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    apiGet(`/api/activity/students/${studentId}`).then((r) => setData(r.data)).catch((e) => setError(e.message));
  }, [studentId]);

  const dur = (s: number) => fmtDuration(s, t('tsH'), t('tsM'));

  if (error) return <div className={`${card} p-6 text-sm text-red-600 dark:text-red-500`}>{error}</div>;
  if (!data) return <div className={`${card} p-6`}><div className="h-48 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" /></div>;

  const periods: Array<[string, Totals]> = [
    [t('tsToday'), data.today], [t('ts7'), data.last7], [t('ts30'), data.last30], [t('tsAll'), data.allTime],
  ];
  const chart = data.daily.map((d: any) => ({
    date: d.date.slice(5),
    [t('tsActive')]: Math.round(d.active / 60),
    [t('tsPassive')]: Math.round(d.passive / 60),
  }));

  return (
    <div className={`${card} p-6 space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Clock className="w-5 h-5" /> {t('tsTitle')}</h2>
        <span className="text-xs text-gray-500 dark:text-gray-400">
          {t('tsLastVisit')}: {data.lastSeenAt ? fmtDateTime(data.lastSeenAt) : t('tsNever')} · {t('tsActiveDays')}: {data.activeDays30}
        </span>
      </div>

      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        {periods.map(([label, v]) => (
          <div key={label} className="rounded-xl border border-gray-200 dark:border-gray-700 p-3">
            <div className="text-[11px] text-gray-500 dark:text-gray-400">{label}</div>
            <div className="text-lg font-bold text-gray-900 dark:text-white">{dur(v.total)}</div>
            <div className="text-[11px] text-gray-500 dark:text-gray-400">
              <span className="text-primary-600 dark:text-primary-300">{t('tsActive')} {dur(v.active)}</span> · {t('tsPassive')} {dur(v.passive)}
            </div>
          </div>
        ))}
      </div>

      <div>
        <p className="text-xs text-gray-500 dark:text-gray-400 mb-2">{t('tsDaily')}</p>
        <div className="h-56">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={chart} margin={{ top: 4, right: 8, left: -16, bottom: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="#374151" opacity={0.3} />
              <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#9ca3af' }} interval={2} />
              <YAxis tick={{ fontSize: 10, fill: '#9ca3af' }} allowDecimals={false} />
              <Tooltip contentStyle={{ background: 'var(--chart-tip-bg)', border: '1px solid var(--chart-tip-border)', borderRadius: 8, fontSize: 12, color: 'var(--chart-tip-text)' }} />
              <Legend wrapperStyle={{ fontSize: 12 }} />
              <Bar dataKey={t('tsActive')} stackId="a" fill="#6366f1" />
              <Bar dataKey={t('tsPassive')} stackId="a" fill="#9ca3af" radius={[3, 3, 0, 0]} />
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>

      <div className="grid md:grid-cols-2 gap-5">
        <div>
          <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('tsSections')}</p>
          {data.sections.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</p> : (
            <ul className="space-y-1.5">
              {data.sections.map((s: any) => (
                <li key={s.section} className="flex items-center justify-between text-xs">
                  <span className="text-gray-700 dark:text-gray-300">{t(`tsSec_${s.section}`)}</span>
                  <span className="text-gray-500 dark:text-gray-400">{dur(s.active)} / {dur(s.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
        <div>
          <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('tsCourses')}</p>
          {data.courses.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</p> : (
            <ul className="space-y-1.5">
              {data.courses.map((c: any) => (
                <li key={c.courseId} className="flex items-center justify-between text-xs gap-2">
                  <span className="text-gray-700 dark:text-gray-300 truncate">{c.course ? tField(c.course, 'title') : c.courseId}</span>
                  <span className="text-gray-500 dark:text-gray-400 shrink-0">{dur(c.active)} / {dur(c.total)}</span>
                </li>
              ))}
            </ul>
          )}
        </div>
      </div>
      <p className="text-[11px] text-gray-500 dark:text-gray-400">{t('tsNote')}</p>
    </div>
  );
}

/** "12 min / 40 min" cell for student lists (7 days, active / total). */
export function ActivityCell({ activity }: { activity?: { last7: Totals; lastSeenAt: string | null } | null }) {
  const { t } = useLmsT();
  if (!activity) return <span className="text-gray-500 dark:text-gray-400">—</span>;
  const dur = (s: number) => fmtDuration(s, t('tsH'), t('tsM'));
  return <span>{dur(activity.last7.active)} / {dur(activity.last7.total)}</span>;
}

export function LastSeenCell({ activity }: { activity?: { lastSeenAt: string | null } | null }) {
  const { t } = useLmsT();
  return <span>{activity?.lastSeenAt ? fmtDateTime(activity.lastSeenAt) : t('tsNever')}</span>;
}

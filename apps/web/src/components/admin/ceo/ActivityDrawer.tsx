'use client';

import { useEffect, useState } from 'react';
import { ResponsiveContainer, BarChart, Bar, XAxis, YAxis, Tooltip, Legend, CartesianGrid } from 'recharts';
import { Loader2, X, Globe, Smartphone } from 'lucide-react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { cn } from '@/lib/utils';
import { scoreClass } from './shared';
import {
  ATTENDANCE_COLORS, RISK_BADGE, attendanceClass, duration, shortDate,
  type ActivityDetail, type StudentActivityRow,
} from './activity';

const WEB_COLOR = '#6366f1';
const APP_COLOR = '#10b981';

/** Detail of one student: daily web / app minutes, attendance timeline, quizzes and assignments. */
export function ActivityDrawer({ row, query, onClose }: { row: StudentActivityRow; query: string; onClose: () => void }) {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [data, setData] = useState<ActivityDetail | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    setData(null);
    api.get<{ success: boolean; data: ActivityDetail }>(`/admin/ceo/activity/${row.student.id}?${query}`, { token: token || undefined })
      .then((r) => { setData(r.data); setError(''); })
      .catch((e) => setError((e as Error).message || t.error));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [row.student.id, query, token]);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  const dur = (s: number) => duration(s, t.hoursShort, t.minutes);
  const courseTitle = (id: string) => {
    const c = data?.courses.find((x) => x.course.id === id);
    return c ? getLocalized(c.course, 'title', adminLocale) : '';
  };
  const multiCourse = (data?.courses.length || 0) > 1;
  const chart = (data?.days || []).map((d) => ({
    date: d.date.slice(5).split('-').reverse().join('.'),
    [t.web]: Math.round(d.webSeconds / 60),
    [t.app]: Math.round(d.mobileSeconds / 60),
  }));
  const attLabel: Record<string, string> = { PRESENT: t.attPresent, LATE: t.attLate, ABSENT: t.attAbsent, EXCUSED: t.attExcused };
  const riskLabel = { ok: t.riskOk, medium: t.riskMedium, high: t.riskHigh }[row.risk.level];
  const section = 'text-sm font-semibold text-gray-900 dark:text-white mb-2';

  return (
    <div className="fixed inset-0 z-[60] flex justify-end" role="dialog" aria-modal="true" aria-label={row.student.name}>
      <button type="button" className="absolute inset-0 bg-black/40" onClick={onClose} aria-label={t.close} />
      <div className="relative w-full max-w-2xl h-full overflow-y-auto bg-white dark:bg-[#0f1420] border-l border-gray-200 dark:border-gray-800 shadow-2xl">
        <div className="sticky top-0 z-10 flex items-start justify-between gap-3 px-4 sm:px-6 py-4 bg-white/95 dark:bg-[#0f1420]/95 backdrop-blur border-b border-gray-200 dark:border-gray-800">
          <div className="min-w-0">
            <h2 className="text-lg font-bold text-gray-900 dark:text-white truncate">{row.student.name}</h2>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{row.student.email}</p>
            <div className="flex flex-wrap items-center gap-1.5 mt-1.5">
              <span className={cn('text-[11px] font-medium px-2 py-0.5 rounded-full', RISK_BADGE[row.risk.level])}>{riskLabel}</span>
              {row.risk.reasons.map((r) => (
                <span key={r} className="text-[11px] px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300">{t[`risk_${r}`]}</span>
              ))}
            </div>
          </div>
          <button type="button" onClick={onClose} className="p-2 -m-1 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400" aria-label={t.close}>
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="px-4 sm:px-6 py-5 space-y-6">
          <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
            <Stat label={t.totalTime} value={dur(row.time.totalSeconds)} sub={`${row.time.activeDays} ${t.activeDays}`} />
            <Stat label={t.web} value={dur(row.time.webSeconds)} icon={<Globe className="w-3.5 h-3.5" style={{ color: WEB_COLOR }} />} />
            <Stat label={t.app} value={dur(row.time.mobileSeconds)} icon={<Smartphone className="w-3.5 h-3.5" style={{ color: APP_COLOR }} />} />
            <Stat
              label={t.attendance}
              value={row.attendance.percent === null ? '—' : `${Math.round(row.attendance.percent)}%`}
              valueClass={attendanceClass(row.attendance.percent)}
              sub={`${t.overall}: ${row.overall === null ? '—' : Math.round(row.overall)}`}
            />
          </div>

          {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
          {!data ? (
            !error && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
          ) : (
            <>
              <div>
                <p className={section}>{t.daily}</p>
                <div className="h-56">
                  <ResponsiveContainer width="100%" height="100%">
                    <BarChart data={chart} margin={{ top: 4, right: 8, left: -20, bottom: 0 }}>
                      <CartesianGrid strokeDasharray="3 3" stroke="#6b7280" opacity={0.2} vertical={false} />
                      <XAxis dataKey="date" tick={{ fontSize: 10, fill: '#9ca3af' }} minTickGap={12} />
                      <YAxis tick={{ fontSize: 10, fill: '#9ca3af' }} allowDecimals={false} />
                      <Tooltip
                        cursor={{ fill: 'rgba(148,163,184,0.12)' }}
                        contentStyle={{ background: 'var(--chart-tip-bg)', border: '1px solid var(--chart-tip-border)', borderRadius: 8, fontSize: 12, color: 'var(--chart-tip-text)' }}
                        formatter={(v) => `${v} ${t.minutes}`}
                      />
                      <Legend wrapperStyle={{ fontSize: 12 }} />
                      <Bar dataKey={t.web} stackId="a" fill={WEB_COLOR} />
                      <Bar dataKey={t.app} stackId="a" fill={APP_COLOR} radius={[3, 3, 0, 0]} />
                    </BarChart>
                  </ResponsiveContainer>
                </div>
                {row.time.unsplitSeconds > 0 && <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">{t.splitNote}</p>}
              </div>

              <div>
                <p className={section}>{t.attendanceTimeline}</p>
                {data.attendance.length === 0 ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t.noMarks}</p>
                ) : (
                  <>
                    <div className="flex flex-wrap gap-1">
                      {data.attendance.map((a, i) => (
                        <span
                          key={`${a.date}-${a.courseId}-${i}`}
                          title={`${shortDate(`${a.date}T08:00:00Z`)} · ${attLabel[a.status] || a.status}${multiCourse ? ` · ${courseTitle(a.courseId)}` : ''}`}
                          className={cn('w-5 h-5 rounded', ATTENDANCE_COLORS[a.status] || 'bg-gray-300')}
                        />
                      ))}
                    </div>
                    <div className="flex flex-wrap gap-3 mt-2 text-[11px] text-gray-500 dark:text-gray-400">
                      {(['PRESENT', 'LATE', 'ABSENT', 'EXCUSED'] as const).map((s) => (
                        <span key={s} className="inline-flex items-center gap-1">
                          <span className={cn('w-2.5 h-2.5 rounded-sm', ATTENDANCE_COLORS[s])} /> {attLabel[s]} {row.attendance[s.toLowerCase() as 'present']}
                        </span>
                      ))}
                    </div>
                  </>
                )}
              </div>

              {row.courses.length > 1 && (
                <div>
                  <p className={section}>{t.allCoursesBreakdown}</p>
                  <ul className="divide-y divide-gray-100 dark:divide-gray-800 text-sm">
                    {row.courses.map((c) => (
                      <li key={c.course.id} className="py-2 flex flex-wrap items-center justify-between gap-2">
                        <span className="text-gray-900 dark:text-white">
                          {getLocalized(c.course, 'title', adminLocale)}
                          <span className="block text-[11px] text-gray-500 dark:text-gray-400">{c.group?.name || t.noGroup}</span>
                        </span>
                        <span className="text-xs text-gray-500 dark:text-gray-400 flex gap-3">
                          <span>{t.lessons} {c.lessons.completed}/{c.lessons.opened}</span>
                          <span className={attendanceClass(c.attendance.percent)}>{c.attendance.percent === null ? '—' : `${Math.round(c.attendance.percent)}%`}</span>
                          <span className={cn('font-semibold', scoreClass(c.overall))}>{c.overall === null ? '—' : Math.round(c.overall)}</span>
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              <div>
                <p className={section}>{t.quizzes}</p>
                {data.quizzes.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">—</p> : (
                  <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                    {data.quizzes.map((q) => (
                      <li key={q.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <p className="text-gray-900 dark:text-white truncate">{q.title}</p>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400">
                            {multiCourse ? `${courseTitle(q.courseId)} · ` : ''}
                            {q.attempts ? `${q.attempts} ${t.attempts}${q.lastAt ? ` · ${shortDate(q.lastAt)}` : ''}` : t.notAttempted}
                          </p>
                        </div>
                        <span className={cn('font-semibold shrink-0', q.best === null ? 'text-gray-500 dark:text-gray-400' : q.passed ? 'text-emerald-700 dark:text-emerald-500' : 'text-red-700 dark:text-red-400')}>
                          {q.best === null ? '—' : `${Math.round(q.best)}%`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>

              <div>
                <p className={section}>{t.assignments}</p>
                {data.assignments.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">—</p> : (
                  <ul className="divide-y divide-gray-100 dark:divide-gray-800">
                    {data.assignments.map((a) => (
                      <li key={a.id} className="py-2 flex items-center justify-between gap-3 text-sm">
                        <div className="min-w-0">
                          <p className="text-gray-900 dark:text-white truncate">{a.title}{a.isOptional && <span className="ml-1.5 text-[11px] font-semibold text-violet-700 dark:text-violet-300">({t.optionalN})</span>}</p>
                          <p className="text-[11px] text-gray-500 dark:text-gray-400">
                            {multiCourse ? `${courseTitle(a.courseId)} · ` : ''}
                            {(a.effectiveDueDate ?? a.dueDate) ? `${t.due}: ${shortDate((a.effectiveDueDate ?? a.dueDate)!)} · ` : ''}
                            <span className={a.overdue ? 'text-red-700 dark:text-red-400 font-medium' : ''}>
                              {a.status === 'NOT_SUBMITTED' ? (a.overdue ? t.overdue : t.notSubmitted) : a.pendingReview ? t.pendingReview : t.submitted}
                            </span>
                          </p>
                        </div>
                        <span className={cn('font-semibold shrink-0', scoreClass(a.percent))}>
                          {a.grade === null ? '—' : `${a.grade}/${a.maxScore}`}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

function Stat({ label, value, sub, icon, valueClass }: { label: string; value: string; sub?: string; icon?: React.ReactNode; valueClass?: string }) {
  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3">
      <div className="text-[11px] text-gray-500 dark:text-gray-400 flex items-center gap-1">{icon}{label}</div>
      <div className={cn('text-base font-bold text-gray-900 dark:text-white', valueClass)}>{value}</div>
      {sub && <div className="text-[11px] text-gray-500 dark:text-gray-400">{sub}</div>}
    </div>
  );
}

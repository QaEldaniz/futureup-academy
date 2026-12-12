'use client';

import { useEffect, useMemo, useState } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { AlertTriangle, ArrowDown, ArrowLeft, ArrowUp, ClipboardCheck, Loader2, TrendingUp, Users, UserX, Activity } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { cn } from '@/lib/utils';
import { scoreClass } from '@/components/admin/ceo/shared';
import {
  RISK_BADGE, attendanceClass, duration, shortDate,
  type ProgressRow, type ProgressSummary, type Range,
} from '@/components/admin/ceo/activity';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

type Period = '7d' | '30d' | '90d' | 'all';
type SortKey = 'name' | 'lastSeen' | 'time' | 'lessons' | 'quizzes' | 'assignments' | 'overdue' | 'ai' | 'bugs' | 'attendance' | 'risk';
type Row = ProgressRow<{ id: string; name: string; email: string; photo: string | null }>;

interface ProgressResponse {
  range: Range;
  course: { id: string; titleAz: string; titleRu: string; titleEn: string };
  groups: Array<{ id: string; name: string }>;
  summary: ProgressSummary;
  students: Row[];
}

const RISK_RANK = { high: 2, medium: 1, ok: 0 } as const;
const card = 'bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl p-4';
const sel = 'text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white';
const muted = 'text-[11px] text-gray-500 dark:text-gray-400';
const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

/** Sort value: numbers ascending; nulls always last. */
function sortValue(r: Row, k: SortKey): number | string | null {
  switch (k) {
    case 'name': return r.student.name.toLocaleLowerCase();
    case 'lastSeen': return r.time.lastSeenAt ? Date.parse(r.time.lastSeenAt) : null;
    case 'time': return r.time.totalSeconds;
    case 'lessons': return r.lessons.percent;
    case 'quizzes': return r.quizzes.total ? r.quizzes.done / r.quizzes.total : null;
    case 'assignments': return r.assignments.total ? r.assignments.submitted / r.assignments.total : null;
    case 'overdue': return r.assignments.overdue;
    case 'ai': return r.ai.questions;
    case 'bugs': return r.bugReports.found;
    case 'attendance': return r.attendance.percent;
    case 'risk': return RISK_RANK[r.risk.level] * 10 + r.risk.reasons.length;
  }
}

export default function TeacherStudentProgressPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const { token } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const [period, setPeriod] = useState<Period>('30d');
  const [groupId, setGroupId] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'risk', dir: -1 });
  const [data, setData] = useState<ProgressResponse | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!token || !courseId) return;
    const q = new URLSearchParams({ period });
    if (groupId) q.set('groupId', groupId);
    setData(null);
    setError('');
    authFetch(`${API_URL}/api/teacher/courses/${courseId}/progress?${q}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((d) => { if (d.success) setData(d.data); else setError(d.message || t('spError')); })
      .catch(() => setError(t('spError')));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, courseId, period, groupId]);

  const rows = useMemo(() => {
    if (!data) return null;
    return [...data.students].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === 'string' ? va.localeCompare(vb as string, locale) : va - (vb as number);
      return c * sort.dir;
    });
  }, [data, sort, locale]);

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }));
  const dur = (s: number) => duration(s, t('spHours'), t('spMin'));
  const seen = (iso: string | null) => (iso ? shortDate(iso) : t('spNever'));
  const riskLabel = (r: Row) => ({ ok: t('spRiskOk'), medium: t('spRiskMedium'), high: t('spRiskHigh') }[r.risk.level]);
  // «почти ничего не сделал (тесты 0/12, задания 0/20)»
  const reasonText = (r: Row, x: Row['risk']['reasons'][number]) => {
    const w = r.risk.work;
    return x === 'low_work' && w
      ? `${t('spRisk_low_work')} (${t('spLowWorkDetail', { q: w.quizzesDone, qt: w.quizzesTotal, a: w.assignmentsSubmitted, at: w.assignmentsTotal })})`
      : t(`spRisk_${x}`);
  };
  const reasons = (r: Row) => r.risk.reasons.map((x) => reasonText(r, x)).join(', ');
  const optional = (r: Row) => (r.assignments.optionalTotal > 0
    ? t('spOptionalN', { done: r.assignments.optionalSubmitted, n: r.assignments.optionalTotal }) : null);
  const open = (r: Row) => router.push(`/lms/teacher/courses/${courseId}/students/${r.student.id}`);
  const showBugs = !!rows?.some((r) => r.bugReports.total > 0);
  const groupName = (r: Row) => r.courses[0]?.group?.name || t('spNoGroup');
  const s = data?.summary;

  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={cn('px-3 py-3 font-medium', className)} aria-sort={sort.key === k ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined}>
      <button type="button" onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-white">
        {children}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );

  const RiskBadge = ({ r }: { r: Row }) => (
    <span className={cn('inline-block text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap', RISK_BADGE[r.risk.level])} title={reasons(r)}>
      {riskLabel(r)}
    </span>
  );

  const Stat = ({ icon, label, value, tone }: { icon: React.ReactNode; label: string; value: number; tone?: string }) => (
    <div className={card}>
      <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400">{icon} <span className="truncate">{label}</span></div>
      <p className={cn('text-2xl sm:text-3xl font-bold mt-2', value && tone ? tone : 'text-gray-900 dark:text-white')}>{value}</p>
    </div>
  );

  return (
    <div className="space-y-5">
      <button onClick={() => router.push(`/lms/teacher/courses/${courseId}`)} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 transition-colors">
        <ArrowLeft className="w-4 h-4" /> {t('backToCourse')}
      </button>

      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white flex items-center gap-2">
          <TrendingUp className="w-6 h-6 text-primary-600 dark:text-primary-400" /> {t('studentProgress')}
        </h1>
        {data && <p className="text-gray-500 dark:text-gray-400 mt-1">{tField(data.course, 'title')}</p>}
        <p className="text-xs text-gray-500 dark:text-gray-400 mt-2 max-w-3xl">{t('spHint')}</p>
      </div>

      <div className="flex flex-col sm:flex-row gap-2">
        <select className={cn(sel, 'w-full sm:w-auto')} value={period} onChange={(e) => setPeriod(e.target.value as Period)} aria-label={t('spPeriod')}>
          <option value="7d">{t('spPeriod7d')}</option>
          <option value="30d">{t('spPeriod30d')}</option>
          <option value="90d">{t('spPeriod90d')}</option>
          <option value="all">{t('spPeriodAll')}</option>
        </select>
        {data && data.groups.length > 1 && (
          <select className={cn(sel, 'w-full sm:w-auto')} value={groupId} onChange={(e) => setGroupId(e.target.value)} aria-label={t('spAllGroups')}>
            <option value="">{t('spAllGroups')}</option>
            {data.groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          </select>
        )}
      </div>

      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      {s && (
        <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
          <Stat icon={<Users className="w-4 h-4 text-primary-500" />} label={t('spStudents')} value={s.students} />
          <Stat icon={<Activity className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />} label={t('spActive')} value={s.activeStudents} />
          <button type="button" onClick={() => setSort({ key: 'risk', dir: -1 })} className="text-left">
            <Stat icon={<AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400" />} label={t('spAtRisk')} value={s.atRisk} tone="text-red-700 dark:text-red-400" />
          </button>
          <Stat icon={<UserX className="w-4 h-4 text-red-700 dark:text-red-400" />} label={t('spNeverLoggedIn')} value={s.neverLoggedIn} tone="text-red-700 dark:text-red-400" />
          <Stat icon={<ClipboardCheck className="w-4 h-4 text-amber-600 dark:text-amber-400" />} label={t('spPendingReview')} value={s.pendingReview} tone="text-amber-700 dark:text-amber-400" />
        </div>
      )}

      {rows === null ? (
        !error && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('spNoStudents')}</p>
      ) : (
        <>
          {/* Desktop: table */}
          <div className="hidden md:block bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 rounded-2xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-800/60 text-xs text-gray-500 dark:text-gray-400 text-left">
                <tr>
                  <Th k="name" className="pl-4">{t('spStudent')}</Th>
                  <Th k="lastSeen">{t('spLastSeen')}</Th>
                  <Th k="time">{t('spTime')}</Th>
                  <Th k="lessons">{t('spLessons')}</Th>
                  <Th k="quizzes">{t('spQuizzes')}</Th>
                  <Th k="assignments">{t('spAssignments')}</Th>
                  <Th k="overdue">{t('spOverdue')}</Th>
                  <Th k="ai">{t('spAi')}</Th>
                  {showBugs && <Th k="bugs">{t('spBugs')}</Th>}
                  <Th k="attendance">{t('spAttendance')}</Th>
                  <Th k="risk">{t('spRisk')}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {rows.map((r) => (
                  <tr
                    key={r.student.id} onClick={() => open(r)} tabIndex={0}
                    onKeyDown={(e) => { if (e.key === 'Enter') open(r); }}
                    className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40 align-top"
                  >
                    <td className="pl-4 pr-3 py-3 max-w-[220px]">
                      <span className="block text-gray-900 dark:text-white font-medium truncate">{r.student.name}</span>
                      <span className={cn(muted, 'block truncate')}>{groupName(r)}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs text-gray-700 dark:text-gray-300">{seen(r.time.lastSeenAt)}</td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="font-semibold text-gray-900 dark:text-white">{dur(r.time.totalSeconds)}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', scoreClass(r.lessons.percent))}>{r.lessons.completed}/{r.lessons.opened}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="font-semibold text-gray-900 dark:text-white">{r.quizzes.done}/{r.quizzes.total}</span>
                      <span className={cn(muted, 'block')}>{t('spAvg')} <span className={scoreClass(r.quizzes.avg)}>{pct(r.quizzes.avg)}</span></span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="font-semibold text-gray-900 dark:text-white">{r.assignments.submitted}/{r.assignments.total}</span>
                      <span className={cn(muted, 'block')}>{t('spAvg')} <span className={scoreClass(r.assignments.avg)}>{pct(r.assignments.avg)}</span></span>
                      {optional(r) && <span className={cn(muted, 'block')}>{optional(r)}</span>}
                      {r.assignments.pendingReview > 0 && <span className="block text-[11px] text-amber-700 dark:text-amber-400">{r.assignments.pendingReview} {t('spToReview')}</span>}
                    </td>
                    <td className={cn('px-3 py-3 whitespace-nowrap font-semibold', r.assignments.overdue ? 'text-red-700 dark:text-red-400' : 'text-gray-500 dark:text-gray-400')}>{r.assignments.overdue}</td>
                    <td className="px-3 py-3 whitespace-nowrap font-semibold text-gray-900 dark:text-white">{r.ai.questions}</td>
                    {showBugs && (
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="font-semibold text-gray-900 dark:text-white">{r.bugReports.found}/{r.bugReports.total}</span>
                        <span className={cn(muted, 'block')}>{t('spFound')}</span>
                      </td>
                    )}
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', attendanceClass(r.attendance.percent))}>{pct(r.attendance.percent)}</span>
                    </td>
                    <td className="px-3 py-3 max-w-[200px]">
                      <RiskBadge r={r} />
                      {r.risk.reasons.length > 0 && <span className={cn(muted, 'block mt-1')}>{reasons(r)}</span>}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: cards */}
          <div className="md:hidden space-y-3">
            <select
              className={cn(sel, 'w-full')} aria-label={t('spRisk')}
              value={`${sort.key}:${sort.dir}`}
              onChange={(e) => { const [key, dir] = e.target.value.split(':'); setSort({ key: key as SortKey, dir: Number(dir) as 1 | -1 }); }}
            >
              <option value="risk:-1">{t('spRisk')}</option>
              <option value="name:1">{t('spStudent')}</option>
              <option value="lastSeen:-1">{t('spLastSeen')}</option>
              <option value="time:-1">{t('spTime')}</option>
              <option value="overdue:-1">{t('spOverdue')}</option>
              <option value="attendance:1">{t('spAttendance')}</option>
            </select>
            {rows.map((r) => (
              <button key={r.student.id} type="button" onClick={() => open(r)} className={cn(card, 'w-full text-left')}>
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 dark:text-white truncate">{r.student.name}</p>
                    <p className={muted}>{groupName(r)} · {t('spLastSeen')}: {seen(r.time.lastSeenAt)}</p>
                  </div>
                  <RiskBadge r={r} />
                </div>
                {r.risk.reasons.length > 0 && <p className={cn(muted, 'mt-1')}>{reasons(r)}</p>}
                <div className="grid grid-cols-4 gap-2 mt-3 text-[11px] text-gray-500 dark:text-gray-400">
                  <div>{t('spTime')}<span className="block text-sm font-semibold text-gray-900 dark:text-white">{dur(r.time.totalSeconds)}</span></div>
                  <div>{t('spLessons')}<span className={cn('block text-sm font-semibold', scoreClass(r.lessons.percent))}>{r.lessons.completed}/{r.lessons.opened}</span></div>
                  <div>{t('spQuizzes')}<span className="block text-sm font-semibold text-gray-900 dark:text-white">{r.quizzes.done}/{r.quizzes.total}</span></div>
                  <div>{t('spAssignments')}<span className="block text-sm font-semibold text-gray-900 dark:text-white">{r.assignments.submitted}/{r.assignments.total}</span></div>
                </div>
                <p className={cn(muted, 'mt-2 flex flex-wrap gap-x-3 gap-y-1')}>
                  <span className={attendanceClass(r.attendance.percent)}>{t('spAttendance')}: {pct(r.attendance.percent)}</span>
                  {r.assignments.overdue > 0 && <span className="text-red-700 dark:text-red-400">{t('spOverdue')}: {r.assignments.overdue}</span>}
                  {r.assignments.pendingReview > 0 && <span className="text-amber-700 dark:text-amber-400">{r.assignments.pendingReview} {t('spToReview')}</span>}
                  {optional(r) && <span>{optional(r)}</span>}
                  <span>{t('spAi')}: {r.ai.questions}</span>
                  {r.bugReports.total > 0 && <span>{t('spBugs')}: {r.bugReports.found}/{r.bugReports.total}</span>}
                </p>
              </button>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

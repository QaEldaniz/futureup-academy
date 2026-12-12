'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import { api } from '@/lib/api';
import { useAuthStore } from '@/stores/auth';
import { getAdminT } from '@/lib/admin-translations';
import { getLocalized } from '@/lib/admin-locale';
import { cn } from '@/lib/utils';
import { AlertTriangle, ArrowDown, ArrowUp, Clock, Download, Globe, Loader2, Smartphone, Users, CalendarCheck, ClipboardCheck, UserX } from 'lucide-react';
import { CeoPageHeader } from '@/components/admin/ceo/CeoPageHeader';
import { CeoFiltersBar, filterQuery, type FilterState } from '@/components/admin/ceo/CeoFiltersBar';
import { intlLocale, scoreClass } from '@/components/admin/ceo/shared';
import {
  RISK_BADGE, attendanceClass, downloadCsv, duration, shortDate,
  type ActivityResponse, type PeriodKey, type StudentActivityRow,
} from '@/components/admin/ceo/activity';
import { ActivityDrawer } from '@/components/admin/ceo/ActivityDrawer';

type SortKey = 'name' | 'time' | 'lastSeen' | 'lessons' | 'quizzes' | 'assignments' | 'ai' | 'bugs' | 'overall' | 'attendance' | 'risk';

const card = 'bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-5';
const sel = 'text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-900 dark:text-white';
const WEB = 'bg-indigo-500';
const APP = 'bg-emerald-500';
const RISK_RANK = { high: 2, medium: 1, ok: 0 } as const;

const pct = (v: number | null) => (v === null ? '—' : `${Math.round(v)}%`);

/** Sort value: numbers ascending; nulls always last. */
function sortValue(r: StudentActivityRow, k: SortKey): number | string | null {
  switch (k) {
    case 'name': return r.student.name.toLocaleLowerCase();
    case 'time': return r.time.totalSeconds;
    case 'lastSeen': return r.time.lastSeenAt ? Date.parse(r.time.lastSeenAt) : null;
    case 'lessons': return r.lessons.percent;
    case 'quizzes': return r.quizzes.avg;
    case 'assignments': return r.assignments.avg;
    case 'ai': return r.ai.questions;
    case 'bugs': return r.bugReports.found;
    case 'overall': return r.overall;
    case 'attendance': return r.attendance.percent;
    case 'risk': return RISK_RANK[r.risk.level] * 10 + r.risk.reasons.length;
  }
}

export default function CeoActivityPage() {
  const { token, adminLocale } = useAuthStore();
  const t = getAdminT('ceo', adminLocale);
  const [filter, setFilter] = useState<FilterState>({ courseId: '', groupId: '', status: '', search: '', debt: false });
  const [period, setPeriod] = useState<PeriodKey>('30d');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [sort, setSort] = useState<{ key: SortKey; dir: 1 | -1 }>({ key: 'risk', dir: -1 });
  const [data, setData] = useState<ActivityResponse | null>(null);
  const [error, setError] = useState('');
  const [open, setOpen] = useState<StudentActivityRow | null>(null);

  const periodQuery = useMemo(() => {
    const p = new URLSearchParams({ period });
    if (period === 'custom') { if (from) p.set('from', from); if (to) p.set('to', to); }
    return p.toString();
  }, [period, from, to]);
  const query = `${periodQuery}&${filterQuery(filter)}`;

  useEffect(() => {
    if (period === 'custom' && !from) return;
    setData(null);
    api.get<{ success: boolean; data: ActivityResponse }>(`/admin/ceo/activity?${query}`, { token: token || undefined })
      .then((r) => { setData(r.data); setError(''); })
      .catch((e) => { setError((e as Error).message || t.error); setData(null); });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [query, token]);

  const rows = useMemo(() => {
    if (!data) return null;
    return [...data.students].sort((a, b) => {
      const va = sortValue(a, sort.key);
      const vb = sortValue(b, sort.key);
      if (va === null && vb === null) return 0;
      if (va === null) return 1;
      if (vb === null) return -1;
      const c = typeof va === 'string' ? va.localeCompare(vb as string, intlLocale(adminLocale)) : va - (vb as number);
      return c * sort.dir;
    });
  }, [data, sort, adminLocale]);

  const dur = (s: number) => duration(s, t.hoursShort, t.minutes);
  const seen = (iso: string | null) => (iso ? shortDate(iso) : t.never);
  const riskLabel = (r: StudentActivityRow) => ({ ok: t.riskOk, medium: t.riskMedium, high: t.riskHigh }[r.risk.level]);
  const courseLine = (r: StudentActivityRow) => r.courses
    .map((c) => `${getLocalized(c.course, 'title', adminLocale)} · ${c.group?.name || t.noGroup}`).join('; ');
  const close = useCallback(() => setOpen(null), []);

  const toggleSort = (key: SortKey) => setSort((s) => (s.key === key ? { key, dir: s.dir === 1 ? -1 : 1 } : { key, dir: key === 'name' ? 1 : -1 }));

  const exportCsv = () => {
    if (!rows || !data) return;
    const h = (s: number) => Math.round((s / 3600) * 100) / 100;
    downloadCsv(
      `activity-${data.range.from || 'all'}-${data.range.to}.csv`,
      [
        t.student, 'E-mail', t.course, `${t.totalTime} (h)`, `${t.web} (h)`, `${t.app} (h)`, t.activeDays, t.perDay,
        t.lastSeen, `${t.lastSeen} (${t.web})`, `${t.lastSeen} (${t.app})`,
        `${t.lessons} ${t.lessonsHint}`, `${t.lessons} %`, `${t.quizzes} %`, `${t.quizzes} ${t.passed}`,
        `${t.assignments} %`, `${t.assignments} ${t.submitted}`, `${t.assignments} ${t.overdue}`, `${t.assignments} ${t.pendingReview}`,
        t.aiQuestions, `${t.bugReports} ${t.bugsFound}`, t.bugReports, t.overall,
        `${t.attendance} %`, t.attPresent, t.attLate, t.attAbsent, t.attExcused, t.neverLoggedIn, t.risk,
      ],
      rows.map((r) => [
        r.student.name, r.student.email, courseLine(r), h(r.time.totalSeconds), h(r.time.webSeconds), h(r.time.mobileSeconds),
        r.time.activeDays, r.time.avgMinutesPerDay ?? '',
        r.time.lastSeenAt?.slice(0, 16).replace('T', ' ') ?? '', r.time.lastWebAt?.slice(0, 16).replace('T', ' ') ?? '', r.time.lastMobileAt?.slice(0, 16).replace('T', ' ') ?? '',
        `${r.lessons.completed}/${r.lessons.opened}`, r.lessons.percent ?? '', r.quizzes.avg ?? '', `${r.quizzes.passed}/${r.quizzes.total}`,
        r.assignments.avg ?? '', `${r.assignments.submitted}/${r.assignments.total}`, r.assignments.overdue, r.assignments.pendingReview,
        r.ai.questions, r.bugReports.found, r.bugReports.total, r.overall ?? '',
        r.attendance.percent ?? '', r.attendance.present, r.attendance.late, r.attendance.absent, r.attendance.excused,
        r.neverLoggedIn ? 1 : 0,
        [riskLabel(r), ...r.risk.reasons.map((x) => t[`risk_${x}`])].join('; '),
      ]),
    );
  };

  const Th = ({ k, children, className }: { k: SortKey; children: React.ReactNode; className?: string }) => (
    <th className={cn('px-3 py-3 font-medium', className)}>
      <button type="button" onClick={() => toggleSort(k)} className="inline-flex items-center gap-1 hover:text-gray-900 dark:hover:text-white">
        {children}
        {sort.key === k && (sort.dir === 1 ? <ArrowUp className="w-3 h-3" /> : <ArrowDown className="w-3 h-3" />)}
      </button>
    </th>
  );

  const TimeBar = ({ r }: { r: StudentActivityRow }) => {
    const total = r.time.totalSeconds;
    return (
      <div className="h-1.5 w-24 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden flex mt-1" aria-hidden>
        {total > 0 && <div className={WEB} style={{ width: `${(r.time.webSeconds / total) * 100}%` }} />}
        {total > 0 && <div className={APP} style={{ width: `${(r.time.mobileSeconds / total) * 100}%` }} />}
      </div>
    );
  };

  const RiskBadge = ({ r }: { r: StudentActivityRow }) => (
    <span
      className={cn('inline-block text-[11px] font-medium px-2 py-0.5 rounded-full whitespace-nowrap', RISK_BADGE[r.risk.level])}
      title={r.risk.reasons.map((x) => t[`risk_${x}`]).join(', ')}
    >
      {riskLabel(r)}
    </span>
  );

  const s = data?.summary;
  const showBugs = !!rows?.some((r) => r.bugReports.total > 0);

  return (
    <div className="max-w-7xl mx-auto space-y-5">
      <CeoPageHeader title={t.activityTitle} hint={t.activityHint}>
        <button
          type="button" onClick={exportCsv} disabled={!rows?.length}
          className="inline-flex items-center justify-center gap-2 text-sm px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-gray-700 dark:text-gray-200 hover:border-primary-500/50 disabled:opacity-50"
        >
          <Download className="w-4 h-4" /> {t.exportCsv}
        </button>
      </CeoPageHeader>

      <div className="flex flex-col sm:flex-row sm:flex-wrap gap-2">
        <select className={cn(sel, 'w-full sm:w-auto')} value={period} onChange={(e) => setPeriod(e.target.value as PeriodKey)} aria-label={t.period}>
          <option value="7d">{t.period7d}</option>
          <option value="30d">{t.period30d}</option>
          <option value="90d">{t.period90d}</option>
          <option value="all">{t.periodAll}</option>
          <option value="custom">{t.periodCustom}</option>
        </select>
        {period === 'custom' && (
          <div className="flex gap-2">
            <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} aria-label={t.from} className={cn(sel, 'flex-1 min-w-0')} />
            <input type="date" value={to} onChange={(e) => setTo(e.target.value)} aria-label={t.to} className={cn(sel, 'flex-1 min-w-0')} />
          </div>
        )}
        <select
          className={cn(sel, 'w-full sm:w-auto')} aria-label={t.sortBy}
          value={`${sort.key}:${sort.dir}`}
          onChange={(e) => { const [key, dir] = e.target.value.split(':'); setSort({ key: key as SortKey, dir: Number(dir) as 1 | -1 }); }}
        >
          <option value="risk:-1">{t.sortRisk}</option>
          <option value="time:-1">{t.sortTime}</option>
          <option value="attendance:1">{t.sortAttendance}</option>
          <option value="overall:1">{t.sortLow}</option>
          <option value="lastSeen:-1">{t.sortLastSeen}</option>
          <option value="name:1">{t.sortName}</option>
        </select>
      </div>
      <CeoFiltersBar value={filter} onChange={setFilter} />

      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      {s && (
        <div className="grid grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-3 sm:gap-4">
          <div className={card}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><Users className="w-4 h-4 text-primary-500" /> {t.activeInPeriod}</div>
            <p className="text-2xl sm:text-3xl font-bold text-gray-900 dark:text-white mt-2">{s.activeStudents}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{s.students} {t.ofStudents}</p>
          </div>
          <div className={card}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><Clock className="w-4 h-4 text-primary-500" /> {t.totalTime}</div>
            <p className="text-xl sm:text-2xl font-bold text-gray-900 dark:text-white mt-2">{dur(s.totalSeconds)}</p>
            <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 mt-2 overflow-hidden flex">
              {s.totalSeconds > 0 && <div className={WEB} style={{ width: `${(s.webSeconds / s.totalSeconds) * 100}%` }} />}
              {s.totalSeconds > 0 && <div className={APP} style={{ width: `${(s.mobileSeconds / s.totalSeconds) * 100}%` }} />}
            </div>
            <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1.5 flex flex-wrap gap-x-3">
              <span className="inline-flex items-center gap-1"><Globe className="w-3 h-3 text-indigo-600 dark:text-indigo-500" /> {dur(s.webSeconds)}</span>
              <span className="inline-flex items-center gap-1"><Smartphone className="w-3 h-3 text-emerald-700 dark:text-emerald-500" /> {dur(s.mobileSeconds)}</span>
            </p>
          </div>
          <div className={card}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><CalendarCheck className="w-4 h-4 text-emerald-700 dark:text-emerald-500" /> {t.avgAttendance}</div>
            <p className={cn('text-2xl sm:text-3xl font-bold mt-2', s.attendancePercent === null ? 'text-gray-900 dark:text-white' : attendanceClass(s.attendancePercent))}>{pct(s.attendancePercent)}</p>
          </div>
          <button type="button" onClick={() => setSort({ key: 'risk', dir: -1 })} className={cn(card, 'text-left hover:border-red-500/40 transition-colors')}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><AlertTriangle className="w-4 h-4 text-red-700 dark:text-red-400" /> {t.atRisk}</div>
            <p className={cn('text-2xl sm:text-3xl font-bold mt-2', s.atRisk ? 'text-red-700 dark:text-red-400' : 'text-gray-900 dark:text-white')}>{s.atRisk}</p>
          </button>
          <div className={card}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><UserX className="w-4 h-4 text-red-700 dark:text-red-400" /> {t.neverLoggedIn}</div>
            <p className={cn('text-2xl sm:text-3xl font-bold mt-2', s.neverLoggedIn ? 'text-red-700 dark:text-red-400' : 'text-gray-900 dark:text-white')}>{s.neverLoggedIn}</p>
          </div>
          <div className={card}>
            <div className="flex items-center gap-2 text-xs sm:text-sm text-gray-500 dark:text-gray-400"><ClipboardCheck className="w-4 h-4 text-amber-700 dark:text-amber-400" /> {t.pendingReviewTotal}</div>
            <p className={cn('text-2xl sm:text-3xl font-bold mt-2', s.pendingReview ? 'text-amber-700 dark:text-amber-400' : 'text-gray-900 dark:text-white')}>{s.pendingReview}</p>
          </div>
        </div>
      )}
      {s && s.unsplitSeconds > 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{t.splitNote}</p>}

      {rows === null ? (
        !error && <Loader2 className="w-6 h-6 animate-spin text-primary-500" />
      ) : rows.length === 0 ? (
        <p className="text-sm text-gray-500 dark:text-gray-400">{t.noStudents}</p>
      ) : (
        <>
          {/* Desktop: table */}
          <div className="hidden md:block bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="bg-gray-50 dark:bg-gray-900/60 text-xs text-gray-500 dark:text-gray-400 text-left">
                <tr>
                  <Th k="name" className="pl-4">{t.student}</Th>
                  <Th k="time">{t.time}</Th>
                  <Th k="lastSeen">{t.lastSeen}</Th>
                  <Th k="lessons">{t.lessons}</Th>
                  <Th k="quizzes">{t.quizzes}</Th>
                  <Th k="assignments">{t.assignments}</Th>
                  <Th k="ai">{t.aiQuestions}</Th>
                  {showBugs && <Th k="bugs">{t.bugReports}</Th>}
                  <Th k="overall">{t.overall}</Th>
                  <Th k="attendance">{t.attendance}</Th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {rows.map((r) => (
                  <tr
                    key={r.student.id} onClick={() => setOpen(r)}
                    className="cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/40 align-top"
                    tabIndex={0} onKeyDown={(e) => { if (e.key === 'Enter') setOpen(r); }}
                  >
                    <td className="pl-4 pr-3 py-3 max-w-[220px]">
                      <span className="flex flex-wrap items-center gap-x-2 gap-y-1">
                        <span className="text-gray-900 dark:text-white font-medium">{r.student.name}</span>
                        {r.risk.level !== 'ok' && <RiskBadge r={r} />}
                      </span>
                      {r.courses.map((c) => (
                        <span key={c.course.id} className="block text-[11px] text-gray-500 dark:text-gray-400 truncate">
                          {getLocalized(c.course, 'title', adminLocale)} · {c.group?.name || t.noGroup}
                        </span>
                      ))}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className="font-semibold text-gray-900 dark:text-white">{dur(r.time.totalSeconds)}</span>
                      <TimeBar r={r} />
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                        <Globe className="inline w-3 h-3 text-indigo-600 dark:text-indigo-500" /> {dur(r.time.webSeconds)} · <Smartphone className="inline w-3 h-3 text-emerald-700 dark:text-emerald-500" /> {dur(r.time.mobileSeconds)}
                      </span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">
                        {r.time.activeDays} {t.activeDays}{r.time.avgMinutesPerDay !== null ? ` · ${r.time.avgMinutesPerDay} ${t.perDay}` : ''}
                      </span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap text-xs text-gray-700 dark:text-gray-300">
                      {seen(r.time.lastSeenAt)}
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400"><Globe className="inline w-3 h-3" /> {seen(r.time.lastWebAt)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400"><Smartphone className="inline w-3 h-3" /> {seen(r.time.lastMobileAt)}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', scoreClass(r.lessons.percent))}>{pct(r.lessons.percent)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">{r.lessons.completed}/{r.lessons.opened}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', scoreClass(r.quizzes.avg))}>{pct(r.quizzes.avg)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">{r.quizzes.passed}/{r.quizzes.total} {t.passed}</span>
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', scoreClass(r.assignments.avg))}>{pct(r.assignments.avg)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400">{r.assignments.submitted}/{r.assignments.total} {t.done}</span>
                      {r.assignments.overdue > 0 && <span className="block text-[11px] text-red-700 dark:text-red-400">{r.assignments.overdue} {t.overdue}</span>}
                      {r.assignments.pendingReview > 0 && <span className="block text-[11px] text-amber-700 dark:text-amber-400">{r.assignments.pendingReview} {t.pendingReview}</span>}
                      {r.assignments.optionalTotal > 0 && <span className="block text-[11px] text-gray-500 dark:text-gray-400">{t.optionalN}: {r.assignments.optionalSubmitted}/{r.assignments.optionalTotal}</span>}
                    </td>
                    <td className="px-3 py-3 whitespace-nowrap font-semibold text-gray-900 dark:text-white">{r.ai.questions}</td>
                    {showBugs && (
                      <td className="px-3 py-3 whitespace-nowrap">
                        <span className="font-semibold text-gray-900 dark:text-white">{r.bugReports.found}</span>
                        <span className="block text-[11px] text-gray-500 dark:text-gray-400">{r.bugReports.found}/{r.bugReports.total} {t.bugsFound}</span>
                      </td>
                    )}
                    <td className="px-3 py-3"><span className={cn('text-lg font-semibold', scoreClass(r.overall))}>{r.overall === null ? '—' : Math.round(r.overall)}</span></td>
                    <td className="px-3 py-3 whitespace-nowrap">
                      <span className={cn('font-semibold', attendanceClass(r.attendance.percent))}>{pct(r.attendance.percent)}</span>
                      <span className="block text-[11px] text-gray-500 dark:text-gray-400" title={`${t.attPresent} / ${t.attLate} / ${t.attAbsent} / ${t.attExcused}`}>
                        <span className="text-emerald-700 dark:text-emerald-500">{r.attendance.present}</span> / <span className="text-amber-700 dark:text-amber-500">{r.attendance.late}</span> / <span className="text-red-700 dark:text-red-400">{r.attendance.absent}</span> / <span className="text-sky-700 dark:text-sky-500">{r.attendance.excused}</span>
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>

          {/* Mobile: cards */}
          <div className="md:hidden space-y-3">
            {rows.map((r) => (
              <button
                key={r.student.id} type="button" onClick={() => setOpen(r)}
                className="w-full text-left bg-white dark:bg-[#141927]/60 border border-gray-200 dark:border-gray-800/50 rounded-2xl p-4"
              >
                <div className="flex items-start justify-between gap-3">
                  <div className="min-w-0">
                    <p className="font-semibold text-gray-900 dark:text-white">{r.student.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{courseLine(r)}</p>
                  </div>
                  <RiskBadge r={r} />
                </div>
                <div className="mt-3">
                  <div className="flex items-baseline justify-between gap-2">
                    <span className="font-semibold text-gray-900 dark:text-white">{dur(r.time.totalSeconds)}</span>
                    <span className="text-[11px] text-gray-500 dark:text-gray-400">{t.lastSeen}: {seen(r.time.lastSeenAt)}</span>
                  </div>
                  <div className="h-1.5 rounded-full bg-gray-200 dark:bg-gray-800 overflow-hidden flex mt-1">
                    {r.time.totalSeconds > 0 && <div className={WEB} style={{ width: `${(r.time.webSeconds / r.time.totalSeconds) * 100}%` }} />}
                    {r.time.totalSeconds > 0 && <div className={APP} style={{ width: `${(r.time.mobileSeconds / r.time.totalSeconds) * 100}%` }} />}
                  </div>
                  <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-1">
                    <Globe className="inline w-3 h-3 text-indigo-600 dark:text-indigo-500" /> {dur(r.time.webSeconds)} · <Smartphone className="inline w-3 h-3 text-emerald-700 dark:text-emerald-500" /> {dur(r.time.mobileSeconds)} · {r.time.activeDays} {t.activeDays}
                  </p>
                </div>
                <div className="grid grid-cols-4 gap-2 mt-3 text-[11px] text-gray-500 dark:text-gray-400">
                  <div>{t.lessons}<span className={cn('block text-sm font-semibold', scoreClass(r.lessons.percent))}>{r.lessons.completed}/{r.lessons.opened}</span></div>
                  <div>{t.quizzes}<span className={cn('block text-sm font-semibold', scoreClass(r.quizzes.avg))}>{pct(r.quizzes.avg)}</span></div>
                  <div>{t.overall}<span className={cn('block text-sm font-semibold', scoreClass(r.overall))}>{r.overall === null ? '—' : Math.round(r.overall)}</span></div>
                  <div>{t.attendance}<span className={cn('block text-sm font-semibold', attendanceClass(r.attendance.percent))}>{pct(r.attendance.percent)}</span></div>
                </div>
                {r.assignments.overdue > 0 && <p className="text-[11px] text-red-700 dark:text-red-400 mt-2">{t.assignments}: {r.assignments.overdue} {t.overdue}</p>}
                <p className="text-[11px] text-gray-500 dark:text-gray-400 mt-2 flex flex-wrap gap-x-3">
                  {r.assignments.pendingReview > 0 && <span className="text-amber-700 dark:text-amber-400">{r.assignments.pendingReview} {t.pendingReview}</span>}
                  <span>{t.aiQuestions}: {r.ai.questions}</span>
                  {r.bugReports.total > 0 && <span>{t.bugReports}: {r.bugReports.found}/{r.bugReports.total}</span>}
                </p>
              </button>
            ))}
          </div>
        </>
      )}

      {open && <ActivityDrawer row={open} query={periodQuery + (filter.courseId ? `&courseId=${encodeURIComponent(filter.courseId)}` : '')} onClose={close} />}
    </div>
  );
}

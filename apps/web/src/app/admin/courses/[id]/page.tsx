'use client';

import { OptionalBadge } from '@/components/lms/OptionalBadge';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, Users, ListOrdered, FileQuestion, ClipboardList, UsersRound, Activity, Eye, Edit3, BookOpen,
  ExternalLink, Search, Loader2, FileText, Link2, Video, Bot,
} from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { openViewAs } from '@/lib/view-as';
import { apiGet, fmtDuration, fmtDateTime, scoreColor, card } from '@/components/lms/insights/shared';
import { ActivityCell, LastSeenCell } from '@/components/lms/insights/StudentActivityCard';
import { QuizStatsPanel } from '@/components/lms/insights/QuizStatsPanel';
import { AiTopicsSummary, AiConversationsPanel } from '@/components/lms/insights/AiConversations';
import { GroupLessonsManager } from '@/components/lms/GroupLessonsManager';
import TeacherGuideMarkdown from '@/components/shared/TeacherGuideMarkdown';
import type { LmsLocale } from '@/lib/lms-translations';

/**
 * Admin course overview: students, lessons & group access, quizzes, assignments, groups, activity.
 * Data: /api/admin/course-overview/:id/* (any admin role) + the teacher-LMS endpoints the admin may use
 * on every course (/api/teacher/courses/:id/..., /api/quizzes/..., /api/assignments/...).
 */

type Tab = 'students' | 'lessons' | 'quizzes' | 'assignments' | 'groups' | 'activity';
const TABS: Array<{ key: Tab; label: string; icon: React.ElementType }> = [
  { key: 'students', label: 'coTabStudents', icon: Users },
  { key: 'lessons', label: 'coTabLessons', icon: ListOrdered },
  { key: 'quizzes', label: 'coTabQuizzes', icon: FileQuestion },
  { key: 'assignments', label: 'coTabAssignments', icon: ClipboardList },
  { key: 'groups', label: 'coTabGroups', icon: UsersRound },
  { key: 'activity', label: 'coTabActivity', icon: Activity },
];

interface Viewer { role: string; canWrite: boolean; canViewAs: boolean; isSuperAdmin: boolean }

const btn = 'inline-flex items-center gap-2 px-3 py-2 rounded-xl text-sm font-medium border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800';
const viewAsBtn = 'inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-lg border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20 text-xs font-medium';
const th = 'px-3 py-2 text-left text-[11px] font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400';
const td = 'px-3 py-2.5 text-sm text-gray-700 dark:text-gray-300 align-middle';

export default function AdminCourseOverviewPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = params.id as string;
  const { adminLocale } = useAuthStore();
  const { t, tField, setLocale } = useLmsT();
  const [tab, setTab] = useState<Tab>('students');
  const [info, setInfo] = useState<any>(null);
  const [error, setError] = useState('');

  // Shared LMS components use the LMS locale: follow the admin panel language
  useEffect(() => {
    if (adminLocale && ['az', 'ru', 'en'].includes(adminLocale)) setLocale(adminLocale as LmsLocale);
  }, [adminLocale, setLocale]);

  useEffect(() => {
    const h = window.location.hash.replace('#', '') as Tab;
    if (TABS.some((x) => x.key === h)) setTab(h);
  }, []);
  const selectTab = (k: Tab) => {
    setTab(k);
    window.history.replaceState(null, '', `#${k}`);
  };

  useEffect(() => {
    apiGet(`/api/admin/course-overview/${courseId}`).then((r) => setInfo(r.data)).catch((e) => setError(e.message));
  }, [courseId]);

  const viewer: Viewer = info?.viewer || { role: 'EDITOR', canWrite: false, canViewAs: false, isSuperAdmin: false };

  if (error) return <div className={`${card} p-6 text-red-700 dark:text-red-400`}>{t('coLoadError')}: {error}</div>;
  if (!info) return <div className="space-y-4 animate-pulse"><div className="h-8 w-1/3 rounded bg-gray-200 dark:bg-gray-800" /><div className="h-64 rounded-2xl bg-gray-200 dark:bg-gray-800" /></div>;

  const c = info.course;
  const n = info.counts;

  return (
    <div className="space-y-6">
      <button onClick={() => router.push('/admin/courses')} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-500">
        <ArrowLeft className="w-4 h-4" /> {t('coBackToCourses')}
      </button>

      {/* Header */}
      <div className={`${card} p-5 sm:p-6`}>
        <div className="flex flex-col xl:flex-row xl:items-start gap-4">
          {c.image && <img src={c.image} alt="" className="w-20 h-20 rounded-xl object-cover hidden sm:block" />}
          <div className="flex-1 min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{tField(c, 'title')}</h1>
              {!c.isActive && <span className="px-2 py-0.5 rounded-full text-xs bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400">{t('courseInactive')}</span>}
              {!viewer.canWrite && <span className="px-2 py-0.5 rounded-full text-xs bg-amber-100 dark:bg-amber-900/30 text-amber-700 dark:text-amber-400">{t('readOnlyRole')}</span>}
            </div>
            <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">
              {t('coTeachers')}: {c.teachers.length ? c.teachers.map((x: any) => tField(x, 'name')).join(', ') : t('coNoTeachers')}
            </p>
            <div className="flex flex-wrap gap-x-4 gap-y-1 mt-2 text-xs text-gray-500 dark:text-gray-400">
              <span>{t('coCountStudents', { n: n.students, active: n.activeStudents })}</span>
              <span>{t('coCountLessons', { n: n.lessons, pub: n.publishedLessons })}</span>
              <span>{t('coCountQuizzes', { n: n.quizzes })}</span>
              <span>{t('coCountAssignments', { n: n.assignments })}</span>
              <span>{t('coCountGroups', { n: n.groups })}</span>
            </div>
          </div>
          <div className="flex flex-wrap gap-2">
            <Link href={`/admin/courses/${courseId}/edit`} className={btn}><Edit3 className="w-4 h-4" /> {t('coEdit')}</Link>
            <Link href={`/admin/courses/${courseId}/lessons`} className={btn}><BookOpen className="w-4 h-4" /> {t('coLessonsEditor')}</Link>
            <Link href={`/lms/teacher/courses/${courseId}`} className={btn}><ExternalLink className="w-4 h-4" /> {t('coTeacherLms')}</Link>
          </div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-1 overflow-x-auto border-b border-gray-200 dark:border-gray-800 -mx-1 px-1">
        {TABS.map(({ key, label, icon: Icon }) => (
          <button
            key={key}
            onClick={() => selectTab(key)}
            className={`shrink-0 inline-flex items-center gap-2 px-4 py-2 text-sm font-medium border-b-2 -mb-px ${tab === key ? 'border-primary-500 text-primary-600 dark:text-primary-300' : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'}`}
          >
            <Icon className="w-4 h-4" /> {t(label)}
          </button>
        ))}
      </div>

      {tab === 'students' && <StudentsTab courseId={courseId} viewer={viewer} />}
      {tab === 'lessons' && <LessonsTab courseId={courseId} viewer={viewer} />}
      {tab === 'quizzes' && <QuizzesTab courseId={courseId} />}
      {tab === 'assignments' && <AssignmentsTab courseId={courseId} />}
      {tab === 'groups' && <GroupsTab courseId={courseId} />}
      {tab === 'activity' && <ActivityTab courseId={courseId} viewer={viewer} />}
    </div>
  );
}

// ─── Students ────────────────────────────────────────────
function StudentsTab({ courseId, viewer }: { courseId: string; viewer: Viewer }) {
  const { t } = useLmsT();
  const router = useRouter();
  const [rows, setRows] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [q, setQ] = useState('');
  const [group, setGroup] = useState('all');

  useEffect(() => {
    apiGet(`/api/admin/course-overview/${courseId}/students`).then((r) => setRows(r.data)).catch((e) => { setError(e.message); setRows([]); });
  }, [courseId]);

  const groups = useMemo(() => {
    const m = new Map<string, string>();
    for (const r of rows || []) m.set(r.groupId ?? 'none', r.group?.name || t('glNoGroup'));
    return [...m.entries()];
  }, [rows, t]);

  const shown = (rows || []).filter((r) =>
    (group === 'all' || (r.groupId ?? 'none') === group)
    && (!q || `${r.student.name} ${r.student.email}`.toLowerCase().includes(q.toLowerCase())));

  if (!rows) return <Spinner />;
  return (
    <div className="space-y-3">
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      <div className="flex flex-col sm:flex-row gap-2">
        <label className="relative flex-1">
          <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-500 dark:text-gray-400" />
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('coSearchStudent')}
            className="w-full pl-9 pr-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-white" />
        </label>
        <select value={group} onChange={(e) => setGroup(e.target.value)}
          className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-white">
          <option value="all">{t('coAllGroups')}</option>
          {groups.map(([id, name]) => <option key={id} value={id}>{name}</option>)}
        </select>
      </div>
      {shown.length === 0 ? (
        <div className={`${card} p-8 text-center text-gray-500 dark:text-gray-400`}>{t('coNoStudents')}</div>
      ) : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[860px]">
            <thead className="border-b border-gray-200 dark:border-gray-800">
              <tr>
                <th className={th}>{t('coColStudent')}</th>
                <th className={th}>{t('coColGroup')}</th>
                <th className={th}>{t('coColProgress')}</th>
                <th className={th}>{t('coColTime7')}</th>
                <th className={th}>{t('coColLastSeen')}</th>
                <th className={th}>{t('coColLastResult')}</th>
                <th className={th} />
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {shown.map((r) => (
                <tr key={r.student.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40 cursor-pointer"
                  onClick={() => router.push(`/lms/teacher/courses/${courseId}/students/${r.student.id}`)}>
                  <td className={td}>
                    <p className="font-medium text-gray-900 dark:text-white">{r.student.name}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{r.student.email}</p>
                    {r.status !== 'ACTIVE' && <span className="text-[11px] text-amber-600">{r.status}</span>}
                  </td>
                  <td className={td}>{r.group?.name || (
                    <span className="inline-block px-2 py-0.5 rounded-full text-[11px] font-medium bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400">{t('glNoGroup')}</span>
                  )}</td>
                  <td className={td}>
                    <span className="font-semibold text-primary-600 dark:text-primary-300">{r.progress}%</span>
                    <span className="block text-[11px] text-gray-500 dark:text-gray-400">{t('progressOfOpen', { done: r.completedLessons, open: r.openLessons })}</span>
                  </td>
                  <td className={td}><ActivityCell activity={r.activity} /></td>
                  <td className={td}><LastSeenCell activity={r.activity} /></td>
                  <td className={td}>
                    {r.lastQuiz && (
                      <p className="text-xs"><span className={`font-semibold ${scoreColor(r.lastQuiz.score)}`}>{r.lastQuiz.score != null ? `${Math.round(r.lastQuiz.score)}%` : '—'}</span> <span className="text-gray-500 dark:text-gray-400">{r.lastQuiz.title}</span></p>
                    )}
                    {r.lastGrade && (
                      <p className="text-xs text-gray-500 dark:text-gray-400">{r.lastGrade.type}: <b className="text-gray-800 dark:text-gray-200">{r.lastGrade.value}/{r.lastGrade.maxValue}</b></p>
                    )}
                    {!r.lastQuiz && !r.lastGrade && <span className="text-gray-500 dark:text-gray-400">—</span>}
                  </td>
                  <td className={`${td} text-right whitespace-nowrap`} onClick={(e) => e.stopPropagation()}>
                    {viewer.canViewAs && (
                      <button className={viewAsBtn} title={t('vaViewAsHint')} onClick={() => openViewAs({ studentId: r.student.id })}>
                        <Eye className="w-3.5 h-3.5" /> {t('vaViewAsStudent')}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Lessons & access ────────────────────────────────────
const materialIcon = (type: string) => (type === 'VIDEO' ? Video : type === 'LINK' ? Link2 : FileText);

function LessonsTab({ courseId, viewer }: { courseId: string; viewer: Viewer }) {
  const { t } = useLmsT();
  const [selected, setSelected] = useState<string | null>(null);
  const [lessons, setLessons] = useState<Map<string, any> | null>(null);

  const loadLessons = useCallback(() => {
    if (lessons) return;
    apiGet(`/api/teacher/courses/${courseId}/lessons`)
      .then((r) => setLessons(new Map((r.data || []).map((l: any) => [l.id, l]))))
      .catch(() => setLessons(new Map()));
  }, [courseId, lessons]);

  const details = (lessonId: string) => {
    if (!lessons) return <Spinner />;
    const l = lessons.get(lessonId);
    if (!l) return null;
    return (
      <div className={`${card} p-4 space-y-4`}>
        <div>
          <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-2">{t('coMaterials')}</p>
          {l.materials?.length ? (
            <ul className="space-y-1">
              {l.materials.map((m: any) => {
                const Icon = materialIcon(m.type);
                return (
                  <li key={m.id}>
                    <a href={m.url} target="_blank" rel="noopener noreferrer" className="inline-flex items-center gap-2 text-sm text-primary-600 dark:text-primary-300 hover:underline">
                      <Icon className="w-4 h-4" /> {m.title} <span className="text-[11px] text-gray-500 dark:text-gray-400">{m.type}</span>
                    </a>
                  </li>
                );
              })}
            </ul>
          ) : <p className="text-sm text-gray-500 dark:text-gray-400">{t('coNoMaterials')}</p>}
        </div>
        <div>
          <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mb-2">{t('coTeacherGuide')}</p>
          {l.teacherGuide ? <TeacherGuideMarkdown content={l.teacherGuide} /> : <p className="text-sm text-gray-500 dark:text-gray-400">{t('coNoGuide')}</p>}
        </div>
      </div>
    );
  };

  return (
    <div className="space-y-3">
      <p className="text-xs text-gray-500 dark:text-gray-400">{t('coSelectLesson')}</p>
      <GroupLessonsManager
        courseId={courseId}
        readOnly={!viewer.canWrite}
        canViewAs={viewer.canViewAs}
        selectedLessonId={selected}
        onLessonClick={(id) => { loadLessons(); setSelected((s) => (s === id ? null : id)); }}
        renderLessonDetails={details}
      />
    </div>
  );
}

// ─── Quizzes ─────────────────────────────────────────────
function QuizzesTab({ courseId }: { courseId: string }) {
  const { t, tField } = useLmsT();
  const [rows, setRows] = useState<any[] | null>(null);
  const [open, setOpen] = useState<string | null>(null);
  useEffect(() => {
    apiGet(`/api/admin/course-overview/${courseId}/quizzes`).then((r) => setRows(r.data)).catch(() => setRows([]));
  }, [courseId]);

  if (open) {
    return (
      <div className="space-y-3">
        <button onClick={() => setOpen(null)} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-500"><ArrowLeft className="w-4 h-4" /> {t('coBackToList')}</button>
        <QuizStatsPanel courseId={courseId} quizId={open} />
      </div>
    );
  }
  if (!rows) return <Spinner />;
  if (!rows.length) return <div className={`${card} p-8 text-center text-gray-500 dark:text-gray-400`}>{t('coNoQuizzes')}</div>;
  return (
    <div className={`${card} overflow-x-auto`}>
      <table className="w-full min-w-[720px]">
        <thead className="border-b border-gray-200 dark:border-gray-800">
          <tr>
            <th className={th}>{t('coColQuiz')}</th>
            <th className={th}>{t('coColKind')}</th>
            <th className={th}>{t('coColLesson')}</th>
            <th className={th}>{t('coColQuestions')}</th>
            <th className={th}>{t('coColAttempts')}</th>
            <th className={th}>{t('coColAvg')}</th>
          </tr>
        </thead>
        <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
          {rows.map((q) => (
            <tr key={q.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40 cursor-pointer" onClick={() => setOpen(q.id)}>
              <td className={td}>
                <p className="font-medium text-gray-900 dark:text-white">{q.title}</p>
                {!(q.isPublished && q.isActive) && <span className="text-[11px] text-amber-600">{t('coQuizUnpublished')}</span>}
              </td>
              <td className={td}>{t(`coKind${q.kind}`)}</td>
              <td className={td}>{q.lesson ? <>{q.lessonNumber && <span className="font-mono text-xs text-gray-500 dark:text-gray-400 mr-1">{q.lessonNumber}</span>}{tField(q.lesson, 'title')}</> : '—'}</td>
              <td className={td}>{q.questions}</td>
              <td className={td}>{q.attempts} <span className="text-gray-500 dark:text-gray-400">({q.students})</span></td>
              <td className={`${td} font-semibold ${scoreColor(q.avgScore)}`}>{q.avgScore != null ? `${Math.round(q.avgScore)}%` : '—'}</td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

// ─── Assignments ─────────────────────────────────────────
function AssignmentsTab({ courseId }: { courseId: string }) {
  const { t, tField } = useLmsT();
  const [rows, setRows] = useState<any[] | null>(null);
  const [open, setOpen] = useState<any>(null);
  const [subs, setSubs] = useState<any[] | null>(null);
  useEffect(() => {
    apiGet(`/api/admin/course-overview/${courseId}/assignments`).then((r) => setRows(r.data)).catch(() => setRows([]));
  }, [courseId]);
  useEffect(() => {
    setSubs(null);
    if (!open) return;
    apiGet(`/api/assignments/courses/${courseId}/${open.id}`).then((r) => setSubs(r.data.submissions || [])).catch(() => setSubs([]));
  }, [courseId, open]);

  const grading = <Link href={`/lms/teacher/courses/${courseId}/assignments`} className={btn}><ExternalLink className="w-4 h-4" /> {t('coOpenGrading')}</Link>;

  if (open) {
    return (
      <div className="space-y-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <button onClick={() => setOpen(null)} className="flex items-center gap-2 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-500"><ArrowLeft className="w-4 h-4" /> {t('coBackToList')}</button>
          {grading}
        </div>
        <div className={`${card} p-4`}>
          <h3 className="font-bold text-gray-900 dark:text-white">{open.title}</h3>
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t('coSubmissions')}: {open.submitted} · {t('coColUnchecked')}: {open.unchecked} · {t('coColGraded')}: {open.graded}</p>
        </div>
        {!subs ? <Spinner /> : subs.length === 0 ? <div className={`${card} p-6 text-center text-gray-500 dark:text-gray-400`}>{t('coNoSubmissions')}</div> : (
          <div className={`${card} overflow-x-auto`}>
            <table className="w-full min-w-[560px]">
              <thead className="border-b border-gray-200 dark:border-gray-800">
                <tr><th className={th}>{t('coColStudent')}</th><th className={th}>{t('coColStatus')}</th><th className={th}>{t('coColGrade')}</th><th className={th}>{t('coColDate')}</th></tr>
              </thead>
              <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                {subs.map((s) => (
                  <tr key={s.id}>
                    <td className={td}><p className="font-medium text-gray-900 dark:text-white">{s.student?.name}</p><p className="text-xs text-gray-500 dark:text-gray-400">{s.student?.email}</p></td>
                    <td className={td}>
                      {s.status}
                      {s.gradedByAi && (
                        <span title={t('aiGradedTitle')} className="ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">{t('aiGradedBadge')}</span>
                      )}
                      {!s.gradedByAi && s.aiState === 'FAILED' && (
                        <span className="ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300">{t('aiFailedBadge')}</span>
                      )}
                      {!s.gradedByAi && (s.gradedByType === 'admin' || s.gradedByType === 'teacher') && (
                        <span className="block text-[10px] text-gray-500 dark:text-gray-400">{t('gradedByLabel')}: {t(s.gradedByType === 'admin' ? 'gradedByAdmin' : 'gradedByTeacher')}</span>
                      )}
                    </td>
                    <td className={td}>{s.grade != null ? `${s.grade}/${open.maxScore}` : '—'}</td>
                    <td className={td}>{fmtDateTime(s.submittedAt || s.updatedAt)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    );
  }
  if (!rows) return <Spinner />;
  return (
    <div className="space-y-3">
      <div className="flex justify-end">{grading}</div>
      {!rows.length ? <div className={`${card} p-8 text-center text-gray-500 dark:text-gray-400`}>{t('coNoAssignments')}</div> : (
        <div className={`${card} overflow-x-auto`}>
          <table className="w-full min-w-[720px]">
            <thead className="border-b border-gray-200 dark:border-gray-800">
              <tr>
                <th className={th}>{t('coColAssignment')}</th><th className={th}>{t('coColLesson')}</th><th className={th}>{t('coColDue')}</th>
                <th className={th}>{t('coColSubmitted')}</th><th className={th}>{t('coColUnchecked')}</th><th className={th}>{t('coColGraded')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {rows.map((a) => (
                <tr key={a.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/40 cursor-pointer" onClick={() => setOpen(a)}>
                  <td className={td}><p className="font-medium text-gray-900 dark:text-white">{a.title}{a.isOptional && <OptionalBadge className="ml-1.5 align-middle" />}</p></td>
                  <td className={td}>{a.lesson ? tField(a.lesson, 'title') : '—'}</td>
                  <td className={td}>{a.dueDate ? new Date(a.dueDate).toLocaleDateString() : '—'}</td>
                  <td className={td}>{a.submitted}</td>
                  <td className={`${td} ${a.unchecked ? 'font-semibold text-amber-600' : ''}`}>{a.unchecked}</td>
                  <td className={td}>{a.graded}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ─── Groups ──────────────────────────────────────────────
function GroupsTab({ courseId }: { courseId: string }) {
  const { t } = useLmsT();
  const [groups, setGroups] = useState<any[] | null>(null);
  useEffect(() => {
    apiGet(`/api/teacher/courses/${courseId}/lesson-groups`).then((r) => setGroups(r.data)).catch(() => setGroups([]));
  }, [courseId]);
  return (
    <div className="space-y-3">
      <div className={`${card} p-4 flex flex-wrap items-center justify-between gap-3`}>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('coGroupsHint')}</p>
        <Link href={`/admin/courses/${courseId}/groups`} className={btn}><UsersRound className="w-4 h-4" /> {t('coManageGroups')}</Link>
      </div>
      {!groups ? <Spinner /> : groups.length === 0 ? (
        <div className={`${card} p-6 text-center text-sm text-amber-600`}>{t('glNoGroupsInCourse')}</div>
      ) : (
        <div className="grid sm:grid-cols-2 lg:grid-cols-3 gap-3">
          {groups.map((g) => (
            <div key={g.id} className={`${card} p-4`}>
              <p className="font-medium text-gray-900 dark:text-white">
                {g.name}
                {g.selfPaced && (
                  <span title={t('selfPacedGroupHint')} className="ml-1.5 px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">{t('selfPacedBadge')}</span>
                )}
              </p>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{t('glStudentsCount', { n: g.studentCount })}</p>
              {(g.startDate || g.endDate) && (
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">
                  {g.startDate ? new Date(g.startDate).toLocaleDateString() : '—'} – {g.endDate ? new Date(g.endDate).toLocaleDateString() : '—'}
                </p>
              )}
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

// ─── Activity ────────────────────────────────────────────
function ActivityTab({ courseId, viewer }: { courseId: string; viewer: Viewer }) {
  const { t, tField } = useLmsT();
  const [days, setDays] = useState(14);
  const [group, setGroup] = useState('all');
  const [groups, setGroups] = useState<any[]>([]);
  const [data, setData] = useState<any>(null);
  const [showFull, setShowFull] = useState(false);

  useEffect(() => {
    apiGet(`/api/teacher/courses/${courseId}/lesson-groups`).then((r) => setGroups(r.data || [])).catch(() => {});
  }, [courseId]);
  useEffect(() => {
    setData(null);
    apiGet(`/api/admin/course-overview/${courseId}/activity?days=${days}&groupId=${group}`).then((r) => setData(r.data)).catch(() => setData({ daily: [], topLessons: [], totals: { active: 0, passive: 0, total: 0 }, students: 0 }));
  }, [courseId, days, group]);

  const max = Math.max(1, ...(data?.daily || []).map((d: any) => d.total));
  const sel = 'px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-900 text-sm text-gray-900 dark:text-white';

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap gap-2">
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={sel} aria-label={t('coActDays')}>
          {[7, 14, 30, 90].map((d) => <option key={d} value={d}>{t('coActDaysN', { n: d })}</option>)}
        </select>
        <select value={group} onChange={(e) => setGroup(e.target.value)} className={sel}>
          <option value="all">{t('coAllGroups')}</option>
          {groups.map((g) => <option key={g.id} value={g.id}>{g.name}</option>)}
          <option value="none">{t('glNoGroup')}</option>
        </select>
      </div>

      {!data ? <Spinner /> : (
        <div className="grid lg:grid-cols-3 gap-4">
          <div className={`${card} p-5 lg:col-span-2`}>
            <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('coActTotal')}</p>
            <p className="text-2xl font-bold text-primary-600 dark:text-primary-300 mt-1">{fmtDuration(data.totals.total)}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400">
              {t('coActActive')} {fmtDuration(data.totals.active)} · {t('coActPassive')} {fmtDuration(data.totals.passive)} · {t('coActStudents', { n: data.students })}
            </p>
            <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase mt-4 mb-2">{t('coActByDay')}</p>
            {data.totals.total === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">{t('coActNoData')}</p> : (
              <div className="flex items-end gap-1 h-40" role="img" aria-label={t('coActByDay')}>
                {data.daily.map((d: any) => (
                  <div key={d.date} className="flex-1 flex flex-col justify-end h-full group relative"
                    title={`${d.date}: ${fmtDuration(d.total)} (${t('coActActive')} ${fmtDuration(d.active)}) · ${t('coActStudents', { n: d.students })}`}>
                    <div className="w-full rounded-t bg-primary-300 dark:bg-primary-800" style={{ height: `${(d.passive / max) * 100}%` }} />
                    <div className="w-full bg-primary-600" style={{ height: `${(d.active / max) * 100}%` }} />
                  </div>
                ))}
              </div>
            )}
            {data.daily.length > 0 && data.totals.total > 0 && (
              <div className="flex justify-between text-[10px] text-gray-500 dark:text-gray-400 mt-1">
                <span>{data.daily[0].date}</span><span>{data.daily[data.daily.length - 1].date}</span>
              </div>
            )}
          </div>
          <div className={`${card} p-5`}>
            <p className="text-sm font-semibold text-gray-900 dark:text-white mb-3">{t('coActTopLessons')}</p>
            {data.topLessons.length === 0 ? <p className="text-sm text-gray-500 dark:text-gray-400">{t('coActNoData')}</p> : (
              <ol className="space-y-2">
                {data.topLessons.map((l: any) => (
                  <li key={l.lessonId} className="flex items-center justify-between gap-2 text-sm">
                    <span className="min-w-0 truncate text-gray-800 dark:text-gray-200">
                      {l.number && <span className="font-mono text-xs text-gray-500 dark:text-gray-400 mr-1">{l.number}</span>}
                      {l.lesson ? tField(l.lesson, 'title') : l.lessonId}
                    </span>
                    <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{t('coActViews', { n: l.views })}</span>
                  </li>
                ))}
              </ol>
            )}
          </div>
        </div>
      )}

      <AiTopicsSummary courseId={courseId} />
      {viewer.isSuperAdmin && (
        <div className="space-y-3">
          <button onClick={() => setShowFull((v) => !v)} className={btn}><Bot className="w-4 h-4" /> {t('coAiFull')}</button>
          {showFull && <AiConversationsPanel fixedCourseId={courseId} />}
        </div>
      )}
    </div>
  );
}

function Spinner() {
  return <div className="flex justify-center py-10"><Loader2 className="w-6 h-6 animate-spin text-primary-600" /></div>;
}

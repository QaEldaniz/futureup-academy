'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback } from 'react';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { openViewAs } from '@/lib/view-as';
import {
  Eye, ArrowUp, ArrowDown, GripVertical, Lock, Unlock, Loader2, RotateCcw, ChevronsDown, SkipForward,
  GraduationCap, Dumbbell, EyeOff, Users, ChevronDown, ChevronRight, CalendarClock, X,
} from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

// selfPaced: «Самостоятельное обучение» — teachers see it read-only, without students (studentCount null)
interface GroupInfo { id: string; name: string; isDefault: boolean; studentCount: number | null; startDate?: string | null; endDate?: string | null; selfPaced?: boolean }
interface MemberRow { id: string; name: string; email: string; status: string; progress: number }
interface LessonRow {
  lessonId: string; index: number; position: number; number: string; courseOrder: number;
  titleAz: string; titleRu: string; titleEn: string; isPublished: boolean;
  openedAt: string | null;
  /** Deadline of the lesson's assignments for this group (null = none). */
  dueAt: string | null;
  counts: { materials: number; assignments: number; quizzes: number };
}
interface ExamRow { quizId: string; title: string; isPublished: boolean; questions: number; openedAt: string | null }
interface TrainerRow { quizId: string; title: string; isPublished: boolean; questions: number; availableQuestions: number }
interface GroupState { lessons: LessonRow[]; exams: ExamRow[]; trainers: TrainerRow[]; openCount: number; total: number }

/**
 * Per-group lesson order and access ("Уроки группы"): used by the teacher LMS page and by the admin
 * course overview (/admin/courses/[id], "Lessons & access"). API: /api/teacher/courses/:courseId/lesson-groups/*
 * (teachers: own courses; ADMIN/SUPER_ADMIN: any course; EDITOR: read-only — pass `readOnly`).
 */
export interface GroupLessonsManagerProps {
  courseId: string;
  /** Hide every change control (EDITOR role). The API refuses writes anyway. */
  readOnly?: boolean;
  /** Show "View as a student of the group" (teacher / ADMIN / SUPER_ADMIN). */
  canViewAs?: boolean;
  /** Lesson title click (the admin overview shows the lesson plan and materials). */
  onLessonClick?: (lessonId: string) => void;
  selectedLessonId?: string | null;
  /** Rendered under a lesson row when it is selected. */
  renderLessonDetails?: (lessonId: string) => React.ReactNode;
}

export function GroupLessonsManager({
  courseId, readOnly: readOnlyProp = false, canViewAs: canViewAsProp = false, onLessonClick, selectedLessonId, renderLessonDetails,
}: GroupLessonsManagerProps) {
  const { token, user } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const [groups, setGroups] = useState<GroupInfo[]>([]);
  const [groupId, setGroupId] = useState<string>('');
  const [state, setState] = useState<GroupState | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [dragId, setDragId] = useState<string | null>(null);
  const [overId, setOverId] = useState<string | null>(null);
  // Deadline editor: lesson being edited + "YYYY-MM-DD" draft (Baku calendar day; the API sets 23:59:59 Baku)
  const [dueEdit, setDueEdit] = useState<{ lessonId: string; value: string } | null>(null);

  const base = `${API_URL}/api/teacher/courses/${courseId}/lesson-groups`;
  // A self-paced group is managed by the administration: read-only for teachers, no student list
  const currentGroup = groups.find((g) => g.id === groupId);
  const selfPacedLocked = !!currentGroup?.selfPaced && user?.type !== 'admin';
  const readOnly = readOnlyProp || selfPacedLocked;
  const canViewAs = canViewAsProp && !selfPacedLocked;
  const dateLocale = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';

  useEffect(() => {
    if (!token || !courseId) return;
    authFetch(base, { headers })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) {
          // Real groups only (there is no default group): start with the first group that has students
          const list: GroupInfo[] = (d.data || []).filter((g: GroupInfo) => !g.isDefault);
          setGroups(list);
          const first = list.find((g) => !g.selfPaced && (g.studentCount ?? 0) > 0) || list.find((g) => (g.studentCount ?? 0) > 0) || list[0];
          if (first) setGroupId((g) => g || first.id);
        } else setError(d.message || t('glError'));
      })
      .catch(() => setError(t('glError')))
      .finally(() => setLoading(false));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [token, courseId]);

  const load = useCallback(async () => {
    if (!groupId) return;
    const r = await authFetch(`${base}/${groupId}`, { headers });
    const d = await r.json();
    if (d.success) setState(d.data);
    else setError(d.message || t('glError'));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, token]);

  useEffect(() => { setState(null); load(); }, [load]);

  // Read-only list of the group's students (groups are managed in the admin panel)
  const [members, setMembers] = useState<MemberRow[] | null>(null);
  const [showMembers, setShowMembers] = useState(false);
  useEffect(() => {
    setMembers(null);
    if (!groupId || !showMembers) return;
    authFetch(`${base}/${groupId}/students`, { headers })
      .then((r) => r.json())
      .then((d) => setMembers(d.success ? d.data : []))
      .catch(() => setMembers([]));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupId, showMembers, token]);

  const act = async (path: string, method: 'POST' | 'PUT', body?: unknown) => {
    setBusy(true);
    setError(null);
    try {
      const r = await authFetch(`${base}/${groupId}${path}`, { method, headers, body: JSON.stringify(body ?? {}) });
      const d = await r.json();
      if (d.success) setState(d.data);
      else setError(d.message || t('glError'));
    } catch {
      setError(t('glError'));
    } finally {
      setBusy(false);
    }
  };

  const saveOrder = (ids: string[]) => {
    if (!state) return;
    // optimistic reorder
    const byId = new Map(state.lessons.map((l) => [l.lessonId, l]));
    setState({ ...state, lessons: ids.map((id, i) => ({ ...byId.get(id)!, index: i + 1 })) });
    act('/order', 'PUT', { lessonIds: ids });
  };

  const move = (idx: number, dir: -1 | 1) => {
    if (!state) return;
    const ids = state.lessons.map((l) => l.lessonId);
    const j = idx + dir;
    if (j < 0 || j >= ids.length) return;
    [ids[idx], ids[j]] = [ids[j], ids[idx]];
    saveOrder(ids);
  };

  const onDrop = (targetId: string) => {
    if (!state || !dragId || dragId === targetId) return;
    const ids = state.lessons.map((l) => l.lessonId).filter((id) => id !== dragId);
    const to = ids.indexOf(targetId);
    const from = state.lessons.findIndex((l) => l.lessonId === dragId);
    const targetIdx = state.lessons.findIndex((l) => l.lessonId === targetId);
    // dropping on a row below inserts after it, above inserts before it
    ids.splice(from < targetIdx ? to + 1 : to, 0, dragId);
    saveOrder(ids);
  };

  const fmt = (d: string) => new Date(d).toLocaleDateString(dateLocale, { day: 'numeric', month: 'short', year: 'numeric' });
  // Deadlines are Baku end-of-day instants: always shown in Baku time
  const fmtDue = (d: string) => new Date(d).toLocaleString(dateLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit', timeZone: 'Asia/Baku' });
  const bakuDay = (d: string) => new Date(new Date(d).getTime() + 4 * 3600_000).toISOString().slice(0, 10);
  const saveDue = async (lessonId: string, dueAt: string | null) => {
    await act(`/lessons/${lessonId}/due`, 'PUT', { dueAt });
    setDueEdit(null);
  };

  if (loading) {
    return <div className="animate-pulse space-y-4"><div className="h-8 bg-gray-200 dark:bg-gray-700 rounded w-1/3" /><div className="h-96 bg-gray-200 dark:bg-gray-700 rounded-2xl" /></div>;
  }

  const groupName = (g: GroupInfo) => g.name;

  if (!error && groups.length === 0) {
    return (
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-2">
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('groupLessons')}</h1>
        <p className="text-sm text-amber-600" data-testid="gl-no-groups">{t('glNoGroupsInCourse')}</p>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-4">
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('groupLessons')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('groupLessonsHint')}</p>
        </div>
        <div className="flex flex-col xl:flex-row xl:items-end gap-3">
          <label className="flex-1 max-w-md">
            <span className="block text-xs font-medium text-gray-500 dark:text-gray-400 mb-1">{t('glGroup')}</span>
            <select
              value={groupId}
              onChange={(e) => setGroupId(e.target.value)}
              className="w-full px-3 py-2.5 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white"
            >
              {groups.map((g) => (
                <option key={g.id} value={g.id}>
                  {groupName(g)}{g.selfPaced ? ` · ${t('selfPacedBadge')}` : ''}{g.studentCount !== null ? ` — ${t('glStudentsCount', { n: g.studentCount })}` : ''}
                </option>
              ))}
            </select>
          </label>
          {state && (
            <div className="flex flex-wrap gap-2">
              {canViewAs && (
                <button
                  onClick={() => {
                    const g = groups.find((x) => x.id === groupId);
                    if (g && g.studentCount === 0) { setError(t('vaGroupEmpty')); return; }
                    openViewAs({ courseId, groupId });
                  }}
                  title={t('vaViewAsHint')}
                  className="inline-flex items-center gap-2 px-4 py-2.5 border border-amber-300 dark:border-amber-700 text-amber-700 dark:text-amber-300 hover:bg-amber-50 dark:hover:bg-amber-900/20 rounded-xl text-sm font-medium">
                  <Eye className="w-4 h-4" /> {t('vaViewAsGroupStudent')}
                </button>
              )}
              {!readOnly && <>
              <button disabled={busy} onClick={() => act('/open', 'POST', { next: true })}
                className="inline-flex items-center gap-2 px-4 py-2.5 bg-primary-600 hover:bg-primary-700 disabled:opacity-50 text-white rounded-xl text-sm font-semibold">
                <SkipForward className="w-4 h-4" /> {t('glOpenNext')}
              </button>
              <button disabled={busy} onClick={() => { if (confirm(t('glResetConfirm'))) act('/order/reset', 'POST'); }}
                className="inline-flex items-center gap-2 px-4 py-2.5 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 rounded-xl text-sm font-medium text-gray-700 dark:text-gray-300">
                <RotateCcw className="w-4 h-4" /> {t('glResetOrder')}
              </button>
              <button disabled={busy || state.openCount === 0} onClick={() => { if (confirm(t('glCloseAllConfirm'))) act('/close', 'POST', { all: true }); }}
                className="inline-flex items-center gap-2 px-4 py-2.5 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50 rounded-xl text-sm font-medium text-gray-700 dark:text-gray-300">
                <Lock className="w-4 h-4" /> {t('glCloseAll')}
              </button>
              </>}
            </div>
          )}
        </div>
        {state && (
          <div className="flex flex-wrap items-center gap-3 text-sm">
            <span className="px-3 py-1 rounded-full bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 font-medium">
              {t('glOpenCount', { open: state.openCount, total: state.total })}
            </span>
            {readOnly
              ? <span className="text-amber-600 text-xs">{t('readOnlyRole')}</span>
              : <span className="text-gray-500 dark:text-gray-400 text-xs">{t('glDragHint')}</span>}
            {busy && <Loader2 className="w-4 h-4 animate-spin text-primary-600" />}
          </div>
        )}
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        {currentGroup?.selfPaced && (
          <p className="text-xs rounded-xl px-3 py-2 bg-violet-50 text-violet-800 dark:bg-violet-500/10 dark:text-violet-300">
            <span className="font-semibold">{t('selfPacedBadge')}.</span> {t('selfPacedGroupHint')}
          </p>
        )}
        {!selfPacedLocked && <div className="border-t border-gray-100 dark:border-gray-800 pt-3">
          <button onClick={() => setShowMembers((v) => !v)} className="inline-flex items-center gap-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:text-primary-600">
            {showMembers ? <ChevronDown className="w-4 h-4" /> : <ChevronRight className="w-4 h-4" />}
            <Users className="w-4 h-4" /> {t('glMembers')}
            {(() => { const g = groups.find((x) => x.id === groupId); return g ? <span className="text-gray-500 dark:text-gray-400 font-normal">({g.studentCount})</span> : null; })()}
          </button>
          {showMembers && (
            <div className="mt-3 space-y-2">
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('glMembersHint')}</p>
              {(() => {
                const g = groups.find((x) => x.id === groupId);
                return g && (g.startDate || g.endDate) ? (
                  <p className="text-xs text-gray-500 dark:text-gray-400">{t('glGroupDates', { from: g.startDate ? fmt(g.startDate) : '—', to: g.endDate ? fmt(g.endDate) : '—' })}</p>
                ) : null;
              })()}
              {members === null ? (
                <Loader2 className="w-4 h-4 animate-spin text-primary-600" />
              ) : members.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('glNoMembers')}</p>
              ) : (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                  {members.map((m) => (
                    <div key={m.id} className="flex items-center justify-between gap-2 px-3 py-2 rounded-xl bg-gray-50 dark:bg-gray-800/60">
                      <div className="min-w-0">
                        <p className="text-sm text-gray-900 dark:text-white truncate">{m.name}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{m.email}</p>
                      </div>
                      <span className="text-xs font-semibold text-primary-600 shrink-0">{m.progress}%</span>
                    </div>
                  ))}
                </div>
              )}
            </div>
          )}
        </div>}
      </div>

      {!state ? (
        <div className="flex justify-center py-12"><Loader2 className="w-6 h-6 animate-spin text-primary-600" /></div>
      ) : (
        <>
          {/* Exams & trainers */}
          <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5">
              <h2 className="font-bold text-gray-900 dark:text-white flex items-center gap-2"><GraduationCap className="w-5 h-5 text-secondary-600" /> {t('glExams')}</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400 mt-1 mb-3">{t('glExamsHint')}</p>
              {state.exams.length === 0 ? (
                <p className="text-sm text-gray-500 dark:text-gray-400">{t('glNoExams')}</p>
              ) : (
                <div className="space-y-2">
                  {state.exams.map((e) => (
                    <div key={e.quizId} className="flex items-center justify-between gap-3 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60">
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{e.title}</p>
                        <p className="text-xs text-gray-500 dark:text-gray-400">
                          {e.openedAt ? t('glOpenedSince', { date: fmt(e.openedAt) }) : t('glClosed')}
                          {!e.isPublished && <> · {t('glUnpublished')}</>}
                        </p>
                      </div>
                      <button
                        role="switch"
                        aria-checked={!!e.openedAt}
                        disabled={busy || readOnly}
                        onClick={() => act(`/quizzes/${e.quizId}/${e.openedAt ? 'close' : 'open'}`, 'POST')}
                        className={`relative shrink-0 w-11 h-6 rounded-full transition-colors disabled:opacity-50 ${e.openedAt ? 'bg-green-500' : 'bg-gray-300 dark:bg-gray-600'}`}
                        title={e.openedAt ? t('glClose') : t('glOpen')}
                      >
                        <span className={`absolute top-0.5 w-5 h-5 bg-white rounded-full shadow transition-all ${e.openedAt ? 'left-[22px]' : 'left-0.5'}`} />
                      </button>
                    </div>
                  ))}
                </div>
              )}
            </div>
            {state.trainers.length > 0 && (
              <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5">
                <h2 className="font-bold text-gray-900 dark:text-white flex items-center gap-2 mb-3"><Dumbbell className="w-5 h-5 text-primary-600" /> {t('glTrainers')}</h2>
                <div className="space-y-2">
                  {state.trainers.map((tr) => (
                    <div key={tr.quizId} className="p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60">
                      <p className="text-sm font-medium text-gray-900 dark:text-white">{tr.title}</p>
                      <p className="text-xs text-gray-500 dark:text-gray-400">{t('glTrainerAvailable', { n: tr.availableQuestions, total: tr.questions })}</p>
                    </div>
                  ))}
                </div>
              </div>
            )}
          </div>

          {/* Lessons */}
          <div className="space-y-2">
            {state.lessons.map((l, idx) => {
              const open = !!l.openedAt;
              return (
                <div key={l.lessonId} className="space-y-2">
                <div
                  draggable={!busy && !readOnly}
                  onDragStart={(e) => { setDragId(l.lessonId); e.dataTransfer.effectAllowed = 'move'; }}
                  onDragEnd={() => { setDragId(null); setOverId(null); }}
                  onDragOver={(e) => { if (dragId && !readOnly) { e.preventDefault(); setOverId(l.lessonId); } }}
                  onDrop={(e) => { e.preventDefault(); onDrop(l.lessonId); setDragId(null); setOverId(null); }}
                  className={`flex items-center gap-3 bg-white dark:bg-gray-900 rounded-xl border p-3 transition-all ${
                    overId === l.lessonId && dragId !== l.lessonId ? 'border-primary-400 ring-2 ring-primary-200 dark:ring-primary-900' : 'border-gray-200 dark:border-gray-800'
                  } ${dragId === l.lessonId ? 'opacity-50' : ''}`}
                >
                  <GripVertical className="w-4 h-4 text-gray-700 dark:text-gray-300 cursor-grab shrink-0 hidden sm:block" />
                  {!readOnly && <div className="flex flex-col shrink-0">
                    <button disabled={busy || idx === 0} onClick={() => move(idx, -1)} title={t('glMoveUp')} aria-label={t('glMoveUp')}
                      className="p-0.5 text-gray-500 dark:text-gray-400 hover:text-primary-600 disabled:opacity-30"><ArrowUp className="w-4 h-4" /></button>
                    <button disabled={busy || idx === state.lessons.length - 1} onClick={() => move(idx, 1)} title={t('glMoveDown')} aria-label={t('glMoveDown')}
                      className="p-0.5 text-gray-500 dark:text-gray-400 hover:text-primary-600 disabled:opacity-30"><ArrowDown className="w-4 h-4" /></button>
                  </div>}
                  <span className="w-8 text-xs text-gray-500 dark:text-gray-400 text-right shrink-0">{idx + 1}.</span>
                  <span className={`shrink-0 px-2 py-0.5 rounded-md text-xs font-mono font-semibold ${open ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400'}`}>
                    {l.number}
                  </span>
                  <div className="flex-1 min-w-0">
                    {onLessonClick ? (
                      <button type="button" onClick={() => onLessonClick(l.lessonId)}
                        className={`block max-w-full text-left text-sm font-medium truncate hover:underline ${selectedLessonId === l.lessonId ? 'text-primary-600 dark:text-primary-300' : 'text-gray-900 dark:text-white'}`}>
                        {tField(l, 'title')}
                      </button>
                    ) : (
                      <p className="text-sm font-medium text-gray-900 dark:text-white truncate">{tField(l, 'title')}</p>
                    )}
                    <p className="text-xs text-gray-500 dark:text-gray-400 flex flex-wrap items-center gap-x-2">
                      <span className={open ? 'text-green-700 dark:text-green-400' : ''}>
                        {open ? t('glOpenedSince', { date: fmt(l.openedAt!) }) : t('glClosed')}
                      </span>
                      {!l.isPublished && (
                        <span className="inline-flex items-center gap-1 text-amber-600" title={t('glUnpublishedHint')}>
                          <EyeOff className="w-3 h-3" /> {t('glUnpublished')}
                        </span>
                      )}
                      {l.index !== l.courseOrder && <span className="text-gray-500 dark:text-gray-400">{t('glCourseOrder', { n: l.courseOrder })}</span>}
                      {open && (
                        <span className={`inline-flex items-center gap-1 ${l.dueAt && new Date(l.dueAt) < new Date() ? 'text-red-700 dark:text-red-400' : ''}`}
                          title={t('glDueHint')} data-testid="gl-due">
                          <CalendarClock className="w-3 h-3" />
                          {l.dueAt ? t('glDue', { date: fmtDue(l.dueAt) }) : t('glNoDue')}
                          {l.dueAt && new Date(l.dueAt) < new Date() && <> ({t('glDuePassed')})</>}
                          {!readOnly && (
                            <button type="button" disabled={busy} data-testid="gl-due-edit"
                              onClick={() => setDueEdit(dueEdit?.lessonId === l.lessonId ? null : { lessonId: l.lessonId, value: l.dueAt ? bakuDay(l.dueAt) : '' })}
                              className="text-primary-600 dark:text-primary-300 hover:underline disabled:opacity-50">
                              {l.dueAt ? t('glEditDue') : t('glSetDue')}
                            </button>
                          )}
                        </span>
                      )}
                      <a href={`/lms/teacher/courses/${courseId}/lessons/${l.lessonId}?group=${encodeURIComponent(groupId)}`}
                        className="text-primary-600 dark:text-primary-300 hover:underline" data-testid="gl-open-lesson-view">
                        {t('liveOpenLesson')}
                      </a>
                    </p>
                  </div>
                  {!readOnly && <div className="flex items-center gap-1.5 shrink-0">
                    {!open && idx > 0 && (
                      <button disabled={busy} onClick={() => act('/open', 'POST', { upToLessonId: l.lessonId })} title={t('glOpenUpTo')}
                        className="hidden md:inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50">
                        <ChevronsDown className="w-3.5 h-3.5" /> {t('glOpenUpTo')}
                      </button>
                    )}
                    {open ? (
                      <button disabled={busy} onClick={() => act('/close', 'POST', { lessonIds: [l.lessonId] })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-gray-100 dark:bg-gray-800 text-xs font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50">
                        <Lock className="w-3.5 h-3.5" /> {t('glClose')}
                      </button>
                    ) : (
                      <button disabled={busy} onClick={() => act('/open', 'POST', { lessonIds: [l.lessonId] })}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-green-700 hover:bg-green-800 text-xs font-medium text-white disabled:opacity-50">
                        <Unlock className="w-3.5 h-3.5" /> {t('glOpen')}
                      </button>
                    )}
                  </div>}
                </div>
                {dueEdit?.lessonId === l.lessonId && !readOnly && (
                  <div className="ml-4 sm:ml-12 flex flex-wrap items-center gap-2 p-3 rounded-xl bg-gray-50 dark:bg-gray-800/60" data-testid="gl-due-editor">
                    <CalendarClock className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    <input type="date" value={dueEdit.value} aria-label={t('glSetDue')}
                      onChange={(e) => setDueEdit({ lessonId: l.lessonId, value: e.target.value })}
                      className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white" />
                    <span className="text-xs text-gray-500 dark:text-gray-400">23:59</span>
                    <button type="button" disabled={busy || !dueEdit.value} onClick={() => saveDue(l.lessonId, dueEdit.value)}
                      className="px-3 py-1.5 rounded-lg bg-primary-600 hover:bg-primary-700 text-xs font-semibold text-white disabled:opacity-50">
                      {t('save')}
                    </button>
                    {l.dueAt && (
                      <button type="button" disabled={busy} onClick={() => saveDue(l.lessonId, null)}
                        className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 disabled:opacity-50">
                        <X className="w-3.5 h-3.5" /> {t('glClearDue')}
                      </button>
                    )}
                    <button type="button" onClick={() => setDueEdit(null)} className="text-xs text-gray-500 dark:text-gray-400 hover:underline">{t('cancel')}</button>
                    <p className="basis-full text-xs text-gray-500 dark:text-gray-400">{t('glDueHint')}</p>
                  </div>
                )}
                {selectedLessonId === l.lessonId && renderLessonDetails && (
                  <div className="ml-4 sm:ml-12">{renderLessonDetails(l.lessonId)}</div>
                )}
                </div>
              );
            })}
          </div>
        </>
      )}
    </div>
  );
}

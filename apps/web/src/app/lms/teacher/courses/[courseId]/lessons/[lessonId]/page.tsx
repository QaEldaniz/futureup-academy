'use client';

import { Suspense, useEffect, useMemo, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, Radio, NotebookText, ChevronDown, ClipboardList, HelpCircle } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useAuthStore } from '@/stores/auth';
import { liveFetch } from '@/lib/live';
import LessonMaterialsView from '@/components/lms/LessonMaterialsView';
import RecordingsList from '@/components/lms/live/RecordingsList';
import RetentionSetting from '@/components/lms/live/RetentionSetting';
import LiveSessionsList from '@/components/lms/live/LiveSessionsList';
import TeacherGuideMarkdown from '@/components/shared/TeacherGuideMarkdown';
import FutureMartTeacherTasks from '@/components/lms/futuremart/FutureMartTeacherTasks';

/**
 * Teacher/admin view of one lesson, the way students see it (regardless of lock state):
 * description, materials (the presentation), plus the lesson plan, the «Вести урок» launcher and recordings.
 */

interface GroupRow { id: string; name: string; isDefault: boolean; students: number; lessonOpenedAt: string | null; liveSessionId: string | null }

function TeacherLessonView() {
  const params = useParams();
  const search = useSearchParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const lessonId = params.lessonId as string;
  const { t, tField } = useLmsT();
  const { user } = useAuthStore();
  const readOnly = user?.type === 'admin' && (user?.role === 'EDITOR' || user?.role === 'CEO');
  const [lesson, setLesson] = useState<any>(null);
  const [status, setStatus] = useState<number | null>(null);
  const [groupId, setGroupId] = useState<string>('');
  const [guideOpen, setGuideOpen] = useState(false);

  useEffect(() => {
    let alive = true;
    setLesson(null);
    liveFetch(`/lessons/${lessonId}/view`).then((r) => {
      if (!alive) return;
      setStatus(r.status);
      if (r.ok && r.data) {
        setLesson(r.data);
        // Real groups only (the API never returns the removed default group): the wanted / live one,
        // else the first group with students, else the first group
        const groups: GroupRow[] = (r.data.groups || []).filter((g: GroupRow) => !g.isDefault);
        const wanted = search.get('group');
        const pick = groups.find((g) => g.id === wanted)
          || groups.find((g) => g.liveSessionId)
          || groups.find((g) => g.students > 0)
          || groups[0];
        setGroupId(pick?.id || '');
      }
    });
    return () => { alive = false; };
  }, [lessonId, search]);

  const group = useMemo(() => (lesson?.groups as GroupRow[] | undefined)?.find((g) => g.id === groupId), [lesson, groupId]);

  if (status && status !== 200) {
    return <div className="text-center py-20 text-gray-500 dark:text-gray-400">{status === 403 ? t('accessDenied') : t('lessonNotFound')}</div>;
  }
  if (!lesson) {
    return <div className="animate-pulse space-y-4"><div className="h-8 bg-gray-200 dark:bg-gray-700 rounded w-1/3" /><div className="h-96 bg-gray-200 dark:bg-gray-700 rounded-2xl" /></div>;
  }

  const nav = lesson.navigation || {};
  const liveHref = `/lms/teacher/courses/${courseId}/lessons/${lessonId}/live?group=${encodeURIComponent(groupId)}`;

  return (
    <div className="space-y-6">
      <div className="flex items-center justify-between gap-2">
        <button onClick={() => router.push(`/lms/teacher/courses/${courseId}/lessons`)} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 transition-colors">
          <ArrowLeft className="w-4 h-4" /> {t('backToCourse')}
        </button>
        <span className="text-sm text-gray-500 dark:text-gray-400">{t('lesson')} {nav.current} {t('of')} {nav.total}</span>
      </div>

      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-4">
        <div>
          <h1 className="text-xl lg:text-2xl font-bold text-gray-900 dark:text-white" data-testid="teacher-lesson-title">
            <span className="text-gray-500 dark:text-gray-400 font-mono mr-2">{lesson.number}</span>{tField(lesson, 'title')}
          </h1>
          {(lesson.descEn || lesson.descAz || lesson.descRu) && <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">{tField(lesson, 'desc')}</p>}
          <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{tField(lesson.course, 'title')} · {t('liveStaffViewHint')}</p>
        </div>

        {/* Live launcher */}
        <div className="flex flex-wrap items-end gap-3 pt-2 border-t border-gray-100 dark:border-gray-800">
          {!(lesson.groups as GroupRow[]).some((g) => !g.isDefault) ? (
            <p className="text-sm text-amber-700 dark:text-amber-400" data-testid="live-no-groups">{t('glNoGroupsInCourse')}</p>
          ) : (<>
          <label className="flex flex-col gap-1 text-xs text-gray-500 dark:text-gray-400 min-w-[14rem]">
            {t('liveGroup')}
            <select value={groupId} onChange={(e) => setGroupId(e.target.value)} data-testid="live-group-select"
              className="px-3 py-2 rounded-xl border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm text-gray-900 dark:text-white">
              {(lesson.groups as GroupRow[]).filter((g) => !g.isDefault).map((g) => (
                <option key={g.id} value={g.id}>
                  {g.name} ({t('liveStudentsN', { n: g.students })}){g.liveSessionId ? ` — ${t('liveNowLive')}` : ''}
                </option>
              ))}
            </select>
          </label>
          {!readOnly && (
            <Link href={liveHref} data-testid="live-start-link"
              className="inline-flex items-center gap-2 px-4 py-2.5 rounded-xl bg-red-600 hover:bg-red-700 text-white text-sm font-semibold">
              <Radio className="w-4 h-4" /> {group?.liveSessionId ? t('liveContinue') : t('liveLeadLesson')}
            </Link>
          )}
          {group && (
            <span className={`text-xs ${group.lessonOpenedAt ? 'text-green-600' : 'text-amber-600'}`}>
              {group.lessonOpenedAt ? t('liveLessonOpenFor') : t('liveLessonClosedFor')}
            </span>
          )}
          </>)}
          {!lesson.isPublished && <span className="text-xs text-amber-600">{t('liveWarnNotPublished')}</span>}
        </div>
      </div>

      {lesson.teacherGuide?.trim() && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
          <button onClick={() => setGuideOpen((v) => !v)} className="w-full flex items-center gap-2 px-5 py-3 text-sm font-semibold text-gray-800 dark:text-gray-100">
            <NotebookText className="w-4 h-4 text-amber-600" /> {t('liveTeacherGuide')}
            <ChevronDown className={`w-4 h-4 ml-auto transition-transform ${guideOpen ? 'rotate-180' : ''}`} />
          </button>
          {guideOpen && <div className="px-5 pb-5"><TeacherGuideMarkdown content={lesson.teacherGuide} /></div>}
        </div>
      )}

      <FutureMartTeacherTasks courseId={courseId} lessonId={lessonId} groupId={groupId} readOnly={readOnly} />

      <LessonMaterialsView materials={lesson.materials || []} />

      {((lesson.assignments?.length || 0) + (lesson.quizzes?.length || 0)) > 0 && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 space-y-2">
          {lesson.assignments.map((a: any) => (
            <Link key={a.id} href={`/lms/teacher/courses/${courseId}/assignments`} className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200 hover:text-primary-600">
              <ClipboardList className="w-4 h-4 text-primary-500" /> {a.title}
            </Link>
          ))}
          {lesson.quizzes.map((q: any) => (
            <Link key={q.id} href={`/lms/teacher/courses/${courseId}/quizzes`} className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200 hover:text-primary-600">
              <HelpCircle className="w-4 h-4 text-primary-500" /> {q.title}
            </Link>
          ))}
        </div>
      )}

      <div className="space-y-2">
        <LiveSessionsList courseId={courseId} lessonId={lessonId} />
        <RetentionSetting courseId={courseId} canEdit={!readOnly} />
        <RecordingsList lessonId={lessonId} staff canEdit={!readOnly} />
      </div>

      <div className="flex items-center justify-between">
        {nav.prev ? (
          <Link href={`/lms/teacher/courses/${courseId}/lessons/${nav.prev.id}${groupId ? `?group=${groupId}` : ''}`}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-sm font-medium text-gray-600 dark:text-gray-400 hover:border-primary-300">
            <ChevronLeft className="w-4 h-4" /> {t('previous')}
          </Link>
        ) : <div />}
        {nav.next ? (
          <Link href={`/lms/teacher/courses/${courseId}/lessons/${nav.next.id}${groupId ? `?group=${groupId}` : ''}`}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary-500 text-white text-sm font-semibold hover:bg-primary-600">
            {t('next')} <ChevronRight className="w-4 h-4" />
          </Link>
        ) : <div />}
      </div>
    </div>
  );
}

export default function TeacherLessonViewPage() {
  return (
    <Suspense fallback={null}>
      <TeacherLessonView />
    </Suspense>
  );
}

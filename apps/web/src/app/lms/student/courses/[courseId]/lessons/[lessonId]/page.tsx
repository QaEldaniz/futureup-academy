'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useCallback, useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import {
  ArrowLeft, CheckCircle2, ChevronLeft, ChevronRight,
  ClipboardList, HelpCircle, Clock,
} from 'lucide-react';
import Link from 'next/link';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { isViewAsTab } from '@/lib/view-as';
import { LessonCelebration, type Celebration } from '@/components/lms/habit/LessonCelebration';
import StudentLivePanel from '@/components/lms/live/StudentLivePanel';
import RecordingsList from '@/components/lms/live/RecordingsList';
import LessonMaterialsView from '@/components/lms/LessonMaterialsView';
import CatchUpCard from '@/components/lms/live/CatchUpCard';
import FutureMartStudentBlock from '@/components/lms/futuremart/FutureMartStudentBlock';
import { OptionalBadge } from '@/components/lms/OptionalBadge';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

// Page-local texts for the "lesson homework & quiz" section
const lessonTasksTexts = {
  az: {
    title: 'Dərsin tapşırığı və quizi',
    assignment: 'Tapşırıq',
    quiz: 'Quiz',
    due: 'Son tarix',
    overdue: 'Gecikmiş',
    notSubmitted: 'Təhvil verilməyib',
    submitted: 'Təhvil verilib',
    returned: 'Yenidən işləməyə qaytarılıb',
    graded: 'Yoxlanılıb',
    questions: 'sual',
    minutes: 'dəq',
    best: 'Ən yaxşı nəticə',
    passing: 'keçid balı',
    notTaken: 'Keçilməyib',
    passed: 'Keçdi',
    failed: 'Keçmədi',
    inProgress: 'Davam edir',
    completed: 'Tamamlanıb',
  },
  ru: {
    title: 'Задание и квиз урока',
    assignment: 'Задание',
    quiz: 'Квиз',
    due: 'Срок',
    overdue: 'Просрочено',
    notSubmitted: 'Не сдано',
    submitted: 'Сдано',
    returned: 'Возвращено на доработку',
    graded: 'Проверено',
    questions: 'вопр.',
    minutes: 'мин',
    best: 'Лучший результат',
    passing: 'проходной',
    notTaken: 'Не пройден',
    passed: 'Пройден',
    failed: 'Не сдан',
    inProgress: 'В процессе',
    completed: 'Завершён',
  },
  en: {
    title: 'Lesson assignment & quiz',
    assignment: 'Assignment',
    quiz: 'Quiz',
    due: 'Due',
    overdue: 'Overdue',
    notSubmitted: 'Not submitted',
    submitted: 'Submitted',
    returned: 'Returned for revision',
    graded: 'Graded',
    questions: 'questions',
    minutes: 'min',
    best: 'Best score',
    passing: 'passing',
    notTaken: 'Not taken',
    passed: 'Passed',
    failed: 'Failed',
    inProgress: 'In progress',
    completed: 'Completed',
  },
} as const;

export default function LessonViewPage() {
  const router = useRouter();
  const params = useParams();
  const courseId = params.courseId as string;
  const lessonId = params.lessonId as string;
  const { token } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const [lesson, setLesson] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [locked, setLocked] = useState(false);
  const readOnly = useViewAsReadOnly();
  // First completion: the API returns data.celebration (XP, streak, daily goal)
  const [celebration, setCelebration] = useState<Celebration | null>(null);
  const closeCelebration = useCallback(() => setCelebration(null), []);
  const [openRecording, setOpenRecording] = useState<string | null>(null);

  useEffect(() => {
    if (!token || !courseId || !lessonId) return;
    authFetch(`${API_URL}/api/student/courses/${courseId}/lessons/${lessonId}`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.locked) setLocked(true);
        if (d.success) {
          setLesson(d.data);
          // Mark as in-progress if not started
          // (never in a read-only "view as student" tab: nothing is saved for the student)
          if (d.data.progress?.status === 'NOT_STARTED' && !isViewAsTab()) {
            authFetch(`${API_URL}/api/student/courses/${courseId}/lessons/${lessonId}/progress`, {
              method: 'POST',
              headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
              body: JSON.stringify({ status: 'IN_PROGRESS' }),
            });
          }
        }
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [token, courseId, lessonId]);

  const markComplete = async () => {
    if (!token || readOnly) return;
    const res = await authFetch(`${API_URL}/api/student/courses/${courseId}/lessons/${lessonId}/progress`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ status: 'COMPLETED' }),
    });
    const d = await res.json();
    if (d.success) {
      setLesson((prev: any) => ({ ...prev, progress: { ...prev.progress, status: 'COMPLETED' } }));
      if (d.data?.celebration) setCelebration(d.data.celebration);
    }
  };

  if (loading) {
    return <div className="animate-pulse space-y-4"><div className="h-8 bg-gray-200 dark:bg-gray-700 rounded w-1/3" /><div className="h-96 bg-gray-200 dark:bg-gray-700 rounded-2xl" /></div>;
  }

  if (!lesson && locked) {
    // Not opened for the student's group yet (server answers 403)
    return (
      <div className="text-center py-20 space-y-3">
        <div className="text-4xl">🔒</div>
        <h2 className="text-lg font-bold text-gray-900 dark:text-white">{t('lessonLockedTitle')}</h2>
        <p className="text-sm text-gray-500 dark:text-gray-400 max-w-md mx-auto">{t('lessonLockedText')}</p>
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} className="text-sm font-medium text-primary-600 dark:text-primary-300 hover:underline">
          {t('backToCourse')}
        </button>
      </div>
    );
  }

  if (!lesson) {
    return <div className="text-center py-20"><p className="text-gray-500 dark:text-gray-400">{t('lessonNotFound')}</p></div>;
  }

  const materials = lesson.materials || [];
  const isCompleted = lesson.progress?.status === 'COMPLETED';
  const lessonAssignments: any[] = lesson.assignments || [];
  const lessonQuizzes: any[] = lesson.quizzes || [];
  const lt = lessonTasksTexts[locale] || lessonTasksTexts.az;
  const dateLocale = locale === 'ru' ? 'ru-RU' : locale === 'en' ? 'en-US' : 'az-AZ';

  const assignmentBadge = (a: any) => {
    const sub = a.submissions?.[0];
    if (!sub || sub.status === 'NOT_SUBMITTED') {
      return { label: lt.notSubmitted, cls: 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400' };
    }
    if (sub.status === 'GRADED') {
      return {
        label: `${lt.graded} ${sub.grade ?? '—'}/${a.maxScore}`,
        cls: 'bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400',
      };
    }
    if (sub.status === 'RETURNED') {
      return { label: lt.returned, cls: 'bg-amber-100 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400' };
    }
    return { label: lt.submitted, cls: 'bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400' };
  };

  const quizBadge = (q: any) => {
    const attempt = q.attempts?.[0];
    if (!attempt) {
      return { label: lt.notTaken, cls: 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400' };
    }
    if (attempt.status === 'IN_PROGRESS') {
      return { label: lt.inProgress, cls: 'bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400' };
    }
    if (attempt.score == null || q.passingScore == null) {
      return { label: lt.completed, cls: 'bg-blue-100 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400' };
    }
    return attempt.score >= q.passingScore
      ? { label: lt.passed, cls: 'bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400' }
      : { label: lt.failed, cls: 'bg-red-100 dark:bg-red-900/20 text-red-700 dark:text-red-400' };
  };

  return (
    <div className="space-y-6">
      {celebration && <LessonCelebration data={celebration} onClose={closeCelebration} />}

      {/* Navigation */}
      <div className="flex items-center justify-between">
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 hover:text-primary-600 dark:text-gray-400 dark:hover:text-primary-300 transition-colors">
          <ArrowLeft className="w-4 h-4" /> {t('backToCourse')}
        </button>
        <span className="text-sm text-gray-500 dark:text-gray-400">
          {t('lesson')} {lesson.navigation?.current} {t('of')} {lesson.navigation?.total}
        </span>
      </div>

      {/* Lesson header */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4 sm:p-6">
        <div className="flex flex-col sm:flex-row sm:items-start justify-between gap-4">
          <div className="min-w-0 [overflow-wrap:anywhere]">
            <h1 className="text-xl lg:text-2xl font-bold text-gray-900 dark:text-white">{tField(lesson, 'title')}</h1>
            {(lesson.descEn || lesson.descAz || lesson.descRu) && <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">{tField(lesson, 'desc')}</p>}
            <p className="text-xs text-gray-500 dark:text-gray-400 mt-2">{tField(lesson.course, 'title')}</p>
          </div>
          {isCompleted ? (
            <span className="self-start shrink-0 flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" /> {t('statusCompleted')}
            </span>
          ) : (
            <button
              onClick={markComplete}
              disabled={readOnly}
              title={readOnly ? t('vaDisabledHint') : undefined}
              className="shrink-0 flex items-center justify-center gap-1.5 px-4 py-2.5 sm:py-2 rounded-xl bg-green-700 hover:bg-green-800 text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-green-700"
            >
              <CheckCircle2 className="w-4 h-4" /> {t('markComplete')}
            </button>
          )}
        </div>
      </div>

      {/* Live lesson (teacher is presenting to the student's group) */}
      <StudentLivePanel lessonId={lessonId} />

      {/* Materials */}
      <LessonMaterialsView materials={materials} />

      {/* «Догнать урок»: missed the recorded live lesson */}
      <CatchUpCard courseId={courseId} lessonId={lessonId} onOpenRecording={(id) => {
        setOpenRecording(id);
        setTimeout(() => document.querySelector('[data-testid=recordings]')?.scrollIntoView({ behavior: 'smooth' }), 100);
      }} />

      {/* Lesson recordings of the student's group */}
      <RecordingsList key={openRecording || 'list'} lessonId={lessonId} hideWhenEmpty initialOpenId={openRecording} />

      {/* Lesson assignment & quiz */}
      {(lessonAssignments.length > 0 || lessonQuizzes.length > 0) && (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white mb-4">{lt.title}</h2>
          <div className="space-y-3">
            {lessonAssignments.map((a) => {
              const badge = assignmentBadge(a);
              return (
                <Link
                  key={a.id}
                  href={`/lms/student/courses/${courseId}/assignments?assignment=${a.id}&from=lesson&lesson=${lessonId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-primary-300 transition-all"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <ClipboardList className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400">{lt.assignment}{a.isOptional && <OptionalBadge />}</p>
                      <p className="font-medium text-gray-900 dark:text-white truncate">{a.title}</p>
                      {a.dueDate && (
                        <p className={`text-xs mt-0.5 ${a.isOverdue ? 'text-red-700 dark:text-red-400 font-medium' : 'text-gray-500 dark:text-gray-400'}`}>
                          {lt.due}: {new Date(a.dueDate).toLocaleString(dateLocale, { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })}
                          {a.isOverdue && ` · ${lt.overdue}`}
                        </p>
                      )}
                    </div>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${badge.cls}`}>{badge.label}</span>
                </Link>
              );
            })}
            {lessonQuizzes.map((q) => {
              const badge = quizBadge(q);
              const best = q.attempts?.[0]?.score;
              return (
                <Link
                  key={q.id}
                  href={`/lms/student/courses/${courseId}/quizzes?quiz=${q.id}&from=lesson&lesson=${lessonId}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="flex items-center justify-between gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-primary-300 transition-all"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <HelpCircle className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-500 dark:text-gray-400">{lt.quiz}</p>
                      <p className="font-medium text-gray-900 dark:text-white truncate">{q.title}</p>
                      <p className="flex flex-wrap items-center gap-x-3 text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                        <span>{q._count?.questions ?? 0} {lt.questions}</span>
                        {q.timeLimit ? (
                          <span className="inline-flex items-center gap-1"><Clock className="w-3 h-3" />{q.timeLimit} {lt.minutes}</span>
                        ) : null}
                        {best != null && (
                          <span>
                            {lt.best}: {Math.round(best)}%{q.passingScore != null ? ` / ${lt.passing} ${Math.round(q.passingScore)}%` : ''}
                          </span>
                        )}
                      </p>
                    </div>
                  </div>
                  <span className={`px-3 py-1 rounded-full text-xs font-semibold whitespace-nowrap ${badge.cls}`}>{badge.label}</span>
                </Link>
              );
            })}
          </div>
        </div>
      )}

      {/* FutureMart training stand (QA course lessons with stand tasks) */}
      <FutureMartStudentBlock courseId={courseId} lessonId={lessonId} readOnly={readOnly} />

      {/* Prev/Next navigation */}
      <div className="flex items-center justify-between">
        {lesson.navigation?.prev ? (
          <button
            onClick={() => router.push(`/lms/student/courses/${courseId}/lessons/${lesson.navigation.prev.id}`)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-800 text-sm font-medium text-gray-600 dark:text-gray-400 hover:border-primary-300 transition-all"
          >
            <ChevronLeft className="w-4 h-4" /> {t('previous')}
          </button>
        ) : <div />}
        {lesson.navigation?.next ? (
          <button
            onClick={() => router.push(`/lms/student/courses/${courseId}/lessons/${lesson.navigation.next.id}`)}
            className="flex items-center gap-2 px-4 py-2.5 rounded-xl bg-primary-500 text-white text-sm font-semibold hover:bg-primary-600 transition-all"
          >
            {t('next')} <ChevronRight className="w-4 h-4" />
          </button>
        ) : <div />}
      </div>
    </div>
  );
}


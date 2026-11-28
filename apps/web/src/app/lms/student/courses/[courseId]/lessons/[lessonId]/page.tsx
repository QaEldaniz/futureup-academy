'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useEffect, useState } from 'react';
import { useRouter, useParams } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import {
  ArrowLeft, ArrowRight, CheckCircle2, Play, FileText, Video,
  Presentation, Sheet, Link2, File, ChevronLeft, ChevronRight,
  ClipboardList, HelpCircle, Clock, ExternalLink, Copy
} from 'lucide-react';
import Link from 'next/link';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { isViewAsTab } from '@/lib/view-as';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

const materialIcons: Record<string, React.ElementType> = {
  SLIDES: Presentation,
  DOCUMENT: FileText,
  VIDEO: Video,
  SPREADSHEET: Sheet,
  LINK: Link2,
  FILE: File,
};

// Page-local texts for the "lesson homework & quiz" section
const lessonTasksTexts = {
  az: {
    title: 'Dərsin tapşırığı və quizi',
    assignment: 'Tapşırıq',
    quiz: 'Quiz',
    due: 'Son tarix',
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

type GoogleKind = 'document' | 'spreadsheets' | 'forms' | 'presentation' | 'file';

/** Parse a Google Docs/Sheets/Forms/Slides/Drive link into its kind + file id. */
function parseGoogleUrl(url: string): { kind: GoogleKind; id: string | null; isCopy: boolean } | null {
  let u: URL;
  try { u = new URL(url); } catch { return null; }
  const isCopy = /\/copy\/?$/.test(u.pathname);
  if (u.hostname === 'docs.google.com') {
    // /d/<id>/... or published /d/e/<pubId>/... (id keeps the "e/" so derived URLs stay valid)
    const m = u.pathname.match(/^\/(document|spreadsheets|forms|presentation)\/(?:u\/\d+\/)?d\/((?:e\/)?[\w-]+)/);
    if (m) return { kind: m[1] as GoogleKind, id: m[2], isCopy };
    const k = u.pathname.match(/^\/(document|spreadsheets|forms|presentation)\//);
    if (k) return { kind: k[1] as GoogleKind, id: null, isCopy };
    return null;
  }
  if (u.hostname === 'drive.google.com') {
    const m = u.pathname.match(/\/file\/d\/([\w-]+)/);
    const id = m?.[1] || u.searchParams.get('id'); // also /open?id=<id>
    return { kind: 'file', id, isCopy };
  }
  return null;
}

function getEmbedUrl(url: string, type: string): string | null {
  // YouTube embed
  if (url.includes('youtube.com')) {
    const match = url.match(/[?&]v=([^&]+)/) || url.match(/youtube\.com\/(?:embed|shorts|live)\/([\w-]+)/);
    if (match) return `https://www.youtube.com/embed/${match[1]}`;
  }
  if (url.includes('youtu.be')) {
    const match = url.match(/youtu\.be\/([^?&/]+)/);
    if (match) return `https://www.youtube.com/embed/${match[1]}`;
  }
  const g = parseGoogleUrl(url);
  if (g) {
    // /copy links force the "make a copy" flow and 401 inside an iframe — never embed.
    if (g.isCopy || !g.id) return null;
    // Google Slides embed well
    if (g.kind === 'presentation') return `https://docs.google.com/presentation/d/${g.id}/embed`;
    // Drive files (PDF etc.): /file/d/<id>/preview embeds
    if (g.kind === 'file') return `https://drive.google.com/file/d/${g.id}/preview`;
    // Docs / Sheets / Forms: embedding edit links shows 401 for students → card instead
    return null;
  }
  return null;
}

/** For Google Docs/Sheets/Forms/Slides/Drive links that aren't embedded: open + copy URLs. */
function getGoogleCard(url: string): { kind: GoogleKind; openUrl: string; copyUrl: string | null } | null {
  const g = parseGoogleUrl(url);
  if (!g) return null;
  if (!g.id) return { kind: g.kind, openUrl: url, copyUrl: null };
  if (g.kind === 'file') {
    return { kind: g.kind, openUrl: `https://drive.google.com/file/d/${g.id}/view`, copyUrl: null };
  }
  const base = `https://docs.google.com/${g.kind}/d/${g.id}`;
  const published = g.id.startsWith('e/'); // published-to-web: can't be copied
  // Forms are filled in, not copied; /viewform is the student-facing page.
  if (g.kind === 'forms') return { kind: g.kind, openUrl: g.isCopy ? `${base}/viewform` : url, copyUrl: null };
  return { kind: g.kind, openUrl: g.isCopy ? `${base}/edit` : url, copyUrl: published ? null : `${base}/copy` };
}

const googleKindLabel: Record<GoogleKind, string> = {
  document: 'materialGoogleDoc',
  spreadsheets: 'materialGoogleSheet',
  forms: 'materialGoogleForm',
  presentation: 'materialGoogleSlides',
  file: 'materialGoogleFile',
};

export default function LessonViewPage() {
  const router = useRouter();
  const params = useParams();
  const courseId = params.courseId as string;
  const lessonId = params.lessonId as string;
  const { token } = useAuthStore();
  const { t, tField, locale } = useLmsT();
  const [lesson, setLesson] = useState<any>(null);
  const [loading, setLoading] = useState(true);
  const [activeMaterial, setActiveMaterial] = useState(0);
  const [locked, setLocked] = useState(false);
  const readOnly = useViewAsReadOnly();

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
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} className="text-sm font-medium text-primary-600 dark:text-primary-400 hover:underline">
          {t('backToCourse')}
        </button>
      </div>
    );
  }

  if (!lesson) {
    return <div className="text-center py-20"><p className="text-gray-500">{t('lessonNotFound')}</p></div>;
  }

  const materials = lesson.materials || [];
  const currentMaterial = materials[activeMaterial];
  const embedUrl = currentMaterial ? getEmbedUrl(currentMaterial.url, currentMaterial.type) : null;
  const googleCard = currentMaterial && !embedUrl ? getGoogleCard(currentMaterial.url) : null;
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
      {/* Navigation */}
      <div className="flex items-center justify-between">
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} className="flex items-center gap-2 text-sm text-gray-500 hover:text-primary-600 dark:text-gray-400 dark:hover:text-primary-400 transition-colors">
          <ArrowLeft className="w-4 h-4" /> {t('backToCourse')}
        </button>
        <span className="text-sm text-gray-400">
          {t('lesson')} {lesson.navigation?.current} {t('of')} {lesson.navigation?.total}
        </span>
      </div>

      {/* Lesson header */}
      <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6">
        <div className="flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl lg:text-2xl font-bold text-gray-900 dark:text-white">{tField(lesson, 'title')}</h1>
            {(lesson.descEn || lesson.descAz || lesson.descRu) && <p className="text-gray-500 dark:text-gray-400 mt-1 text-sm">{tField(lesson, 'desc')}</p>}
            <p className="text-xs text-gray-400 mt-2">{tField(lesson.course, 'title')}</p>
          </div>
          {isCompleted ? (
            <span className="flex items-center gap-1.5 px-3 py-1.5 rounded-full bg-green-100 dark:bg-green-900/20 text-green-700 dark:text-green-400 text-xs font-semibold">
              <CheckCircle2 className="w-4 h-4" /> {t('statusCompleted')}
            </span>
          ) : (
            <button
              onClick={markComplete}
              disabled={readOnly}
              title={readOnly ? t('vaDisabledHint') : undefined}
              className="flex items-center gap-1.5 px-4 py-2 rounded-xl bg-green-500 hover:bg-green-600 text-white text-sm font-semibold transition-colors disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:bg-green-500"
            >
              <CheckCircle2 className="w-4 h-4" /> {t('markComplete')}
            </button>
          )}
        </div>
      </div>

      {/* Materials */}
      {materials.length > 0 && (
        <div className="space-y-4">
          {/* Material tabs */}
          {materials.length > 1 && (
            <div className="flex gap-2 overflow-x-auto pb-2">
              {materials.map((mat: any, idx: number) => {
                const Icon = materialIcons[mat.type] || File;
                return (
                  <button
                    key={mat.id}
                    onClick={() => setActiveMaterial(idx)}
                    className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium whitespace-nowrap transition-all ${
                      idx === activeMaterial
                        ? 'bg-primary-500 text-white shadow-md'
                        : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-400 border border-gray-200 dark:border-gray-800'
                    }`}
                  >
                    <Icon className="w-4 h-4" />
                    {mat.title}
                  </button>
                );
              })}
            </div>
          )}

          {/* Material content */}
          {currentMaterial && (
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 overflow-hidden">
              {embedUrl ? (
                <iframe
                  src={embedUrl}
                  className="w-full h-[500px] lg:h-[600px]"
                  allowFullScreen
                  frameBorder="0"
                />
              ) : googleCard ? (
                <div className="p-8 flex flex-col items-center text-center gap-4" data-testid="material-card">
                  <div className="w-14 h-14 rounded-2xl bg-primary-50 dark:bg-primary-500/10 flex items-center justify-center">
                    {(() => { const Icon = materialIcons[currentMaterial.type] || File; return <Icon className="w-7 h-7 text-primary-500" />; })()}
                  </div>
                  <div>
                    <p className="text-xs font-medium uppercase tracking-wide text-gray-400">{t(googleKindLabel[googleCard.kind])}</p>
                    <p className="mt-1 text-lg font-semibold text-gray-900 dark:text-white">{currentMaterial.title}</p>
                    <p className="mt-2 max-w-md text-sm text-gray-500 dark:text-gray-400">
                      {t(googleCard.copyUrl ? 'materialExternalHint' : 'materialExternalHintNoCopy')}
                    </p>
                  </div>
                  <div className="flex flex-wrap justify-center gap-3">
                    <a
                      href={googleCard.openUrl}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary-500 text-white font-semibold hover:bg-primary-600 transition-colors"
                    >
                      <ExternalLink className="w-5 h-5" /> {t('materialOpen')}
                    </a>
                    {googleCard.copyUrl && (
                      <a
                        href={googleCard.copyUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="inline-flex items-center gap-2 px-6 py-3 rounded-xl border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 font-semibold hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
                      >
                        <Copy className="w-5 h-5" /> {t('materialMakeCopy')}
                      </a>
                    )}
                  </div>
                </div>
              ) : (
                <div className="p-8 text-center">
                  <a
                    href={currentMaterial.url}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-2 px-6 py-3 rounded-xl bg-primary-500 text-white font-semibold hover:bg-primary-600 transition-colors"
                  >
                    <Link2 className="w-5 h-5" /> {t('openMaterial')}
                  </a>
                </div>
              )}
            </div>
          )}
        </div>
      )}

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
                  href={`/lms/student/courses/${courseId}/assignments`}
                  className="flex items-center justify-between gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-primary-300 transition-all"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <ClipboardList className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-400">{lt.assignment}</p>
                      <p className="font-medium text-gray-900 dark:text-white truncate">{a.title}</p>
                      {a.dueDate && (
                        <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                          {lt.due}: {new Date(a.dueDate).toLocaleDateString(dateLocale)}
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
                  href={`/lms/student/courses/${courseId}/quizzes`}
                  className="flex items-center justify-between gap-4 p-4 rounded-xl border border-gray-200 dark:border-gray-800 hover:border-primary-300 transition-all"
                >
                  <div className="flex items-start gap-3 min-w-0">
                    <HelpCircle className="w-5 h-5 text-primary-500 shrink-0 mt-0.5" />
                    <div className="min-w-0">
                      <p className="text-xs text-gray-400">{lt.quiz}</p>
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


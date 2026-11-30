'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback, useRef, useMemo } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, Clock, Target, Award, FileQuestion, CheckCircle2,
  XCircle, Play, RotateCcw, ChevronRight, ChevronLeft, Send, AlertTriangle,
  Code, AlignLeft, ListChecks, CircleDot, Hash, Eye,
} from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import { isViewAsTab } from '@/lib/view-as';
import { returnToLesson } from '@/lib/lesson-return';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';
import ImageLightbox from '@/components/shared/ImageLightbox';
import {
  TimerRing, ScoreRing, ConfettiBurst, OptionContent, StatTile, scoreTier, TIER_EMOJI,
} from '@/components/lms/quiz/QuizVisuals';
import QuizHistoryChart, { type HistoryPoint } from '@/components/lms/quiz/QuizHistoryChart';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface QuizQuestion {
  id: string;
  type: 'MULTIPLE_CHOICE' | 'MULTIPLE_SELECT' | 'TRUE_FALSE' | 'OPEN_ENDED' | 'CODE';
  question: string;
  options: Array<{ id: string; text: string }> | null;
  points: number;
  order: number;
  correctAnswer?: any;
  explanation?: string;
}

interface QuizData {
  id: string;
  title: string;
  description: string | null;
  timeLimit: number | null;
  maxAttempts: number;
  passingScore: number | null;
  showResults: boolean;
  teacher: { id: string; nameAz: string; nameRu: string; nameEn: string } | null;
  _count: { questions: number };
  bestAttempt: any | null;
  lastAttempt: any | null;
  attemptsUsed: number;
  canRetake: boolean;
  hasInProgress: boolean;
  passed: boolean | null;
  kind?: 'LESSON' | 'PRACTICE' | 'EXAM';
  category?: string | null;
  questionsPerAttempt?: number | null;
  locked?: boolean; // exam not opened for the group by the teacher
  createdAt: string;
}

type ViewMode = 'list' | 'quiz' | 'results';

/** Effective passing score as the API computes it: the quiz's own, or 60% for practice tests. */
const PRACTICE_DEFAULT_PASSING = 60;
function passMarkOf(q: { passingScore?: number | null; kind?: string | null } | null | undefined): number | null {
  if (!q) return null;
  return q.passingScore || (q.kind === 'PRACTICE' ? PRACTICE_DEFAULT_PASSING : null);
}

/** An answer counts as given when it holds at least one non-empty value. */
function isAnswered(a: any): boolean {
  if (Array.isArray(a)) return a.some((v) => (typeof v === 'string' ? v.trim() !== '' : v != null));
  return a != null && a !== '';
}

const TYPE_LABEL_KEY: Record<QuizQuestion['type'], string> = {
  MULTIPLE_CHOICE: 'qtMultipleChoice',
  MULTIPLE_SELECT: 'qtMultipleSelect',
  TRUE_FALSE: 'qtTrueFalse',
  OPEN_ENDED: 'qtOpenEnded',
  CODE: 'qtCode',
};

const optionLetter = (i: number) => String.fromCharCode(65 + (i % 26));

export default function StudentQuizzesPage() {
  const { courseId } = useParams();
  const router = useRouter();
  const { token } = useAuthStore();
  const { t, tField } = useLmsT();
  const reduceMotion = useReducedMotion();

  const [quizzes, setQuizzes] = useState<QuizData[]>([]);
  const [loading, setLoading] = useState(true);

  // Quiz taking state
  const [viewMode, setViewMode] = useState<ViewMode>('list');
  const [activeQuiz, setActiveQuiz] = useState<QuizData | null>(null);
  const [attemptId, setAttemptId] = useState<string | null>(null);
  const [questions, setQuestions] = useState<QuizQuestion[]>([]);
  const [currentQuestionIdx, setCurrentQuestionIdx] = useState(0);
  const [answers, setAnswers] = useState<Record<string, any>>({});
  const [timeLeft, setTimeLeft] = useState<number | null>(null);
  const [submitting, setSubmitting] = useState(false);
  const readOnly = useViewAsReadOnly();
  const [results, setResults] = useState<any>(null);
  const [timeTotal, setTimeTotal] = useState<number | null>(null);
  const [navDir, setNavDir] = useState(1);
  const [zoomImage, setZoomImage] = useState<{ src: string; alt: string } | null>(null);
  const [justCompleted, setJustCompleted] = useState(false);
  const [history, setHistory] = useState<HistoryPoint[]>([]);
  const openImage = useCallback((src: string, alt: string) => setZoomImage({ src, alt }), []);
  const closeImage = useCallback(() => setZoomImage(null), []);

  const timerRef = useRef<NodeJS.Timeout | null>(null);
  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const fetchQuizzes = useCallback(async () => {
    try {
      const res = await authFetch(`${API}/api/quizzes/student/courses/${courseId}`, { headers });
      const data = await res.json();
      if (data.success) setQuizzes(data.data);
    } catch (err) {
      console.error('Failed to fetch quizzes:', err);
    } finally {
      setLoading(false);
    }
  }, [courseId, token]);

  useEffect(() => { fetchQuizzes(); }, [fetchQuizzes]);

  // Timer
  useEffect(() => {
    if (viewMode !== 'quiz' || timeLeft === null) return;

    if (timeLeft <= 0) {
      handleSubmitQuiz();
      return;
    }

    timerRef.current = setTimeout(() => {
      setTimeLeft((prev) => (prev !== null ? prev - 1 : null));
    }, 1000);

    return () => {
      if (timerRef.current) clearTimeout(timerRef.current);
    };
  }, [timeLeft, viewMode]);

  const formatTime = (seconds: number) => {
    const m = Math.floor(seconds / 60);
    const s = seconds % 60;
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  // Start Quiz
  const handleStartQuiz = async (quiz: QuizData) => {
    // Read-only "view as student": a quiz is never started on behalf of the student
    if (isViewAsTab()) return;
    try {
      const res = await authFetch(`${API}/api/quizzes/student/courses/${courseId}/${quiz.id}/start`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.success) {
        setActiveQuiz(quiz);
        setAttemptId(data.data.attempt.id);
        setQuestions(data.data.questions);
        setCurrentQuestionIdx(0);
        setAnswers({});

        // Restore existing answers if resuming
        if (data.data.attempt.answers) {
          const existing: Record<string, any> = {};
          data.data.attempt.answers.forEach((a: any) => {
            existing[a.questionId] = a.answer;
          });
          setAnswers(existing);
        }

        // Set timer
        if (data.data.timeLimit) {
          const elapsed = data.data.attempt.startedAt
            ? Math.round((Date.now() - new Date(data.data.attempt.startedAt).getTime()) / 1000)
            : 0;
          const remaining = data.data.timeLimit * 60 - elapsed;
          setTimeLeft(Math.max(0, remaining));
          setTimeTotal(data.data.timeLimit * 60);
        } else {
          setTimeLeft(null);
          setTimeTotal(null);
        }
        setJustCompleted(false);

        setViewMode('quiz');
      } else {
        alert(data.message || t('failedToStartQuiz'));
      }
    } catch (err) {
      console.error('Failed to start quiz:', err);
    }
  };

  // Save answer
  const handleSaveAnswer = async (questionId: string, answer: any) => {
    setAnswers((prev) => ({ ...prev, [questionId]: answer }));

    if (!attemptId) return;

    try {
      await authFetch(`${API}/api/quizzes/student/attempts/${attemptId}/answer`, {
        method: 'POST',
        headers,
        body: JSON.stringify({ questionId, answer }),
      });
    } catch (err) {
      console.error('Failed to save answer:', err);
    }
  };

  // Submit Quiz
  const handleSubmitQuiz = async () => {
    if (!attemptId) return;
    setSubmitting(true);

    try {
      const res = await authFetch(`${API}/api/quizzes/student/attempts/${attemptId}/complete`, {
        method: 'POST',
        headers,
        body: JSON.stringify({}),
      });
      const data = await res.json();
      if (data.success) {
        setResults(data.data);
        setJustCompleted(true);
        setViewMode('results');
        if (timerRef.current) clearTimeout(timerRef.current);
        fetchQuizzes(); // Refresh quiz list
      } else if (data.code === 'TIME_EXPIRED') {
        // The server already closed the attempt by the time limit — show its result
        if (timerRef.current) clearTimeout(timerRef.current);
        await handleViewResults(attemptId);
        fetchQuizzes();
      }
    } catch (err) {
      console.error('Failed to submit quiz:', err);
    } finally {
      setSubmitting(false);
    }
  };

  // View results of past attempt
  const handleViewResults = async (attemptIdParam: string) => {
    try {
      const res = await authFetch(`${API}/api/quizzes/student/attempts/${attemptIdParam}/results`, { headers });
      const data = await res.json();
      if (data.success) {
        setResults(data.data);
        setViewMode('results');
      }
    } catch (err) {
      console.error('Failed to fetch results:', err);
    }
  };

  // Opened from the practice board (/lms/student/practice): ?start=<quizId>&from=practice
  // Opened from a lesson page: ?quiz=<quizId>&from=lesson&lesson=<lessonId>
  const [fromPractice, setFromPractice] = useState(false);
  const [fromLesson, setFromLesson] = useState<string | null>(null);
  const autoStartRef = useRef(false);
  useEffect(() => {
    if (loading || autoStartRef.current) return;
    autoStartRef.current = true;
    const params = new URLSearchParams(window.location.search);
    if (params.get('from') === 'practice') setFromPractice(true);
    if (params.get('from') === 'lesson' && params.get('lesson')) setFromLesson(params.get('lesson'));
    const startId = params.get('start');
    const quiz = startId ? quizzes.find((q) => q.id === startId) : null;
    if (quiz) {
      handleStartQuiz(quiz);
      return;
    }
    const linkedId = params.get('quiz');
    const linked = linkedId ? quizzes.find((q) => q.id === linkedId) : null;
    if (linked) openLinkedQuiz(linked);
  }, [loading, quizzes]);

  /**
   * A quiz opened by link: resume an attempt in progress, start it only when it was never taken,
   * otherwise show the best (or last finished) attempt's results. A new attempt is never started
   * automatically for a quiz that already has a finished attempt — that would burn an attempt on a click.
   */
  const openLinkedQuiz = (quiz: QuizData) => {
    const viewAs = isViewAsTab();
    if (!viewAs && !quiz.locked && quiz.hasInProgress) {
      handleStartQuiz(quiz); // the start endpoint resumes the attempt in progress
      return;
    }
    if (!viewAs && !quiz.locked && quiz.attemptsUsed === 0 && quiz.canRetake) {
      handleStartQuiz(quiz);
      return;
    }
    const finished = quiz.bestAttempt
      || (quiz.lastAttempt && quiz.lastAttempt.status !== 'IN_PROGRESS' ? quiz.lastAttempt : null);
    if (finished) {
      setActiveQuiz(quiz);
      handleViewResults(finished.id);
    }
  };

  // Back to list
  const backToList = () => {
    if (fromLesson) {
      returnToLesson(String(courseId), fromLesson, (url) => router.push(url));
      return;
    }
    if (fromPractice) {
      router.push(`/lms/student/practice?course=${courseId}`);
      return;
    }
    setViewMode('list');
    setActiveQuiz(null);
    setAttemptId(null);
    setQuestions([]);
    setAnswers({});
    setResults(null);
    setTimeLeft(null);
    setTimeTotal(null);
    setJustCompleted(false);
    if (timerRef.current) clearTimeout(timerRef.current);
  };
  const backLabel = fromLesson ? t('quizBackToLesson') : fromPractice ? t('practiceBack') : t('backToQuizzes');

  // Quiz of the results on screen (just completed, or a past attempt opened from the list / a link)
  const resultQuizId: string | null = results ? (results.attempt?.quizId || results.quizId || activeQuiz?.id || null) : null;
  const resultQuiz = useMemo(
    () => (resultQuizId ? quizzes.find((q) => q.id === resultQuizId) || null : null),
    [quizzes, resultQuizId],
  );

  // Score history of this quiz (last 10 scored attempts) for the results chart
  useEffect(() => {
    if (viewMode !== 'results' || !resultQuizId) { setHistory([]); return; }
    let cancelled = false;
    (async () => {
      try {
        const res = await authFetch(`${API}/api/quizzes/student/${resultQuizId}/attempts`, { headers });
        const data = await res.json();
        if (cancelled || !data.success) return;
        const pts: HistoryPoint[] = (data.data.attempts || [])
          .filter((a: any) => a.status !== 'IN_PROGRESS' && a.score !== null && a.score !== undefined)
          .sort((a: any, b: any) => new Date(a.startedAt).getTime() - new Date(b.startedAt).getTime())
          .slice(-10)
          .map((a: any) => ({ id: a.id, score: a.score, date: a.completedAt || a.startedAt }));
        setHistory(pts);
      } catch {
        if (!cancelled) setHistory([]);
      }
    })();
    return () => { cancelled = true; };
  }, [viewMode, resultQuizId, token]);

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  // ================== QUIZ TAKING VIEW ==================
  if (viewMode === 'quiz' && questions.length > 0) {
    const currentQ = questions[currentQuestionIdx];
    const totalQuestions = questions.length;
    const answeredCount = questions.filter((q) => isAnswered(answers[q.id])).length;
    const goTo = (idx: number) => {
      const next = Math.max(0, Math.min(totalQuestions - 1, idx));
      setNavDir(next >= currentQuestionIdx ? 1 : -1);
      setCurrentQuestionIdx(next);
    };
    const slide = reduceMotion ? 0 : 28;
    const isChoice = (currentQ.type === 'MULTIPLE_CHOICE' || currentQ.type === 'TRUE_FALSE' || currentQ.type === 'MULTIPLE_SELECT') && !!currentQ.options;
    const multi = currentQ.type === 'MULTIPLE_SELECT';
    const selected: string[] = Array.isArray(answers[currentQ.id]) ? answers[currentQ.id] : [];
    const toggleOption = (optId: string) => {
      if (multi) {
        handleSaveAnswer(currentQ.id, selected.includes(optId) ? selected.filter((a) => a !== optId) : [...selected, optId]);
      } else {
        handleSaveAnswer(currentQ.id, [optId]);
      }
    };

    return (
      <div className="max-w-4xl mx-auto space-y-4">
        {/* Quiz Header */}
        <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4">
          <div className="flex items-center justify-between gap-3">
            <div className="flex items-center gap-2 min-w-0">
              <button
                onClick={backToList}
                aria-label={backLabel}
                title={backLabel}
                className="p-1.5 -ml-1 rounded-lg text-gray-500 hover:bg-gray-100 dark:text-gray-400 dark:hover:bg-gray-700 transition-colors shrink-0"
              >
                <ArrowLeft className="w-5 h-5" />
              </button>
              <h2 className="font-bold text-gray-900 dark:text-white truncate">{activeQuiz?.title}</h2>
            </div>
            <div className="flex items-center gap-3 shrink-0">
              <span className="hidden sm:inline text-sm text-gray-500 dark:text-gray-400 tabular-nums">{answeredCount}/{totalQuestions} {t('answered')}</span>
              {timeLeft !== null && (
                <TimerRing timeLeft={timeLeft} total={timeTotal || timeLeft} label={t('quizTimeLeft')} />
              )}
            </div>
          </div>

          {/* Overall progress */}
          <div className="mt-3 h-1.5 rounded-full bg-gray-100 dark:bg-gray-700 overflow-hidden">
            <motion.div
              className="h-full rounded-full bg-green-500"
              initial={false}
              animate={{ width: `${(answeredCount / totalQuestions) * 100}%` }}
              transition={{ duration: reduceMotion ? 0 : 0.35 }}
            />
          </div>
          <p className="sm:hidden mt-1.5 text-xs text-gray-500 dark:text-gray-400 tabular-nums">{answeredCount}/{totalQuestions} {t('answered')}</p>

          {/* Per-question dots (navigation) */}
          <div className="mt-3 flex flex-wrap gap-1.5" role="tablist">
            {questions.map((q, idx) => {
              const current = idx === currentQuestionIdx;
              const done = isAnswered(answers[q.id]);
              return (
                <button
                  key={q.id}
                  role="tab"
                  aria-selected={current}
                  aria-label={`${t('quizQuestionNav', { n: idx + 1 })} — ${current ? t('quizLegendCurrent') : done ? t('quizLegendAnswered') : t('quizLegendUnanswered')}`}
                  onClick={() => goTo(idx)}
                  className={`w-8 h-8 rounded-full text-xs font-bold tabular-nums transition-all ${
                    current
                      ? 'bg-primary-600 text-white ring-2 ring-offset-2 ring-primary-300 ring-offset-white dark:bg-primary-400 dark:text-white dark:ring-primary-500 dark:ring-offset-gray-800'
                      : done
                        ? 'bg-green-500 text-white hover:bg-green-600 dark:bg-green-600'
                        : 'bg-gray-100 text-gray-600 hover:bg-gray-200 dark:bg-gray-700 dark:text-gray-300 dark:hover:bg-gray-600'
                  }`}
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          <div className="mt-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-gray-500 dark:text-gray-400">
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-primary-600 dark:bg-primary-400" />{t('quizLegendCurrent')}</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-green-500" />{t('quizLegendAnswered')}</span>
            <span className="flex items-center gap-1.5"><span className="w-2.5 h-2.5 rounded-full bg-gray-200 dark:bg-gray-600" />{t('quizLegendUnanswered')}</span>
          </div>
        </div>

        {/* Question Card */}
        <div className="overflow-hidden">
          <AnimatePresence mode="wait" initial={false} custom={navDir}>
            <motion.div
              key={currentQ.id}
              custom={navDir}
              initial={{ opacity: 0, x: navDir * slide }}
              animate={{ opacity: 1, x: 0 }}
              exit={{ opacity: 0, x: -navDir * slide }}
              transition={{ duration: reduceMotion ? 0 : 0.2, ease: 'easeOut' }}
              className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4 sm:p-6"
            >
              <div className="flex items-center gap-3 mb-4">
                <span className="flex items-center justify-center w-10 h-10 rounded-xl bg-primary-600 text-white dark:bg-primary-400 dark:text-white font-bold text-lg tabular-nums shrink-0">
                  {currentQuestionIdx + 1}
                </span>
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-gray-500 dark:text-gray-400">
                  <span className="font-medium text-gray-700 dark:text-gray-200">{t('quizQuestionNav', { n: `${currentQuestionIdx + 1}/${totalQuestions}` })}</span>
                  <span aria-hidden="true">•</span>
                  <span>{currentQ.points} {t('pts')}</span>
                  <span aria-hidden="true">•</span>
                  <span>{t(TYPE_LABEL_KEY[currentQ.type])}</span>
                </div>
              </div>

              {/* Question */}
              <div className="mb-5">
                <MarkdownRenderer content={currentQ.question} onImageClick={openImage} zoomLabel={t('quizZoomImage')} />
              </div>

              {/* Answer Area */}
              {isChoice && (
                <div className="space-y-2.5" role={multi ? 'group' : 'radiogroup'}>
                  {multi && <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{t('selectAllApply')}</p>}
                  {currentQ.options!.map((opt, i) => {
                    const isSelected = selected.includes(opt.id);
                    return (
                      <motion.div
                        key={opt.id}
                        role={multi ? 'checkbox' : 'radio'}
                        aria-checked={isSelected}
                        tabIndex={0}
                        onClick={() => toggleOption(opt.id)}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); toggleOption(opt.id); }
                        }}
                        whileTap={reduceMotion ? undefined : { scale: 0.985 }}
                        className={`w-full text-left flex items-start gap-3 p-3 sm:p-3.5 rounded-xl border-2 cursor-pointer select-none transition-colors focus:outline-none focus-visible:ring-2 focus-visible:ring-primary-400 ${
                          isSelected
                            ? 'border-primary-500 bg-primary-50 dark:border-primary-400 dark:bg-primary-400/10'
                            : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 hover:bg-gray-50 dark:hover:border-gray-600 dark:hover:bg-gray-700/40'
                        }`}
                      >
                        <span className={`flex-shrink-0 w-8 h-8 flex items-center justify-center text-sm font-bold transition-colors ${
                          multi ? 'rounded-lg' : 'rounded-full'
                        } ${
                          isSelected
                            ? 'bg-primary-600 text-white dark:bg-primary-400 dark:text-white'
                            : 'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                        }`}>
                          {optionLetter(i)}
                        </span>
                        <div className="flex-1 min-w-0 pt-1.5">
                          <OptionContent text={opt.text} onImageClick={openImage} zoomLabel={t('quizZoomImage')} />
                        </div>
                        {isSelected && (
                          <CheckCircle2 className="w-5 h-5 mt-1.5 shrink-0 text-primary-600 dark:text-primary-300" aria-hidden="true" />
                        )}
                      </motion.div>
                    );
                  })}
                </div>
              )}

              {currentQ.type === 'OPEN_ENDED' && (
                <textarea
                  value={answers[currentQ.id]?.[0] || ''}
                  onChange={(e) => handleSaveAnswer(currentQ.id, [e.target.value])}
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm leading-relaxed focus:ring-2 focus:ring-primary-500"
                  rows={6}
                  placeholder={t('typeAnswerHere')}
                />
              )}

              {currentQ.type === 'CODE' && (
                <textarea
                  value={answers[currentQ.id]?.[0] || ''}
                  onChange={(e) => handleSaveAnswer(currentQ.id, [e.target.value])}
                  className="w-full px-4 py-3 border border-gray-300 dark:border-gray-600 rounded-xl bg-gray-900 text-green-400 text-sm font-mono leading-relaxed focus:ring-2 focus:ring-primary-500"
                  rows={8}
                  placeholder={t('writeCodeHere')}
                />
              )}
            </motion.div>
          </AnimatePresence>
        </div>

        {/* Navigation */}
        <div className="flex items-center justify-between gap-2">
          <button
            onClick={() => goTo(currentQuestionIdx - 1)}
            disabled={currentQuestionIdx === 0}
            className="flex items-center gap-2 px-4 py-2.5 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl disabled:opacity-30 transition-colors"
          >
            <ChevronLeft className="w-4 h-4" /> <span className="hidden sm:inline">{t('previous')}</span>
          </button>

          {currentQuestionIdx < totalQuestions - 1 ? (
            <button
              onClick={() => goTo(currentQuestionIdx + 1)}
              className="flex items-center gap-2 px-5 py-2.5 bg-primary-600 text-white dark:bg-primary-400 dark:text-white rounded-xl hover:bg-primary-700 dark:hover:bg-primary-300 dark:hover:text-gray-900 font-medium transition-colors"
            >
              {t('next')} <ChevronRight className="w-4 h-4" />
            </button>
          ) : (
            <button
              onClick={handleSubmitQuiz}
              disabled={submitting}
              className="flex items-center gap-2 px-5 py-2.5 bg-green-600 text-white rounded-xl hover:bg-green-700 font-medium transition-colors disabled:opacity-50"
            >
              <Send className="w-4 h-4" /> {submitting ? t('submitting') : t('submitQuiz')}
            </button>
          )}
        </div>

        {/* Unanswered warning */}
        {answeredCount < totalQuestions && (
          <div className="flex items-center gap-2 text-xs text-amber-700 dark:text-amber-400 bg-amber-50 dark:bg-amber-900/10 px-4 py-2 rounded-xl">
            <AlertTriangle className="w-4 h-4 shrink-0" />
            {totalQuestions - answeredCount} {t('questions')} {t('unanswered')}
          </div>
        )}

        <ImageLightbox image={zoomImage} onClose={closeImage} closeLabel={t('quizCloseImage')} />
      </div>
    );
  }

  // ================== RESULTS VIEW ==================
  if (viewMode === 'results' && results) {
    const attempt = results.attempt || results;
    const quizTitle = attempt.quiz?.title || resultQuiz?.title || activeQuiz?.title || 'Quiz';
    const currentAttemptId: string | null = attempt.id || null;
    const passMark = passMarkOf(resultQuiz || attempt.quiz || activeQuiz);
    const hasScore = results.score !== null && results.score !== undefined;
    const score: number = hasScore ? Number(results.score) : 0;
    const tier = scoreTier(score, passMark);
    const tierText = { top: 'quizTierTop', pass: 'quizTierPass', mid: 'quizTierMid', low: 'quizTierLow' }[tier];
    const celebrate = justCompleted && hasScore && (results.passed === true || (results.passed == null && score >= 90));
    const answersList: any[] = Array.isArray(results.answers) ? results.answers : [];
    const hasReview = answersList.length > 0;
    const correctCount = answersList.filter((a) => a.isCorrect === true).length;
    const wrongCount = answersList.filter((a) => a.isCorrect === false).length;
    const timeSpent: number | null = results.timeSpentSec ?? attempt.timeSpentSec ?? null;
    const fmtSpent = (sec: number) => (sec >= 60 ? `${Math.floor(sec / 60)}m ${sec % 60}s` : `${sec}s`);
    const canRetakeHere = !!resultQuiz && resultQuiz.canRetake && !resultQuiz.hasInProgress && !resultQuiz.locked;

    // Module trainer: mistakes per source lesson (only where the review shows correctness)
    const byLesson = new Map<string, { lesson: any; total: number; wrong: number }>();
    for (const a of answersList) {
      const lesson = a.question?.sourceLesson;
      if (!lesson || a.isCorrect === null || a.isCorrect === undefined) continue;
      const row = byLesson.get(lesson.id) || { lesson, total: 0, wrong: 0 };
      row.total += 1;
      if (a.isCorrect === false) row.wrong += 1;
      byLesson.set(lesson.id, row);
    }
    const lessonRows = [...byLesson.values()].sort((a, b) => b.wrong / b.total - a.wrong / a.total || b.wrong - a.wrong);

    const optionText = (q: any, id: string) =>
      (q.options as Array<{ id: string; text: string }> | null)?.find((o) => o.id === id)?.text ?? id;
    const renderAnswerValue = (q: any, value: any, tone: string) => {
      const values: any[] = Array.isArray(value) ? value : value === null || value === undefined ? [] : [value];
      const given = values.filter((v) => (typeof v === 'string' ? v.trim() !== '' : v != null));
      if (given.length === 0) return <span className="italic text-gray-500 dark:text-gray-400">{t('quizSkipped')}</span>;
      if (q.options) {
        return (
          <div className="flex flex-col gap-1.5">
            {given.map((id: string) => (
              <div key={id} className={`rounded-lg px-2.5 py-1.5 text-sm ${tone}`}>
                <OptionContent text={optionText(q, id)} onImageClick={openImage} zoomLabel={t('quizZoomImage')} />
              </div>
            ))}
          </div>
        );
      }
      return <div className={`rounded-lg px-2.5 py-1.5 text-sm whitespace-pre-wrap break-words font-mono ${tone}`}>{given.join(', ')}</div>;
    };
    const scrollToReview = (idx: number) => {
      document.getElementById(`review-q-${idx}`)?.scrollIntoView({ behavior: reduceMotion ? 'auto' : 'smooth', block: 'start' });
    };

    return (
      <div className="max-w-3xl mx-auto space-y-5">
        <ConfettiBurst fire={celebrate} />
        <button onClick={backToList} className="flex items-center gap-2 text-sm text-gray-600 hover:text-gray-800 dark:text-gray-300 dark:hover:text-white bg-gray-100 dark:bg-gray-800 px-4 py-2 rounded-xl border border-gray-200 dark:border-gray-700 hover:border-gray-300 dark:hover:border-gray-600 transition-all">
          <ArrowLeft className="w-4 h-4" /> {backLabel}
        </button>

        {/* Score Card */}
        <motion.div
          initial={reduceMotion ? false : { opacity: 0, y: 12 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.3 }}
          className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-5 sm:p-8 text-center"
        >
          <h2 className="text-lg sm:text-xl font-bold text-gray-900 dark:text-white mb-4 break-words">{quizTitle}</h2>

          {hasScore ? (
            <>
              <ScoreRing score={score} tier={tier} />
              <motion.div
                className="text-5xl mt-3 leading-none"
                aria-hidden="true"
                initial={reduceMotion ? false : { scale: 0, rotate: -20 }}
                animate={{ scale: 1, rotate: 0 }}
                transition={{ type: 'spring', stiffness: 260, damping: 14, delay: reduceMotion ? 0 : 0.9 }}
              >
                {TIER_EMOJI[tier]}
              </motion.div>
              <p className="mt-2 text-base font-semibold text-gray-800 dark:text-gray-100">{t(tierText)}</p>
            </>
          ) : (
            <>
              <div className="text-5xl leading-none" aria-hidden="true">⏳</div>
              <p className="mt-3 font-semibold text-gray-800 dark:text-gray-100">{t('quizTierPending')}</p>
              <p className="mt-1 text-sm text-gray-500 dark:text-gray-400">{t('awaitingManualGrading')}</p>
            </>
          )}

          {results.passed !== null && results.passed !== undefined && (
            <div className={`mt-4 inline-flex items-center gap-1.5 px-4 py-1.5 rounded-full text-sm font-medium ${
              results.passed ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
            }`}>
              {results.passed ? <><CheckCircle2 className="w-4 h-4" /> {t('statusPassed')}</> : <><XCircle className="w-4 h-4" /> {t('statusNotPassed')}</>}
              {passMark != null && <span className="opacity-70">· {t('practicePassMark', { n: passMark })}</span>}
            </div>
          )}

          {results.hasManualGrading && hasScore && (
            <div className="mt-3 px-4 py-2 bg-yellow-50 dark:bg-yellow-900/10 rounded-xl text-xs text-yellow-700 dark:text-yellow-400">
              {t('manualGradingNote')}
            </div>
          )}

          {canRetakeHere && (
            <div className="mt-5">
              <button
                onClick={() => handleStartQuiz(resultQuiz!)}
                disabled={readOnly}
                title={readOnly ? t('vaDisabledHint') : undefined}
                className="inline-flex items-center gap-2 px-5 py-2.5 bg-primary-600 text-white dark:bg-primary-400 dark:text-white rounded-xl hover:bg-primary-700 dark:hover:bg-primary-300 dark:hover:text-gray-900 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
              >
                <RotateCcw className="w-4 h-4" /> {resultQuiz!.kind === 'PRACTICE' ? t('practiceRetake') : t('retake')}
              </button>
            </div>
          )}
        </motion.div>

        {/* Stat tiles */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
          <StatTile emoji="✅" label={t('quizStatCorrect')} value={hasReview ? String(correctCount) : '—'} tone="text-green-600 dark:text-green-400" />
          <StatTile emoji="❌" label={t('quizStatWrong')} value={hasReview ? String(wrongCount) : '—'} tone="text-red-600 dark:text-red-400" />
          <StatTile emoji="⏱️" label={t('quizStatTime')} value={timeSpent ? fmtSpent(timeSpent) : '—'} tone="text-blue-600 dark:text-blue-400" />
          <StatTile
            emoji="⭐"
            label={t('quizStatPoints')}
            value={results.totalPoints !== null && results.totalPoints !== undefined && results.maxPoints ? `${results.totalPoints}/${results.maxPoints}` : '—'}
            tone="text-amber-600 dark:text-amber-400"
          />
        </div>

        {/* Per-question strip */}
        {hasReview && (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4">
            <h3 className="font-semibold text-gray-900 dark:text-white text-sm">{t('quizStripTitle')}</h3>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-3">{t('quizStripHint')}</p>
            <div className="flex flex-wrap gap-1.5">
              {answersList.map((a: any, idx: number) => (
                <button
                  key={a.id}
                  onClick={() => scrollToReview(idx)}
                  aria-label={`${t('quizQuestionNav', { n: idx + 1 })}: ${a.isCorrect === true ? t('quizStatCorrect') : a.isCorrect === false ? t('quizStatWrong') : t('pendingGrading')}`}
                  className={`w-8 h-8 rounded-lg text-xs font-bold tabular-nums transition-transform hover:scale-110 motion-reduce:hover:scale-100 ${
                    a.isCorrect === true ? 'bg-green-500 text-white' :
                    a.isCorrect === false ? 'bg-red-500 text-white' :
                    'bg-gray-200 text-gray-600 dark:bg-gray-700 dark:text-gray-300'
                  }`}
                >
                  {idx + 1}
                </button>
              ))}
            </div>
          </div>
        )}

        {/* Score history */}
        {history.length >= 2 && (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4">
            <h3 className="font-semibold text-gray-900 dark:text-white text-sm mb-2">📈 {t('quizHistoryTitle')}</h3>
            <QuizHistoryChart points={history} currentId={currentAttemptId} passMark={passMark} t={t} />
          </div>
        )}

        {/* Mistakes per lesson (module trainer) */}
        {lessonRows.length > 0 && (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700 p-4">
            <h3 className="font-semibold text-gray-900 dark:text-white text-sm mb-3">🔎 {t('quizLessonsTitle')}</h3>
            <div className="space-y-3">
              {lessonRows.map((row) => {
                const pct = Math.round((row.wrong / row.total) * 100);
                return (
                  <div key={row.lesson.id}>
                    <div className="flex items-baseline justify-between gap-3 text-xs mb-1">
                      <span className="text-gray-700 dark:text-gray-200 truncate">{tField(row.lesson, 'title')}</span>
                      <span className="shrink-0 text-gray-500 dark:text-gray-400 tabular-nums">{t('quizLessonsRow', { wrong: row.wrong, total: row.total })}</span>
                    </div>
                    <div className="h-2 rounded-full bg-green-100 dark:bg-green-900/30 overflow-hidden">
                      <motion.div
                        className="h-full rounded-full bg-red-500"
                        initial={{ width: reduceMotion ? `${pct}%` : 0 }}
                        animate={{ width: `${pct}%` }}
                        transition={{ duration: reduceMotion ? 0 : 0.6, ease: 'easeOut' }}
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        )}

        {/* Answer Review */}
        {hasReview && (
          <div className="bg-white dark:bg-gray-800 rounded-2xl border border-gray-200 dark:border-gray-700">
            <div className="p-4 border-b border-gray-200 dark:border-gray-700">
              <h3 className="font-semibold text-gray-900 dark:text-white">{t('answerReview')}</h3>
            </div>
            <div className="divide-y divide-gray-100 dark:divide-gray-700/60">
              {answersList.map((a: any, idx: number) => (
                <div key={a.id} id={`review-q-${idx}`} className="p-4 scroll-mt-20">
                  <div className="flex items-start gap-3">
                    <div className="flex flex-col items-center gap-1 shrink-0">
                      <span className={`flex items-center justify-center w-7 h-7 rounded-full text-xs font-bold ${
                        a.isCorrect === true ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
                        a.isCorrect === false ? 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400' :
                        'bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-400'
                      }`}>
                        {idx + 1}
                      </span>
                      <span className="text-lg leading-none" aria-hidden="true">
                        {a.isCorrect === true ? '✅' : a.isCorrect === false ? '❌' : '⏳'}
                      </span>
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm mb-2">
                        <MarkdownRenderer content={a.question.question} onImageClick={openImage} zoomLabel={t('quizZoomImage')} />
                      </div>
                      {/* Student's answer */}
                      <div className="text-xs">
                        <p className="text-gray-500 dark:text-gray-400 mb-1">{t('yourAnswer')}</p>
                        {renderAnswerValue(
                          a.question,
                          a.answer,
                          a.isCorrect === true ? 'bg-green-50 text-green-800 dark:bg-green-900/20 dark:text-green-300' :
                          a.isCorrect === false ? 'bg-red-50 text-red-800 dark:bg-red-900/20 dark:text-red-300' :
                          'bg-gray-50 text-gray-700 dark:bg-gray-900/40 dark:text-gray-300',
                        )}
                      </div>
                      {/* Correct answer */}
                      {a.question.correctAnswer && a.isCorrect === false && (
                        <div className="text-xs mt-2">
                          <p className="text-gray-500 dark:text-gray-400 mb-1">{t('correctAnswer')}</p>
                          {renderAnswerValue(a.question, a.question.correctAnswer, 'bg-green-50 text-green-800 dark:bg-green-900/20 dark:text-green-300')}
                        </div>
                      )}
                      {/* Explanation */}
                      {a.question.explanation && (
                        <div className="mt-3 flex gap-2 px-3 py-2 bg-blue-50 dark:bg-blue-900/15 border border-blue-100 dark:border-blue-900/40 rounded-xl">
                          <span className="text-base leading-none mt-0.5" aria-hidden="true">💡</span>
                          <div className="min-w-0 flex-1">
                            <p className="text-[11px] font-semibold uppercase tracking-wide text-blue-700 dark:text-blue-300">{t('quizExplanation')}</p>
                            <MarkdownRenderer content={a.question.explanation} onImageClick={openImage} zoomLabel={t('quizZoomImage')} className="[&_p]:my-1" />
                          </div>
                        </div>
                      )}
                      {/* Points */}
                      <div className="mt-2 text-[11px] text-gray-500 dark:text-gray-400">
                        {a.pointsEarned !== null ? `${a.pointsEarned}/${a.question.points} ${t('pts')}` : t('pendingGrading')}
                      </div>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}

        <button onClick={backToList} className="w-full py-3 text-center text-primary-600 hover:text-primary-700 dark:text-primary-300 dark:hover:text-primary-200 font-medium text-sm">
          ← {fromLesson ? t('quizBackToLesson') : fromPractice ? t('practiceBack') : t('backToAllQuizzes')}
        </button>

        <ImageLightbox image={zoomImage} onClose={closeImage} closeLabel={t('quizCloseImage')} />
      </div>
    );
  }

  // ================== QUIZ LIST VIEW ==================
  // Stats
  // Practice-board tests live on /lms/student/practice; keep them out of the course quiz list
  const listQuizzes = quizzes.filter((q) => q.kind !== 'PRACTICE');
  const totalQuizzes = listQuizzes.length;
  const completedQuizzes = listQuizzes.filter((q) => q.bestAttempt).length;
  const passedQuizzes = listQuizzes.filter((q) => q.passed === true).length;
  const avgScore = listQuizzes.filter((q) => q.bestAttempt?.score != null).reduce((sum, q) => sum + (q.bestAttempt?.score || 0), 0) / (completedQuizzes || 1);

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} className="p-2 text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
          <ArrowLeft className="w-5 h-5" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('quizzes')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">{t('testKnowledge')}</p>
        </div>
      </div>

      {/* Stats */}
      <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
        <div className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700">
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('total')}</p>
          <p className="text-2xl font-bold text-gray-900 dark:text-white">{totalQuizzes}</p>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700">
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('statusCompleted')}</p>
          <p className="text-2xl font-bold text-blue-600 dark:text-blue-400">{completedQuizzes}</p>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700">
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('statusPassed')}</p>
          <p className="text-2xl font-bold text-green-700 dark:text-green-400">{passedQuizzes}</p>
        </div>
        <div className="bg-white dark:bg-gray-800 rounded-xl p-4 border border-gray-200 dark:border-gray-700">
          <p className="text-xs text-gray-500 dark:text-gray-400">{t('avgScore')}</p>
          <p className="text-2xl font-bold text-secondary-600 dark:text-secondary-400">{completedQuizzes > 0 ? Math.round(avgScore) : '—'}%</p>
        </div>
      </div>

      {/* Quiz Cards */}
      {listQuizzes.length === 0 ? (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-12 text-center">
          <FileQuestion className="w-16 h-16 text-gray-200 dark:text-gray-700 mx-auto mb-4" />
          <h3 className="text-lg font-medium text-gray-500 dark:text-gray-400">{t('noQuizzesAvailable')}</h3>
          <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('noQuizzesPublished')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {listQuizzes.map((quiz) => (
            <div key={quiz.id} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 overflow-hidden hover:shadow-lg transition-shadow">
              <div className="p-5">
                <div className="flex items-start justify-between mb-3">
                  <h3 className="font-bold text-gray-900 dark:text-white">{quiz.title}</h3>
                  {quiz.passed !== null && (
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                      quiz.passed ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' : 'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                    }`}>
                      {quiz.passed ? t('statusPassed') : t('statusNotPassed')}
                    </span>
                  )}
                </div>
                {quiz.description && (
                  <p className="text-sm text-gray-600 dark:text-gray-400 mb-3 line-clamp-2">{quiz.description}</p>
                )}

                {/* Quiz Meta */}
                <div className="flex flex-wrap gap-2 mb-4 text-xs">
                  <span className="flex items-center gap-1 px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded-lg">
                    <FileQuestion className="w-3 h-3" /> {quiz.questionsPerAttempt ? Math.min(quiz.questionsPerAttempt, quiz._count.questions) : quiz._count.questions} {t('questions')}
                  </span>
                  {quiz.timeLimit && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 rounded-lg">
                      <Clock className="w-3 h-3" /> {quiz.timeLimit} {t('min')}
                    </span>
                  )}
                  <span className="flex items-center gap-1 px-2 py-1 bg-secondary-50 dark:bg-secondary-900/20 text-secondary-700 dark:text-secondary-400 rounded-lg">
                    <Target className="w-3 h-3" /> {quiz.attemptsUsed}/{quiz.maxAttempts === 0 ? '∞' : quiz.maxAttempts} {t('attempts')}
                  </span>
                  {quiz.passingScore && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 rounded-lg">
                      <Award className="w-3 h-3" /> {t('pass')} {quiz.passingScore}%
                    </span>
                  )}
                </div>

                {/* Best Score */}
                {quiz.bestAttempt && (
                  <div className="flex items-center justify-between py-2 px-3 bg-gray-50 dark:bg-gray-900/50 rounded-lg mb-3">
                    <span className="text-xs text-gray-500 dark:text-gray-400">{t('bestScore')}</span>
                    <span className={`font-bold text-sm ${
                      (quiz.bestAttempt.score || 0) >= 70 ? 'text-green-700 dark:text-green-400' : (quiz.bestAttempt.score || 0) >= 50 ? 'text-yellow-700 dark:text-yellow-400' : 'text-red-600'
                    }`}>
                      {quiz.bestAttempt.score !== null ? `${quiz.bestAttempt.score}%` : t('statusPending')}
                    </span>
                  </div>
                )}

                {/* Actions */}
                <div className="flex gap-2">
                  {quiz.locked && !quiz.hasInProgress ? (
                    <div className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded-xl text-sm">
                      🔒 {t('testLockedShort')}
                    </div>
                  ) : quiz.hasInProgress ? (
                    <button
                      onClick={() => handleStartQuiz(quiz)}
                      disabled={readOnly}
                      title={readOnly ? t('vaDisabledHint') : undefined}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-yellow-500 text-white rounded-xl hover:bg-yellow-600 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <RotateCcw className="w-4 h-4" /> {t('continueQuiz')}
                    </button>
                  ) : quiz.canRetake ? (
                    <button
                      onClick={() => handleStartQuiz(quiz)}
                      disabled={readOnly}
                      title={readOnly ? t('vaDisabledHint') : undefined}
                      className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-600 text-white rounded-xl hover:bg-primary-700 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                    >
                      <Play className="w-4 h-4" /> {quiz.attemptsUsed > 0 ? t('retake') : t('startQuiz')}
                    </button>
                  ) : (
                    <div className="flex-1 flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded-xl text-sm">
                      {t('noAttemptsLeft')}
                    </div>
                  )}
                  {quiz.bestAttempt && (
                    <button
                      onClick={() => handleViewResults(quiz.bestAttempt.id)}
                      className="flex items-center gap-1.5 px-3 py-2.5 border border-gray-200 dark:border-gray-700 rounded-xl hover:bg-gray-50 dark:hover:bg-gray-700 text-sm text-gray-600 dark:text-gray-400"
                    >
                      <Eye className="w-4 h-4" /> {t('results')}
                    </button>
                  )}
                </div>
              </div>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}

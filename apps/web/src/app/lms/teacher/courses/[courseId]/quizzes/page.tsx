'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback } from 'react';
import { useParams, useRouter } from 'next/navigation';
import {
  ArrowLeft, Plus, Trash2, Edit3, Eye, EyeOff, Clock, Target, Users,
  CheckCircle2, XCircle, GripVertical, ChevronDown, ChevronUp, Award,
  BarChart3, FileQuestion, ToggleLeft, ToggleRight, Save, Send, Code,
  AlignLeft, ListChecks, CircleDot, Hash, BookOpen, Trophy,
} from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import MarkdownEditor from '@/components/shared/MarkdownEditor';
import { api } from '@/lib/api';
import { useLmsT } from '@/hooks/useLmsT';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';
import { QuizStatsPanel } from '@/components/lms/insights/QuizStatsPanel';

const API = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface QuizQuestion {
  id: string;
  type: 'MULTIPLE_CHOICE' | 'MULTIPLE_SELECT' | 'TRUE_FALSE' | 'OPEN_ENDED' | 'CODE';
  question: string;
  options: Array<{ id: string; text: string }> | null;
  correctAnswer: any;
  points: number;
  explanation: string | null;
  order: number;
}

interface LessonOption {
  id: string;
  titleAz: string;
  titleRu: string;
  titleEn: string;
  order: number;
}

interface Quiz {
  id: string;
  title: string;
  lessonId: string | null;
  lesson: LessonOption | null;
  description: string | null;
  timeLimit: number | null;
  maxAttempts: number;
  passingScore: number | null;
  isActive: boolean;
  isPublished: boolean;
  showResults: boolean;
  shuffleQuestions: boolean;
  kind: QuizKind;
  category: string | null;
  questionsPerAttempt: number | null;
  teacher: { id: string; nameAz: string; nameRu: string; nameEn: string } | null;
  questions: QuizQuestion[];
  attempts: any[];
  _count: { questions: number; attempts: number };
  stats: { totalAttempts: number; completedAttempts: number; avgScore: number | null };
  createdAt: string;
}

type QuizKind = 'LESSON' | 'PRACTICE' | 'EXAM';

// labelKey = LMS i18n key (translated at render time)
const QUIZ_KINDS: Array<{ value: QuizKind; labelKey: string }> = [
  { value: 'LESSON', labelKey: 'coKindLESSON' },
  { value: 'PRACTICE', labelKey: 'navPractice' },
  { value: 'EXAM', labelKey: 'coKindEXAM' },
];

const PRACTICE_CATEGORIES = [
  { value: 'materials', labelKey: 'practiceCatMaterials' },
  { value: 'logic', labelKey: 'practiceCatLogic' },
  { value: 'interview', labelKey: 'practiceCatInterview' },
];

const KIND_BADGE: Record<QuizKind, string> = {
  LESSON: 'bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300',
  PRACTICE: 'bg-purple-100 dark:bg-purple-900/30 text-purple-700 dark:text-purple-400',
  EXAM: 'bg-red-100 dark:bg-red-900/30 text-red-700 dark:text-red-400',
};

function kindLabel(kind: QuizKind, lt: (key: string) => string) {
  const k = QUIZ_KINDS.find((x) => x.value === kind);
  return k ? lt(k.labelKey) : kind;
}

function categoryLabel(category: string | null, lt: (key: string) => string) {
  const c = PRACTICE_CATEGORIES.find((x) => x.value === category);
  return c ? lt(c.labelKey) : category || '';
}

const QUESTION_TYPES = [
  { value: 'MULTIPLE_CHOICE', labelKey: 'qTypeMultipleChoice', icon: CircleDot, descKey: 'qDescMultipleChoice' },
  { value: 'MULTIPLE_SELECT', labelKey: 'qTypeMultipleSelect', icon: ListChecks, descKey: 'qDescMultipleSelect' },
  { value: 'TRUE_FALSE', labelKey: 'qTypeTrueFalse', icon: ToggleLeft, descKey: 'qDescTrueFalse' },
  { value: 'OPEN_ENDED', labelKey: 'qTypeOpenEnded', icon: AlignLeft, descKey: 'qDescOpenEnded' },
  { value: 'CODE', labelKey: 'qTypeCode', icon: Code, descKey: 'qDescCode' },
];

function generateId() {
  return Math.random().toString(36).substring(2, 10);
}

export default function TeacherQuizzesPage() {
  const { courseId } = useParams();
  const router = useRouter();
  const { token } = useAuthStore();
  const { t: lt, tField } = useLmsT();

  // Question images go to Cloudinary via /upload/file (admins and teachers), inserted as ![](url)
  const uploadQuestionImage = async (file: File) => {
    const formData = new FormData();
    formData.append('file', file);
    const res = await api.upload<{ success: boolean; data?: { url: string }; message?: string }>(
      '/upload/file', formData, { token: token || undefined },
    );
    if (!res.success || !res.data?.url) throw new Error(res.message || 'Upload failed');
    return res.data.url;
  };
  const imageUploadLabels = {
    insert: lt('quizInsertImage'),
    uploading: lt('quizUploadingImage'),
    failed: lt('quizImageUploadFailed'),
    imageOnly: lt('quizImageOnly'),
  };

  const [quizzes, setQuizzes] = useState<Quiz[]>([]);
  const [selectedQuiz, setSelectedQuiz] = useState<Quiz | null>(null);
  const [loading, setLoading] = useState(true);
  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showQuestionModal, setShowQuestionModal] = useState(false);
  const [editingQuestion, setEditingQuestion] = useState<QuizQuestion | null>(null);
  const [showDeleteModal, setShowDeleteModal] = useState<string | null>(null);
  const [showGradeModal, setShowGradeModal] = useState<any>(null);

  // Quiz form state
  const [quizForm, setQuizForm] = useState({
    title: '',
    description: '',
    timeLimit: '',
    maxAttempts: '1',
    passingScore: '',
    showResults: true,
    shuffleQuestions: false,
    lessonId: '',
    kind: 'LESSON' as QuizKind,
    category: 'materials',
    questionsPerAttempt: '',
    unlimitedAttempts: false,
  });
  const [formError, setFormError] = useState('');
  // Practice leaderboard view
  const [showLeaderboard, setShowLeaderboard] = useState(false);
  const [lbPeriod, setLbPeriod] = useState<'all' | 'month' | 'week'>('all');
  const [lbRows, setLbRows] = useState<any[] | null>(null);
  const [lessons, setLessons] = useState<LessonOption[]>([]);
  // '' = all lessons, 'none' = not linked to a lesson, otherwise lesson id
  const [lessonFilter, setLessonFilter] = useState('');
  const [editingQuizId, setEditingQuizId] = useState<string | null>(null);
  // Right panel: questions editor or statistics of the selected quiz
  const [detailTab, setDetailTab] = useState<'questions' | 'stats'>('questions');

  // Question form state
  const [questionForm, setQuestionForm] = useState({
    type: 'MULTIPLE_CHOICE' as string,
    question: '',
    options: [
      { id: generateId(), text: '' },
      { id: generateId(), text: '' },
      { id: generateId(), text: '' },
      { id: generateId(), text: '' },
    ],
    correctAnswer: [] as string[],
    points: '1',
    explanation: '',
  });

  const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };

  const fetchQuizzes = useCallback(async () => {
    try {
      const res = await authFetch(`${API}/api/quizzes/courses/${courseId}`, { headers });
      const data = await res.json();
      if (data.success) setQuizzes(data.data);
    } catch (err) {
      console.error('Failed to fetch quizzes:', err);
    } finally {
      setLoading(false);
    }
  }, [courseId, token]);

  const fetchQuizDetail = useCallback(async (quizId: string) => {
    try {
      const res = await authFetch(`${API}/api/quizzes/courses/${courseId}/${quizId}`, { headers });
      const data = await res.json();
      if (data.success) setSelectedQuiz(data.data);
    } catch (err) {
      console.error('Failed to fetch quiz detail:', err);
    }
  }, [courseId, token]);

  useEffect(() => { fetchQuizzes(); }, [fetchQuizzes]);

  // Course lessons for the lesson select / filter
  useEffect(() => {
    authFetch(`${API}/api/teacher/courses/${courseId}/lessons`, { headers })
      .then((r) => r.json())
      .then((data) => {
        if (data.success) {
          setLessons(
            (data.data || [])
              .map((l: any) => ({ id: l.id, titleAz: l.titleAz, titleRu: l.titleRu, titleEn: l.titleEn, order: l.order }))
              .sort((a: LessonOption, b: LessonOption) => a.order - b.order)
          );
        }
      })
      .catch((err) => console.error('Failed to fetch lessons:', err));
  }, [courseId, token]);

  useEffect(() => {
    if (!showLeaderboard) return;
    setLbRows(null);
    authFetch(`${API}/api/quizzes/practice/${courseId}/leaderboard?period=${lbPeriod}`, { headers })
      .then((r) => r.json())
      .then((data) => setLbRows(data.success ? data.data.rows : []))
      .catch((err) => { console.error('Failed to fetch leaderboard:', err); setLbRows([]); });
  }, [showLeaderboard, lbPeriod, courseId, token]);

  const filteredQuizzes = quizzes.filter((q) =>
    !lessonFilter ? true : lessonFilter === 'none' ? !q.lessonId : q.lessonId === lessonFilter
  );

  // QUIZ CRUD
  const handleSaveQuiz = async () => {
    if (!quizForm.title.trim()) return;

    const payload = {
      title: quizForm.title,
      description: quizForm.description || null,
      timeLimit: quizForm.timeLimit ? parseInt(quizForm.timeLimit) : null,
      maxAttempts: quizForm.unlimitedAttempts ? 0 : (parseInt(quizForm.maxAttempts) || 1),
      passingScore: quizForm.passingScore ? parseFloat(quizForm.passingScore) : null,
      showResults: quizForm.showResults,
      shuffleQuestions: quizForm.shuffleQuestions,
      lessonId: quizForm.lessonId || null,
      kind: quizForm.kind,
      category: quizForm.kind === 'PRACTICE' ? quizForm.category : null,
      questionsPerAttempt: quizForm.questionsPerAttempt ? parseInt(quizForm.questionsPerAttempt) : null,
    };

    const url = editingQuizId
      ? `${API}/api/quizzes/courses/${courseId}/${editingQuizId}`
      : `${API}/api/quizzes/courses/${courseId}`;

    const res = await authFetch(url, {
      method: editingQuizId ? 'PUT' : 'POST',
      headers,
      body: JSON.stringify(payload),
    });
    const data = await res.json();
    if (!data.success) {
      setFormError(data.message || lt('tqSaveFailed'));
    } else {
      setShowCreateModal(false);
      resetQuizForm();
      fetchQuizzes();
      if (editingQuizId && selectedQuiz?.id === editingQuizId) {
        fetchQuizDetail(editingQuizId);
      }
    }
  };

  const handleDeleteQuiz = async (quizId: string) => {
    const res = await authFetch(`${API}/api/quizzes/courses/${courseId}/${quizId}`, {
      method: 'DELETE',
      headers,
    });
    const data = await res.json();
    if (data.success) {
      setShowDeleteModal(null);
      if (selectedQuiz?.id === quizId) setSelectedQuiz(null);
      fetchQuizzes();
    } else {
      // e.g. 409 QUIZ_HAS_ATTEMPTS: student results are kept — unpublish instead
      setShowDeleteModal(null);
      alert(data.message || lt('tqDeleteFailed'));
    }
  };

  const handleTogglePublish = async (quiz: Quiz) => {
    const res = await authFetch(`${API}/api/quizzes/courses/${courseId}/${quiz.id}`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ isPublished: !quiz.isPublished }),
    });
    const data = await res.json();
    if (data.success) {
      fetchQuizzes();
      if (selectedQuiz?.id === quiz.id) fetchQuizDetail(quiz.id);
    }
  };

  // QUESTION CRUD
  const handleSaveQuestion = async () => {
    if (!questionForm.question.trim()) return;
    if (!selectedQuiz) return;

    let correctAnswer = questionForm.correctAnswer;
    if (questionForm.type === 'TRUE_FALSE') {
      correctAnswer = questionForm.correctAnswer;
    }

    const payload: any = {
      type: questionForm.type,
      question: questionForm.question,
      correctAnswer,
      points: parseFloat(questionForm.points) || 1,
      explanation: questionForm.explanation || null,
    };

    if (['MULTIPLE_CHOICE', 'MULTIPLE_SELECT'].includes(questionForm.type)) {
      payload.options = questionForm.options.filter((o) => o.text.trim());
      if (payload.options.length < 2) return; // need at least 2 options
    } else if (questionForm.type === 'TRUE_FALSE') {
      payload.options = [
        { id: 'true', text: 'True' },
        { id: 'false', text: 'False' },
      ];
    }

    if (editingQuestion) {
      // Update
      const res = await authFetch(`${API}/api/quizzes/questions/${editingQuestion.id}`, {
        method: 'PUT',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        setShowQuestionModal(false);
        resetQuestionForm();
        fetchQuizDetail(selectedQuiz.id);
      }
    } else {
      // Create
      const res = await authFetch(`${API}/api/quizzes/courses/${courseId}/${selectedQuiz.id}/questions`, {
        method: 'POST',
        headers,
        body: JSON.stringify(payload),
      });
      const data = await res.json();
      if (data.success) {
        setShowQuestionModal(false);
        resetQuestionForm();
        fetchQuizDetail(selectedQuiz.id);
      }
    }
  };

  const handleDeleteQuestion = async (questionId: string) => {
    if (!selectedQuiz) return;
    const res = await authFetch(`${API}/api/quizzes/questions/${questionId}`, {
      method: 'DELETE',
      headers,
    });
    const data = await res.json();
    if (data.success) {
      fetchQuizDetail(selectedQuiz.id);
    } else {
      // e.g. 409 QUESTION_HAS_ANSWERS: answered questions can be edited, not deleted
      alert(data.message || lt('tqDeleteQuestionFailed'));
    }
  };

  // Grade open-ended answer
  const handleGradeAnswer = async () => {
    if (!showGradeModal) return;
    const { attemptId, answerId, pointsEarned, isCorrect } = showGradeModal;

    const res = await authFetch(`${API}/api/quizzes/attempts/${attemptId}/answers/${answerId}/grade`, {
      method: 'PUT',
      headers,
      body: JSON.stringify({ pointsEarned: parseFloat(pointsEarned), isCorrect }),
    });
    const data = await res.json();
    if (data.success) {
      setShowGradeModal(null);
      if (selectedQuiz) fetchQuizDetail(selectedQuiz.id);
    }
  };

  // Reset forms
  const resetQuizForm = () => {
    setQuizForm({
      title: '', description: '', timeLimit: '', maxAttempts: '1', passingScore: '', showResults: true, shuffleQuestions: false, lessonId: '',
      kind: 'LESSON', category: 'materials', questionsPerAttempt: '', unlimitedAttempts: false,
    });
    setFormError('');
    setEditingQuizId(null);
  };

  const resetQuestionForm = () => {
    setQuestionForm({
      type: 'MULTIPLE_CHOICE',
      question: '',
      options: [{ id: generateId(), text: '' }, { id: generateId(), text: '' }, { id: generateId(), text: '' }, { id: generateId(), text: '' }],
      correctAnswer: [],
      points: '1',
      explanation: '',
    });
    setEditingQuestion(null);
  };

  const openEditQuiz = (quiz: Quiz) => {
    setQuizForm({
      title: quiz.title,
      description: quiz.description || '',
      timeLimit: quiz.timeLimit ? quiz.timeLimit.toString() : '',
      maxAttempts: quiz.maxAttempts === 0 ? '1' : quiz.maxAttempts.toString(),
      passingScore: quiz.passingScore ? quiz.passingScore.toString() : '',
      showResults: quiz.showResults,
      shuffleQuestions: quiz.shuffleQuestions,
      lessonId: quiz.lessonId || '',
      kind: quiz.kind || 'LESSON',
      category: quiz.category || 'materials',
      questionsPerAttempt: quiz.questionsPerAttempt ? quiz.questionsPerAttempt.toString() : '',
      unlimitedAttempts: quiz.maxAttempts === 0,
    });
    setFormError('');
    setEditingQuizId(quiz.id);
    setShowCreateModal(true);
  };

  const openEditQuestion = (q: QuizQuestion) => {
    setQuestionForm({
      type: q.type,
      question: q.question,
      options: q.options && q.options.length > 0 ? q.options : [
        { id: generateId(), text: '' },
        { id: generateId(), text: '' },
      ],
      correctAnswer: Array.isArray(q.correctAnswer) ? q.correctAnswer : [q.correctAnswer],
      points: q.points.toString(),
      explanation: q.explanation || '',
    });
    setEditingQuestion(q);
    setShowQuestionModal(true);
  };

  const addOption = () => {
    setQuestionForm((prev) => ({
      ...prev,
      options: [...prev.options, { id: generateId(), text: '' }],
    }));
  };

  const removeOption = (idx: number) => {
    setQuestionForm((prev) => {
      const newOptions = prev.options.filter((_, i) => i !== idx);
      const removedId = prev.options[idx].id;
      return {
        ...prev,
        options: newOptions,
        correctAnswer: prev.correctAnswer.filter((a) => a !== removedId),
      };
    });
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 min-w-0">
          <button onClick={() => router.push(`/lms/teacher/courses/${courseId}`)} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg transition-colors">
            <ArrowLeft className="w-5 h-5" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{lt('quizzes')}</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">{lt('createManageQuizzes')}</p>
          </div>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <button
            onClick={() => setShowLeaderboard((v) => !v)}
            className={`flex items-center gap-2 px-4 py-2 rounded-xl border transition-colors ${
              showLeaderboard
                ? 'border-yellow-400 bg-yellow-50 dark:bg-yellow-900/20 text-yellow-700 dark:text-yellow-400'
                : 'border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            <Trophy className="w-4 h-4" /> {lt('lbTitle')}
          </button>
          <button
            onClick={() => { resetQuizForm(); setShowCreateModal(true); }}
            className="flex items-center gap-2 px-4 py-2 bg-primary-600 text-white rounded-xl hover:bg-primary-700 transition-colors"
          >
            <Plus className="w-4 h-4" /> <span className="whitespace-nowrap">{lt('newQuiz')}</span>
          </button>
        </div>
      </div>

      {/* Practice leaderboard */}
      {showLeaderboard && (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h2 className="font-semibold text-gray-900 dark:text-white">{lt('tqLbPractice')}</h2>
              <p className="text-xs text-gray-500 dark:text-gray-400">{lt('tqLbRankedBy')}</p>
            </div>
            <div className="flex gap-1 bg-gray-100 dark:bg-gray-900 rounded-lg p-1">
              {(['all', 'month', 'week'] as const).map((p) => (
                <button
                  key={p}
                  onClick={() => setLbPeriod(p)}
                  className={`px-3 py-1 rounded-md text-xs font-medium ${
                    lbPeriod === p ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm' : 'text-gray-500 dark:text-gray-400'
                  }`}
                >
                  {p === 'all' ? lt('lbPeriodAll') : p === 'month' ? lt('tqLast30') : lt('habLast7')}
                </button>
              ))}
            </div>
          </div>
          {lbRows === null ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{lt('loading')}</p>
          ) : lbRows.length === 0 ? (
            <p className="text-sm text-gray-500 dark:text-gray-400 py-4 text-center">{lt('tqLbEmpty')}</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                    <th className="pb-2 font-medium">#</th>
                    <th className="pb-2 font-medium">{lt('thStudent')}</th>
                    <th className="pb-2 font-medium">{lt('tqTestsPassed')}</th>
                    <th className="pb-2 font-medium">{lt('tqAvgBestScore')}</th>
                    <th className="pb-2 font-medium">{lt('lbAttempts')}</th>
                    <th className="pb-2 font-medium">{lt('qsLastActivity')}</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                  {lbRows.map((r: any) => (
                    <tr key={r.studentId}>
                      <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{r.rank}</td>
                      <td className="py-2 text-xs text-gray-900 dark:text-white">{r.name}</td>
                      <td className="py-2 text-xs text-gray-900 dark:text-white">{r.testsPassed}</td>
                      <td className="py-2 text-xs text-gray-900 dark:text-white">{r.avgBestScore}%</td>
                      <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{r.attempts}</td>
                      <td className="py-2 text-xs text-gray-500 dark:text-gray-400">{r.lastActivity ? new Date(r.lastActivity).toLocaleDateString() : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      )}

      {/* Two-column layout */}
      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Quiz List (Left) */}
        <div className="space-y-3">
          {lessons.length > 0 && quizzes.length > 0 && (
            <select
              value={lessonFilter}
              onChange={(e) => setLessonFilter(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            >
              <option value="">{lt('asgAllLessons')}</option>
              {lessons.map((l, i) => (
                <option key={l.id} value={l.id}>{i + 1}. {tField(l, 'title')}</option>
              ))}
              <option value="none">{lt('asgNoLessonOption')}</option>
            </select>
          )}
          {quizzes.length > 0 && filteredQuizzes.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-6">{lt('tqNoneForLesson')}</p>
          )}
          {quizzes.length === 0 ? (
            <div className="bg-white dark:bg-gray-800 rounded-xl p-8 text-center border border-gray-200 dark:border-gray-700">
              <FileQuestion className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-3" />
              <p className="text-gray-500 dark:text-gray-400">{lt('noQuizzesYet')}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{lt('createFirstQuiz')}</p>
            </div>
          ) : (
            filteredQuizzes.map((quiz) => (
              <div
                key={quiz.id}
                onClick={() => { if (selectedQuiz?.id !== quiz.id) setDetailTab('questions'); fetchQuizDetail(quiz.id); }}
                className={`bg-white dark:bg-gray-800 rounded-xl p-4 border cursor-pointer transition-all hover:shadow-md ${
                  selectedQuiz?.id === quiz.id
                    ? 'border-primary-500 ring-2 ring-primary-500/20'
                    : 'border-gray-200 dark:border-gray-700'
                }`}
              >
                <div className="flex items-start justify-between mb-2">
                  <h3 className="font-semibold text-gray-900 dark:text-white text-sm">{quiz.title}</h3>
                  <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                    quiz.isPublished
                      ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400'
                      : 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400'
                  }`}>
                    {quiz.isPublished ? lt('statusPublished') : lt('statusDraft')}
                  </span>
                </div>
                {quiz.kind && quiz.kind !== 'LESSON' && (
                  <div className="flex flex-wrap gap-1 mb-2">
                    <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${KIND_BADGE[quiz.kind]}`}>{kindLabel(quiz.kind, lt)}</span>
                    {quiz.kind === 'PRACTICE' && quiz.category && (
                      <span className="px-2 py-0.5 rounded-full text-[10px] font-medium bg-indigo-50 dark:bg-indigo-900/20 text-indigo-700 dark:text-indigo-400">{categoryLabel(quiz.category, lt)}</span>
                    )}
                  </div>
                )}
                {quiz.lesson && (
                  <div className="flex items-center gap-1.5 text-xs text-primary-600 dark:text-primary-300 mb-2">
                    <BookOpen className="w-3 h-3 shrink-0" />
                    <span className="truncate">{tField(quiz.lesson, 'title')}</span>
                  </div>
                )}
                <div className="flex items-center gap-3 text-xs text-gray-500 dark:text-gray-400">
                  <span className="flex items-center gap-1"><FileQuestion className="w-3 h-3" />{lt('tqNQ', { n: quiz._count.questions })}</span>
                  <span className="flex items-center gap-1"><Users className="w-3 h-3" />{lt('tqNAttempts', { n: quiz.stats.completedAttempts })}</span>
                  {quiz.timeLimit && <span className="flex items-center gap-1"><Clock className="w-3 h-3" />{lt('tqNMin', { n: quiz.timeLimit })}</span>}
                  {quiz.stats.avgScore !== null && <span className="flex items-center gap-1"><BarChart3 className="w-3 h-3" />{quiz.stats.avgScore}%</span>}
                </div>
              </div>
            ))
          )}
        </div>

        {/* Quiz Detail (Right) */}
        <div className="lg:col-span-2">
          {selectedQuiz ? (
            <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700">
              {/* Quiz Header */}
              <div className="p-5 border-b border-gray-200 dark:border-gray-700">
                <div className="flex items-start justify-between mb-3">
                  <div>
                    <h2 className="text-xl font-bold text-gray-900 dark:text-white">{selectedQuiz.title}</h2>
                    {selectedQuiz.description && (
                      <div className="mt-2"><MarkdownRenderer content={selectedQuiz.description} /></div>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() => handleTogglePublish(selectedQuiz)}
                      className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-medium transition-colors ${
                        selectedQuiz.isPublished
                          ? 'bg-green-100 dark:bg-green-900/30 text-green-700 dark:text-green-400 hover:bg-green-200'
                          : 'bg-yellow-100 dark:bg-yellow-900/30 text-yellow-700 dark:text-yellow-400 hover:bg-yellow-200'
                      }`}
                    >
                      {selectedQuiz.isPublished ? <><Eye className="w-3.5 h-3.5" /> {lt('statusPublished')}</> :<><EyeOff className="w-3.5 h-3.5" /> {lt('statusDraft')}</>}
                    </button>
                    <button onClick={() => openEditQuiz(selectedQuiz)} className="p-2 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg">
                      <Edit3 className="w-4 h-4 text-gray-500 dark:text-gray-400" />
                    </button>
                    <button onClick={() => setShowDeleteModal(selectedQuiz.id)} className="p-2 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg">
                      <Trash2 className="w-4 h-4 text-red-600 dark:text-red-500" />
                    </button>
                  </div>
                </div>
                {/* Quiz Settings */}
                <div className="flex flex-wrap gap-3 text-xs">
                  <span className={`flex items-center gap-1 px-2 py-1 rounded-lg ${KIND_BADGE[selectedQuiz.kind || 'LESSON']}`}>
                    {kindLabel(selectedQuiz.kind || 'LESSON', lt)}{selectedQuiz.kind === 'PRACTICE' && selectedQuiz.category ? ` · ${categoryLabel(selectedQuiz.category, lt)}` : ''}
                  </span>
                  {selectedQuiz.questionsPerAttempt && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-purple-50 dark:bg-purple-900/20 text-purple-700 dark:text-purple-400 rounded-lg">
                      <FileQuestion className="w-3 h-3" /> {lt('tqRandomPerAttempt', { n: selectedQuiz.questionsPerAttempt })}
                    </span>
                  )}
                  {selectedQuiz.lesson && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 rounded-lg">
                      <BookOpen className="w-3 h-3" /> {tField(selectedQuiz.lesson, 'title')}
                    </span>
                  )}
                  {selectedQuiz.timeLimit && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 rounded-lg">
                      <Clock className="w-3 h-3" /> {lt('tqNMin', { n: selectedQuiz.timeLimit })}
                    </span>
                  )}
                  <span className="flex items-center gap-1 px-2 py-1 bg-secondary-50 dark:bg-secondary-900/20 text-secondary-700 dark:text-secondary-400 rounded-lg">
                    <Target className="w-3 h-3" /> {selectedQuiz.maxAttempts === 0 ? lt('practiceUnlimited') : lt('tqMaxAttemptsN', { n: selectedQuiz.maxAttempts })}
                  </span>
                  {selectedQuiz.passingScore && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 rounded-lg">
                      <Award className="w-3 h-3" /> {lt('practicePassMark', { n: selectedQuiz.passingScore })}
                    </span>
                  )}
                  <span className="flex items-center gap-1 px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-400 rounded-lg">
                    {selectedQuiz.showResults ? `✓ ${lt('showResults')}` : `✗ ${lt('hideResults')}`}
                  </span>
                  {selectedQuiz.shuffleQuestions && (
                    <span className="flex items-center gap-1 px-2 py-1 bg-orange-50 dark:bg-orange-900/20 text-orange-700 dark:text-orange-400 rounded-lg">
                      🔀 {lt('shuffle')}
                    </span>
                  )}
                </div>
              </div>

              {/* Questions / Statistics tabs */}
              <div className="flex gap-1 px-5 pt-3 border-b border-gray-200 dark:border-gray-700">
                {(['questions', 'stats'] as const).map((tab) => (
                  <button
                    key={tab}
                    onClick={() => setDetailTab(tab)}
                    className={`flex items-center gap-1.5 px-3 py-2 text-sm font-medium border-b-2 -mb-px transition-colors ${
                      detailTab === tab
                        ? 'border-primary-500 text-primary-700 dark:text-primary-300'
                        : 'border-transparent text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-300'
                    }`}
                  >
                    {tab === 'stats' ? <><BarChart3 className="w-4 h-4" /> {lt('qsTitle')}</> :<><FileQuestion className="w-4 h-4" /> {lt('qsQuestionsTab')}</>}
                  </button>
                ))}
              </div>

              {detailTab === 'stats' ? (
                <QuizStatsPanel key={selectedQuiz.id} courseId={String(courseId)} quizId={selectedQuiz.id} />
              ) : (<>
              {/* Questions Section */}
              <div className="p-5">
                <div className="flex items-center justify-between mb-4">
                  <h3 className="font-semibold text-gray-900 dark:text-white">{lt('questionsCount', { count: selectedQuiz.questions?.length || 0 })}</h3>
                  <button
                    onClick={() => { resetQuestionForm(); setShowQuestionModal(true); }}
                    className="flex items-center gap-1.5 px-3 py-1.5 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300 rounded-lg text-sm font-medium hover:bg-primary-100"
                  >
                    <Plus className="w-3.5 h-3.5" /> {lt('addQuestion')}
                  </button>
                </div>

                {selectedQuiz.questions?.length === 0 ? (
                  <div className="text-center py-8 text-gray-500 dark:text-gray-400">
                    <FileQuestion className="w-10 h-10 mx-auto mb-2 opacity-50" />
                    <p className="text-sm">{lt('noQuestionsYet')}</p>
                  </div>
                ) : (
                  <div className="space-y-3">
                    {selectedQuiz.questions?.map((q, idx) => {
                      const typeInfo = QUESTION_TYPES.find((t) => t.value === q.type);
                      const TypeIcon = typeInfo?.icon || FileQuestion;
                      return (
                        <div key={q.id} className="border border-gray-200 dark:border-gray-700 rounded-xl p-4">
                          <div className="flex items-start justify-between mb-2">
                            <div className="flex items-start gap-3">
                              <span className="flex items-center justify-center w-6 h-6 rounded-full bg-primary-100 dark:bg-primary-900/30 text-primary-700 dark:text-primary-300 text-xs font-bold">
                                {idx + 1}
                              </span>
                              <div className="flex-1">
                                <div className="flex items-center gap-2 mb-1">
                                  <TypeIcon className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
                                  <span className="text-[10px] uppercase tracking-wider text-gray-500 dark:text-gray-400 font-medium">{typeInfo ? lt(typeInfo.labelKey) : q.type}</span>
                                  <span className="text-[10px] text-gray-500 dark:text-gray-400">• {lt('tqNPts', { n: q.points })}</span>
                                </div>
                                <div className="text-sm text-gray-900 dark:text-white">
                                  <MarkdownRenderer content={q.question} />
                                </div>
                              </div>
                            </div>
                            <div className="flex items-center gap-1">
                              <button onClick={() => openEditQuestion(q)} className="p-1.5 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-lg">
                                <Edit3 className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" />
                              </button>
                              <button onClick={() => handleDeleteQuestion(q.id)} className="p-1.5 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg">
                                <Trash2 className="w-3.5 h-3.5 text-red-700 dark:text-red-400" />
                              </button>
                            </div>
                          </div>
                          {/* Show options for MC/MS/TF */}
                          {q.options && (
                            <div className="ml-9 space-y-1 mt-2">
                              {(q.options as Array<{ id: string; text: string }>).map((opt) => {
                                const isCorrect = Array.isArray(q.correctAnswer) && q.correctAnswer.includes(opt.id);
                                return (
                                  <div key={opt.id} className={`flex items-center gap-2 px-2 py-1 rounded text-xs ${
                                    isCorrect
                                      ? 'bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400'
                                      : 'text-gray-600 dark:text-gray-400'
                                  }`}>
                                    {isCorrect ? <CheckCircle2 className="w-3.5 h-3.5" /> : <XCircle className="w-3.5 h-3.5 opacity-30" />}
                                    <span>{opt.text}</span>
                                  </div>
                                );
                              })}
                            </div>
                          )}
                          {q.explanation && (
                            <div className="ml-9 mt-2 px-2 py-1 bg-blue-50 dark:bg-blue-900/10 rounded text-xs text-blue-600 dark:text-blue-400">
                              💡 {q.explanation}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>

              {/* Student Attempts Section */}
              {selectedQuiz.attempts && selectedQuiz.attempts.length > 0 && (
                <div className="p-5 border-t border-gray-200 dark:border-gray-700">
                  <h3 className="font-semibold text-gray-900 dark:text-white mb-3">{lt('studentAttempts')} ({selectedQuiz.attempts.length})</h3>
                  <div className="overflow-x-auto">
                    <table className="w-full text-sm">
                      <thead>
                        <tr className="text-left text-xs text-gray-500 dark:text-gray-400 border-b border-gray-200 dark:border-gray-700">
                          <th className="pb-2 font-medium">{lt('thStudent')}</th>
                          <th className="pb-2 font-medium">{lt('thScore')}</th>
                          <th className="pb-2 font-medium">{lt('thStatus')}</th>
                          <th className="pb-2 font-medium">{lt('thTime')}</th>
                          <th className="pb-2 font-medium">{lt('thDate')}</th>
                          <th className="pb-2 font-medium">{lt('thActions')}</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
                        {selectedQuiz.attempts.map((attempt: any) => {
                          const needsGrading = attempt.answers?.some((a: any) => a.isCorrect === null);
                          return (
                            <tr key={attempt.id} className="hover:bg-gray-50 dark:hover:bg-gray-800/50">
                              <td className="py-2">
                                <div className="flex items-center gap-2">
                                  {attempt.student.photo ? (
                                    <img src={attempt.student.photo} className="w-6 h-6 rounded-full" alt="" />
                                  ) : (
                                    <div className="w-6 h-6 rounded-full bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center text-[10px] font-bold text-primary-700">
                                      {attempt.student.name?.charAt(0)}
                                    </div>
                                  )}
                                  <span className="text-gray-900 dark:text-white text-xs">{attempt.student.name}</span>
                                </div>
                              </td>
                              <td className="py-2">
                                {attempt.score !== null ? (
                                  <span className={`font-semibold text-xs ${
                                    attempt.score >= 70 ? 'text-green-600' : attempt.score >= 50 ? 'text-yellow-600' : 'text-red-600'
                                  }`}>{attempt.score}%</span>
                                ) : (
                                  <span className="text-xs text-gray-500 dark:text-gray-400">—</span>
                                )}
                              </td>
                              <td className="py-2">
                                <span className={`px-2 py-0.5 rounded-full text-[10px] font-medium ${
                                  attempt.status === 'GRADED' ? 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' :
                                  attempt.status === 'COMPLETED' ? 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' :
                                  attempt.status === 'IN_PROGRESS' ? 'bg-yellow-100 text-yellow-700 dark:bg-yellow-900/30 dark:text-yellow-400' :
                                  'bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400'
                                }`}>{lt(`qsStatus_${attempt.status}`) === `qsStatus_${attempt.status}` ? attempt.status : lt(`qsStatus_${attempt.status}`)}</span>
                              </td>
                              <td className="py-2 text-xs text-gray-500 dark:text-gray-400">
                                {attempt.timeSpentSec ? lt('tqNMin', { n: Math.round(attempt.timeSpentSec / 60) }) : '—'}
                              </td>
                              <td className="py-2 text-xs text-gray-500 dark:text-gray-400">
                                {new Date(attempt.createdAt).toLocaleDateString()}
                              </td>
                              <td className="py-2">
                                {needsGrading && attempt.answers?.filter((a: any) => a.isCorrect === null).map((answer: any) => (
                                  <button
                                    key={answer.id}
                                    onClick={() => setShowGradeModal({
                                      attemptId: attempt.id,
                                      answerId: answer.id,
                                      studentName: attempt.student.name,
                                      question: selectedQuiz.questions?.find((q) => q.id === answer.questionId),
                                      answer: answer.answer,
                                      pointsEarned: '',
                                      isCorrect: false,
                                      maxPoints: selectedQuiz.questions?.find((q) => q.id === answer.questionId)?.points || 1,
                                    })}
                                    className="text-[10px] px-2 py-1 bg-orange-100 dark:bg-orange-900/20 text-orange-700 dark:text-orange-400 rounded-lg hover:bg-orange-200"
                                  >
                                    {lt('tqGradeBtn')}
                                  </button>
                                ))}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}
              </>)}
            </div>
          ) : (
            <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-12 text-center">
              <FileQuestion className="w-16 h-16 text-gray-200 dark:text-gray-700 mx-auto mb-4" />
              <h3 className="text-lg font-medium text-gray-500 dark:text-gray-400">{lt('selectQuiz')}</h3>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{lt('selectQuizDesc')}</p>
            </div>
          )}
        </div>
      </div>

      {/* Create/Edit Quiz Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto">
            <div className="p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                {editingQuizId ? lt('editQuiz') : lt('createNewQuiz')}
              </h2>
            </div>
            <div className="p-6 space-y-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('quizTitle')}</label>
                <input
                  value={quizForm.title}
                  onChange={(e) => setQuizForm((p) => ({ ...p, title: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  placeholder={lt('tqTitlePlaceholder')}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('coColKind')}</label>
                  <select
                    value={quizForm.kind}
                    onChange={(e) => setQuizForm((p) => ({ ...p, kind: e.target.value as QuizKind }))}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                  >
                    {QUIZ_KINDS.map((k) => (
                      <option key={k.value} value={k.value}>{lt(k.labelKey)}</option>
                    ))}
                  </select>
                </div>
                {quizForm.kind === 'PRACTICE' && (
                  <div>
                    <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('tqCategory')}</label>
                    <select
                      value={quizForm.category}
                      onChange={(e) => setQuizForm((p) => ({ ...p, category: e.target.value }))}
                      className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                    >
                      {PRACTICE_CATEGORIES.map((c) => (
                        <option key={c.value} value={c.value}>{lt(c.labelKey)}</option>
                      ))}
                    </select>
                  </div>
                )}
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('lessonLabel')}</label>
                <select
                  value={quizForm.lessonId}
                  onChange={(e) => setQuizForm((p) => ({ ...p, lessonId: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
                >
                  <option value="">{lt('asgNoLessonOption')}</option>
                  {lessons.map((l, i) => (
                    <option key={l.id} value={l.id}>{i + 1}. {tField(l, 'title')}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('quizDescription')}</label>
                <MarkdownEditor
                  value={quizForm.description}
                  onChange={(v) => setQuizForm((p) => ({ ...p, description: v }))}
                  placeholder={lt('tqDescPlaceholder')}
                  minRows={4}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('timeLimitMin')}</label>
                  <input
                    type="number"
                    value={quizForm.timeLimit}
                    onChange={(e) => setQuizForm((p) => ({ ...p, timeLimit: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                    placeholder={lt('noLimit')}
                    min="1"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('maxAttempts')}</label>
                  <input
                    type="number"
                    value={quizForm.unlimitedAttempts ? '' : quizForm.maxAttempts}
                    onChange={(e) => setQuizForm((p) => ({ ...p, maxAttempts: e.target.value }))}
                    disabled={quizForm.unlimitedAttempts}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm disabled:opacity-50"
                    placeholder={quizForm.unlimitedAttempts ? lt('tqUnlimited') : ''}
                    min="1"
                  />
                  <label className="flex items-center gap-2 cursor-pointer mt-2">
                    <input
                      type="checkbox"
                      checked={quizForm.unlimitedAttempts}
                      onChange={(e) => setQuizForm((p) => ({ ...p, unlimitedAttempts: e.target.checked }))}
                      className="rounded border-gray-300 text-primary-600"
                    />
                    <span className="text-xs text-gray-700 dark:text-gray-300">{lt('practiceUnlimited')}</span>
                  </label>
                </div>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('tqQuestionsPerAttempt')}</label>
                <input
                  type="number"
                  value={quizForm.questionsPerAttempt}
                  onChange={(e) => setQuizForm((p) => ({ ...p, questionsPerAttempt: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                  placeholder={lt('tqAllQuestions')}
                  min="1"
                />
                <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{lt('tqQuestionsPerAttemptHint')}</p>
              </div>
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('passingScorePercent')}</label>
                <input
                  type="number"
                  value={quizForm.passingScore}
                  onChange={(e) => setQuizForm((p) => ({ ...p, passingScore: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                  placeholder={lt('noPassingScore')}
                  min="0" max="100"
                />
              </div>
              <div className="flex items-center gap-6">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quizForm.showResults}
                    onChange={(e) => setQuizForm((p) => ({ ...p, showResults: e.target.checked }))}
                    className="rounded border-gray-300 text-primary-600"
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{lt('showResultsAfter')}</span>
                </label>
                <label className="flex items-center gap-2 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={quizForm.shuffleQuestions}
                    onChange={(e) => setQuizForm((p) => ({ ...p, shuffleQuestions: e.target.checked }))}
                    className="rounded border-gray-300 text-primary-600"
                  />
                  <span className="text-sm text-gray-700 dark:text-gray-300">{lt('shuffleQuestions')}</span>
                </label>
              </div>
            </div>
            {formError && (
              <p className="px-6 pb-2 text-sm text-red-600 dark:text-red-400">{formError}</p>
            )}
            <div className="p-6 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-3">
              <button onClick={() => { setShowCreateModal(false); resetQuizForm(); }} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl text-sm">
                {lt('cancel')}
              </button>
              <button onClick={handleSaveQuiz} className="px-4 py-2 bg-primary-600 text-white rounded-xl hover:bg-primary-700 text-sm font-medium">
                {editingQuizId ? lt('updateQuiz') : lt('createQuiz')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add/Edit Question Modal */}
      {showQuestionModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl max-w-3xl w-full max-h-[90dvh] overflow-y-auto">
            <div className="p-6 border-b border-gray-200 dark:border-gray-700">
              <h2 className="text-lg font-bold text-gray-900 dark:text-white">
                {editingQuestion ? lt('editQuestion') : lt('addQuestion')}
              </h2>
            </div>
            <div className="p-6 space-y-4">
              {/* Question Type */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{lt('questionType')}</label>
                <div className="grid grid-cols-2 sm:grid-cols-3 gap-2">
                  {QUESTION_TYPES.map((t) => {
                    const Icon = t.icon;
                    return (
                      <button
                        key={t.value}
                        onClick={() => {
                          setQuestionForm((p) => ({
                            ...p,
                            type: t.value,
                            correctAnswer: [],
                            options: t.value === 'TRUE_FALSE' ? [{ id: 'true', text: 'True' }, { id: 'false', text: 'False' }] :
                              ['MULTIPLE_CHOICE', 'MULTIPLE_SELECT'].includes(t.value) ? p.options : [],
                          }));
                        }}
                        className={`flex items-center gap-2 p-3 rounded-xl border text-sm transition-all ${
                          questionForm.type === t.value
                            ? 'border-primary-500 bg-primary-50 dark:bg-primary-900/20 text-primary-700 dark:text-primary-300'
                            : 'border-gray-200 dark:border-gray-700 hover:border-gray-300 text-gray-600 dark:text-gray-400'
                        }`}
                      >
                        <Icon className="w-4 h-4" />
                        <div className="text-left">
                          <div className="font-medium text-xs">{lt(t.labelKey)}</div>
                          <div className="text-[10px] opacity-70">{lt(t.descKey)}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {/* Question Text */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('questionRequired')}</label>
                <MarkdownEditor
                  value={questionForm.question}
                  onChange={(v) => setQuestionForm((p) => ({ ...p, question: v }))}
                  placeholder={lt('tqQuestionPlaceholder')}
                  minRows={4}
                  onUploadImage={uploadQuestionImage}
                  uploadLabels={imageUploadLabels}
                />
              </div>

              {/* Options (for MC/MS) */}
              {['MULTIPLE_CHOICE', 'MULTIPLE_SELECT'].includes(questionForm.type) && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">
                    {questionForm.type === 'MULTIPLE_CHOICE' ? lt('optionsSelectOne') : lt('optionsSelectAll')}
                  </label>
                  <div className="space-y-2">
                    {questionForm.options.map((opt, idx) => (
                      <div key={opt.id} className="flex items-center gap-2">
                        <button
                          onClick={() => {
                            if (questionForm.type === 'MULTIPLE_CHOICE') {
                              setQuestionForm((p) => ({ ...p, correctAnswer: [opt.id] }));
                            } else {
                              setQuestionForm((p) => ({
                                ...p,
                                correctAnswer: p.correctAnswer.includes(opt.id)
                                  ? p.correctAnswer.filter((a) => a !== opt.id)
                                  : [...p.correctAnswer, opt.id],
                              }));
                            }
                          }}
                          className={`flex-shrink-0 w-7 h-7 rounded-full border-2 flex items-center justify-center transition-colors ${
                            questionForm.correctAnswer.includes(opt.id)
                              ? 'border-green-500 bg-green-500 text-white'
                              : 'border-gray-300 dark:border-gray-600 hover:border-green-400'
                          }`}
                        >
                          {questionForm.correctAnswer.includes(opt.id) && <CheckCircle2 className="w-4 h-4" />}
                        </button>
                        <input
                          value={opt.text}
                          onChange={(e) => {
                            const newOptions = [...questionForm.options];
                            newOptions[idx] = { ...opt, text: e.target.value };
                            setQuestionForm((p) => ({ ...p, options: newOptions }));
                          }}
                          className="flex-1 px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                          placeholder={lt('optionN', { n: idx + 1 })}
                        />
                        {questionForm.options.length > 2 && (
                          <button onClick={() => removeOption(idx)} className="p-1.5 hover:bg-red-50 dark:hover:bg-red-900/20 rounded-lg">
                            <Trash2 className="w-3.5 h-3.5 text-red-700 dark:text-red-400" />
                          </button>
                        )}
                      </div>
                    ))}
                  </div>
                  {questionForm.options.length < 8 && (
                    <button onClick={addOption} className="mt-2 flex items-center gap-1.5 text-sm text-primary-600 hover:text-primary-700">
                      <Plus className="w-3.5 h-3.5" /> {lt('addOption')}
                    </button>
                  )}
                </div>
              )}

              {/* True/False */}
              {questionForm.type === 'TRUE_FALSE' && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-2">{lt('correctAnswerLabel')}</label>
                  <div className="flex gap-3">
                    {['true', 'false'].map((val) => (
                      <button
                        key={val}
                        onClick={() => setQuestionForm((p) => ({ ...p, correctAnswer: [val] }))}
                        className={`flex-1 py-3 rounded-xl border-2 font-medium text-sm transition-all ${
                          questionForm.correctAnswer.includes(val)
                            ? 'border-green-500 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400'
                            : 'border-gray-200 dark:border-gray-700 text-gray-500 dark:text-gray-400 hover:border-gray-300'
                        }`}
                      >
                        {val === 'true' ? lt('trueLabel') : lt('falseLabel')}
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {/* Open-ended / Code answer hint */}
              {['OPEN_ENDED', 'CODE'].includes(questionForm.type) && (
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('expectedAnswer')}</label>
                  <textarea
                    value={Array.isArray(questionForm.correctAnswer) ? questionForm.correctAnswer[0] || '' : ''}
                    onChange={(e) => setQuestionForm((p) => ({ ...p, correctAnswer: [e.target.value] }))}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm font-mono"
                    rows={3}
                    placeholder={questionForm.type === 'CODE' ? lt('expectedCodePlaceholder') : lt('expectedTextPlaceholder')}
                  />
                  <p className="text-xs text-gray-500 dark:text-gray-400 mt-1">{lt('manualGradingRef')}</p>
                </div>
              )}

              {/* Points */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('pointsLabel')}</label>
                  <input
                    type="number"
                    value={questionForm.points}
                    onChange={(e) => setQuestionForm((p) => ({ ...p, points: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                    min="0.5" step="0.5"
                  />
                </div>
              </div>

              {/* Explanation */}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('explanationLabel')}</label>
                <textarea
                  value={questionForm.explanation}
                  onChange={(e) => setQuestionForm((p) => ({ ...p, explanation: e.target.value }))}
                  className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                  rows={2}
                  placeholder={lt('explanationPlaceholder')}
                />
              </div>
            </div>
            <div className="p-6 border-t border-gray-200 dark:border-gray-700 flex justify-end gap-3">
              <button onClick={() => { setShowQuestionModal(false); resetQuestionForm(); }} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl text-sm">
                {lt('cancel')}
              </button>
              <button onClick={handleSaveQuestion} className="px-4 py-2 bg-primary-600 text-white rounded-xl hover:bg-primary-700 text-sm font-medium">
                {editingQuestion ? lt('updateQuestion') : lt('addQuestion')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Delete Modal */}
      {showDeleteModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl max-w-md w-full p-6 max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-2">{lt('deleteQuiz')}</h3>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
              {lt('tqDeleteQuizConfirm')}
            </p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setShowDeleteModal(null)} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 rounded-xl text-sm">
                {lt('cancel')}
              </button>
              <button onClick={() => handleDeleteQuiz(showDeleteModal)} className="px-4 py-2 bg-red-600 text-white rounded-xl hover:bg-red-700 text-sm font-medium">
                {lt('deleteQuiz')}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Grade Answer Modal */}
      {showGradeModal && (
        <div className="fixed inset-0 bg-black/50 z-50 flex items-center justify-center p-4">
          <div className="bg-white dark:bg-gray-800 rounded-2xl max-w-2xl w-full max-h-[90dvh] overflow-y-auto p-6">
            <h3 className="text-lg font-bold text-gray-900 dark:text-white mb-4">{lt('gradeAnswer')}</h3>
            <div className="space-y-4">
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{lt('studentLabel')} <span className="font-medium text-gray-900 dark:text-white">{showGradeModal.studentName}</span></p>
              </div>
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{lt('questionLabel')}</p>
                {showGradeModal.question && <MarkdownRenderer content={showGradeModal.question.question} />}
              </div>
              <div>
                <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{lt('studentAnswer')}</p>
                <div className="p-3 bg-gray-50 dark:bg-gray-900 rounded-xl">
                  <pre className="text-sm text-gray-900 dark:text-white whitespace-pre-wrap font-mono">
                    {Array.isArray(showGradeModal.answer) ? showGradeModal.answer.join('\n') : String(showGradeModal.answer)}
                  </pre>
                </div>
              </div>
              {showGradeModal.question?.correctAnswer && (
                <div>
                  <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{lt('expectedAnswerRef')}</p>
                  <div className="p-3 bg-blue-50 dark:bg-blue-900/10 rounded-xl">
                    <pre className="text-sm text-blue-700 dark:text-blue-400 whitespace-pre-wrap font-mono">
                      {Array.isArray(showGradeModal.question.correctAnswer) ? showGradeModal.question.correctAnswer.join('\n') : String(showGradeModal.question.correctAnswer)}
                    </pre>
                  </div>
                </div>
              )}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('pointsMax', { max: showGradeModal.maxPoints })}</label>
                  <input
                    type="number"
                    value={showGradeModal.pointsEarned}
                    onChange={(e) => setShowGradeModal((p: any) => ({ ...p, pointsEarned: e.target.value }))}
                    className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm"
                    min="0" max={showGradeModal.maxPoints} step="0.5"
                  />
                </div>
                <div>
                  <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{lt('correctQuestion')}</label>
                  <div className="flex gap-2 mt-1">
                    <button
                      onClick={() => setShowGradeModal((p: any) => ({ ...p, isCorrect: true }))}
                      className={`flex-1 py-2 rounded-xl border text-sm font-medium ${
                        showGradeModal.isCorrect ? 'border-green-500 bg-green-50 text-green-700' : 'border-gray-200 text-gray-500 dark:text-gray-400'
                      }`}
                    >✓ {lt('markCorrect')}</button>
                    <button
                      onClick={() => setShowGradeModal((p: any) => ({ ...p, isCorrect: false }))}
                      className={`flex-1 py-2 rounded-xl border text-sm font-medium ${
                        !showGradeModal.isCorrect ? 'border-red-500 bg-red-50 text-red-700' : 'border-gray-200 text-gray-500 dark:text-gray-400'
                      }`}
                    >✗ {lt('markIncorrect')}</button>
                  </div>
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-3 mt-6">
              <button onClick={() => setShowGradeModal(null)} className="px-4 py-2 text-gray-600 dark:text-gray-400 hover:bg-gray-100 rounded-xl text-sm">{lt('cancel')}</button>
              <button onClick={handleGradeAnswer} className="px-4 py-2 bg-primary-600 text-white rounded-xl hover:bg-primary-700 text-sm font-medium">{lt('saveGrade')}</button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

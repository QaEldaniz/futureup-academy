'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import {
  Dumbbell, BookOpen, Brain, Briefcase, Play, RotateCcw, CheckCircle2,
  Trophy, FileQuestion, Clock, Infinity as InfinityIcon, Award,
} from 'lucide-react';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

type Category = 'materials' | 'logic' | 'interview';
type Period = 'all' | 'month' | 'week';

interface CourseOption {
  id: string;
  titleAz: string;
  titleRu: string;
  titleEn: string;
}

interface PracticeTest {
  id: string;
  courseId: string;
  title: string;
  description: string | null;
  category: Category;
  timeLimit: number | null;
  maxAttempts: number;
  passingScore: number | null;
  questionsPerAttempt: number | null;
  questionBankSize: number;
  questionsInAttempt: number;
  attemptsUsed: number;
  bestScore: number | null;
  passed: boolean | null;
  canRetake: boolean;
  unlimitedAttempts: boolean;
  hasInProgress: boolean;
  locked?: boolean; // module trainer with no lessons opened yet
}

interface LeaderboardRow {
  rank: number;
  studentId: string;
  name: string;
  photo: string | null;
  testsPassed: number;
  attempts: number;
  avgBestScore: number;
  isMe: boolean;
}

const CATEGORIES: Array<{ key: Category; labelKey: string; icon: React.ElementType }> = [
  { key: 'materials', labelKey: 'practiceCatMaterials', icon: BookOpen },
  { key: 'logic', labelKey: 'practiceCatLogic', icon: Brain },
  { key: 'interview', labelKey: 'practiceCatInterview', icon: Briefcase },
];

const PERIODS: Array<{ key: Period; labelKey: string }> = [
  { key: 'all', labelKey: 'lbPeriodAll' },
  { key: 'month', labelKey: 'lbPeriodMonth' },
  { key: 'week', labelKey: 'lbPeriodWeek' },
];

export default function StudentPracticePage() {
  const router = useRouter();
  const { t, tField } = useLmsT();
  const { token } = useAuthStore();

  const [courses, setCourses] = useState<CourseOption[]>([]);
  // Practice tests per course (null when the counts could not be loaded)
  const [testCounts, setTestCounts] = useState<Record<string, number> | null>(null);
  const [courseId, setCourseId] = useState('');
  const [category, setCategory] = useState<Category>('materials');
  const [tests, setTests] = useState<Record<Category, PracticeTest[]>>({ materials: [], logic: [], interview: [] });
  const [period, setPeriod] = useState<Period>('all');
  const [leaderboard, setLeaderboard] = useState<{ rows: LeaderboardRow[]; me: LeaderboardRow | null } | null>(null);
  const [loading, setLoading] = useState(true);
  const readOnly = useViewAsReadOnly();
  const [loadingTests, setLoadingTests] = useState(false);

  // Student's courses (pre-select ?course=<id> when coming back from a test, otherwise the first
  // course that has practice tests — a student with many courses must not land on an empty one)
  useEffect(() => {
    (async () => {
      try {
        const headers = { Authorization: `Bearer ${token}` };
        const [res, countsRes] = await Promise.all([
          authFetch(`${API_URL}/api/student/courses`, { headers }),
          authFetch(`${API_URL}/api/quizzes/student/practice/courses`, { headers }).catch(() => null),
        ]);
        const data = await res.json();
        let counts: Record<string, number> | null = null;
        try {
          const cj = countsRes && countsRes.ok ? await countsRes.json() : null;
          if (cj?.success) counts = Object.fromEntries((cj.data || []).map((r: any) => [r.courseId, r.count]));
        } catch { /* counts are optional */ }
        if (data.success) {
          let list: CourseOption[] = (data.data || [])
            .filter((e: any) => e.course)
            .map((e: any) => ({ id: e.course.id, titleAz: e.course.titleAz, titleRu: e.course.titleRu, titleEn: e.course.titleEn }));
          if (counts) {
            // Courses with tests first (stable: keeps the original order inside each group)
            const c = counts;
            list = [...list.filter((x) => (c[x.id] || 0) > 0), ...list.filter((x) => !(c[x.id] > 0))];
          }
          setCourses(list);
          setTestCounts(counts);
          const wanted = new URLSearchParams(window.location.search).get('course');
          const firstWithTests = counts ? list.find((x) => (counts![x.id] || 0) > 0) : undefined;
          setCourseId(list.find((c) => c.id === wanted)?.id || firstWithTests?.id || list[0]?.id || '');
        }
      } catch (err) {
        console.error('Failed to fetch courses:', err);
      } finally {
        setLoading(false);
      }
    })();
  }, [token]);

  const fetchTests = useCallback(async () => {
    if (!courseId) return;
    setLoadingTests(true);
    try {
      const res = await authFetch(`${API_URL}/api/quizzes/student/courses/${courseId}/practice`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success) {
        const c = data.data.categories || {};
        const next: Record<Category, PracticeTest[]> = { materials: c.materials || [], logic: c.logic || [], interview: c.interview || [] };
        setTests(next);
        // Stay on the current tab when it has tests, otherwise switch to the first one that has
        setCategory((prev) => (next[prev].length > 0 ? prev : CATEGORIES.find(({ key }) => next[key].length > 0)?.key ?? prev));
      }
    } catch (err) {
      console.error('Failed to fetch practice tests:', err);
    } finally {
      setLoadingTests(false);
    }
  }, [courseId, token]);

  const fetchLeaderboard = useCallback(async () => {
    if (!courseId) return;
    try {
      const res = await authFetch(`${API_URL}/api/quizzes/practice/${courseId}/leaderboard?period=${period}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const data = await res.json();
      if (data.success) setLeaderboard({ rows: data.data.rows, me: data.data.me });
    } catch (err) {
      console.error('Failed to fetch leaderboard:', err);
    }
  }, [courseId, period, token]);

  useEffect(() => { fetchTests(); }, [fetchTests]);
  useEffect(() => { fetchLeaderboard(); }, [fetchLeaderboard]);

  // Taking a test reuses the course quiz-taking flow
  const startTest = (test: PracticeTest) => {
    router.push(`/lms/student/courses/${test.courseId}/quizzes?start=${test.id}&from=practice`);
  };

  if (loading) {
    return (
      <div className="flex items-center justify-center min-h-[400px]">
        <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-primary-600"></div>
      </div>
    );
  }

  const list = tests[category];

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col md:flex-row md:items-end md:justify-between gap-4">
        <div className="flex items-center gap-3">
          <div className="w-11 h-11 rounded-xl bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center">
            <Dumbbell className="w-6 h-6 text-primary-600 dark:text-primary-300" />
          </div>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('practiceTitle')}</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('practiceSubtitle')}</p>
          </div>
        </div>
        {courses.length > 0 && (
          <div className="md:w-72">
            <label className="block text-xs text-gray-500 dark:text-gray-400 mb-1">{t('practiceCourse')}</label>
            <select
              value={courseId}
              onChange={(e) => setCourseId(e.target.value)}
              className="w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-xl bg-white dark:bg-gray-900 text-gray-900 dark:text-white text-sm focus:ring-2 focus:ring-primary-500 focus:border-transparent"
            >
              {courses.map((c) => {
                const n = testCounts ? testCounts[c.id] || 0 : null;
                const suffix = n === null ? '' : n > 0 ? ` · ${t('practiceCourseTests', { n })}` : ` · ${t('practiceCourseNoTests')}`;
                return (
                  <option key={c.id} value={c.id}>{tField(c, 'title')}{suffix}</option>
                );
              })}
            </select>
          </div>
        )}
      </div>

      {courses.length === 0 ? (
        <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-12 text-center">
          <BookOpen className="w-14 h-14 text-gray-200 dark:text-gray-700 mx-auto mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{t('practiceNoCourses')}</p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Tests */}
          <div className="lg:col-span-2 space-y-4">
            {/* Category tabs */}
            <div className="flex flex-wrap gap-2">
              {CATEGORIES.map(({ key, labelKey, icon: Icon }) => (
                <button
                  key={key}
                  onClick={() => setCategory(key)}
                  className={`flex items-center gap-2 px-4 py-2 rounded-xl text-sm font-medium transition-colors ${
                    category === key
                      ? 'bg-primary-600 text-white'
                      : 'bg-white dark:bg-gray-800 text-gray-600 dark:text-gray-300 border border-gray-200 dark:border-gray-700 hover:bg-gray-50 dark:hover:bg-gray-700'
                  }`}
                >
                  <Icon className="w-4 h-4" />
                  {t(labelKey)}
                  <span className={`text-xs px-1.5 rounded-full ${category === key ? 'bg-white/20' : 'bg-gray-100 dark:bg-gray-700'}`}>
                    {tests[key].length}
                  </span>
                </button>
              ))}
            </div>

            {loadingTests ? (
              <div className="flex items-center justify-center py-16">
                <div className="animate-spin rounded-full h-7 w-7 border-b-2 border-primary-600"></div>
              </div>
            ) : list.length === 0 ? (
              <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-12 text-center">
                <FileQuestion className="w-14 h-14 text-gray-200 dark:text-gray-700 mx-auto mb-3" />
                <p className="text-gray-500 dark:text-gray-400">{t('practiceNoTests')}</p>
              </div>
            ) : (
              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                {list.map((test) => (
                  <div key={test.id} className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 p-5 flex flex-col">
                    <div className="flex items-start justify-between gap-2 mb-2">
                      <h3 className="font-bold text-gray-900 dark:text-white">{test.title}</h3>
                      {test.passed && (
                        <span className="shrink-0 flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-medium bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400">
                          <CheckCircle2 className="w-3 h-3" /> {t('statusPassed')}
                        </span>
                      )}
                    </div>
                    {test.description && (
                      <p className="text-sm text-gray-600 dark:text-gray-400 mb-3 line-clamp-2">{test.description}</p>
                    )}

                    <div className="flex flex-wrap gap-2 mb-4 text-xs">
                      <span className="flex items-center gap-1 px-2 py-1 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-lg">
                        <FileQuestion className="w-3 h-3" /> {t('practicePerAttempt', { n: test.questionsInAttempt })}
                        {test.questionsInAttempt < test.questionBankSize && (
                          <span className="opacity-70">({t('practiceBank', { n: test.questionBankSize })})</span>
                        )}
                      </span>
                      {test.timeLimit && (
                        <span className="flex items-center gap-1 px-2 py-1 bg-blue-50 dark:bg-blue-900/20 text-blue-700 dark:text-blue-400 rounded-lg">
                          <Clock className="w-3 h-3" /> {test.timeLimit} {t('min')}
                        </span>
                      )}
                      {test.passingScore && (
                        <span className="flex items-center gap-1 px-2 py-1 bg-green-50 dark:bg-green-900/20 text-green-700 dark:text-green-400 rounded-lg">
                          <Award className="w-3 h-3" /> {t('practicePassMark', { n: test.passingScore })}
                        </span>
                      )}
                      {test.unlimitedAttempts && (
                        <span className="flex items-center gap-1 px-2 py-1 bg-secondary-50 dark:bg-secondary-900/20 text-secondary-700 dark:text-secondary-400 rounded-lg">
                          <InfinityIcon className="w-3 h-3" /> {t('practiceUnlimited')}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center justify-between py-2 px-3 bg-gray-50 dark:bg-gray-900/50 rounded-lg mb-4 text-xs">
                      <span className="text-gray-500 dark:text-gray-400">{t('practiceAttemptsCount', { n: test.attemptsUsed })}</span>
                      {test.bestScore !== null ? (
                        <span className={`font-bold ${test.passed ? 'text-green-600' : 'text-yellow-600'}`}>
                          {t('practiceBest', { n: test.bestScore })}
                        </span>
                      ) : (
                        <span className="text-gray-500 dark:text-gray-400">{t('practiceNotTaken')}</span>
                      )}
                    </div>

                    <div className="mt-auto">
                      {test.locked && !test.hasInProgress ? (
                        <div className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-xl text-sm">
                          🔒 {t('testLockedShort')}
                        </div>
                      ) : test.hasInProgress ? (
                        <button
                          onClick={() => startTest(test)}
                          disabled={readOnly}
                          title={readOnly ? t('vaDisabledHint') : undefined}
                          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-yellow-400 text-gray-900 rounded-xl hover:bg-yellow-300 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <RotateCcw className="w-4 h-4" /> {t('continueQuiz')}
                        </button>
                      ) : test.canRetake ? (
                        <button
                          onClick={() => startTest(test)}
                          disabled={readOnly}
                          title={readOnly ? t('vaDisabledHint') : undefined}
                          className="w-full flex items-center justify-center gap-2 px-4 py-2.5 bg-primary-600 text-white rounded-xl hover:bg-primary-700 text-sm font-medium transition-colors disabled:opacity-50 disabled:cursor-not-allowed"
                        >
                          <Play className="w-4 h-4" /> {test.attemptsUsed > 0 ? t('practiceRetake') : t('practiceStart')}
                        </button>
                      ) : (
                        <div className="w-full flex items-center justify-center px-4 py-2.5 bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded-xl text-sm">
                          {t('noAttemptsLeft')}
                        </div>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>

          {/* Leaderboard */}
          <div className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 h-fit">
            <div className="p-4 border-b border-gray-200 dark:border-gray-700">
              <div className="flex items-center gap-2 mb-3">
                <Trophy className="w-5 h-5 text-yellow-700 dark:text-yellow-500" />
                <h2 className="font-semibold text-gray-900 dark:text-white">{t('lbTitle')}</h2>
              </div>
              <div className="flex gap-1 bg-gray-100 dark:bg-gray-900 rounded-lg p-1">
                {PERIODS.map(({ key, labelKey }) => (
                  <button
                    key={key}
                    onClick={() => setPeriod(key)}
                    className={`flex-1 px-2 py-1 rounded-md text-xs font-medium transition-colors ${
                      period === key
                        ? 'bg-white dark:bg-gray-700 text-gray-900 dark:text-white shadow-sm'
                        : 'text-gray-600 dark:text-gray-400 hover:text-gray-800 dark:hover:text-gray-200'
                    }`}
                  >
                    {t(labelKey)}
                  </button>
                ))}
              </div>
              {leaderboard?.me && (
                <p className="mt-3 text-xs text-primary-600 dark:text-primary-300 font-medium">
                  {t('lbMyPlace', { n: leaderboard.me.rank })}
                </p>
              )}
            </div>
            {!leaderboard || leaderboard.rows.length === 0 ? (
              <p className="p-6 text-sm text-center text-gray-500 dark:text-gray-400">{t('lbEmpty')}</p>
            ) : (
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-[11px] text-gray-500 dark:text-gray-400 border-b border-gray-100 dark:border-gray-700">
                    <th className="py-2 pl-4 font-medium">#</th>
                    <th className="py-2 font-medium">{t('lbStudent')}</th>
                    <th className="py-2 font-medium text-center">{t('lbPassed')}</th>
                    <th className="py-2 font-medium text-center">{t('lbAvg')}</th>
                    <th className="py-2 pr-4 font-medium text-center">{t('lbAttempts')}</th>
                  </tr>
                </thead>
                <tbody>
                  {leaderboard.rows.map((r) => (
                    <tr
                      key={r.studentId}
                      className={`border-b last:border-0 border-gray-50 dark:border-gray-700/50 ${
                        r.isMe ? 'bg-primary-50 dark:bg-primary-900/20 font-semibold' : ''
                      }`}
                    >
                      <td className="py-2 pl-4 text-xs text-gray-500 dark:text-gray-400">
                        {r.rank <= 3 ? ['🥇', '🥈', '🥉'][r.rank - 1] : r.rank}
                      </td>
                      <td className="py-2">
                        <div className="flex items-center gap-2 min-w-0">
                          {r.photo ? (
                            <img src={r.photo} alt="" className="w-6 h-6 rounded-full object-cover shrink-0" />
                          ) : (
                            <div className="w-6 h-6 rounded-full bg-primary-100 dark:bg-primary-900/30 flex items-center justify-center text-[10px] font-bold text-primary-700 shrink-0">
                              {r.name?.charAt(0)}
                            </div>
                          )}
                          <span className="truncate text-xs text-gray-900 dark:text-white">
                            {r.name}{r.isMe && <span className="text-primary-600 dark:text-primary-300"> ({t('lbYou')})</span>}
                          </span>
                        </div>
                      </td>
                      <td className="py-2 text-center text-xs text-gray-900 dark:text-white">{r.testsPassed}</td>
                      <td className="py-2 text-center text-xs text-gray-900 dark:text-white">{r.avgBestScore}%</td>
                      <td className="py-2 pr-4 text-center text-xs text-gray-500 dark:text-gray-400">{r.attempts}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

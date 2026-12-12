'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { BookOpen, Award, Clock, TrendingUp, ArrowRight, Play } from 'lucide-react';
import { GradeChart } from '@/components/charts/GradeChart';
import { AttendanceChart } from '@/components/charts/AttendanceChart';
import { useLmsT } from '@/hooks/useLmsT';
import { PrivacyNotice } from '@/components/lms/PrivacyNotice';
import { HabitCard } from '@/components/lms/habit/HabitCard';
import { StudentTodo } from '@/components/lms/StudentTodo';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface CourseEnrollment {
  status: string;
  startDate: string | null;
  course: {
    id: string;
    titleEn: string;
    titleAz: string;
    titleRu: string;
    image: string | null;
    level: string;
  };
  progress: { percentage: number; lastAccessedAt: string | null };
  // First lesson (group order) opened by the teacher and not completed yet
  nextLesson?: { id: string; titleEn: string; titleAz: string; titleRu: string } | null;
  openLessons?: number;
  // Self-paced group: lessons unlock one by one; soft recommended pace (no deadlines)
  selfPaced?: boolean;
  pace?: { lessonsPerWeek: number; expected: number; completed: number; total: number; status: 'on_track' | 'behind'; weeksLeft: number } | null;
}

export default function StudentDashboard() {
  const router = useRouter();
  const { token, user } = useAuthStore();
  const { t, tField } = useLmsT();
  const [courses, setCourses] = useState<CourseEnrollment[]>([]);
  const [stats, setStats] = useState<any>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    if (!token) return;
    authFetch(`${API_URL}/api/student/courses`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { if (d.success) setCourses(d.data); })
      .catch(console.error)
      .finally(() => setLoading(false));

    authFetch(`${API_URL}/api/student/stats`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => { if (d.success) setStats(d.data); })
      .catch(console.error);
  }, [token]);

  const activeCourses = courses.filter((c) => c.status === 'ACTIVE');
  const completedCourses = courses.filter((c) => c.status === 'COMPLETED');
  const overallProgress = activeCourses.length > 0
    ? Math.round(activeCourses.reduce((sum, c) => sum + c.progress.percentage, 0) / activeCourses.length)
    : 0;

  return (
    <div className="space-y-8">
      {/* Welcome */}
      <div>
        <h1 className="text-2xl lg:text-3xl font-bold text-gray-900 dark:text-white">
          {t('welcomeBack')} {user?.name || t('student')}!
        </h1>
        <p className="text-gray-500 dark:text-gray-400 mt-1">{t('continueWhereLeft')}</p>
      </div>

      {/* «Сделать сейчас»: the most urgent required assignments / quizzes */}
      <StudentTodo />

      {/* Daily goal & streak (hidden if the habit API is unavailable) */}
      <HabitCard />

      {/* Stats */}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        {[
          { label: t('activeCourses'), value: activeCourses.length, icon: BookOpen, bg: 'bg-blue-100 dark:bg-blue-900/20', text: 'text-blue-600 dark:text-blue-400' },
          { label: t('completed'), value: completedCourses.length, icon: Award, bg: 'bg-green-100 dark:bg-green-900/20', text: 'text-green-700 dark:text-green-400' },
          { label: t('overallProgress'), value: `${overallProgress}%`, icon: TrendingUp, bg: 'bg-purple-100 dark:bg-purple-900/20', text: 'text-purple-600 dark:text-purple-400' },
          { label: t('totalEnrolled'), value: courses.length, icon: Clock, bg: 'bg-amber-100 dark:bg-amber-900/20', text: 'text-amber-700 dark:text-amber-300' },
        ].map((stat) => (
          <div key={stat.label} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5">
            <div className={`w-10 h-10 rounded-xl flex items-center justify-center mb-3 ${stat.bg}`}>
              <stat.icon className={`w-5 h-5 ${stat.text}`} />
            </div>
            <p className="text-2xl font-bold text-gray-900 dark:text-white">{stat.value}</p>
            <p className="text-sm text-gray-500 dark:text-gray-400">{stat.label}</p>
          </div>
        ))}
      </div>

      {/* Active Courses */}
      <div>
        <div className="flex items-center justify-between mb-4">
          <h2 className="text-lg font-bold text-gray-900 dark:text-white">{t('myCourses')}</h2>
          <button
            onClick={() => router.push('/lms/student/courses')}
            className="text-sm font-medium text-primary-600 dark:text-primary-300 hover:underline flex items-center gap-1 py-2.5 -my-2.5"
          >
            {t('viewAll')} <ArrowRight className="w-4 h-4" />
          </button>
        </div>

        {loading ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {[1, 2, 3].map((i) => (
              <div key={i} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 animate-pulse">
                <div className="h-4 bg-gray-200 dark:bg-gray-700 rounded w-3/4 mb-3" />
                <div className="h-3 bg-gray-200 dark:bg-gray-700 rounded w-1/2 mb-4" />
                <div className="h-2 bg-gray-200 dark:bg-gray-700 rounded-full" />
              </div>
            ))}
          </div>
        ) : activeCourses.length === 0 ? (
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-12 text-center">
            <BookOpen className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
            <h3 className="font-semibold text-gray-900 dark:text-white mb-1">{t('noActiveCourses')}</h3>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('notEnrolledYet')}</p>
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
            {activeCourses.map((enrollment) => (
              <button
                key={enrollment.course.id}
                onClick={() => router.push(enrollment.nextLesson
                  ? `/lms/student/courses/${enrollment.course.id}/lessons/${enrollment.nextLesson.id}`
                  : `/lms/student/courses/${enrollment.course.id}`)}
                className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-5 text-left hover:shadow-lg hover:border-primary-200 dark:hover:border-primary-800 transition-all group"
              >
                {enrollment.course.image && (
                  <img src={enrollment.course.image} alt="" className="w-full h-32 object-cover rounded-xl mb-4" />
                )}
                <h3 className="font-bold text-gray-900 dark:text-white group-hover:text-primary-600 dark:group-hover:text-primary-400 transition-colors mb-1">
                  {tField(enrollment.course, 'title')}
                </h3>
                <span className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-4 inline-block">
                  {enrollment.course.level}
                </span>
                {/* Progress bar */}
                <div className="mt-3">
                  <div className="flex items-center justify-between text-xs mb-1">
                    <span className="text-gray-500 dark:text-gray-400">{t('progress')}</span>
                    <span className="font-semibold text-primary-600 dark:text-primary-300">{enrollment.progress.percentage}%</span>
                  </div>
                  <div className="h-2 bg-gray-100 dark:bg-gray-800 rounded-full overflow-hidden">
                    <div
                      className="h-full bg-gradient-to-r from-primary-500 to-secondary-500 rounded-full transition-all duration-500"
                      style={{ width: `${enrollment.progress.percentage}%` }}
                    />
                  </div>
                </div>
                {/* Next lesson (opened for the group, not completed) */}
                {enrollment.nextLesson ? (
                  <p className="mt-4 text-xs text-gray-500 dark:text-gray-400 truncate">
                    {t('nextLessonLabel')}: <span className="font-medium text-gray-700 dark:text-gray-300">{tField(enrollment.nextLesson, 'title')}</span>
                  </p>
                ) : enrollment.openLessons === 0 ? (
                  <p className="mt-4 text-xs text-gray-500 dark:text-gray-400">🔒 {t('noOpenLessonsYet')}</p>
                ) : null}
                {/* Self-paced: recommended pace hint (soft, no deadlines) */}
                {enrollment.selfPaced && enrollment.pace && (
                  <p
                    className={`mt-2 text-xs rounded-lg px-2 py-1 ${enrollment.pace.status === 'behind'
                      ? 'bg-amber-50 text-amber-800 dark:bg-amber-900/20 dark:text-amber-300'
                      : 'bg-emerald-50 text-emerald-800 dark:bg-emerald-900/20 dark:text-emerald-300'}`}
                  >
                    {t('selfPacedPace', { n: enrollment.pace.lessonsPerWeek })}
                    {' · '}
                    {t('selfPacedPlan', { expected: enrollment.pace.expected, done: enrollment.pace.completed })}
                  </p>
                )}
                {/* Continue button */}
                <div className="flex items-center gap-2 mt-2 text-sm font-semibold text-primary-600 dark:text-primary-300">
                  <Play className="w-4 h-4" />
                  {t('continueLearning')}
                </div>
              </button>
            ))}
          </div>
        )}
      </div>

      {/* Grade & Attendance Charts */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-4">
        <GradeChart title={t('gradeTrend')} data={stats?.grades || []} />
        <AttendanceChart title={t('attendance')} data={stats?.attendance || []} />
      </div>

      <PrivacyNotice className="pt-4 border-t border-gray-200 dark:border-gray-800" />
    </div>
  );
}

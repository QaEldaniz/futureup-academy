'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { BookOpen, Users, ArrowRight } from 'lucide-react';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

export default function TeacherCoursesPage() {
  const router = useRouter();
  const { user, token } = useAuthStore();
  const { t, tField } = useLmsT();
  const [courses, setCourses] = useState<any[]>([]);
  const [loading, setLoading] = useState(true);

  const isAdmin = user?.type === 'admin';

  useEffect(() => {
    if (!token) return;

    // /api/teacher/courses: own courses for a teacher, every course for an admin (any admin role).
    // Not branched on the stored user type, so a stale client profile can't produce an empty list.
    authFetch(`${API_URL}/api/teacher/courses`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((d) => {
        if (d.success) setCourses((d.data || []).map((c: any) => ({ course: c })));
      })
      .catch(console.error)
      .finally(() => setLoading(false));
  }, [token, isAdmin]);

  return (
    <div className="space-y-6">
      <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{isAdmin ? t('navAllCourses') : t('myCourses')}</h1>

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => <div key={i} className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 h-24 animate-pulse" />)}
        </div>
      ) : courses.length === 0 ? (
        <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-12 text-center">
          <BookOpen className="w-12 h-12 text-gray-300 dark:text-gray-600 mx-auto mb-4" />
          <h3 className="font-semibold text-gray-900 dark:text-white">{t('noCoursesAssigned')}</h3>
        </div>
      ) : (
        <div className="space-y-4">
          {courses.map((tc: any) => {
            const course = tc.course || tc;
            return (
              <button
                key={course.id}
                onClick={() => router.push(`/lms/teacher/courses/${course.id}`)}
                className="w-full bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-6 text-left hover:shadow-lg hover:border-primary-200 dark:hover:border-primary-800 transition-all flex items-center gap-4"
              >
                {course.image && <img src={course.image} alt="" className="w-20 h-20 object-cover rounded-xl flex-shrink-0 hidden sm:block" />}
                <div className="flex-1">
                  <h3 className="font-bold text-gray-900 dark:text-white">{tField(course, 'title')}</h3>
                  <div className="flex items-center gap-4 text-sm text-gray-500 dark:text-gray-400 mt-1">
                    <span className="flex items-center gap-1"><Users className="w-4 h-4" /> {course._count?.students || 0} {t('students')}</span>
                    <span>{course.level}</span>
                    {course.isActive === false && <span className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-xs">{t('courseInactive')}</span>}
                  </div>
                </div>
                <ArrowRight className="w-5 h-5 text-gray-500 dark:text-gray-400" />
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

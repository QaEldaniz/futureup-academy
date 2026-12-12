'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useAuthStore } from '@/stores/auth';
import { useLmsT } from '@/hooks/useLmsT';
import { FileText, Award, Calendar, BookOpen, ArrowRight } from 'lucide-react';
import {
  AssignmentFilter, AssignmentFilterCards, AssignmentStatusBadge, StudentAssignment, isPending, matchesFilter, subStatus,
} from '@/components/lms/StudentAssignment';
import { OptionalBadge } from '@/components/lms/OptionalBadge';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

const assignmentHref = (a: StudentAssignment) => `/lms/student/courses/${a.courseId}/assignments?assignment=${a.id}`;

export default function StudentAllAssignmentsPage() {
  const { t, tField } = useLmsT();
  const { token } = useAuthStore();

  // Full list (server order: course, then the group's lesson order); filters and counters work on it locally
  const [assignments, setAssignments] = useState<StudentAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AssignmentFilter>('all');

  const fetchAssignments = useCallback(async () => {
    try {
      const res = await authFetch(`${API_URL}/api/assignments/student/my`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) setAssignments(json.data);
    } catch (err) {
      console.error('Failed to fetch assignments:', err);
    } finally {
      setLoading(false);
    }
  }, [token]);

  useEffect(() => { fetchAssignments(); }, [fetchAssignments]);

  // Course sections in server order
  const sections: Array<{ courseId: string; course: StudentAssignment['course']; items: StudentAssignment[] }> = [];
  for (const a of assignments) {
    let s = sections.find((x) => x.courseId === a.courseId);
    if (!s) sections.push((s = { courseId: a.courseId, course: a.course, items: [] }));
    s.items.push(a);
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div>
        <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('myAssignments')}</h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('allAssignmentsCourses')}</p>
      </div>

      {!loading && assignments.length > 0 && <AssignmentFilterCards items={assignments} value={filter} onChange={setFilter} />}

      {loading ? (
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 bg-gray-200 dark:bg-gray-800 rounded-xl animate-pulse" />
          ))}
        </div>
      ) : assignments.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
          <FileText className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-700 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{t('noAssignmentsYet')}</p>
        </div>
      ) : (
        <div className="space-y-8">
          {sections.map((s) => {
            const items = s.items.filter((a) => matchesFilter(a, filter));
            const next = s.items.find(isPending);
            if (!items.length && filter !== 'all') return null;
            return (
              <section key={s.courseId} className="space-y-3" data-testid="asg-course-section">
                <div className="flex flex-wrap items-end justify-between gap-2">
                  <h2 className="flex items-center gap-2 text-lg font-bold text-gray-900 dark:text-white">
                    <BookOpen className="w-5 h-5 text-primary-600 shrink-0" /> {tField(s.course, 'title')}
                  </h2>
                  <Link href={`/lms/student/courses/${s.courseId}/assignments`} className="text-sm font-medium text-primary-600 dark:text-primary-300 hover:underline">
                    {t('asgAllOfCourse')} →
                  </Link>
                </div>

                {next && filter === 'all' && (
                  <Link
                    href={assignmentHref(next)}
                    data-testid="asg-next"
                    className="flex items-center gap-3 p-3 rounded-xl border border-primary-200 dark:border-primary-800/50 bg-primary-50 dark:bg-primary-900/10 hover:border-primary-400 transition-colors"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-xs font-medium text-primary-600 dark:text-primary-300">{t('asgNext')}</p>
                      <p className="text-sm font-semibold text-gray-900 dark:text-white truncate">{next.title}</p>
                    </div>
                    <ArrowRight className="w-5 h-5 text-primary-600 shrink-0" />
                  </Link>
                )}

                {items.map((a) => (
                  <Link
                    key={a.id}
                    href={assignmentHref(a)}
                    data-testid="assignment-row"
                    className="block bg-white dark:bg-gray-900 rounded-xl border border-gray-200 dark:border-gray-800 p-4 hover:shadow-md transition-all group"
                  >
                    <div className="flex items-start justify-between gap-3">
                      <div className="flex-1 min-w-0">
                        <div className="flex flex-wrap items-center gap-2 mb-1">
                          <h3 className="font-semibold text-gray-900 dark:text-white text-sm break-words">{a.title}</h3>
                          <AssignmentStatusBadge a={a} />
                          {a.isOptional && <OptionalBadge />}
                        </div>
                        {a.lesson && (
                          <p className="text-xs text-primary-600 dark:text-primary-300 mb-1.5 truncate">
                            {t('lesson')} {a.lessonNumber ? `${a.lessonNumber}: ` : ''}{tField(a.lesson, 'title')}
                          </p>
                        )}
                        <div className="flex flex-wrap gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                          {a.dueDate && (
                            <span className={`flex items-center gap-1 ${a.isOverdue ? 'text-red-700 dark:text-red-400 font-medium' : ''}`}>
                              <Calendar className="w-3 h-3" />
                              {new Date(a.dueDate).toLocaleDateString()}
                            </span>
                          )}
                          <span className="flex items-center gap-1"><Award className="w-3 h-3" /> {a.maxScore} {t('pts')}</span>
                          {subStatus(a) === 'GRADED' && a.submission?.grade != null && (
                            <span className="font-semibold text-green-700 dark:text-green-400">{a.submission.grade}/{a.maxScore}</span>
                          )}
                        </div>
                      </div>
                      <ArrowRight className="w-5 h-5 text-gray-500 dark:text-gray-400 group-hover:text-primary-600 transition-colors flex-shrink-0 mt-1" />
                    </div>
                  </Link>
                ))}
              </section>
            );
          })}
          {sections.every((s) => !s.items.some((a) => matchesFilter(a, filter))) && (
            <p className="text-center py-10 text-sm text-gray-500 dark:text-gray-400">{t('asgNoneForFilter')}</p>
          )}
        </div>
      )}
    </div>
  );
}

'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import { ArrowLeft, FileText, Upload, Calendar, Award, Bot, ArrowRight, AlertCircle } from 'lucide-react';
import { markdownToPlainText } from '@/lib/utils';
import { lessonReturnId, returnToLesson } from '@/lib/lesson-return';
import { useLmsT } from '@/hooks/useLmsT';
import { useViewAsReadOnly } from '@/hooks/useViewAs';
import {
  AssignmentFilter, AssignmentFilterCards, AssignmentLessonLink, AssignmentModal, AssignmentStatusBadge,
  StudentAssignment, canSubmit, isPending, matchesFilter, subStatus,
} from '@/components/lms/StudentAssignment';
import { OptionalBadge } from '@/components/lms/OptionalBadge';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

/** Deep link: ?assignment=<id> (also #a-<id>). */
function linkedAssignmentId(): string | null {
  if (typeof window === 'undefined') return null;
  const q = new URLSearchParams(window.location.search).get('assignment');
  if (q) return q;
  const h = window.location.hash.match(/^#a-(.+)$/);
  return h ? h[1] : null;
}

/** Keeps ?assignment=<id> in the address bar while its details are open (refresh reopens it). */
function setLinkedAssignmentId(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('assignment', id);
  else url.searchParams.delete('assignment');
  url.hash = '';
  window.history.replaceState(window.history.state, '', url.toString());
}

export default function StudentCourseAssignmentsPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const { token } = useAuthStore();
  const { t } = useLmsT();
  const readOnly = useViewAsReadOnly();

  const [assignments, setAssignments] = useState<StudentAssignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [filter, setFilter] = useState<AssignmentFilter>('all');
  const [openId, setOpenId] = useState<string | null>(null);
  const [startWithForm, setStartWithForm] = useState(false);
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const [linkProblem, setLinkProblem] = useState<string | null>(null);
  const deepLinkDone = useRef(false);
  // Opened from a lesson card in a new tab: ?from=lesson&lesson=<id>
  const [fromLesson, setFromLesson] = useState<string | null>(null);
  useEffect(() => { setFromLesson(lessonReturnId()); }, []);

  const fetchAssignments = useCallback(async () => {
    try {
      const res = await authFetch(`${API_URL}/api/assignments/student/courses/${courseId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) setAssignments(json.data);
    } catch (err) {
      console.error('Failed to fetch assignments:', err);
    } finally {
      setLoading(false);
    }
  }, [courseId, token]);

  useEffect(() => { fetchAssignments(); }, [fetchAssignments]);

  const open = useCallback((id: string, withForm = false) => {
    setOpenId(id);
    setStartWithForm(withForm);
    setHighlightId(id);
    setLinkedAssignmentId(id);
  }, []);

  const close = useCallback(() => {
    setOpenId(null);
    setLinkedAssignmentId(null);
  }, []);

  // Open the linked assignment once the list is loaded: scroll its card into view, highlight it, show details
  useEffect(() => {
    if (loading || deepLinkDone.current) return;
    deepLinkDone.current = true;
    const id = linkedAssignmentId();
    if (!id) return;
    if (assignments.some((a) => a.id === id)) {
      open(id);
      requestAnimationFrame(() => document.getElementById(`a-${id}`)?.scrollIntoView({ block: 'center' }));
      return;
    }
    // Not in the list: a lesson not opened for the group yet, or an inactive / foreign assignment
    setLinkedAssignmentId(null);
    authFetch(`${API_URL}/api/assignments/student/courses/${courseId}/${id}`, { headers: { Authorization: `Bearer ${token}` } })
      .then((r) => r.json())
      .then((j) => setLinkProblem(j.locked ? t('asgLocked') : t('asgNotFound')))
      .catch(() => setLinkProblem(t('asgNotFound')));
  }, [loading, assignments, courseId, token, open, t]);

  // The highlight fades a few seconds after the details are closed
  useEffect(() => {
    if (openId || !highlightId) return;
    const timer = setTimeout(() => setHighlightId(null), 4000);
    return () => clearTimeout(timer);
  }, [openId, highlightId]);

  const handleSubmit = async (assignmentId: string, data: { fileUrl: string; linkUrl: string; text: string }) => {
    try {
      const res = await authFetch(`${API_URL}/api/assignments/student/courses/${courseId}/${assignmentId}/submit`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (json.success) {
        await fetchAssignments();
        return { ok: true };
      }
      return { ok: false, code: json.code, message: json.message };
    } catch (err) {
      console.error('Failed to submit:', err);
      return { ok: false };
    }
  };

  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 bg-gray-200 dark:bg-gray-800 rounded w-48 animate-pulse" />
        {[1, 2, 3].map((i) => (
          <div key={i} className="h-32 bg-gray-200 dark:bg-gray-800 rounded-xl animate-pulse" />
        ))}
      </div>
    );
  }

  const shown = assignments.filter((a) => matchesFilter(a, filter));
  // First assignment in lesson order that still needs the student's work
  const next = assignments.find(isPending) || null;
  const current = openId ? assignments.find((a) => a.id === openId) || null : null;

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex items-center gap-3">
        <button onClick={() => router.push(`/lms/student/courses/${courseId}`)} aria-label={t('backToCourse')} className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
          <ArrowLeft className="w-5 h-5 text-gray-600 dark:text-gray-400" />
        </button>
        <div>
          <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('navAssignments')}</h1>
          <p className="text-sm text-gray-500 dark:text-gray-400">{assignments.length} {t('totalAssignments')}</p>
        </div>
        {fromLesson && (
          <button
            onClick={() => returnToLesson(courseId, fromLesson, (url) => router.push(url))}
            className="ml-auto flex items-center gap-2 px-3 py-2 text-sm font-medium rounded-xl border border-gray-200 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-800 transition-colors"
          >
            <ArrowLeft className="w-4 h-4" /> {t('quizBackToLesson')}
          </button>
        )}
      </div>

      {linkProblem && (
        <div className="flex items-start gap-2 p-4 rounded-xl bg-amber-50 dark:bg-amber-900/20 border border-amber-200 dark:border-amber-800/40 text-sm text-amber-800 dark:text-amber-300" data-testid="asg-link-problem">
          <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {linkProblem}
        </div>
      )}

      {assignments.length > 0 && <AssignmentFilterCards items={assignments} value={filter} onChange={setFilter} />}

      {/* Next assignment to do (lesson order) */}
      {next && filter === 'all' && (
        <button
          type="button"
          onClick={() => {
            open(next.id);
            document.getElementById(`a-${next.id}`)?.scrollIntoView({ block: 'center' });
          }}
          data-testid="asg-next"
          className="w-full flex items-center gap-3 p-4 rounded-xl border border-primary-200 dark:border-primary-800/50 bg-primary-50 dark:bg-primary-900/10 text-left hover:border-primary-400 transition-colors"
        >
          <div className="min-w-0 flex-1">
            <p className="text-xs font-medium text-primary-600 dark:text-primary-300">{t('asgNext')}</p>
            <p className="font-semibold text-gray-900 dark:text-white truncate">{next.title}</p>
          </div>
          <ArrowRight className="w-5 h-5 text-primary-600 shrink-0" />
        </button>
      )}

      {/* Assignment list (lesson order of the student's group) */}
      {assignments.length === 0 ? (
        <div className="text-center py-16 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
          <FileText className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-700 mb-3" />
          <p className="text-gray-500 dark:text-gray-400">{t('noAssignmentsYet')}</p>
        </div>
      ) : shown.length === 0 ? (
        <p className="text-center py-10 text-sm text-gray-500 dark:text-gray-400">{t('asgNoneForFilter')}</p>
      ) : (
        <div className="space-y-4">
          {shown.map((a) => (
            <div
              key={a.id}
              id={`a-${a.id}`}
              data-testid="assignment-card"
              className={`scroll-mt-24 bg-white dark:bg-gray-900 rounded-xl border p-4 sm:p-5 hover:shadow-md transition-all ${
                highlightId === a.id ? 'border-primary-500 ring-2 ring-primary-500/30' : 'border-gray-200 dark:border-gray-800'
              }`}
            >
              <div className="flex items-start justify-between gap-3 mb-2">
                <div className="flex-1 min-w-0">
                  <div className="flex flex-wrap items-center gap-2 mb-1">
                    <h3 className="font-semibold text-gray-900 dark:text-white break-words">{a.title}</h3>
                    <AssignmentStatusBadge a={a} />
                    {a.isOptional && <OptionalBadge />}
                  </div>
                  <AssignmentLessonLink a={a} courseId={courseId} />
                  {a.description && (
                    // Plain-text preview: clamping rendered markdown blocks overlapped lines.
                    // The full formatted text is in the «Ətraflı / Подробнее» modal.
                    <p
                      data-testid="assignment-preview"
                      className="mt-1.5 text-sm leading-6 text-gray-600 dark:text-gray-400 line-clamp-3 break-words"
                    >
                      {markdownToPlainText(a.description)}
                    </p>
                  )}
                </div>
                {subStatus(a) === 'GRADED' && (
                  <div className="text-right shrink-0">
                    <p className="text-lg font-bold text-green-700 dark:text-green-400">{a.submission?.grade}/{a.maxScore}</p>
                    <p className="text-xs text-gray-500 dark:text-gray-400">{t('grade')}</p>
                  </div>
                )}
              </div>

              <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-xs text-gray-500 dark:text-gray-400 mb-3">
                {a.dueDate && (
                  <span className={`flex items-center gap-1 ${a.isOverdue ? 'text-red-700 dark:text-red-400 font-medium' : ''}`}>
                    <Calendar className="w-3.5 h-3.5" />
                    {t('due')} {new Date(a.dueDate).toLocaleString()}
                    {a.isOverdue && ` ${t('overdueLabel')}`}
                  </span>
                )}
                <span className="flex items-center gap-1"><Award className="w-3.5 h-3.5" />{t('maxScore')} {a.maxScore}</span>
              </div>

              {/* Teacher's comment right on the card (graded or returned for revision) */}
              {a.submission?.feedback && ['GRADED', 'RETURNED'].includes(subStatus(a)) && (
                <div className={`mb-3 p-3 rounded-xl border ${subStatus(a) === 'GRADED'
                  ? 'bg-green-50 dark:bg-green-900/10 border-green-200 dark:border-green-800/30'
                  : 'bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-800/30'}`}>
                  <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mb-1">{t('teacherFeedback')}</p>
                  <p className="text-sm text-gray-800 dark:text-gray-200 line-clamp-3 whitespace-pre-wrap">{a.submission.feedback}</p>
                </div>
              )}

              {/* Actions */}
              <div className="flex flex-wrap items-center gap-2">
                {canSubmit(a) && (
                  <button
                    onClick={() => open(a.id, true)}
                    disabled={readOnly}
                    title={readOnly ? t('vaDisabledHint') : undefined}
                    className={`flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                      ['SUBMITTED', 'LATE'].includes(subStatus(a)) ? 'bg-orange-700 hover:bg-orange-800' : 'bg-primary-600 hover:bg-primary-700'
                    }`}
                  >
                    <Upload className="w-4 h-4" /> {subStatus(a) === 'NOT_SUBMITTED' ? t('submit') : t('reSubmit')}
                  </button>
                )}
                <button
                  onClick={() => router.push(`/lms/student/courses/${courseId}/ai-tutor?assignmentId=${a.id}`)}
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-violet-700 dark:text-violet-300 bg-violet-100 dark:bg-violet-900/30 rounded-xl hover:bg-violet-200 dark:hover:bg-violet-800/40 transition-colors"
                >
                  <Bot className="w-4 h-4" /> {t('aiHelp')}
                </button>
                <button
                  onClick={() => open(a.id)}
                  data-testid="asg-details"
                  className="flex items-center gap-2 px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 rounded-xl hover:bg-gray-200 dark:hover:bg-gray-700 transition-colors"
                >
                  {t('details')}
                </button>
              </div>
            </div>
          ))}
        </div>
      )}

      {current && (
        <AssignmentModal
          key={current.id}
          a={current}
          courseId={courseId}
          readOnly={readOnly}
          startWithForm={startWithForm}
          onSubmit={(data) => handleSubmit(current.id, data)}
          onClose={close}
        />
      )}
    </div>
  );
}

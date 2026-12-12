'use client';

import { authFetch } from '@/lib/auth-fetch';
import { useState, useEffect, useCallback, useRef } from 'react';
import { useParams, useRouter } from 'next/navigation';
import { useAuthStore } from '@/stores/auth';
import {
  ArrowLeft, Plus, Edit3, Trash2, Eye, Users, Clock, CheckCircle2,
  AlertTriangle, X, Loader2, FileText, Link2, MessageSquare,
  Calendar, Award, ChevronDown, ChevronRight, Send, BookOpen, ExternalLink,
} from 'lucide-react';
import { OptionalBadge } from '@/components/lms/OptionalBadge';
import MarkdownEditor from '@/components/shared/MarkdownEditor';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';
import { useLmsT } from '@/hooks/useLmsT';

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';

interface LessonOption {
  id: string;
  titleAz: string;
  titleRu: string;
  titleEn: string;
  order: number;
  number?: string | null;
}

interface Assignment {
  id: string;
  courseId: string;
  teacherId: string | null;
  lessonId: string | null;
  lesson: LessonOption | null;
  title: string;
  description: string | null;
  dueDate: string | null;
  maxScore: number;
  isActive: boolean;
  /** «Доп.»: extra work, not required */
  isOptional: boolean;
  /** «Если вы учитесь самостоятельно»: shown only to self-paced students */
  soloNote?: string | null;
  teacher: { id: string; nameAz: string; nameRu: string; nameEn: string } | null;
  lessonNumber?: string | null;
  _count: { submissions: number };
  stats: { submitted: number; graded: number; toGrade: number };
  createdAt: string;
}

interface Submission {
  id: string;
  assignmentId: string;
  studentId: string;
  fileUrl: string | null;
  /** Signed, short-lived link of a private student upload (the API adds it). */
  fileDownloadUrl?: string | null;
  linkUrl: string | null;
  text: string | null;
  grade: number | null;
  feedback: string | null;
  status: 'NOT_SUBMITTED' | 'SUBMITTED' | 'LATE' | 'GRADED' | 'RETURNED';
  student: { id: string; name: string; email: string; photo: string | null };
  submittedAt: string | null;
  gradedAt: string | null;
  /** self-paced groups (admins only see them): graded by the AI grader / AI state of this version */
  gradedByAi?: boolean;
  gradedByType?: 'ai' | 'teacher' | 'admin' | null;
  aiState?: 'PENDING' | 'DONE' | 'RETURNED' | 'FAILED' | null;
}

/** «ИИ» badge of an AI-graded submission (admin can override with the usual grade dialog). */
function AiBadge({ sub }: { sub: Submission }) {
  const { t } = useLmsT();
  if (sub.gradedByAi) {
    return <span title={t('aiGradedTitle')} className="px-1.5 py-0.5 rounded-md text-[10px] font-bold bg-violet-100 text-violet-700 dark:bg-violet-500/15 dark:text-violet-300">{t('aiGradedBadge')}</span>;
  }
  if (sub.aiState === 'FAILED') {
    return <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-red-100 text-red-700 dark:bg-red-500/15 dark:text-red-300">{t('aiFailedBadge')}</span>;
  }
  if (sub.aiState === 'PENDING') {
    return <span className="px-1.5 py-0.5 rounded-md text-[10px] font-semibold bg-gray-100 text-gray-600 dark:bg-gray-700 dark:text-gray-300">{t('aiPendingBadge')}</span>;
  }
  if (!sub.gradedByAi && (sub.gradedByType === 'admin' || sub.gradedByType === 'teacher') && (sub.status === 'GRADED' || sub.status === 'RETURNED')) {
    return <span className="text-[10px] text-gray-500 dark:text-gray-400">{t('gradedByLabel')}: {t(sub.gradedByType === 'admin' ? 'gradedByAdmin' : 'gradedByTeacher')}</span>;
  }
  return null;
}

interface AssignmentDetail extends Assignment {
  submissions: Submission[];
}

// ---- Status Badge ----
function StatusBadge({ status }: { status: string }) {
  const { t } = useLmsT();
  const config: Record<string, { label: string; color: string }> = {
    NOT_SUBMITTED: { label: t('statusNotSubmitted'), color: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400' },
    SUBMITTED: { label: t('statusSubmitted'), color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400' },
    LATE: { label: `${t('statusSubmitted')} · ${t('statusLate')}`, color: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400' },
    GRADED: { label: t('statusGraded'), color: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400' },
    RETURNED: { label: t('statusReturned'), color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400' },
  };
  const c = config[status] || config.NOT_SUBMITTED;
  return <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${c.color}`}>{c.label}</span>;
}

/** "1.3 · <lesson title>" in the teacher's LMS language. */
function useLessonLabel() {
  const { tField } = useLmsT();
  return (l: { number?: string | null; titleAz: string; titleRu: string; titleEn: string } | null, number?: string | null) =>
    l ? `${number ?? l.number ?? ''}${(number ?? l.number) ? ' · ' : ''}${tField(l, 'title')}` : '';
}

/**
 * Deep link from notifications: ?assignment=<id> opens that assignment's submissions;
 * &submission=<id> (the dashboard's «На проверку» queue) also opens that submission's grade dialog.
 */
function linkedAssignmentId() {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('assignment');
}
function linkedSubmissionId() {
  return typeof window === 'undefined' ? null : new URLSearchParams(window.location.search).get('submission');
}
function setLinkedAssignmentId(id: string | null) {
  const url = new URL(window.location.href);
  if (id) url.searchParams.set('assignment', id);
  else url.searchParams.delete('assignment');
  url.searchParams.delete('submission'); // one-shot: the grade dialog opens once
  window.history.replaceState(window.history.state, '', url.toString());
}

export default function TeacherAssignmentsPage() {
  const params = useParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const { token } = useAuthStore();
  const { t } = useLmsT();
  const lessonLabel = useLessonLabel();
  const detailRef = useRef<HTMLDivElement>(null);
  const deepLinkDone = useRef(false);
  const pendingSubmission = useRef<string | null>(null);

  const [assignments, setAssignments] = useState<Assignment[]>([]);
  const [loading, setLoading] = useState(true);
  const [selectedAssignment, setSelectedAssignment] = useState<AssignmentDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(false);

  // Modals
  const [formModal, setFormModal] = useState<{ open: boolean; assignment: Assignment | null }>({ open: false, assignment: null });
  const [gradeModal, setGradeModal] = useState<{ open: boolean; submission: Submission | null; maxScore: number }>({ open: false, submission: null, maxScore: 100 });
  const [deleteModal, setDeleteModal] = useState<{ open: boolean; id: string; name: string }>({ open: false, id: '', name: '' });
  const [saving, setSaving] = useState(false);
  const [deleting, setDeleting] = useState(false);
  const [lessons, setLessons] = useState<LessonOption[]>([]);
  // '' = all lessons, 'none' = not linked to a lesson, otherwise lesson id
  const [lessonFilter, setLessonFilter] = useState('');
  const [onlyToGrade, setOnlyToGrade] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);
  const [gradeError, setGradeError] = useState<string | null>(null);

  // ---- Fetch course lessons (for the lesson select / filter) ----
  useEffect(() => {
    authFetch(`${API_URL}/api/teacher/courses/${courseId}/lessons`, {
      headers: { Authorization: `Bearer ${token}` },
    })
      .then((r) => r.json())
      .then((json) => {
        if (json.success) {
          setLessons(
            (json.data || [])
              .map((l: any) => ({ id: l.id, titleAz: l.titleAz, titleRu: l.titleRu, titleEn: l.titleEn, order: l.order, number: l.number }))
          );
        }
      })
      .catch((err) => console.error('Failed to fetch lessons:', err));
  }, [courseId, token]);

  // Server order: lesson order of the course, then creation; assignments without a lesson last
  const filteredAssignments = assignments.filter((a) =>
    (!lessonFilter ? true : lessonFilter === 'none' ? !a.lessonId : a.lessonId === lessonFilter)
    && (!onlyToGrade || a.stats.toGrade > 0)
  );

  // ---- Fetch assignments ----
  const fetchAssignments = useCallback(async () => {
    try {
      const res = await authFetch(`${API_URL}/api/assignments/courses/${courseId}`, {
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

  // ---- Fetch single assignment with submissions ----
  const fetchAssignmentDetail = useCallback(async (assignmentId: string, opts: { quiet?: boolean; scroll?: boolean } = {}) => {
    if (!opts.quiet) setLoadingDetail(true);
    try {
      const res = await authFetch(`${API_URL}/api/assignments/courses/${courseId}/${assignmentId}`, {
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) {
        setSelectedAssignment(json.data);
        setLinkedAssignmentId(assignmentId);
      }
    } catch (err) {
      console.error('Failed to fetch assignment detail:', err);
    } finally {
      setLoadingDetail(false);
      // On a phone the details are below the (long) list: bring them into view
      if (opts.scroll !== false && window.matchMedia('(max-width: 1023px)').matches) {
        requestAnimationFrame(() => detailRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' }));
      }
    }
  }, [courseId, token]);

  // ?assignment=<id> (link of the "New submission" notification) opens that assignment
  useEffect(() => {
    if (loading || deepLinkDone.current) return;
    deepLinkDone.current = true;
    const id = linkedAssignmentId();
    if (id && assignments.some((a) => a.id === id)) {
      pendingSubmission.current = linkedSubmissionId();
      fetchAssignmentDetail(id);
      requestAnimationFrame(() => document.getElementById(`ta-${id}`)?.scrollIntoView({ block: 'nearest' }));
    }
  }, [loading, assignments, fetchAssignmentDetail]);

  // &submission=<id>: open its grade dialog once the assignment's submissions are loaded
  useEffect(() => {
    const sid = pendingSubmission.current;
    if (!sid || !selectedAssignment) return;
    pendingSubmission.current = null;
    const sub = selectedAssignment.submissions.find((x) => x.id === sid);
    if (sub) {
      setGradeError(null);
      setGradeModal({ open: true, submission: sub, maxScore: selectedAssignment.maxScore });
    }
  }, [selectedAssignment]);

  // ---- Create / Update assignment ----
  const handleSaveAssignment = async (data: AssignmentFormData) => {
    setSaving(true);
    try {
      const isEdit = !!formModal.assignment;
      const url = isEdit
        ? `${API_URL}/api/assignments/courses/${courseId}/${formModal.assignment!.id}`
        : `${API_URL}/api/assignments/courses/${courseId}`;

      const res = await authFetch(url, {
        method: isEdit ? 'PUT' : 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (json.success) {
        setFormModal({ open: false, assignment: null });
        setFormError(null);
        fetchAssignments();
        if (isEdit && selectedAssignment?.id === formModal.assignment!.id) fetchAssignmentDetail(selectedAssignment.id, { quiet: true, scroll: false });
      } else {
        setFormError(json.message || t('asgSaveFailed'));
      }
    } catch (err) {
      console.error('Failed to save assignment:', err);
      setFormError(t('asgSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // ---- Delete assignment ----
  const handleDelete = async () => {
    setDeleting(true);
    try {
      const res = await authFetch(`${API_URL}/api/assignments/courses/${courseId}/${deleteModal.id}`, {
        method: 'DELETE',
        headers: { Authorization: `Bearer ${token}` },
      });
      const json = await res.json();
      if (json.success) {
        setDeleteModal({ open: false, id: '', name: '' });
        setSelectedAssignment(null);
        setLinkedAssignmentId(null);
        fetchAssignments();
      }
    } catch (err) {
      console.error('Failed to delete assignment:', err);
    } finally {
      setDeleting(false);
    }
  };

  // ---- Grade submission ----
  const handleGrade = async (data: { grade: number; feedback: string; status: 'GRADED' | 'RETURNED' }) => {
    if (!gradeModal.submission) return;
    setSaving(true);
    try {
      const res = await authFetch(`${API_URL}/api/assignments/submissions/${gradeModal.submission.id}/grade`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
        body: JSON.stringify(data),
      });
      const json = await res.json();
      if (json.success) {
        setGradeModal({ open: false, submission: null, maxScore: 100 });
        setGradeError(null);
        if (selectedAssignment) fetchAssignmentDetail(selectedAssignment.id, { quiet: true, scroll: false });
        fetchAssignments();
      } else {
        setGradeError(json.message || t('asgSaveFailed'));
      }
    } catch (err) {
      console.error('Failed to grade submission:', err);
      setGradeError(t('asgSaveFailed'));
    } finally {
      setSaving(false);
    }
  };

  // ---- Loading ----
  if (loading) {
    return (
      <div className="space-y-6">
        <div className="h-8 bg-gray-200 dark:bg-gray-800 rounded w-48 animate-pulse" />
        <div className="space-y-4">
          {[1, 2, 3].map((i) => (
            <div key={i} className="h-28 bg-gray-200 dark:bg-gray-800 rounded-xl animate-pulse" />
          ))}
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3">
          <button onClick={() => router.push(`/lms/teacher/courses/${courseId}`)} className="p-2 rounded-xl hover:bg-gray-100 dark:hover:bg-gray-800 transition-colors">
            <ArrowLeft className="w-5 h-5 text-gray-600 dark:text-gray-400" />
          </button>
          <div>
            <h1 className="text-2xl font-bold text-gray-900 dark:text-white">{t('assignments')}</h1>
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('nAssignments', { count: assignments.length })}</p>
          </div>
        </div>
        <button
          onClick={() => { setFormError(null); setFormModal({ open: true, assignment: null }); }}
          className="flex items-center gap-2 px-4 py-2.5 bg-primary-600 text-white rounded-xl hover:bg-primary-700 transition-colors font-medium text-sm"
        >
          <Plus className="w-4 h-4" /> {t('newAssignment')}
        </button>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
        {/* Left: Assignment list */}
        <div className="lg:col-span-1 space-y-3">
          {lessons.length > 0 && assignments.length > 0 && (
            <select
              value={lessonFilter}
              onChange={(e) => setLessonFilter(e.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
            >
              <option value="">{t('asgAllLessons')}</option>
              {lessons.map((l) => (
                <option key={l.id} value={l.id}>{lessonLabel(l)}</option>
              ))}
              <option value="none">{t('asgNoLessonOption')}</option>
            </select>
          )}
          {assignments.some((a) => a.stats.toGrade > 0) && (
            <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-300 px-1 cursor-pointer">
              <input type="checkbox" checked={onlyToGrade} onChange={(e) => setOnlyToGrade(e.target.checked)} className="rounded" />
              {t('asgOnlyToGrade')} ({assignments.filter((a) => a.stats.toGrade > 0).length})
            </label>
          )}
          {assignments.length > 0 && filteredAssignments.length === 0 && (
            <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-6">{t('asgNoneForLesson')}</p>
          )}
          {assignments.length === 0 ? (
            <div className="text-center py-12 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
              <FileText className="w-12 h-12 mx-auto text-gray-300 dark:text-gray-700 mb-3" />
              <p className="text-gray-500 dark:text-gray-400">{t('noAssignmentsYetTeacher')}</p>
              <p className="text-sm text-gray-500 dark:text-gray-400 mt-1">{t('createFirstAssignment')}</p>
            </div>
          ) : (
            filteredAssignments.map((a) => (
              <div
                key={a.id}
                id={`ta-${a.id}`}
                data-testid="teacher-assignment"
                onClick={() => fetchAssignmentDetail(a.id)}
                className={`p-4 bg-white dark:bg-gray-900 rounded-xl border cursor-pointer transition-all hover:shadow-md ${
                  selectedAssignment?.id === a.id
                    ? 'border-primary-500 ring-2 ring-primary-500/20'
                    : 'border-gray-200 dark:border-gray-800'
                }`}
              >
                <div className="flex items-start justify-between gap-2 mb-2">
                  <h3 className="font-semibold text-gray-900 dark:text-white text-sm line-clamp-2">{a.title}</h3>
                  <div className="flex items-center gap-1 shrink-0">
                    {a.stats.toGrade > 0 && (
                      <span className="text-xs px-2 py-0.5 bg-blue-100 dark:bg-blue-900/30 text-blue-700 dark:text-blue-400 rounded-full whitespace-nowrap">
                        {t('asgToGrade', { count: a.stats.toGrade })}
                      </span>
                    )}
                    {a.isOptional && <OptionalBadge />}
                    {!a.isActive && <span className="text-xs px-2 py-0.5 bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-400 rounded-full">{t('statusInactive')}</span>}
                  </div>
                </div>
                {a.lesson && (
                  <div className="flex items-center gap-1.5 text-xs text-primary-600 dark:text-primary-300 mb-2">
                    <BookOpen className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">{t('lesson')} {lessonLabel(a.lesson, a.lessonNumber)}</span>
                  </div>
                )}
                {a.dueDate && (
                  <div className="flex items-center gap-1.5 text-xs text-gray-500 dark:text-gray-400 mb-2">
                    <Clock className="w-3.5 h-3.5" />
                    <span>{t('due')} {new Date(a.dueDate).toLocaleDateString()}</span>
                    {new Date(a.dueDate) < new Date() && (
                      <span className="text-red-700 dark:text-red-400 font-medium ml-1">{t('overdue')}</span>
                    )}
                  </div>
                )}
                <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                  <span className="flex items-center gap-1"><Send className="w-3 h-3" /> {t('asgSubmittedN', { count: a.stats.submitted })}</span>
                  <span className="flex items-center gap-1"><CheckCircle2 className="w-3 h-3" /> {t('asgGradedN', { count: a.stats.graded })}</span>
                  <span className="flex items-center gap-1"><Award className="w-3 h-3" /> {t('asgMaxShort', { max: a.maxScore })}</span>
                </div>
              </div>
            ))
          )}
        </div>

        {/* Right: Assignment detail / submissions */}
        <div className="lg:col-span-2 scroll-mt-20" ref={detailRef}>
          {loadingDetail ? (
            <div className="flex items-center justify-center h-64 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
              <Loader2 className="w-8 h-8 text-primary-500 animate-spin" />
            </div>
          ) : selectedAssignment ? (
            <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 overflow-hidden">
              {/* Detail header */}
              <div className="p-6 border-b border-gray-200 dark:border-gray-800">
                <div className="flex items-start justify-between gap-2 mb-3">
                  <h2 className="text-xl font-bold text-gray-900 dark:text-white break-words min-w-0">
                    {selectedAssignment.title}
                    {selectedAssignment.isOptional && <OptionalBadge className="ml-2 align-middle" />}
                  </h2>
                  <div className="flex items-center gap-2 shrink-0">
                    <button
                      onClick={() => { setFormError(null); setFormModal({ open: true, assignment: selectedAssignment as any }); }}
                      aria-label={t('editAssignment')}
                      className="p-2 rounded-lg hover:bg-gray-100 dark:hover:bg-gray-800 text-gray-500 dark:text-gray-400"
                    >
                      <Edit3 className="w-4 h-4" />
                    </button>
                    <button
                      onClick={() => setDeleteModal({ open: true, id: selectedAssignment.id, name: selectedAssignment.title })}
                      aria-label={t('deleteAssignment')}
                      className="p-2 rounded-lg hover:bg-red-50 dark:hover:bg-red-900/20 text-red-700 dark:text-red-400"
                    >
                      <Trash2 className="w-4 h-4" />
                    </button>
                  </div>
                </div>
                {selectedAssignment.description && (
                  <div className="mb-3 max-h-96 overflow-y-auto break-words">
                    <MarkdownRenderer content={selectedAssignment.description} />
                  </div>
                )}
                <div className="flex flex-wrap gap-4 text-sm text-gray-500 dark:text-gray-400">
                  {selectedAssignment.dueDate && (
                    <span className="flex items-center gap-1.5">
                      <Calendar className="w-4 h-4" />
                      {t('due')} {new Date(selectedAssignment.dueDate).toLocaleString()}
                    </span>
                  )}
                  <span className="flex items-center gap-1.5">
                    <Award className="w-4 h-4" /> {t('maxScore')} {selectedAssignment.maxScore}
                  </span>
                  {selectedAssignment.lesson && (
                    <span className="flex items-center gap-1.5">
                      <BookOpen className="w-4 h-4" /> {t('lesson')} {lessonLabel(selectedAssignment.lesson, selectedAssignment.lessonNumber)}
                    </span>
                  )}
                  <span className="flex items-center gap-1.5">
                    <Users className="w-4 h-4" /> {t('asgStudentsN', { count: selectedAssignment.submissions.length })}
                  </span>
                </div>
              </div>

              {/* Submissions list */}
              <div className="p-4 sm:p-6">
                <h3 className="text-sm font-semibold text-gray-900 dark:text-white mb-4">{t('studentSubmissions')}</h3>
                {selectedAssignment.submissions.length === 0 ? (
                  <p className="text-sm text-gray-500 dark:text-gray-400 text-center py-8">{t('noSubmissionsYet')}</p>
                ) : (
                  <div className="space-y-3">
                    {selectedAssignment.submissions.map((sub) => (
                      <div key={sub.id} data-testid="teacher-submission" className="flex flex-wrap sm:flex-nowrap items-start sm:items-center gap-3 sm:gap-4 p-3 sm:p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl">
                        <div className="w-10 h-10 shrink-0 rounded-full bg-gradient-to-br from-primary-400 to-secondary-500 flex items-center justify-center text-white font-bold text-sm">
                          {(sub.student?.name || 'S').charAt(0).toUpperCase()}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="flex flex-wrap items-center gap-2 mb-1">
                            <span className="font-medium text-sm text-gray-900 dark:text-white">{sub.student.name}</span>
                            <StatusBadge status={sub.status} />
                            <AiBadge sub={sub} />
                          </div>
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-xs text-gray-500 dark:text-gray-400">
                            {sub.submittedAt && <span>{t('submitted')} {new Date(sub.submittedAt).toLocaleString()}</span>}
                            {sub.fileUrl && <a href={sub.fileDownloadUrl || sub.fileUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-medium text-primary-700 dark:text-sky-300 hover:underline"><FileText className="w-3 h-3" />{t('file')}</a>}
                            {sub.linkUrl && <a href={sub.linkUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-1 font-medium text-primary-700 dark:text-sky-300 hover:underline"><Link2 className="w-3 h-3" />{t('link')}</a>}
                            {sub.text && <span className="flex items-center gap-1"><MessageSquare className="w-3 h-3" />{t('text')}</span>}
                          </div>
                          {sub.text && (
                            <div className="mt-1 text-xs text-gray-600 dark:text-gray-400 line-clamp-3">
                              <MarkdownRenderer content={sub.text} className="prose-xs" />
                            </div>
                          )}
                          {sub.status === 'RETURNED' && sub.feedback && (
                            <div className="mt-1 text-xs text-amber-700 dark:text-amber-400">— {sub.feedback}</div>
                          )}
                          {sub.grade !== null && sub.status !== 'RETURNED' && (
                            <div className="mt-1 text-xs">
                              <span className="font-semibold text-green-700 dark:text-green-400">{sub.grade}/{selectedAssignment.maxScore}</span>
                              {sub.grade !== null && sub.feedback && <span className="ml-2 text-gray-500 dark:text-gray-400">— {sub.feedback}</span>}
                            </div>
                          )}
                        </div>
                        <button
                          onClick={() => { setGradeError(null); setGradeModal({ open: true, submission: sub, maxScore: selectedAssignment.maxScore }); }}
                          data-testid="teacher-grade-btn"
                          className="ml-auto sm:ml-0 shrink-0 px-3 py-1.5 text-xs font-medium bg-primary-600 text-white rounded-lg hover:bg-primary-700 transition-colors"
                        >
                          {sub.status === 'GRADED' ? t('regrade') : t('grade')}
                        </button>
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="flex items-center justify-center h-64 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800">
              <div className="text-center">
                <Eye className="w-10 h-10 mx-auto text-gray-300 dark:text-gray-700 mb-2" />
                <p className="text-gray-500 dark:text-gray-400 text-sm">{t('selectAssignment')}</p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* ---- Assignment Form Modal ---- */}
      {formModal.open && (
        <AssignmentFormModal
          assignment={formModal.assignment}
          lessons={lessons}
          saving={saving}
          error={formError}
          onSave={handleSaveAssignment}
          onClose={() => setFormModal({ open: false, assignment: null })}
        />
      )}

      {/* ---- Grade Modal ---- */}
      {gradeModal.open && gradeModal.submission && (
        <GradeModal
          submission={gradeModal.submission}
          maxScore={gradeModal.maxScore}
          saving={saving}
          error={gradeError}
          onSave={handleGrade}
          onClose={() => setGradeModal({ open: false, submission: null, maxScore: 100 })}
        />
      )}

      {/* ---- Delete Modal ---- */}
      {deleteModal.open && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
          <div className="bg-white dark:bg-gray-900 rounded-2xl p-6 w-full max-w-md mx-4 max-h-[calc(100dvh-2rem)] overflow-y-auto overscroll-contain">
            <div className="flex items-center gap-3 mb-4">
              <div className="p-2 bg-red-100 dark:bg-red-900/30 rounded-lg">
                <AlertTriangle className="w-5 h-5 text-red-600 dark:text-red-400" />
              </div>
              <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{t('deleteAssignment')}</h3>
            </div>
            <p className="text-sm text-gray-600 dark:text-gray-400 mb-6">
              <strong>&ldquo;{deleteModal.name}&rdquo;</strong> — {t('deleteAssignmentConfirm')}
            </p>
            <div className="flex justify-end gap-3">
              <button onClick={() => setDeleteModal({ open: false, id: '', name: '' })} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl">
                {t('cancel')}
              </button>
              <button onClick={handleDelete} disabled={deleting} className="px-4 py-2 text-sm font-medium bg-red-600 text-white rounded-xl hover:bg-red-700 disabled:opacity-50 flex items-center gap-2">
                {deleting && <Loader2 className="w-4 h-4 animate-spin" />}
                {t('delete')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

type AssignmentFormData = { title: string; description: string; dueDate: string; maxScore: number; lessonId: string | null; isOptional: boolean; soloNote: string | null };

// ---- Assignment Form Modal ----
function AssignmentFormModal({ assignment, lessons, saving, error, onSave, onClose }: {
  assignment: Assignment | null;
  lessons: LessonOption[];
  saving: boolean;
  error: string | null;
  onSave: (data: AssignmentFormData) => void;
  onClose: () => void;
}) {
  const { t } = useLmsT();
  const lessonLabel = useLessonLabel();
  const [title, setTitle] = useState(assignment?.title || '');
  const [description, setDescription] = useState(assignment?.description || '');
  // datetime-local works in local time (toISOString() would shift the deadline by the UTC offset)
  const toLocalInput = (iso: string) => {
    const d = new Date(iso);
    return new Date(d.getTime() - d.getTimezoneOffset() * 60000).toISOString().slice(0, 16);
  };
  const [dueDate, setDueDate] = useState(assignment?.dueDate ? toLocalInput(assignment.dueDate) : '');
  const [maxScore, setMaxScore] = useState(assignment?.maxScore || 100);
  const [lessonId, setLessonId] = useState(assignment?.lessonId || '');
  const [isOptional, setIsOptional] = useState(!!assignment?.isOptional);
  const [soloNote, setSoloNote] = useState(assignment?.soloNote || '');

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 sm:p-6 w-full max-w-3xl mx-3 sm:mx-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">
            {assignment ? t('editAssignment') : t('newAssignment')}
          </h3>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg">
            <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('titleRequired')}</label>
            <input
              type="text"
              value={title}
              onChange={(e) => setTitle(e.target.value)}
              placeholder={t('asgTitlePlaceholder')}
              className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('lesson')}</label>
            <select
              value={lessonId}
              onChange={(e) => setLessonId(e.target.value)}
              className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
            >
              <option value="">{t('asgNoLessonOption')}</option>
              {lessons.map((l) => (
                <option key={l.id} value={l.id}>{lessonLabel(l)}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('description')}</label>
            <MarkdownEditor
              value={description}
              onChange={setDescription}
              label={t('description')}
              placeholder={'Describe the assignment...\n\n## Requirements\n- Build a responsive web page\n- Use **HTML**, **CSS**, and **JavaScript**\n\n## Example\n```javascript\nconsole.log("Hello World");\n```\n\n| Criteria | Points |\n|----------|--------|\n| Design   | 30     |\n| Code     | 70     |'}
              minRows={10}
            />
          </div>
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('dueDate')}</label>
              <input
                type="datetime-local"
                value={dueDate}
                onChange={(e) => setDueDate(e.target.value)}
                className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
              />
            </div>
            <div>
              <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('maxScore')}</label>
              <input
                type="number"
                value={maxScore}
                onChange={(e) => setMaxScore(parseInt(e.target.value) || 100)}
                min={1}
                className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
              />
            </div>
          </div>
          <label className="flex items-start gap-3 p-3 rounded-xl border border-gray-200 dark:border-gray-700 cursor-pointer hover:bg-gray-50 dark:hover:bg-gray-800/60">
            <input
              type="checkbox"
              checked={isOptional}
              onChange={(e) => setIsOptional(e.target.checked)}
              data-testid="asg-optional-toggle"
              className="mt-0.5 w-4 h-4 rounded"
            />
            <span className="min-w-0">
              <span className="flex items-center gap-2 text-sm font-medium text-gray-900 dark:text-white">{t('asgOptionalToggle')} <OptionalBadge /></span>
              <span className="block text-xs text-gray-500 dark:text-gray-400 mt-0.5">{t('asgOptionalToggleHint')}</span>
            </span>
          </label>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('soloNoteLabel')}</label>
            <p className="text-xs text-gray-500 dark:text-gray-400 mb-1">{t('soloNoteHint')}</p>
            <textarea
              value={soloNote}
              onChange={(e) => setSoloNote(e.target.value)}
              rows={3}
              maxLength={20000}
              data-testid="asg-solo-note"
              className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm"
            />
          </div>
        </div>

        {error && <p className="mt-4 p-3 rounded-xl bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}

        <div className="flex justify-end gap-3 mt-6">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl">
            {t('cancel')}
          </button>
          <button
            // Deadline is sent as an absolute time (the input value is local time)
            onClick={() => onSave({ title, description, dueDate: dueDate ? new Date(dueDate).toISOString() : '', maxScore, lessonId: lessonId || null, isOptional, soloNote: soloNote.trim() || null })}
            disabled={saving || !title.trim()}
            className="px-4 py-2.5 text-sm font-medium bg-primary-600 text-white rounded-xl hover:bg-primary-700 disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {assignment ? t('saveChanges') : t('createAssignment')}
          </button>
        </div>
      </div>
    </div>
  );
}

// ---- Grade Modal ----
function GradeModal({ submission, maxScore, saving, error, onSave, onClose }: {
  submission: Submission;
  maxScore: number;
  saving: boolean;
  error: string | null;
  onSave: (data: { grade: number; feedback: string; status: 'GRADED' | 'RETURNED' }) => void;
  onClose: () => void;
}) {
  const { t } = useLmsT();
  const [grade, setGrade] = useState<string>(submission.grade != null ? String(submission.grade) : '');
  const [feedback, setFeedback] = useState(submission.feedback || '');
  const num = grade.trim() === '' ? NaN : Number(grade);
  const gradeValid = Number.isFinite(num) && num >= 0 && num <= maxScore;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50">
      <div className="bg-white dark:bg-gray-900 rounded-2xl p-4 sm:p-6 w-full max-w-lg mx-3 sm:mx-4 max-h-[90dvh] overflow-y-auto">
        <div className="flex items-center justify-between mb-6">
          <h3 className="text-lg font-semibold text-gray-900 dark:text-white">{t('gradeSubmission')}</h3>
          <button onClick={onClose} className="p-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg">
            <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        {/* Student info */}
        <div className="flex items-center gap-3 p-3 bg-gray-50 dark:bg-gray-800/50 rounded-xl mb-4">
          <div className="w-10 h-10 rounded-full bg-gradient-to-br from-primary-400 to-secondary-500 flex items-center justify-center text-white font-bold text-sm">
            {submission.student.name.charAt(0).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="font-medium text-sm text-gray-900 dark:text-white">{submission.student.name}</p>
            <p className="text-xs text-gray-500 dark:text-gray-400 truncate">{submission.student.email}</p>
          </div>
          <StatusBadge status={submission.status} />
        </div>

        {/* Submission content: big, high-contrast buttons (light and dark theme), opened in a new tab */}
        <div className="mb-4 space-y-3" data-testid="grade-work">
          {(submission.linkUrl || submission.fileUrl) && (
            <div className="flex flex-col sm:flex-row gap-2">
              {submission.linkUrl && (
                <a
                  href={submission.linkUrl} target="_blank" rel="noopener noreferrer" data-testid="grade-open-link"
                  className="inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold bg-primary-600 text-white hover:bg-primary-700 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-gray-950 focus:outline-none focus:ring-2 focus:ring-primary-400 focus:ring-offset-2 dark:focus:ring-offset-gray-900"
                >
                  <ExternalLink className="w-4 h-4 shrink-0" /> {t('asgOpenWork')}
                </a>
              )}
              {submission.fileUrl && (
                <a
                  href={submission.fileDownloadUrl || submission.fileUrl} target="_blank" rel="noopener noreferrer" data-testid="grade-open-file"
                  className={`inline-flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl text-sm font-semibold focus:outline-none focus:ring-2 focus:ring-primary-400 focus:ring-offset-2 dark:focus:ring-offset-gray-900 ${submission.linkUrl
                    ? 'border border-gray-300 dark:border-gray-600 text-gray-900 dark:text-white bg-white dark:bg-gray-800 hover:bg-gray-50 dark:hover:bg-gray-700'
                    : 'bg-primary-600 text-white hover:bg-primary-700 dark:bg-sky-400 dark:hover:bg-sky-300 dark:text-gray-950'}`}
                >
                  <FileText className="w-4 h-4 shrink-0" /> {t('asgOpenFile')}
                </a>
              )}
            </div>
          )}
          {submission.linkUrl && (
            <p className="flex items-center gap-1.5 text-xs text-gray-600 dark:text-gray-300 break-all">
              <Link2 className="w-3.5 h-3.5 shrink-0" /> {submission.linkUrl}
            </p>
          )}
          {submission.text && (
            <div>
              <p className="text-xs font-semibold text-gray-700 dark:text-gray-300 mb-1">{t('asgStudentAnswer')}</p>
              <div className="p-3 bg-gray-50 dark:bg-gray-800 border border-gray-200 dark:border-gray-700 rounded-xl max-h-60 overflow-y-auto text-gray-900 dark:text-gray-100">
                <MarkdownRenderer content={submission.text} />
              </div>
            </div>
          )}
          {!submission.linkUrl && !submission.fileUrl && !submission.text && (
            <p className="text-sm text-gray-500 dark:text-gray-400">{t('asgNoWorkContent')}</p>
          )}
        </div>

        {/* Grade inputs */}
        <div className="space-y-4">
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
              {t('gradeRange', { max: maxScore })}
            </label>
            <input
              type="number"
              inputMode="decimal"
              value={grade}
              onChange={(e) => setGrade(e.target.value)}
              min={0}
              max={maxScore}
              data-testid="teacher-grade-input"
              className={`w-full px-4 py-2.5 border ${grade.trim() && !gradeValid ? 'border-red-400' : 'border-gray-300 dark:border-gray-700'} rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm`}
            />
            {grade.trim() !== '' && !gradeValid && <p className="text-xs text-red-700 dark:text-red-400 mt-1">{t('asgGradeInvalid', { max: maxScore })}</p>}
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">{t('feedback')}</label>
            <textarea
              value={feedback}
              onChange={(e) => setFeedback(e.target.value)}
              rows={3}
              placeholder={t('feedbackPlaceholder')}
              className="w-full px-4 py-2.5 border border-gray-300 dark:border-gray-700 rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm resize-none"
            />
          </div>
        </div>

        {error && <p className="mt-4 p-3 rounded-xl bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300" role="alert">{error}</p>}

        <div className="flex flex-wrap justify-end gap-2 sm:gap-3 mt-6">
          <button onClick={onClose} className="px-4 py-2.5 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl">
            {t('cancel')}
          </button>
          {/* Return for revision: the student can submit a new version (the grade field is ignored) */}
          <button
            onClick={() => onSave({ grade: gradeValid ? num : 0, feedback, status: 'RETURNED' })}
            disabled={saving || !feedback.trim()}
            title={!feedback.trim() ? t('feedbackPlaceholder') : undefined}
            className="px-4 py-2.5 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-100 dark:bg-amber-900/30 rounded-xl hover:bg-amber-200 disabled:opacity-50"
          >
            {t('asgReturn')}
          </button>
          <button
            onClick={() => onSave({ grade: num, feedback, status: 'GRADED' })}
            disabled={saving || !gradeValid}
            data-testid="teacher-grade-save"
            className="px-4 py-2.5 text-sm font-medium bg-green-700 text-white rounded-xl hover:bg-green-800 disabled:opacity-50 flex items-center gap-2"
          >
            {saving && <Loader2 className="w-4 h-4 animate-spin" />}
            {t('asgSaveGrade')}
          </button>
        </div>
      </div>
    </div>
  );
}

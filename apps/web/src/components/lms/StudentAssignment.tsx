'use client';

/**
 * Student assignment building blocks shared by /lms/student/assignments (all courses) and
 * /lms/student/courses/[courseId]/assignments: status badge + filters, Google template cards,
 * and the details modal with the submit form (opened by the «Подробнее» button or a deep link
 * `?assignment=<id>`).
 */

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import {
  AlertCircle, Award, Bot, BookOpen, Calendar, CheckCircle2, Clock, Copy, ExternalLink,
  FileText, Link2, Loader2, MessageSquare, Send, Upload, X,
} from 'lucide-react';
import MarkdownEditor from '@/components/shared/MarkdownEditor';
import MarkdownRenderer from '@/components/shared/MarkdownRenderer';
import { useLmsT } from '@/hooks/useLmsT';
import { extractGoogleLinks, googleKindLabel } from '@/lib/google-links';
import { OptionalBadge } from '@/components/lms/OptionalBadge';

type Titled = { id: string; titleAz: string; titleRu: string; titleEn: string };
type Named = { id: string; nameAz: string; nameRu: string; nameEn: string };

export interface StudentAssignment {
  id: string;
  title: string;
  description: string | null;
  dueDate: string | null;
  maxScore: number;
  courseId: string;
  lessonId: string | null;
  lessonNumber: string | null;
  lesson: (Titled & { order: number }) | null;
  course?: Titled;
  teacher: Named | null;
  submission: {
    id: string;
    status: string;
    grade: number | null;
    feedback: string | null;
    fileUrl?: string | null;
    /** Signed, short-lived link of a private upload (added by the API). */
    fileDownloadUrl?: string | null;
    linkUrl?: string | null;
    text?: string | null;
    submittedAt: string | null;
    gradedAt: string | null;
    /** graded by the AI grader (self-paced groups) */
    gradedByAi?: boolean;
  } | null;
  isOverdue: boolean;
  /** «Если вы учитесь самостоятельно» (sent only to students of self-paced groups) */
  soloNote?: string | null;
  selfPaced?: boolean;
  /** «Доп.»: extra work — never pending / overdue for the counters (the API sends isOverdue false) */
  isOptional?: boolean;
  createdAt: string;
}

export type AssignmentFilter = 'all' | 'pending' | 'submitted' | 'graded' | 'overdue';

export const subStatus = (a: StudentAssignment) => a.submission?.status || 'NOT_SUBMITTED';
/** Needs the student's work: not submitted yet or returned for revision (optional «Доп.» work never counts). */
export const isPending = (a: StudentAssignment) => !a.isOptional && ['NOT_SUBMITTED', 'RETURNED'].includes(subStatus(a));
export const canSubmit = (a: StudentAssignment) => subStatus(a) !== 'GRADED';

export function matchesFilter(a: StudentAssignment, f: AssignmentFilter) {
  const st = subStatus(a);
  if (f === 'pending') return isPending(a);
  if (f === 'submitted') return st === 'SUBMITTED' || st === 'LATE';
  if (f === 'graded') return st === 'GRADED';
  if (f === 'overdue') return a.isOverdue && !a.isOptional;
  return true;
}

/** Counter cards that double as filters (counts are always over the full list). */
export function AssignmentFilterCards({ items, value, onChange }: {
  items: StudentAssignment[];
  value: AssignmentFilter;
  onChange: (f: AssignmentFilter) => void;
}) {
  const { t } = useLmsT();
  const cards: Array<{ key: AssignmentFilter; label: string; color: string }> = [
    { key: 'all', label: t('total'), color: 'text-gray-900 dark:text-white' },
    { key: 'pending', label: t('statusPending'), color: 'text-orange-600 dark:text-orange-400' },
    { key: 'submitted', label: t('statusSubmitted'), color: 'text-blue-600 dark:text-blue-400' },
    { key: 'graded', label: t('statusGraded'), color: 'text-green-700 dark:text-green-400' },
    { key: 'overdue', label: t('statusOverdue'), color: 'text-red-600 dark:text-red-400' },
  ];
  return (
    <div className="grid grid-cols-3 sm:grid-cols-5 gap-2 sm:gap-3" role="tablist">
      {cards.map((c) => {
        const active = value === c.key;
        return (
          <button
            key={c.key}
            type="button"
            role="tab"
            aria-selected={active}
            data-testid={`asg-filter-${c.key}`}
            onClick={() => onChange(c.key)}
            className={`text-left rounded-xl border p-3 sm:p-4 transition-colors ${
              active
                ? 'border-primary-500 ring-2 ring-primary-500/20 bg-primary-50/50 dark:bg-primary-900/10'
                : 'border-gray-200 dark:border-gray-800 bg-white dark:bg-gray-900 hover:bg-gray-50 dark:hover:bg-gray-800'
            }`}
          >
            <p className={`text-xl sm:text-2xl font-bold ${c.color}`}>{items.filter((a) => matchesFilter(a, c.key)).length}</p>
            <p className="text-xs text-gray-600 dark:text-gray-400 mt-0.5 truncate">{c.label}</p>
          </button>
        );
      })}
    </div>
  );
}

export function AssignmentStatusBadge({ a }: { a: StudentAssignment }) {
  const { t } = useLmsT();
  const status = subStatus(a);
  if (a.isOverdue && status === 'NOT_SUBMITTED') {
    return <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap bg-red-100 text-red-700 dark:bg-red-900/30 dark:text-red-400"><AlertCircle className="w-3 h-3" />{t('statusOverdue')}</span>;
  }
  const config: Record<string, { label: string; color: string; icon: React.ElementType }> = {
    NOT_SUBMITTED: { label: t('statusPending'), color: 'bg-gray-100 text-gray-600 dark:bg-gray-800 dark:text-gray-400', icon: Clock },
    SUBMITTED: { label: t('statusSubmitted'), color: 'bg-blue-100 text-blue-700 dark:bg-blue-900/30 dark:text-blue-400', icon: Send },
    // Submitted after the deadline: still "Отправлено", marked as late
    LATE: { label: `${t('statusSubmitted')} · ${t('statusLate')}`, color: 'bg-orange-100 text-orange-700 dark:bg-orange-900/30 dark:text-orange-400', icon: Send },
    GRADED: {
      label: a.submission?.grade != null ? `${t('statusGraded')} · ${a.submission.grade}/${a.maxScore}` : t('statusGraded'),
      color: 'bg-green-100 text-green-700 dark:bg-green-900/30 dark:text-green-400', icon: CheckCircle2,
    },
    RETURNED: { label: t('statusReturned'), color: 'bg-amber-100 text-amber-700 dark:bg-amber-900/30 dark:text-amber-400', icon: MessageSquare },
  };
  const c = config[status] || config.NOT_SUBMITTED;
  const Icon = c.icon;
  return <span data-testid="asg-status" className={`inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-medium whitespace-nowrap ${c.color}`}><Icon className="w-3 h-3" />{c.label}</span>;
}

/** "Урок 1.3: <lesson title>" with a link to the lesson. */
export function AssignmentLessonLink({ a, courseId }: { a: StudentAssignment; courseId: string }) {
  const { t, tField } = useLmsT();
  if (!a.lesson) return null;
  return (
    <Link
      href={`/lms/student/courses/${courseId}/lessons/${a.lesson.id}`}
      onClick={(e) => e.stopPropagation()}
      className="inline-flex items-center gap-1.5 text-xs text-primary-600 dark:text-primary-300 hover:underline min-w-0 max-w-full"
    >
      <BookOpen className="w-3.5 h-3.5 shrink-0" />
      <span className="truncate">{t('lesson')} {a.lessonNumber ? `${a.lessonNumber}: ` : ''}{tField(a.lesson, 'title')}</span>
    </Link>
  );
}

/** Google Docs/Sheets templates linked in the description: «Открыть» / «Сделать копию». */
export function AssignmentTemplates({ description }: { description: string | null }) {
  const { t } = useLmsT();
  const links = extractGoogleLinks(description);
  if (!links.length) return null;
  return (
    <div className="space-y-2" data-testid="asg-templates">
      <p className="text-sm font-semibold text-gray-900 dark:text-white">{t('asgTemplates')}</p>
      {links.some((l) => l.copyUrl) && <p className="text-xs text-gray-500 dark:text-gray-400">{t('asgTemplatesHint')}</p>}
      {links.map((l, i) => (
        <div key={i} className="flex flex-col sm:flex-row sm:items-center gap-2 sm:gap-3 p-3 rounded-xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-800/40">
          <div className="flex-1 min-w-0">
            <p className="text-[11px] font-medium uppercase tracking-wide text-gray-500 dark:text-gray-400">{t(googleKindLabel[l.kind])}</p>
            {l.name && <p className="text-sm font-medium text-gray-900 dark:text-white break-words">{l.name}</p>}
          </div>
          <div className="flex gap-2 shrink-0">
            <a href={l.openUrl} target="_blank" rel="noopener noreferrer"
              className="inline-flex items-center gap-1.5 px-3 py-2.5 sm:py-1.5 text-sm font-medium rounded-lg border border-gray-300 dark:border-gray-700 text-gray-700 dark:text-gray-200 hover:bg-white dark:hover:bg-gray-800">
              <ExternalLink className="w-4 h-4" /> {t('materialOpen')}
            </a>
            {l.copyUrl && (
              <a href={l.copyUrl} target="_blank" rel="noopener noreferrer"
                className="inline-flex items-center gap-1.5 px-3 py-2.5 sm:py-1.5 text-sm font-medium rounded-lg bg-primary-600 text-white hover:bg-primary-700">
                <Copy className="w-4 h-4" /> {t('materialMakeCopy')}
              </a>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}

const ERROR_KEYS: Record<string, string> = {
  EMPTY: 'provideAtLeastOne',
  INVALID_URL: 'asgInvalidUrl',
  ALREADY_GRADED: 'asgAlreadyGraded',
};

const isHttpUrl = (v: string) => {
  try {
    const u = new URL(v);
    return u.protocol === 'http:' || u.protocol === 'https:';
  } catch {
    return false;
  }
};

/**
 * Details of one assignment: lesson, deadline, description with criteria, Google templates,
 * teacher feedback / score, the student's submission and the submit / re-submit form.
 * `onSubmit` returns null on success or an error message.
 */
export function AssignmentModal({ a, courseId, readOnly, startWithForm, onSubmit, onClose }: {
  a: StudentAssignment;
  courseId: string;
  readOnly: boolean;
  startWithForm?: boolean;
  onSubmit: (data: { fileUrl: string; linkUrl: string; text: string }) => Promise<{ ok: boolean; code?: string; message?: string }>;
  onClose: () => void;
}) {
  const { t, tField } = useLmsT();
  const status = subStatus(a);
  const sub = a.submission;
  const [formOpen, setFormOpen] = useState(!!startWithForm && canSubmit(a) && !readOnly);
  const [linkUrl, setLinkUrl] = useState(sub?.linkUrl || '');
  const [fileUrl, setFileUrl] = useState(sub?.fileUrl || '');
  const [text, setText] = useState(sub?.text || '');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState(false);
  const formRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') onClose(); };
    window.addEventListener('keydown', onKey);
    // No page scroll behind the modal
    const prev = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => { window.removeEventListener('keydown', onKey); document.body.style.overflow = prev; };
  }, [onClose]);

  useEffect(() => {
    if (formOpen && !startWithForm) formRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  }, [formOpen, startWithForm]);

  const linkInvalid = !!linkUrl.trim() && !isHttpUrl(linkUrl.trim());
  const fileInvalid = !!fileUrl.trim() && !isHttpUrl(fileUrl.trim());
  const empty = !linkUrl.trim() && !fileUrl.trim() && !text.trim();

  const submit = async () => {
    if (empty) { setError(t('provideAtLeastOne')); return; }
    if (linkInvalid || fileInvalid) { setError(t('asgInvalidUrl')); return; }
    setSaving(true);
    setError(null);
    const r = await onSubmit({ fileUrl: fileUrl.trim(), linkUrl: linkUrl.trim(), text });
    setSaving(false);
    if (r.ok) { setDone(true); setFormOpen(false); return; }
    setError(r.code && ERROR_KEYS[r.code] ? t(ERROR_KEYS[r.code]) : t('asgSubmitFailed'));
  };

  const inputCls = (bad: boolean) => `w-full px-4 py-2.5 border rounded-xl bg-white dark:bg-gray-800 text-gray-900 dark:text-white focus:ring-2 focus:ring-primary-500 focus:border-transparent text-sm ${
    bad ? 'border-red-400 dark:border-red-500' : 'border-gray-300 dark:border-gray-700'
  }`;

  // z-[60]: above the floating «Спросить AI» button (z-50) of the LMS layout
  return (
    <div className="fixed inset-0 z-[60] flex items-end sm:items-center justify-center bg-black/50" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        data-testid="assignment-modal"
        onClick={(e) => e.stopPropagation()}
        className="bg-white dark:bg-gray-900 rounded-t-2xl sm:rounded-2xl w-full sm:max-w-2xl sm:mx-4 max-h-[92dvh] flex flex-col"
      >
        {/* Header */}
        <div className="flex items-start justify-between gap-3 p-4 sm:p-6 border-b border-gray-200 dark:border-gray-800">
          <div className="min-w-0 space-y-1.5">
            <h3 className="text-base sm:text-lg font-semibold text-gray-900 dark:text-white break-words">{a.title}</h3>
            <div className="flex flex-wrap items-center gap-2">
              <AssignmentStatusBadge a={a} />
              {a.isOptional && <OptionalBadge />}
              <AssignmentLessonLink a={a} courseId={courseId} />
            </div>
          </div>
          <button onClick={onClose} aria-label={t('close')} className="p-1.5 -m-1 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-lg shrink-0">
            <X className="w-5 h-5 text-gray-500 dark:text-gray-400" />
          </button>
        </div>

        {/* Body */}
        <div className="overflow-y-auto p-4 sm:p-6 space-y-5">
          <div className="flex flex-wrap gap-x-4 gap-y-1 text-sm text-gray-600 dark:text-gray-400">
            {a.dueDate && (
              <span className={`flex items-center gap-1.5 ${a.isOverdue ? 'text-red-700 dark:text-red-400 font-medium' : ''}`}>
                <Calendar className="w-4 h-4" /> {t('due')} {new Date(a.dueDate).toLocaleString()} {a.isOverdue && t('overdueLabel')}
              </span>
            )}
            <span className="flex items-center gap-1.5"><Award className="w-4 h-4" /> {t('maxScore')} {a.maxScore}</span>
            {a.teacher && <span>{t('by')} {tField(a.teacher, 'name')}</span>}
          </div>

          {done && (
            <div className="flex items-center gap-2 p-3 rounded-xl bg-blue-50 dark:bg-blue-900/20 text-sm text-blue-700 dark:text-blue-300" data-testid="asg-submitted-ok">
              <CheckCircle2 className="w-4 h-4 shrink-0" /> {t('asgSubmittedOk')}
            </div>
          )}

          {/* Teacher's verdict first: it's what the student comes back for */}
          {(status === 'GRADED' || status === 'RETURNED') && (sub?.grade != null || sub?.feedback) && (
            <div className={`p-3 rounded-xl border ${status === 'GRADED'
              ? 'bg-green-50 dark:bg-green-900/10 border-green-200 dark:border-green-800/30'
              : 'bg-amber-50 dark:bg-amber-900/10 border-amber-200 dark:border-amber-800/30'}`} data-testid="asg-feedback">
              {status === 'RETURNED' && <p className="text-sm font-medium text-amber-800 dark:text-amber-300 mb-1">{t('asgReturnedHint')}</p>}
              {sub?.grade != null && status === 'GRADED' && (
                <p className="text-lg font-bold text-green-700 dark:text-green-400">{t('asgScore')}: {sub.grade}/{a.maxScore}</p>
              )}
              {sub?.feedback && (
                <>
                  <p className="text-xs font-medium text-gray-600 dark:text-gray-400 mt-1">{t('teacherFeedback')}</p>
                  <p className="text-sm text-gray-800 dark:text-gray-200 whitespace-pre-wrap">{sub.feedback}</p>
                </>
              )}
            </div>
          )}

          {/* Templates first: "Make a copy" is the student's first step */}
          <AssignmentTemplates description={a.description} />

          {a.soloNote && (
            <div data-testid="solo-note" className="p-4 rounded-xl border-l-4 border-violet-500 bg-violet-50 dark:bg-violet-500/10 break-words">
              <p className="text-sm font-semibold text-violet-800 dark:text-violet-300 mb-1">{t('soloNoteTitle')}</p>
              <MarkdownRenderer content={a.soloNote} />
            </div>
          )}

          {a.description && (
            <div className="p-4 bg-gray-50 dark:bg-gray-800/50 rounded-xl break-words">
              <MarkdownRenderer content={a.description} />
            </div>
          )}

          {sub && status !== 'NOT_SUBMITTED' && !formOpen && (
            <div className="border-t border-gray-200 dark:border-gray-800 pt-4 space-y-2">
              <h4 className="font-medium text-sm text-gray-900 dark:text-white">{t('yourSubmission')}</h4>
              {sub.submittedAt && (
                <p className="text-xs text-gray-500 dark:text-gray-400">
                  {t('submitted')} {new Date(sub.submittedAt).toLocaleString()}{status === 'LATE' ? ` · ${t('asgLateSubmitted')}` : ''}
                </p>
              )}
              {(status === 'SUBMITTED' || status === 'LATE') && <p className="text-xs text-blue-600 dark:text-blue-400">{t('asgAwaitingGrade')}</p>}
              {sub.linkUrl && (
                <a href={sub.linkUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-primary-600 hover:underline break-all">
                  <Link2 className="w-4 h-4 shrink-0" /> {sub.linkUrl}
                </a>
              )}
              {sub.fileUrl && (
                <a href={sub.fileDownloadUrl || sub.fileUrl} target="_blank" rel="noopener noreferrer" className="flex items-center gap-2 text-sm text-primary-600 hover:underline break-all">
                  <FileText className="w-4 h-4 shrink-0" /> {sub.fileUrl}
                </a>
              )}
              {sub.text && (
                <div className="p-3 bg-gray-50 dark:bg-gray-800/50 rounded-xl">
                  <MarkdownRenderer content={sub.text} />
                </div>
              )}
            </div>
          )}

          {formOpen && (
            <div ref={formRef} className="border-t border-gray-200 dark:border-gray-800 pt-4 space-y-4" data-testid="asg-submit-form">
              <h4 className="font-medium text-sm text-gray-900 dark:text-white">{status === 'NOT_SUBMITTED' ? t('submitAssignment') : t('reSubmit')}</h4>
              <p className="text-xs text-gray-500 dark:text-gray-400">{t('provideAtLeastOne')}</p>
              <div>
                <label htmlFor="asg-link" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  <Link2 className="w-4 h-4 inline mr-1" /> {t('asgLinkLabel')}
                </label>
                <input id="asg-link" type="url" inputMode="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)}
                  placeholder="https://docs.google.com/..." className={inputCls(linkInvalid)} />
                <p className={`text-xs mt-1 ${linkInvalid ? 'text-red-700 dark:text-red-400' : 'text-gray-500 dark:text-gray-400'}`}>
                  {linkInvalid ? t('asgInvalidUrl') : t('asgLinkHint')}
                </p>
              </div>
              {/* Legacy second link field: only shown when an earlier submission used it */}
              {sub?.fileUrl && (
                <div>
                  <label htmlFor="asg-file" className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                    <FileText className="w-4 h-4 inline mr-1" /> {t('fileUrl')}
                  </label>
                  <input id="asg-file" type="url" value={fileUrl} onChange={(e) => setFileUrl(e.target.value)} className={inputCls(fileInvalid)} />
                </div>
              )}
              <div>
                <label className="block text-sm font-medium text-gray-700 dark:text-gray-300 mb-1">
                  <MessageSquare className="w-4 h-4 inline mr-1" /> {t('textAnswer')}
                </label>
                <MarkdownEditor value={text} onChange={setText} label={t('textAnswer')} placeholder={t('writeAnswerHere')} minRows={6} />
              </div>
              {a.isOverdue && <p className="text-xs text-red-700 dark:text-red-400">{t('overdueLateMark')}</p>}
            </div>
          )}

          {error && (
            <p className="flex items-start gap-2 p-3 rounded-xl bg-red-50 dark:bg-red-900/20 text-sm text-red-700 dark:text-red-300" role="alert" data-testid="asg-error">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" /> {error}
            </p>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-end gap-2 p-4 sm:px-6 border-t border-gray-200 dark:border-gray-800">
          <Link
            href={`/lms/student/courses/${courseId}/ai-tutor?assignmentId=${a.id}`}
            className="mr-auto flex items-center gap-2 px-3 py-2 text-sm font-medium text-violet-700 dark:text-violet-300 bg-violet-100 dark:bg-violet-900/30 rounded-xl hover:bg-violet-200 dark:hover:bg-violet-800/40"
          >
            <Bot className="w-4 h-4" /> {t('aiHelp')}
          </Link>
          {formOpen ? (
            <>
              <button onClick={() => { setFormOpen(false); setError(null); }} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-800 rounded-xl">
                {t('cancel')}
              </button>
              <button
                onClick={submit}
                disabled={saving}
                data-testid="asg-send"
                className="px-4 py-2 text-sm font-medium bg-primary-600 text-white rounded-xl hover:bg-primary-700 disabled:opacity-50 flex items-center gap-2"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Send className="w-4 h-4" />} {t('submit')}
              </button>
            </>
          ) : canSubmit(a) ? (
            <button
              onClick={() => { setFormOpen(true); setDone(false); }}
              disabled={readOnly}
              title={readOnly ? t('vaDisabledHint') : undefined}
              data-testid="asg-open-form"
              className={`flex items-center gap-2 px-4 py-2 text-sm font-medium text-white rounded-xl transition-colors disabled:opacity-50 disabled:cursor-not-allowed ${
                status === 'SUBMITTED' || status === 'LATE' ? 'bg-orange-600 hover:bg-orange-700' : 'bg-primary-600 hover:bg-primary-700'
              }`}
            >
              <Upload className="w-4 h-4" /> {status === 'NOT_SUBMITTED' ? t('asgSubmitWork') : t('reSubmit')}
            </button>
          ) : (
            <button onClick={onClose} className="px-4 py-2 text-sm font-medium text-gray-700 dark:text-gray-300 bg-gray-100 dark:bg-gray-800 hover:bg-gray-200 dark:hover:bg-gray-700 rounded-xl">
              {t('close')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

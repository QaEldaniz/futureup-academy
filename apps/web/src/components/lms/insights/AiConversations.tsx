'use client';

import { useCallback, useEffect, useState } from 'react';
import { Bot, Download, Search, Sparkles, ArrowLeft, ShieldCheck, AlertTriangle } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { apiGet, apiSend, card, downloadFromApi, fmtDateTime } from './shared';
import { useAiCapabilities, useTestModel } from '@/hooks/useAiCapabilities';
import { RunByManagementNote, TestModelSelect } from '@/components/lms/ai/AiLocalControls';

const input = 'px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs text-gray-700 dark:text-gray-300';

/** Chronological list of saved AI-tutor messages (read-only). */
export function AiMessageList({ messages }: { messages: any[] }) {
  const { t, tField } = useLmsT();
  if (messages.length === 0) return <p className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvEmpty')}</p>;
  return (
    <div className="space-y-2">
      {messages.map((m) => (
        <div key={m.id} className={`rounded-xl p-3 text-sm ${m.role === 'user' ? 'bg-primary-50 dark:bg-primary-900/20 ml-0 mr-8' : 'bg-gray-50 dark:bg-gray-800/60 ml-8 mr-0'}`}>
          <div className="flex flex-wrap items-center gap-2 text-[11px] text-gray-500 dark:text-gray-400 mb-1">
            <span className="font-semibold">{m.role === 'user' ? (m.student?.name || t('aiConvStudentRole')) : t('aiConvAiRole')}</span>
            <span>{fmtDateTime(m.createdAt)}</span>
            {m.course && <span>· {tField(m.course, 'title')}</span>}
            {m.lesson && <span className="px-1.5 py-0.5 rounded bg-white/60 dark:bg-gray-900/40">{m.lesson.titleEn || m.lesson.titleRu ? tField(m.lesson, 'title') : m.lesson.id}</span>}
            {m.assignment && <span className="px-1.5 py-0.5 rounded bg-amber-50 dark:bg-amber-900/20 text-amber-700 dark:text-amber-400">{m.assignment.title || m.assignment.id}</span>}
          </div>
          {m.content && <p className="whitespace-pre-wrap text-gray-900 dark:text-gray-100">{m.content}</p>}
          {m.error && (
            <p className="flex items-center gap-1 text-xs text-red-700 dark:text-red-400 mt-1"><AlertTriangle className="w-3 h-3" /> {t('aiConvError')}: {String(m.error).slice(0, 200)}</p>
          )}
        </div>
      ))}
    </div>
  );
}

/**
 * SUPER_ADMIN only: dialogs list with filters & search, full message feed, CSV export and
 * "Analyze" (AI topics) for a course. Pass `studentId` to scope to one student.
 */
export function AiConversationsPanel({ studentId, courses = [], fixedCourseId }: {
  studentId?: string;
  courses?: Array<{ id: string; titleAz?: string; titleRu?: string; titleEn?: string }>;
  /** Scope to one course (hides the course select). */
  fixedCourseId?: string;
}) {
  const { t, tField } = useLmsT();
  const [courseId, setCourseId] = useState(fixedCourseId || '');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [q, setQ] = useState('');
  const [query, setQuery] = useState('');
  const [list, setList] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const [openDialog, setOpenDialog] = useState<any>(null);
  const [messages, setMessages] = useState<any[] | null>(null);
  const [topics, setTopics] = useState<any>(null);
  const [analyzing, setAnalyzing] = useState(false);
  const { caps } = useAiCapabilities();
  const { testModel, model, setModel } = useTestModel(caps);

  // Latest stored analysis (run here or by the management's local runner)
  useEffect(() => {
    setTopics(null);
    if (!courseId) return;
    apiGet(`/api/ai-tutor/conversations/${courseId}/analysis`).then((r) => { if (r.data) setTopics(r.data); }).catch(() => {});
  }, [courseId]);

  const params = useCallback((extra: Record<string, string> = {}) => {
    const p = new URLSearchParams();
    if (studentId) p.set('studentId', studentId);
    if (courseId) p.set('courseId', courseId);
    if (from) p.set('from', from);
    if (to) p.set('to', to);
    if (query) p.set('q', query);
    for (const [k, v] of Object.entries(extra)) p.set(k, v);
    return p.toString();
  }, [studentId, courseId, from, to, query]);

  useEffect(() => {
    setList(null);
    apiGet(`/api/ai-tutor/conversations?${params({ limit: '50' })}`).then((r) => setList(r.data)).catch((e) => { setError(e.message); setList([]); });
  }, [params]);

  const openFeed = (d: any) => {
    setOpenDialog(d);
    setMessages(null);
    const extra: Record<string, string> = { studentId: d.student.id, courseId: d.course.id, lessonId: d.lesson ? d.lesson.id : 'none', order: 'asc', limit: '200' };
    apiGet(`/api/ai-tutor/conversations/messages?${params(extra)}`).then((r) => setMessages(r.data)).catch((e) => setError(e.message));
  };

  const exportCsv = () => downloadFromApi(`/api/ai-tutor/conversations/export.csv?${params()}`, 'ai-conversations.csv').catch((e) => alert(e.message));

  const analyze = async () => {
    if (!courseId) return;
    setAnalyzing(true);
    setTopics(null);
    try {
      const r = await apiSend(`/api/ai-tutor/conversations/${courseId}/analyze`, 'POST', { days: 30, ...(testModel ? { testModel } : {}) });
      setTopics({ ...r.data, generatedAt: new Date().toISOString(), model: testModel || undefined });
    } catch (e: any) { alert(e.message); }
    setAnalyzing(false);
  };

  return (
    <div className={`${card} p-6 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Bot className="w-5 h-5" /> {t('aiConvTitle')}</h2>
        <span className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400"><ShieldCheck className="w-3.5 h-3.5" /> SUPER_ADMIN</span>
      </div>

      <div className="flex flex-wrap items-center gap-2">
        {!fixedCourseId && courses.length > 0 && (
          <select value={courseId} onChange={(e) => setCourseId(e.target.value)} className={input} aria-label={t('course')}>
            <option value="">{t('aiConvAllCourses')}</option>
            {courses.map((c) => <option key={c.id} value={c.id}>{tField(c, 'title')}</option>)}
          </select>
        )}
        <label className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvFrom')} <input type="date" value={from} onChange={(e) => setFrom(e.target.value)} className={input} /></label>
        <label className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvTo')} <input type="date" value={to} onChange={(e) => setTo(e.target.value)} className={input} /></label>
        <form onSubmit={(e) => { e.preventDefault(); setQuery(q); }} className="flex items-center gap-1" data-track="ai-conversations-search">
          <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('aiConvSearch')} className={`${input} w-48`} />
          <button type="submit" className="p-1.5 rounded-lg border border-gray-200 dark:border-gray-700" aria-label={t('search')}><Search className="w-3.5 h-3.5 text-gray-500 dark:text-gray-400" /></button>
        </form>
        <button onClick={exportCsv} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-300"><Download className="w-3.5 h-3.5" /> CSV</button>
        {courseId && caps.offloadHeavy && <RunByManagementNote updatedAt={topics?.generatedAt ?? null} />}
        {courseId && !caps.offloadHeavy && <TestModelSelect caps={caps} value={model} onChange={setModel} />}
        {courseId && !caps.offloadHeavy && (
          <button onClick={analyze} disabled={analyzing} className="flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-primary-600 text-white text-xs disabled:opacity-50">
            <Sparkles className="w-3.5 h-3.5" /> {analyzing ? t('aiConvAnalyzing') : t('aiConvAnalyze')}
          </button>
        )}
      </div>

      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}

      {topics && (
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-4">
          <p className="text-sm font-semibold text-gray-900 dark:text-white mb-2">{t('aiConvTopics')} <span className="text-xs font-normal text-gray-500 dark:text-gray-400">({topics.questionsAnalyzed} {t('aiConvQuestions')}{topics.generatedAt ? ` · ${fmtDateTime(topics.generatedAt)}` : ''}{caps.localCliProvider && topics.model ? ` · ${topics.model}` : ''})</span></p>
          <ul className="space-y-2">
            {(topics.topics || []).map((tp: any, i: number) => (
              <li key={i} className="text-xs">
                <span className="font-semibold text-gray-900 dark:text-white">{tp.topic}</span>
                {tp.count ? <span className="text-gray-500 dark:text-gray-400"> · {tp.count}</span> : null}
                {tp.lesson ? <span className="text-gray-500 dark:text-gray-400"> · {tp.lesson}</span> : null}
                {tp.why && <p className="text-gray-500 dark:text-gray-400">{tp.why}</p>}
                {Array.isArray(tp.examples) && tp.examples.map((ex: string, j: number) => <p key={j} className="text-gray-500 dark:text-gray-400 italic">«{ex}»</p>)}
              </li>
            ))}
          </ul>
        </div>
      )}

      {openDialog ? (
        <div className="space-y-3">
          <button onClick={() => setOpenDialog(null)} className="flex items-center gap-1 text-xs text-primary-600 dark:text-primary-300"><ArrowLeft className="w-3.5 h-3.5" /> {t('aiConvBack')}</button>
          <p className="text-sm font-semibold text-gray-900 dark:text-white">
            {openDialog.student.name} · {tField(openDialog.course, 'title')} · {openDialog.lesson ? tField(openDialog.lesson, 'title') : t('aiConvNoLesson')}
          </p>
          {messages ? <div className="max-h-[600px] overflow-y-auto"><AiMessageList messages={messages} /></div> : <div className="h-24 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" />}
        </div>
      ) : list === null ? (
        <div className="h-24 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" />
      ) : list.length === 0 ? (
        <p className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvEmpty')}</p>
      ) : (
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <tbody className="divide-y divide-gray-100 dark:divide-gray-800">
              {list.map((d, i) => (
                <tr key={i} className="hover:bg-gray-50 dark:hover:bg-gray-800/50 cursor-pointer align-top" onClick={() => openFeed(d)}>
                  <td className="py-2 pr-3 font-medium text-gray-900 dark:text-white whitespace-nowrap">{d.student.name}</td>
                  <td className="py-2 pr-3 text-gray-500 dark:text-gray-400">{d.course?.titleEn || d.course?.titleRu ? tField(d.course, 'title') : ''}<br />{d.lesson ? tField(d.lesson, 'title') : t('aiConvNoLesson')}</td>
                  <td className="py-2 pr-3 text-gray-500 dark:text-gray-400 whitespace-nowrap">{d.messageCount} {t('aiConvMessages')}{d.errorCount ? <span className="text-red-700 dark:text-red-400"> · {t('aiConvErrN', { n: d.errorCount })}</span> : null}</td>
                  <td className="py-2 pr-3 text-gray-700 dark:text-gray-300 max-w-md"><span className="line-clamp-2">{d.lastQuestion}</span></td>
                  <td className="py-2 text-gray-500 dark:text-gray-400 whitespace-nowrap">{fmtDateTime(d.lastAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** Teachers: what students ask about per lesson — counts only, no conversation texts. */
export function AiTopicsSummary({ courseId }: { courseId: string }) {
  const { t, tField } = useLmsT();
  const [days, setDays] = useState(30);
  const [data, setData] = useState<any>(null);
  const [error, setError] = useState('');
  useEffect(() => {
    setData(null);
    apiGet(`/api/ai-tutor/topics/${courseId}?days=${days}`).then((r) => setData(r.data)).catch((e) => setError(e.message));
  }, [courseId, days]);

  return (
    <div className={`${card} p-6 space-y-4`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 className="text-lg font-bold text-gray-900 dark:text-white flex items-center gap-2"><Bot className="w-5 h-5" /> {t('aiConvTitle')}</h2>
        <select value={days} onChange={(e) => setDays(Number(e.target.value))} className={input} aria-label={t('periodLabel')}>
          {[7, 30, 90, 365].map((d) => <option key={d} value={d}>{t('evDays', { n: d })}</option>)}
        </select>
      </div>
      <p className="flex items-center gap-1 text-[11px] text-gray-500 dark:text-gray-400"><ShieldCheck className="w-3.5 h-3.5" /> {t('aiConvPrivacy')}</p>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {!data ? <div className="h-24 rounded-xl bg-gray-100 dark:bg-gray-800 animate-pulse" /> : (
        <div className="grid md:grid-cols-2 gap-5">
          <div>
            <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">
              {t('aiConvByLesson')} · {data.totalQuestions} {t('aiConvQuestions')}, {data.studentsAsking} {t('aiConvStudents')}
            </p>
            {data.lessons.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</p> : (
              <ul className="space-y-1.5">
                {data.lessons.map((l: any) => {
                  const max = data.lessons[0].questions || 1;
                  return (
                    <li key={l.lessonId || 'none'} className="text-xs">
                      <div className="flex justify-between gap-2">
                        <span className="truncate text-gray-700 dark:text-gray-300">{l.lesson ? tField(l.lesson, 'title') : t('aiConvNoLesson')}</span>
                        <span className="text-gray-500 dark:text-gray-400 shrink-0">{l.questions} · {l.students} {t('aiConvStudents')}</span>
                      </div>
                      <div className="mt-1 h-1.5 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden"><div className="h-full bg-primary-500" style={{ width: `${(l.questions / max) * 100}%` }} /></div>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
          <div>
            <p className="text-xs font-medium text-gray-600 dark:text-gray-300 mb-2">{t('aiConvWeakTopics')}</p>
            {data.weakTopics.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('noData')}</p> : (
              <ul className="space-y-1">
                {data.weakTopics.map((w: any) => (
                  <li key={w.topic} className="flex justify-between gap-2 text-xs"><span className="text-gray-700 dark:text-gray-300">{w.topic}</span><span className="text-gray-500 dark:text-gray-400">{w.students} {t('aiConvStudents')}</span></li>
                ))}
              </ul>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/** SUPER_ADMIN: toggle parent access to a child's AI conversations (journaled server-side). */
export function ParentAiAccessToggle({ studentId }: { studentId: string }) {
  const { t, tField } = useLmsT();
  const [links, setLinks] = useState<any[] | null>(null);
  const [error, setError] = useState('');
  const load = useCallback(() => {
    apiGet(`/api/ai-tutor/parent-access?studentId=${studentId}`).then((r) => setLinks(r.data)).catch((e) => setError(e.message));
  }, [studentId]);
  useEffect(() => { load(); }, [load]);

  const toggle = async (l: any) => {
    try {
      await apiSend('/api/ai-tutor/parent-access', 'PUT', { parentId: l.parentId, studentId, canViewAiChats: !l.canViewAiChats });
      load();
    } catch (e: any) { alert(e.message); }
  };

  return (
    <div className={`${card} p-6`}>
      <h2 className="text-base font-bold text-gray-900 dark:text-white mb-3 flex items-center gap-2"><ShieldCheck className="w-5 h-5" /> {t('aiConvParentAccess')}</h2>
      {error && <p className="text-sm text-red-700 dark:text-red-400">{error}</p>}
      {links === null ? null : links.length === 0 ? <p className="text-xs text-gray-500 dark:text-gray-400">{t('aiConvParentAccessNone')}</p> : (
        <ul className="space-y-2">
          {links.map((l) => (
            <li key={l.id} className="flex items-center justify-between gap-3 text-sm">
              <span className="text-gray-800 dark:text-gray-200">
                {tField(l.parent, 'name')} <span className="text-xs text-gray-500 dark:text-gray-400">{l.parent.email}</span>
                {l.aiChatsAccessAt && <span className="block text-[11px] text-gray-500 dark:text-gray-400">{t('aiConvGranted', { date: fmtDateTime(l.aiChatsAccessAt) })}</span>}
              </span>
              <button
                onClick={() => toggle(l)}
                data-track={l.canViewAiChats ? 'parent-ai-access-revoke' : 'parent-ai-access-grant'}
                className={`relative w-11 h-6 rounded-full transition-colors ${l.canViewAiChats ? 'bg-primary-600' : 'bg-gray-300 dark:bg-gray-700'}`}
                aria-label={t('aiConvParentAccess')}
                aria-pressed={l.canViewAiChats}
              >
                <span className={`absolute top-0.5 w-5 h-5 rounded-full bg-white transition-all ${l.canViewAiChats ? 'left-[22px]' : 'left-0.5'}`} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

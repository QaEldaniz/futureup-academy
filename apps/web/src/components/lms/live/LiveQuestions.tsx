'use client';

import { useEffect, useMemo, useState } from 'react';
import { MessageCircleQuestion, Check, Send, Bookmark, Trash2 } from 'lucide-react';
import { liveFetch, fmtDuration, type Recording } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import type { LiveOn } from './StudentLiveTools';

export interface LiveQuestion {
  id: string; sessionId: string; slide: number; text: string; answer: string | null; answeredAt: string | null;
  createdAt: string; mine: boolean; studentName?: string;
}

/** Student: ask a question about the slide on screen; see own questions and the teacher's answers. */
export function StudentQuestions({ sessionId, page, snapshot, on }: { sessionId: string; page: number; snapshot: any; on: LiveOn }) {
  const { t } = useLmsT();
  const [list, setList] = useState<LiveQuestion[]>(snapshot?.questions || []);
  const [text, setText] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => { setList(snapshot?.questions || []); }, [snapshot]);
  useEffect(() => on((ev, data) => {
    if (ev === 'question_answered') setList((l) => l.map((q) => (q.id === data.id ? { ...q, answer: data.answer, answeredAt: data.answeredAt } : q)));
  }), [on]);
  const send = async () => {
    if (!text.trim()) return;
    setBusy(true);
    const r = await liveFetch<LiveQuestion>(`/sessions/${sessionId}/questions`, { method: 'POST', body: JSON.stringify({ text, slide: page }) });
    setBusy(false);
    if (r.ok && r.data) { setList((l) => [...l, r.data!]); setText(''); }
  };
  return (
    <div className="space-y-2" data-testid="student-questions">
      <div className="flex gap-2">
        <input value={text} onChange={(e) => setText(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') send(); }}
          placeholder={t('liveAskPlaceholder', { n: page })} maxLength={1000} data-testid="question-input"
          className="flex-1 min-w-0 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
        <button onClick={send} disabled={busy || !text.trim()} aria-label={t('liveAsk')} data-testid="question-send"
          className="px-3 py-2 rounded-lg bg-primary-500 text-white disabled:opacity-50"><Send className="w-4 h-4" /></button>
      </div>
      {list.map((q) => (
        <div key={q.id} className="text-xs rounded-lg bg-gray-50 dark:bg-gray-800/60 px-3 py-2" data-testid="my-question">
          <span className="font-mono text-gray-500 dark:text-gray-400 mr-1">{t('liveSlide')} {q.slide}</span> {q.text}
          {q.answeredAt && <p className="mt-1 text-green-700 dark:text-green-400" data-testid="my-question-answered">✓ {q.answer || t('liveQuestionAnswered')}</p>}
        </div>
      ))}
    </div>
  );
}

/** Teacher: queue of questions (unanswered first), go to the slide, mark answered with an optional short answer. */
export function TeacherQuestions({ snapshot, on, go }: { snapshot: any; on: LiveOn; go: (slide: number) => void }) {
  const { t } = useLmsT();
  const [list, setList] = useState<LiveQuestion[]>(snapshot?.questions || []);
  const [drafts, setDrafts] = useState<Record<string, string>>({});
  useEffect(() => { setList(snapshot?.questions || []); }, [snapshot]);
  useEffect(() => on((ev, data) => {
    if (ev === 'question') setList((l) => (l.some((q) => q.id === data.id) ? l : [...l, data]));
    if (ev === 'question_answered' && data.studentName !== undefined) setList((l) => l.map((q) => (q.id === data.id ? data : q)));
  }), [on]);
  const answer = async (q: LiveQuestion) => {
    const r = await liveFetch<LiveQuestion>(`/questions/${q.id}/answer`, { method: 'POST', body: JSON.stringify({ answer: drafts[q.id] || '' }) });
    if (r.ok && r.data) setList((l) => l.map((x) => (x.id === q.id ? r.data! : x)));
  };
  const sorted = [...list].sort((a, b) => Number(!!a.answeredAt) - Number(!!b.answeredAt) || a.createdAt.localeCompare(b.createdAt));
  const open = list.filter((q) => !q.answeredAt).length;
  return (
    <div className="space-y-2" data-testid="teacher-questions">
      <div className="flex items-center gap-2">
        <MessageCircleQuestion className="w-4 h-4 text-primary-500 dark:text-primary-300" />
        <span className="text-sm font-semibold text-gray-900 dark:text-white">{t('liveQuestions')}</span>
        {open > 0 && <span className="px-2 py-0.5 rounded-full bg-red-600 text-white text-xs" data-testid="questions-open">{open}</span>}
      </div>
      {sorted.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{t('liveNoQuestions')}</p>}
      <div className="space-y-2 max-h-96 overflow-y-auto">
        {sorted.map((q) => (
          <div key={q.id} className={`rounded-lg border p-2 text-sm ${q.answeredAt ? 'border-gray-100 dark:border-gray-800 opacity-60' : 'border-primary-200 dark:border-primary-900/50'}`} data-testid="question-item">
            <div className="flex items-center gap-2 text-xs text-gray-500 dark:text-gray-400">
              <button onClick={() => go(q.slide)} className="px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 font-mono">{t('liveSlide')} {q.slide}</button>
              <span className="truncate">{q.studentName}</span>
            </div>
            <p className="mt-1 text-gray-900 dark:text-white">{q.text}</p>
            {q.answeredAt ? (
              <p className="mt-1 text-xs text-green-600">✓ {q.answer || t('liveQuestionAnswered')}</p>
            ) : (
              <div className="mt-1.5 flex gap-1.5">
                <input value={drafts[q.id] || ''} onChange={(e) => setDrafts({ ...drafts, [q.id]: e.target.value })}
                  placeholder={t('liveAnswerOptional')} className="flex-1 min-w-0 px-2 py-1 rounded-md border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs" />
                <button onClick={() => answer(q)} data-testid="question-mark-answered"
                  className="inline-flex items-center gap-1 px-2 py-1 rounded-md bg-green-700 text-white text-xs"><Check className="w-3.5 h-3.5" /> {t('liveMarkAnswered')}</button>
              </div>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

/** Under a recording: the session's questions (seek to where the slide was discussed) + personal bookmarks. */
export function RecordingQuestionsAndBookmarks({ rec, seek, currentMs }: { rec: Recording; seek: (ms: number) => void; currentMs: number }) {
  const { t } = useLmsT();
  const [questions, setQuestions] = useState<LiveQuestion[]>([]);
  const [marks, setMarks] = useState<Array<{ id: string; t: number; note: string | null }>>([]);
  const [note, setNote] = useState('');
  useEffect(() => {
    liveFetch<LiveQuestion[]>(`/recordings/${rec.id}/questions`).then((r) => setQuestions(r.data || []));
    liveFetch<any[]>(`/recordings/${rec.id}/bookmarks`).then((r) => setMarks(r.data || []));
  }, [rec.id]);
  const firstAt = useMemo(() => {
    const m = new Map<number, number>();
    for (const e of [...(rec.slideTimeline || [])].sort((a, b) => a.t - b.t)) if (!m.has(e.slide)) m.set(e.slide, e.t);
    return m;
  }, [rec.slideTimeline]);
  const add = async () => {
    const r = await liveFetch<any>(`/recordings/${rec.id}/bookmarks`, { method: 'POST', body: JSON.stringify({ t: currentMs, note }) });
    if (r.ok && r.data) { setMarks((m) => [...m, r.data].sort((a, b) => a.t - b.t)); setNote(''); }
  };
  const del = async (id: string) => {
    const r = await liveFetch(`/bookmarks/${id}`, { method: 'DELETE' });
    if (r.ok) setMarks((m) => m.filter((x) => x.id !== id));
  };
  return (
    <div className="grid gap-3 md:grid-cols-2">
      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-2" data-testid="recording-questions">
        <p className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5"><MessageCircleQuestion className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveQuestions')}</p>
        {questions.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{t('liveNoQuestions')}</p>}
        {questions.map((q) => (
          <div key={q.id} className="text-sm">
            <button onClick={() => firstAt.has(q.slide) && seek(firstAt.get(q.slide)!)} className="mr-1 px-1.5 py-0.5 rounded bg-gray-100 dark:bg-gray-800 text-xs font-mono">
              {t('liveSlide')} {q.slide}{firstAt.has(q.slide) ? ` · ${fmtDuration(firstAt.get(q.slide)! / 1000)}` : ''}
            </button>
            <span className="text-gray-800 dark:text-gray-100">{q.text}</span>
            {q.studentName && <span className="text-xs text-gray-500 dark:text-gray-400"> — {q.studentName}</span>}
            {q.answeredAt && <p className="text-xs text-green-700 dark:text-green-400 mt-0.5">✓ {q.answer || t('liveQuestionAnswered')}</p>}
          </div>
        ))}
      </div>
      <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-2" data-testid="recording-bookmarks">
        <p className="text-sm font-semibold text-gray-900 dark:text-white flex items-center gap-1.5"><Bookmark className="w-4 h-4 text-primary-500 dark:text-primary-300" /> {t('liveBookmarks')}</p>
        <div className="flex gap-1.5">
          <input value={note} onChange={(e) => setNote(e.target.value)} placeholder={t('liveBookmarkNote')} maxLength={300}
            className="flex-1 min-w-0 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-xs" data-testid="bookmark-note" />
          <button onClick={add} className="shrink-0 px-2.5 py-1.5 rounded-lg bg-primary-500 text-white text-xs font-semibold" data-testid="bookmark-add">
            + {fmtDuration(currentMs / 1000)}
          </button>
        </div>
        {marks.map((m) => (
          <div key={m.id} className="flex items-center gap-2 text-sm" data-testid="bookmark-item">
            <button onClick={() => seek(m.t)} className="px-1.5 py-0.5 rounded bg-primary-50 dark:bg-primary-500/10 text-primary-700 dark:text-primary-300 text-xs font-mono">{fmtDuration(m.t / 1000)}</button>
            <span className="flex-1 min-w-0 truncate text-gray-700 dark:text-gray-200">{m.note}</span>
            <button onClick={() => del(m.id)} aria-label={t('delete')} className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-500"><Trash2 className="w-3.5 h-3.5" /></button>
          </div>
        ))}
      </div>
    </div>
  );
}

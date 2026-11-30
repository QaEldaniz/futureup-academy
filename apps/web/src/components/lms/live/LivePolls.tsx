'use client';

import { useEffect, useState } from 'react';
import { BarChart3, Plus, X, CheckCircle2, XCircle, Send } from 'lucide-react';
import { liveFetch } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import type { LiveOn } from './StudentLiveTools';

export interface Poll {
  id: string; question: string; options: Array<{ id: string; text: string }>; multiple: boolean;
  status: 'OPEN' | 'CLOSED'; hasCorrect: boolean; correct?: string[] | null; slide?: number | null;
}
export interface PollResults { pollId: string; counts: Record<string, number>; total: number; correctCount: number }

export function PollBars({ poll, results, correct }: { poll: Poll; results: PollResults | null; correct?: string[] | null }) {
  const total = results?.total || 0;
  return (
    <div className="space-y-1.5" data-testid="poll-bars">
      {poll.options.map((o) => {
        const n = results?.counts[o.id] || 0;
        const pct = total ? Math.round((n / total) * 100) : 0;
        const isCorrect = correct?.includes(o.id);
        return (
          <div key={o.id} className="text-sm">
            <div className="flex justify-between gap-2">
              <span className={`truncate ${isCorrect ? 'font-semibold text-green-600 dark:text-green-400' : 'text-gray-700 dark:text-gray-200'}`}>
                {isCorrect && '✓ '}{o.text}
              </span>
              <span className="shrink-0 text-xs text-gray-500 dark:text-gray-400">{n} · {pct}%</span>
            </div>
            <div className="h-2 rounded-full bg-gray-100 dark:bg-gray-800 overflow-hidden">
              <div className={`h-full ${isCorrect ? 'bg-green-500' : 'bg-primary-500'}`} style={{ width: `${pct}%` }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}

/** Teacher: launch a quick question, watch live results, close it (reveals the correct answer). */
export function TeacherPoll({ sessionId, slide, snapshot, on }: { sessionId: string; slide: number; snapshot: any; on: LiveOn }) {
  const { t } = useLmsT();
  const [poll, setPoll] = useState<Poll | null>(snapshot?.poll || null);
  const [results, setResults] = useState<PollResults | null>(snapshot?.pollResults || null);
  const [form, setForm] = useState(false);
  const [question, setQuestion] = useState('');
  const [options, setOptions] = useState<string[]>(['', '']);
  const [multiple, setMultiple] = useState(false);
  const [correct, setCorrect] = useState<number[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [connected, setConnected] = useState<number | null>(snapshot?.presence?.count ?? null);

  useEffect(() => {
    setPoll(snapshot?.poll || null);
    setResults(snapshot?.pollResults || null);
    if (snapshot?.presence) setConnected(snapshot.presence.count);
  }, [snapshot]);
  useEffect(() => on((ev, data) => {
    if (ev === 'poll_results' && data.pollId === poll?.id) setResults(data);
    if (ev === 'presence') setConnected(data.count);
  }), [on, poll?.id]);

  const launch = async () => {
    setError(null);
    const r = await liveFetch(`/sessions/${sessionId}/polls`, {
      method: 'POST',
      body: JSON.stringify({ question, options: options.filter((o) => o.trim()), multiple, correct, slide }),
    });
    if (!r.ok) { setError(r.body?.message || `HTTP ${r.status}`); return; }
    setPoll(r.data);
    setResults({ pollId: r.data.id, counts: {}, total: 0, correctCount: 0 });
    setForm(false);
    setQuestion(''); setOptions(['', '']); setCorrect([]); setMultiple(false);
  };
  const close = async () => {
    if (!poll) return;
    const r = await liveFetch(`/polls/${poll.id}/close`, { method: 'POST', body: '{}' });
    if (r.ok) { setPoll({ ...r.data }); setResults(r.data.results); }
  };

  return (
    <div className="space-y-3" data-testid="teacher-poll">
      <div className="flex items-center gap-2">
        <BarChart3 className="w-4 h-4 text-primary-500 dark:text-primary-300" />
        <span className="text-sm font-semibold text-gray-900 dark:text-white">{t('livePoll')}</span>
        {!form && (
          <button onClick={() => setForm(true)} data-testid="poll-new"
            className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg bg-primary-500 text-white text-xs font-semibold">
            <Plus className="w-3.5 h-3.5" /> {t('livePollNew')}
          </button>
        )}
      </div>
      {form && (
        <div className="space-y-2 rounded-xl border border-gray-200 dark:border-gray-700 p-3">
          <input value={question} onChange={(e) => setQuestion(e.target.value)} placeholder={t('livePollQuestion')} data-testid="poll-question"
            className="w-full px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
          {options.map((o, i) => (
            <div key={i} className="flex items-center gap-2">
              <input type={multiple ? 'checkbox' : 'radio'} name="poll-correct" checked={correct.includes(i)} title={t('livePollCorrect')}
                onChange={(e) => setCorrect(multiple ? (e.target.checked ? [...correct, i] : correct.filter((c) => c !== i)) : (e.target.checked ? [i] : []))}
                data-testid="poll-correct" />
              <input value={o} onChange={(e) => setOptions(options.map((x, j) => (j === i ? e.target.value : x)))}
                placeholder={`${t('livePollOption')} ${i + 1}`} data-testid="poll-option"
                className="flex-1 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 text-sm" />
              {options.length > 2 && (
                <button onClick={() => { setOptions(options.filter((_, j) => j !== i)); setCorrect(correct.filter((c) => c !== i).map((c) => (c > i ? c - 1 : c))); }}
                  className="p-1 text-gray-500 dark:text-gray-400 hover:text-red-600 dark:hover:text-red-500"><X className="w-4 h-4" /></button>
              )}
            </div>
          ))}
          <div className="flex flex-wrap items-center gap-3 text-xs">
            {options.length < 10 && <button onClick={() => setOptions([...options, ''])} className="text-primary-600 dark:text-primary-300" data-testid="poll-add-option">+ {t('livePollOption')}</button>}
            <label className="inline-flex items-center gap-1"><input type="checkbox" checked={multiple} onChange={(e) => { setMultiple(e.target.checked); setCorrect([]); }} /> {t('livePollMultiple')}</label>
            <span className="text-gray-500 dark:text-gray-400">{t('livePollCorrectHint')}</span>
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <div className="flex gap-2">
            <button onClick={launch} data-testid="poll-launch" className="inline-flex items-center gap-1 px-3 py-1.5 rounded-lg bg-primary-500 text-white text-xs font-semibold">
              <Send className="w-3.5 h-3.5" /> {t('livePollLaunch')}
            </button>
            <button onClick={() => setForm(false)} className="px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs">{t('cancel')}</button>
          </div>
        </div>
      )}
      {poll && (
        <div className="rounded-xl border border-gray-200 dark:border-gray-700 p-3 space-y-2">
          <p className="text-sm font-medium text-gray-900 dark:text-white">{poll.question}</p>
          <PollBars poll={poll} results={results} correct={poll.status === 'CLOSED' || poll.correct ? poll.correct : null} />
          <div className="flex items-center justify-between text-xs text-gray-500 dark:text-gray-400">
            <span data-testid="poll-total">{t('livePollAnswered', { n: results?.total || 0, of: connected ?? '—' })}</span>
            {poll.status === 'OPEN'
              ? <button onClick={close} data-testid="poll-close" className="px-2.5 py-1 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 font-semibold">{t('livePollClose')}</button>
              : <span>{t('livePollClosed')}</span>}
          </div>
        </div>
      )}
    </div>
  );
}

/** Student: answer the open poll; after closing see the results and whether the answer was right. */
export function StudentPoll({ snapshot, on }: { snapshot: any; on: LiveOn }) {
  const { t } = useLmsT();
  const [poll, setPoll] = useState<Poll | null>(snapshot?.poll || null);
  const [mine, setMine] = useState<string[] | null>(snapshot?.myPollAnswer?.optionIds || null);
  const [pick, setPick] = useState<string[]>([]);
  const [closed, setClosed] = useState<{ correct: string[] | null; results: PollResults } | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => { setPoll(snapshot?.poll || null); setMine(snapshot?.myPollAnswer?.optionIds || null); }, [snapshot]);
  useEffect(() => on((ev, data) => {
    if (ev === 'poll') { setPoll(data); setMine(null); setPick([]); setClosed(null); setError(null); }
    if (ev === 'poll_closed') { setPoll((p) => (p && p.id === data.id ? { ...p, status: 'CLOSED' } : p)); setClosed({ correct: data.correct, results: data.results }); }
  }), [on]);

  if (!poll) return null;
  const submit = async () => {
    setError(null);
    const r = await liveFetch(`/polls/${poll.id}/answer`, { method: 'POST', body: JSON.stringify({ optionIds: pick }) });
    if (r.ok) setMine(pick);
    else setError(r.body?.message || `HTTP ${r.status}`);
  };
  const right = closed?.correct?.length && mine ? closed.correct.length === mine.length && mine.every((m) => closed.correct!.includes(m)) : null;

  return (
    <div className="rounded-xl border-2 border-primary-200 dark:border-primary-900/50 p-3 space-y-2" data-testid="student-poll">
      <p className="text-xs font-semibold text-primary-600 dark:text-primary-300 uppercase tracking-wide">{t('livePoll')}</p>
      <p className="text-sm font-medium text-gray-900 dark:text-white">{poll.question}</p>
      {closed ? (
        <>
          <PollBars poll={poll} results={closed.results} correct={closed.correct} />
          {right !== null && (
            <p className={`inline-flex items-center gap-1 text-sm font-semibold ${right ? 'text-green-600' : 'text-red-600'}`} data-testid="poll-verdict">
              {right ? <CheckCircle2 className="w-4 h-4" /> : <XCircle className="w-4 h-4" />} {right ? t('livePollRight') : t('livePollWrong')}
            </p>
          )}
        </>
      ) : mine ? (
        <p className="text-sm text-green-600" data-testid="poll-answered">{t('livePollThanks')}</p>
      ) : (
        <>
          <div className="space-y-1.5">
            {poll.options.map((o) => (
              <label key={o.id} className={`flex items-center gap-2 px-3 py-2 rounded-lg border text-sm cursor-pointer ${pick.includes(o.id) ? 'border-primary-500 bg-primary-50 dark:bg-primary-500/10' : 'border-gray-200 dark:border-gray-700'}`}>
                <input type={poll.multiple ? 'checkbox' : 'radio'} name={`poll-${poll.id}`} checked={pick.includes(o.id)} data-testid="poll-pick"
                  onChange={(e) => setPick(poll.multiple ? (e.target.checked ? [...pick, o.id] : pick.filter((p) => p !== o.id)) : [o.id])} />
                {o.text}
              </label>
            ))}
          </div>
          {error && <p className="text-xs text-red-600">{error}</p>}
          <button onClick={submit} disabled={!pick.length} data-testid="poll-submit"
            className="w-full py-2 rounded-lg bg-primary-500 text-white text-sm font-semibold disabled:opacity-50">{t('livePollSend')}</button>
        </>
      )}
    </div>
  );
}

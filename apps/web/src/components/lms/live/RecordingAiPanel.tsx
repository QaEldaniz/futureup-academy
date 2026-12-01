'use client';

import { useEffect, useMemo, useState } from 'react';
import { Sparkles, Loader2, RefreshCw, Search, AlertTriangle } from 'lucide-react';
import { liveFetch, fmtDuration, type Recording } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

interface Segment { start: number; end: number; text: string; slide: number }

/** AI conspect (clickable timecodes) + searchable transcript under a recording. */
export default function RecordingAiPanel({ rec, staff, canEdit, seek, currentMs, onChanged }: {
  rec: Recording; staff?: boolean; canEdit?: boolean; seek: (ms: number) => void; currentMs: number; onChanged?: () => void;
}) {
  const { t } = useLmsT();
  const [tab, setTab] = useState<'summary' | 'transcript'>('summary');
  const [segments, setSegments] = useState<Segment[] | null>(null);
  const [q, setQ] = useState('');
  const [busy, setBusy] = useState(false);
  const [status, setStatus] = useState(rec.aiStatus);
  const [summary, setSummary] = useState(rec.summary);
  const [aiError, setAiError] = useState(rec.aiError);

  // Poll while a job runs
  useEffect(() => {
    if (status !== 'TRANSCRIBING' && status !== 'SUMMARIZING') return;
    const id = setInterval(async () => {
      const r = await liveFetch<Recording>(`/recordings/${rec.id}`);
      if (r.ok && r.data) {
        setStatus(r.data.aiStatus);
        setSummary(r.data.summary);
        setAiError(r.data.aiError);
        if (r.data.aiStatus === 'READY') onChanged?.();
      }
    }, 4000);
    return () => clearInterval(id);
  }, [status, rec.id, onChanged]);

  useEffect(() => {
    if (tab !== 'transcript' || segments) return;
    liveFetch<{ segments: Segment[] } | null>(`/recordings/${rec.id}/transcript`).then((r) => setSegments(r.data?.segments || []));
  }, [tab, segments, rec.id]);

  const regenerate = async (force: boolean) => {
    setBusy(true);
    const r = await liveFetch(`/recordings/${rec.id}/ai`, { method: 'POST', body: JSON.stringify({ force }) });
    setBusy(false);
    if (r.ok) { setStatus('TRANSCRIBING'); setAiError(null); setSegments(null); }
    else setAiError(r.body?.message || `HTTP ${r.status}`);
  };

  const [quizStatus, setQuizStatus] = useState(rec.catchUpQuizStatus);
  const makeQuiz = async () => {
    const r = await liveFetch(`/recordings/${rec.id}/quiz`, { method: 'POST', body: '{}' });
    if (r.ok) setQuizStatus(r.data?.status || 'GENERATING');
  };
  useEffect(() => {
    if (quizStatus !== 'GENERATING') return;
    const id = setInterval(async () => {
      const r = await liveFetch<Recording>(`/recordings/${rec.id}`);
      if (r.ok && r.data && r.data.catchUpQuizStatus !== 'GENERATING') setQuizStatus(r.data.catchUpQuizStatus);
    }, 4000);
    return () => clearInterval(id);
  }, [quizStatus, rec.id]);

  const filtered = useMemo(() => {
    if (!segments) return [];
    const needle = q.trim().toLowerCase();
    return needle ? segments.filter((s) => s.text.toLowerCase().includes(needle)) : segments;
  }, [segments, q]);

  const running = status === 'TRANSCRIBING' || status === 'SUMMARIZING';
  const nowSec = currentMs / 1000;

  if (!status && !staff) return null;

  return (
    <div className="rounded-xl border border-gray-200 dark:border-gray-800 p-3 space-y-3" data-testid="recording-ai">
      <div className="flex flex-wrap items-center gap-2">
        <Sparkles className="w-4 h-4 text-violet-600 dark:text-violet-500" />
        <span className="text-sm font-semibold text-gray-900 dark:text-white">{t('liveAiConspect')}</span>
        {running && <span className="inline-flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400"><Loader2 className="w-3 h-3 animate-spin" /> {t(status === 'TRANSCRIBING' ? 'liveAiTranscribing' : 'liveAiSummarizing')}</span>}
        {status === 'AWAITING_LOCAL' && <span className="text-xs text-amber-600">{t('liveAiAwaitingLocal')}</span>}
        {status === 'FAILED' && <span className="inline-flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="w-3 h-3" /> {t('liveAiFailed')}</span>}
        {staff && canEdit && !running && (
          <button onClick={() => regenerate(status === 'FAILED' || !status)} disabled={busy} data-testid="ai-regenerate"
            className="ml-auto inline-flex items-center gap-1 px-2.5 py-1 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-300">
            <RefreshCw className="w-3.5 h-3.5" /> {status ? t('liveAiRegenerate') : t('liveAiGenerate')}
          </button>
        )}
      </div>
      {staff && aiError && <p className="text-[11px] text-red-700 dark:text-red-400 break-words">{aiError}</p>}
      {staff && status === 'READY' && (
        <div className="flex flex-wrap items-center gap-2 text-xs rounded-lg bg-gray-50 dark:bg-gray-800/60 px-3 py-2" data-testid="catchup-quiz-staff">
          <span className="font-medium text-gray-700 dark:text-gray-200">{t('liveCatchUpQuiz')}:</span>
          {quizStatus === 'READY' ? (
            <>
              <span className={rec.catchUpQuizPublished ? 'text-green-600' : 'text-amber-600'}>{rec.catchUpQuizPublished ? t('liveQuizPublished') : t('liveQuizDraft')}</span>
              <a href={`/lms/teacher/courses/${rec.courseId}/quizzes`} className="text-primary-600 dark:text-primary-300 hover:underline">{t('liveQuizReview')}</a>
            </>
          ) : quizStatus === 'GENERATING' ? <span className="text-gray-500 dark:text-gray-400">{t('liveAiSummarizing')}</span>
            : quizStatus === 'AWAITING_LOCAL' ? <span className="text-amber-600">{t('liveAiAwaitingLocal')}</span>
            : quizStatus === 'FAILED' ? <span className="text-red-600">{t('liveAiFailed')}</span> : null}
          {canEdit && quizStatus !== 'GENERATING' && !rec.catchUpQuizPublished && (
            <button onClick={makeQuiz} data-testid="catchup-quiz-generate" className="ml-auto px-2 py-0.5 rounded border border-gray-200 dark:border-gray-700">
              {quizStatus ? t('liveAiRegenerate') : t('liveAiGenerate')}
            </button>
          )}
        </div>
      )}

      {(summary || rec.hasTranscript || status === 'READY' || status === 'AWAITING_LOCAL') && (
        <div className="flex gap-1 text-xs">
          {(['summary', 'transcript'] as const).map((k) => (
            <button key={k} onClick={() => setTab(k)} data-testid={`ai-tab-${k}`}
              className={`px-3 py-1 rounded-lg ${tab === k ? 'bg-violet-500 text-white' : 'bg-gray-100 dark:bg-gray-800 text-gray-600 dark:text-gray-300'}`}>
              {k === 'summary' ? t('liveAiSummaryTab') : t('liveAiTranscriptTab')}
            </button>
          ))}
        </div>
      )}

      {tab === 'summary' && summary && (
        <div className="space-y-3 text-sm text-gray-700 dark:text-gray-200" data-testid="ai-summary">
          {summary.overview && <p>{summary.overview}</p>}
          {summary.keyPoints?.length > 0 && (
            <ul className="list-disc pl-5 space-y-0.5">{summary.keyPoints.map((k, i) => <li key={i}>{k}</li>)}</ul>
          )}
          <div className="space-y-2">
            {summary.slides?.map((s, i) => (
              <div key={i} className="flex flex-col sm:flex-row gap-1 sm:gap-2">
                <button onClick={() => seek(s.start * 1000)} data-testid="ai-timecode"
                  className="self-start shrink-0 h-fit px-2 py-0.5 rounded-md bg-violet-50 dark:bg-violet-500/10 text-violet-700 dark:text-violet-300 text-xs font-mono hover:bg-violet-100">
                  {fmtDuration(s.start)} · {t('liveSlide')} {s.slide}
                </button>
                <div className="min-w-0">
                  <p className="font-medium text-gray-900 dark:text-white">{s.title}</p>
                  {s.points.length > 0 && <ul className="list-disc pl-5 text-gray-600 dark:text-gray-300">{s.points.map((p, j) => <li key={j}>{p}</li>)}</ul>}
                </div>
              </div>
            ))}
          </div>
        </div>
      )}

      {tab === 'transcript' && (
        <div className="space-y-2" data-testid="ai-transcript">
          <label className="flex items-center gap-2 px-3 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700">
            <Search className="w-4 h-4 text-gray-500 dark:text-gray-400" />
            <input value={q} onChange={(e) => setQ(e.target.value)} placeholder={t('liveAiSearch')} data-testid="ai-search"
              className="flex-1 bg-transparent text-sm outline-none text-gray-900 dark:text-white" />
          </label>
          {segments === null ? <Loader2 className="w-4 h-4 animate-spin text-gray-500 dark:text-gray-400" /> : (
            <div className="max-h-80 overflow-y-auto space-y-1 text-sm">
              {filtered.length === 0 && <p className="text-xs text-gray-500 dark:text-gray-400">{t('liveAiNothingFound')}</p>}
              {filtered.map((s, i) => {
                const active = nowSec >= s.start && nowSec < s.end;
                return (
                  <button key={i} onClick={() => seek(s.start * 1000)} data-testid="ai-segment"
                    className={`w-full text-left flex gap-2 px-2 py-1 rounded-lg ${active ? 'bg-violet-50 dark:bg-violet-500/10' : 'hover:bg-gray-50 dark:hover:bg-gray-800'}`}>
                    <span className="shrink-0 text-[11px] font-mono text-gray-500 dark:text-gray-400 pt-0.5">{fmtDuration(s.start)} · {s.slide}</span>
                    <span className="text-gray-700 dark:text-gray-200">{s.text}</span>
                  </button>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

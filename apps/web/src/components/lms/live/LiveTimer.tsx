'use client';

import { useEffect, useState } from 'react';
import { Timer, Coffee, X } from 'lucide-react';
import { liveFetch, fmtDuration } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import type { LiveOn } from './StudentLiveTools';

export interface SharedTimer { kind: 'break' | 'exercise'; minutes: number; startedAt: string; endsAt: string; serverNow: string }

/** Countdown shown to everyone in the session; the server's clock is used (offset from serverNow). */
export function useSharedTimer(snapshot: any, on: LiveOn) {
  const [timer, setTimer] = useState<SharedTimer | null>(snapshot?.timer || null);
  const [offset, setOffset] = useState(0);
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    setTimer(snapshot?.timer || null);
    if (snapshot?.timer?.serverNow) setOffset(new Date(snapshot.timer.serverNow).getTime() - Date.now());
  }, [snapshot]);
  useEffect(() => on((ev, data) => {
    if (ev !== 'timer') return;
    setTimer(data.timer);
    if (data.timer?.serverNow) setOffset(new Date(data.timer.serverNow).getTime() - Date.now());
  }), [on]);
  useEffect(() => {
    if (!timer) return;
    const id = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(id);
  }, [timer]);
  const left = timer ? Math.max(0, new Date(timer.endsAt).getTime() - (now + offset)) : 0;
  return { timer, left, setTimer };
}

export function TimerBadge({ timer, left }: { timer: SharedTimer | null; left: number }) {
  const { t } = useLmsT();
  if (!timer) return null;
  const done = left <= 0;
  return (
    <div className={`flex items-center justify-center gap-2 rounded-xl px-4 py-2 text-white ${done ? 'bg-green-600' : timer.kind === 'break' ? 'bg-sky-600' : 'bg-violet-600'}`} data-testid="live-timer">
      {timer.kind === 'break' ? <Coffee className="w-5 h-5" /> : <Timer className="w-5 h-5" />}
      <span className="text-sm font-semibold">{timer.kind === 'break' ? t('liveTimerBreak') : t('liveTimerExercise')}</span>
      <span className="font-mono text-xl tabular-nums" data-testid="live-timer-left">{done ? t('liveTimerDone') : fmtDuration(left / 1000)}</span>
    </div>
  );
}

/** Teacher controls: start a break / exercise countdown, cancel. */
export function TeacherTimer({ sessionId, snapshot, on }: { sessionId: string; snapshot: any; on: LiveOn }) {
  const { t } = useLmsT();
  const { timer, left, setTimer } = useSharedTimer(snapshot, on);
  const [minutes, setMinutes] = useState(10);
  const [kind, setKind] = useState<'break' | 'exercise'>('break');
  const start = async (cancel = false) => {
    const r = await liveFetch(`/sessions/${sessionId}/timer`, { method: 'POST', body: JSON.stringify(cancel ? { cancel: true } : { minutes, kind }) });
    if (r.ok) setTimer(r.data);
  };
  return (
    <div className="space-y-2" data-testid="teacher-timer">
      <div className="flex items-center gap-2"><Timer className="w-4 h-4 text-primary-500 dark:text-primary-300" /><span className="text-sm font-semibold text-gray-900 dark:text-white">{t('liveTimer')}</span></div>
      <TimerBadge timer={timer} left={left} />
      <div className="flex flex-wrap items-center gap-2 text-sm">
        <select value={kind} onChange={(e) => setKind(e.target.value as any)} className="px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800" data-testid="timer-kind">
          <option value="break">{t('liveTimerBreak')}</option>
          <option value="exercise">{t('liveTimerExercise')}</option>
        </select>
        <input type="number" min={1} max={180} value={minutes} onChange={(e) => setMinutes(Number(e.target.value))} data-testid="timer-minutes"
          className="w-20 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800" />
        <span className="text-gray-500 dark:text-gray-400">{t('liveTimerMin')}</span>
        <button onClick={() => start()} data-testid="timer-start" className="px-3 py-1.5 rounded-lg bg-primary-500 text-white text-xs font-semibold">{t('liveTimerStart')}</button>
        {timer && <button onClick={() => start(true)} data-testid="timer-cancel" className="inline-flex items-center gap-1 px-2 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs"><X className="w-3.5 h-3.5" /> {t('cancel')}</button>}
      </div>
    </div>
  );
}

/** Student: the countdown above the deck. */
export function StudentTimer({ snapshot, on }: { snapshot: any; on: LiveOn }) {
  const { timer, left } = useSharedTimer(snapshot, on);
  return <TimerBadge timer={timer} left={left} />;
}

'use client';

import { Suspense, useCallback, useEffect, useRef, useState } from 'react';
import { useParams, useRouter, useSearchParams } from 'next/navigation';
import Link from 'next/link';
import { ArrowLeft, ChevronLeft, ChevronRight, Maximize2, Minimize2, Users, Square, RefreshCw, AlertTriangle, Radio, Loader2, HelpCircle, Crosshair } from 'lucide-react';
import { useLmsT } from '@/hooks/useLmsT';
import { useAuthStore } from '@/stores/auth';
import { liveFetch, subscribeLive, type LiveSession } from '@/lib/live';
import PdfDeck, { loadDeck } from '@/components/lms/live/PdfDeck';
import LessonRecorder from '@/components/lms/live/LessonRecorder';
import RecordingsList from '@/components/lms/live/RecordingsList';
import { TeacherPoll } from '@/components/lms/live/LivePolls';
import { TeacherQuestions } from '@/components/lms/live/LiveQuestions';
import { LaserCapture } from '@/components/lms/live/LaserPointer';
import { TeacherTimer } from '@/components/lms/live/LiveTimer';

/** Teacher's live lesson: own slide controls (synced to the group's students), recording, end. */

const WARN_KEYS: Record<string, string> = {
  LESSON_NOT_PUBLISHED: 'liveWarnNotPublished',
  LESSON_OPENED: 'liveWarnOpened',
  NO_DECK: 'liveWarnNoDeck',
};

function TeacherLive() {
  const params = useParams();
  const search = useSearchParams();
  const router = useRouter();
  const courseId = params.courseId as string;
  const lessonId = params.lessonId as string;
  const groupId = search.get('group') || '';
  const { t } = useLmsT();
  const { user } = useAuthStore();
  const readOnly = user?.type === 'admin' && (user?.role === 'EDITOR' || user?.role === 'CEO');

  const [session, setSession] = useState<LiveSession | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [warnings, setWarnings] = useState<string[]>([]);
  const [slide, setSlide] = useState(1);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [presence, setPresence] = useState<{ count: number; students: Array<{ id: string; name: string }> }>({ count: 0, students: [] });
  const [conn, setConn] = useState('connecting');
  const [full, setFull] = useState(false);
  const [recording, setRecording] = useState(false);
  const [deckKey, setDeckKey] = useState(0);
  const [recKey, setRecKey] = useState(0);
  const [showPresence, setShowPresence] = useState(false);
  const [confused, setConfused] = useState<Record<number, number>>({});
  const [snapshot, setSnapshot] = useState<any>(null);
  const [laser, setLaser] = useState(false);
  const listeners = useRef(new Set<(ev: string, data: any) => void>());
  const on = useCallback((fn: (ev: string, data: any) => void) => { listeners.current.add(fn); return () => { listeners.current.delete(fn); }; }, []);
  const stageRef = useRef<HTMLDivElement>(null);
  const sending = useRef<Promise<unknown> | null>(null);
  const queued = useRef<number | null>(null);

  // Start (or resume) the session for the group
  useEffect(() => {
    if (!groupId || readOnly) return;
    let alive = true;
    liveFetch(`/lessons/${lessonId}/sessions`, { method: 'POST', body: JSON.stringify({ groupId }) }).then((r) => {
      if (!alive) return;
      if (!r.ok || !r.data) {
        setError(r.body?.message || `HTTP ${r.status}`);
        return;
      }
      setSession(r.data.session);
      setSlide(r.data.session.currentSlide || 1);
      setWarnings(r.data.warnings || []);
    });
    return () => { alive = false; };
  }, [lessonId, groupId, readOnly]);

  // Presence of students (and session end from another tab)
  useEffect(() => {
    if (!groupId || !session) return;
    return subscribeLive(lessonId, groupId, (ev, data) => {
      for (const fn of listeners.current) fn(ev, data);
      if (ev === 'state') {
        setSnapshot(data);
        if (data.presence) setPresence(data.presence);
        if (data.confused) setConfused(data.confused);
      } else if (ev === 'presence') setPresence(data);
      else if (ev === 'confused') setConfused((c) => ({ ...c, [data.slide]: data.count }));
      else if (ev === 'ended' && data.sessionId === session.id) setSession((s) => s && { ...s, endedAt: new Date().toISOString() });
    }, setConn);
  }, [lessonId, groupId, session?.id]); // eslint-disable-line react-hooks/exhaustive-deps

  const pushSlide = useCallback((n: number) => {
    if (!session) return;
    // Coalesce fast clicks: at most one request in flight, the latest slide wins
    queued.current = n;
    if (sending.current) return;
    const run = async () => {
      while (queued.current !== null) {
        const next = queued.current;
        queued.current = null;
        await liveFetch(`/sessions/${session.id}/slide`, { method: 'POST', body: JSON.stringify({ slide: next, slideCount: numPages || undefined }) });
      }
      sending.current = null;
    };
    sending.current = run();
  }, [session, numPages]);

  const go = useCallback((n: number) => {
    const max = numPages || 9999;
    const v = Math.min(Math.max(1, n), max);
    if (v === slide) return;
    setSlide(v);
    pushSlide(v);
  }, [slide, numPages, pushSlide]);

  // Report the page count once known
  useEffect(() => {
    if (session && numPages && session.slideCount !== numPages) pushSlide(slide);
  }, [numPages]); // eslint-disable-line react-hooks/exhaustive-deps

  const toggleFull = useCallback(() => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else stageRef.current?.requestFullscreen?.().catch(() => undefined);
  }, []);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === stageRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  // Keyboard: arrows / PageUp / PageDown / space / Home / End / F
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const el = e.target as HTMLElement;
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return;
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (['ArrowRight', 'ArrowDown', 'PageDown', ' '].includes(e.key)) { e.preventDefault(); go(slide + 1); }
      else if (['ArrowLeft', 'ArrowUp', 'PageUp'].includes(e.key)) { e.preventDefault(); go(slide - 1); }
      else if (e.key === 'Home') { e.preventDefault(); go(1); }
      else if (e.key === 'End' && numPages) { e.preventDefault(); go(numPages); }
      else if (e.key === 'f' || e.key === 'F') { e.preventDefault(); toggleFull(); }
      else if (e.key === 'l' || e.key === 'L') { e.preventDefault(); setLaser((v) => !v); }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, slide, numPages, toggleFull]);

  const end = async () => {
    if (!session) return;
    if (recording) {
      window.alert(t('liveEndWhileRecording'));
      return;
    }
    if (!window.confirm(t('liveEndConfirm'))) return;
    await liveFetch(`/sessions/${session.id}/end`, { method: 'POST', body: '{}' });
    router.push(`/lms/teacher/courses/${courseId}/lessons/${lessonId}/report/${session.id}`);
  };

  const refreshDeck = async () => {
    if (!session?.materialId) return;
    await loadDeck(lessonId, session.materialId, true).catch(() => undefined);
    setDeckKey((k) => k + 1);
  };

  if (readOnly) return <div className="py-20 text-center text-gray-500">{t('readOnlyRole')}</div>;
  if (!groupId) return <div className="py-20 text-center text-gray-500">groupId?</div>;
  if (error) {
    return (
      <div className="py-20 text-center space-y-3">
        <AlertTriangle className="w-8 h-8 mx-auto text-amber-500" />
        <p className="text-gray-600 dark:text-gray-400">{error}</p>
        <Link href={`/lms/teacher/courses/${courseId}/lessons/${lessonId}`} className="text-primary-600 dark:text-primary-300 text-sm hover:underline">{t('liveBackToLesson')}</Link>
      </div>
    );
  }
  if (!session) return <div className="py-20 flex justify-center"><Loader2 className="w-6 h-6 animate-spin text-gray-400" /></div>;
  const ended = !!session.endedAt;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Link href={`/lms/teacher/courses/${courseId}/lessons/${lessonId}?group=${encodeURIComponent(groupId)}`} className="flex items-center gap-2 py-2.5 -my-2.5 text-sm text-gray-500 dark:text-gray-400 hover:text-primary-600 dark:hover:text-primary-300">
          <ArrowLeft className="w-4 h-4" /> {t('liveBackToLesson')}
        </Link>
        <div className="flex items-center gap-3">
          <span className="inline-flex items-center gap-1.5 text-sm font-bold text-red-600 dark:text-red-400" data-testid="live-badge">
            <Radio className="w-4 h-4" /> {ended ? t('liveEnded') : t('liveInProgress')}
          </span>
          <button onClick={() => setShowPresence((v) => !v)} className="inline-flex items-center gap-1.5 text-sm text-gray-600 dark:text-gray-300" data-testid="live-presence">
            <Users className="w-4 h-4" /> {t('liveViewers', { n: presence.count })}
          </button>
          {conn === 'error' && <span className="text-xs text-amber-600">{t('liveReconnecting')}</span>}
        </div>
      </div>
      {showPresence && presence.students.length > 0 && (
        <div className="flex flex-wrap gap-1.5">
          {presence.students.map((s) => <span key={s.id} className="px-2 py-0.5 rounded-full bg-gray-100 dark:bg-gray-800 text-xs">{s.name}</span>)}
        </div>
      )}
      {warnings.length > 0 && (
        <div className="space-y-1">
          {warnings.map((w) => <p key={w} className="text-xs text-amber-700 bg-amber-50 dark:bg-amber-900/20 rounded-lg px-3 py-1.5">{t(WARN_KEYS[w] || w)}</p>)}
        </div>
      )}

      <div ref={stageRef} className={`bg-gray-900 rounded-2xl ${full ? 'flex flex-col h-screen rounded-none p-3' : 'p-2 sm:p-4'}`}>
        {session.materialId ? (
          <PdfDeck key={deckKey} lessonId={lessonId} materialId={session.materialId} page={slide} onLoaded={setNumPages}
            fit={full ? 'contain' : 'width'} className={full ? 'flex-1 min-h-0' : ''}>
            <LaserCapture sessionId={session.id} slide={slide} enabled={laser && !ended} />
          </PdfDeck>
        ) : (
          <p className="p-10 text-center text-gray-300">{t('liveNoDeck')}</p>
        )}
        <div className="flex flex-wrap items-center justify-center gap-2 mt-3 text-white">
          <button onClick={() => go(slide - 1)} disabled={slide <= 1 || ended} aria-label={t('livePrev')} data-testid="live-prev"
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-30"><ChevronLeft className="w-6 h-6" /></button>
          <label className="flex items-center gap-1.5 text-sm">
            {t('liveSlide')}
            <input type="number" min={1} max={numPages || undefined} value={slide} disabled={ended}
              onChange={(e) => { const v = Number(e.target.value); if (Number.isInteger(v) && v > 0) go(v); }}
              className="w-16 px-2 py-1 rounded-lg bg-white/10 text-white text-center" data-testid="live-slide-input" />
            {numPages ? <span className="text-white/60">/ {numPages}</span> : null}
          </label>
          <button onClick={() => go(slide + 1)} disabled={(numPages ? slide >= numPages : false) || ended} aria-label={t('liveNext')} data-testid="live-next"
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20 disabled:opacity-30"><ChevronRight className="w-6 h-6" /></button>
          <button onClick={() => setLaser((v) => !v)} aria-pressed={laser} title={t('liveLaser')} data-testid="laser-toggle"
            className={`p-2.5 rounded-xl ${laser ? 'bg-red-600 text-white' : 'bg-white/10 hover:bg-white/20'}`}><Crosshair className="w-5 h-5" /></button>
          <span className={`inline-flex items-center gap-1 px-2.5 py-1.5 rounded-xl text-sm ${confused[slide] ? 'bg-amber-400 text-gray-900' : 'bg-white/10 text-white/60'}`}
            title={t('liveConfusedCount', { n: confused[slide] || 0 })} data-testid="live-confused-count">
            <HelpCircle className="w-4 h-4" /> {confused[slide] || 0}
          </span>
          <button onClick={toggleFull} aria-label={full ? t('liveExitFullscreen') : t('liveFullscreen')} title={full ? t('liveExitFullscreen') : t('liveFullscreen')}
            className="p-2.5 rounded-xl bg-white/10 hover:bg-white/20">{full ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}</button>
        </div>
        {!full && <p className="mt-2 text-center text-[11px] text-white/50">{t('liveKeyboardHint')}</p>}
        {!full && Object.values(confused).some((n) => n > 0) && (
          <div className="mt-2 flex flex-wrap justify-center gap-1" data-testid="live-confused-heatmap">
            {Object.entries(confused).filter(([, n]) => n > 0).map(([sl, n]) => (
              <button key={sl} onClick={() => go(Number(sl))} className="px-2 py-0.5 rounded-md text-[11px] text-white"
                style={{ background: `rgba(245, 158, 11, ${Math.min(1, 0.25 + n / Math.max(1, presence.count || n))})` }}>
                {t('liveSlide')} {sl}: {n}
              </button>
            ))}
          </div>
        )}
      </div>

      {!ended && (
        <div className="flex flex-wrap items-center justify-between gap-3 bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4">
          <LessonRecorder lessonId={lessonId} groupId={groupId} sessionId={session.id} slide={slide}
            onStateChange={setRecording} onSaved={() => setRecKey((k) => k + 1)} />
          <div className="flex items-center gap-2">
            {session.materialId && (
              <button onClick={refreshDeck} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-600 dark:text-gray-300" title={t('liveRefreshDeck')}>
                <RefreshCw className="w-3.5 h-3.5" /> <span className="hidden sm:inline">{t('liveRefreshDeck')}</span>
              </button>
            )}
            <button onClick={end} className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-sm font-semibold" data-testid="live-end">
              <Square className="w-4 h-4" /> {t('liveEnd')}
            </button>
          </div>
        </div>
      )}

      {!ended && (
        <div className="grid gap-4 md:grid-cols-2">
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4">
            <TeacherPoll sessionId={session.id} slide={slide} snapshot={snapshot} on={on} />
          </div>
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4">
            <TeacherQuestions snapshot={snapshot} on={on} go={go} />
          </div>
          <div className="bg-white dark:bg-gray-900 rounded-2xl border border-gray-200 dark:border-gray-800 p-4">
            <TeacherTimer sessionId={session.id} snapshot={snapshot} on={on} />
          </div>
        </div>
      )}

      <RecordingsList lessonId={lessonId} staff canEdit groupId={groupId} refreshKey={recKey} />
    </div>
  );
}

export default function TeacherLivePage() {
  return (
    <Suspense fallback={null}>
      <TeacherLive />
    </Suspense>
  );
}

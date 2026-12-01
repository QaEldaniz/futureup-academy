'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Radio, ChevronLeft, ChevronRight, Maximize2, Minimize2, Eye } from 'lucide-react';
import { subscribeLive, liveFetch, type LiveSession } from '@/lib/live';
import { isViewAsTab } from '@/lib/view-as';
import { useLmsT } from '@/hooks/useLmsT';
import PdfDeck from './PdfDeck';
import StudentLiveTools from './StudentLiveTools';
import { LaserView } from './LaserPointer';

/**
 * Student side of a live lesson: banner «Урок идёт — следовать за учителем», the deck at the teacher's
 * slide while following, own browsing when not. Renders nothing while no session runs for the group.
 * Interactive tools (StudentLiveTools) and the deck overlay (laser pointer) get the latest snapshot + events.
 */
interface Props {
  lessonId: string;
  onSessionChange?: (s: LiveSession | null) => void;
}

export default function StudentLivePanel({ lessonId, onSessionChange }: Props) {
  const { t, locale } = useLmsT();
  const [session, setSession] = useState<LiveSession | null>(null);
  const [teacherSlide, setTeacherSlide] = useState(1);
  const [following, setFollowing] = useState(true);
  const [mySlide, setMySlide] = useState(1);
  const [numPages, setNumPages] = useState<number | null>(null);
  const [status, setStatus] = useState<string>('connecting');
  const [ended, setEnded] = useState(false);
  const [full, setFull] = useState(false);
  const [snapshot, setSnapshot] = useState<any>(null);
  const boxRef = useRef<HTMLDivElement>(null);
  const listeners = useRef(new Set<(ev: string, data: any) => void>());
  const onSessionChangeRef = useRef(onSessionChange);
  onSessionChangeRef.current = onSessionChange;

  useEffect(() => {
    const stop = subscribeLive(lessonId, null, (ev, data) => {
      if (ev === 'state') {
        const s: LiveSession | null = data.session;
        setSnapshot(data);
        setSession(s);
        if (s) setTeacherSlide(s.currentSlide);
      } else if (ev === 'started') {
        setSession(data.session);
        setSnapshot({ session: data.session });
        setTeacherSlide(data.session.currentSlide);
        setFollowing(true);
        setEnded(false);
      } else if (ev === 'slide') {
        setTeacherSlide(data.slide);
      } else if (ev === 'ended') {
        setSession(null);
        setEnded(true);
      }
      for (const fn of listeners.current) fn(ev, data);
    }, setStatus);
    return stop;
  }, [lessonId]);

  useEffect(() => { onSessionChangeRef.current?.(session); }, [session]);

  // Following time for the teacher's report (the server assumes «following» on connect)
  const prevFollowing = useRef(true);
  useEffect(() => {
    if (!session || isViewAsTab() || prevFollowing.current === following) return;
    prevFollowing.current = following;
    liveFetch(`/sessions/${session.id}/follow`, { method: 'POST', body: JSON.stringify({ following }) }).catch(() => undefined);
  }, [following, session]);
  useEffect(() => { prevFollowing.current = true; }, [session?.id]);

  const on = useCallback((fn: (ev: string, data: any) => void) => {
    listeners.current.add(fn);
    return () => { listeners.current.delete(fn); };
  }, []);

  useEffect(() => {
    const onFs = () => setFull(document.fullscreenElement === boxRef.current);
    document.addEventListener('fullscreenchange', onFs);
    return () => document.removeEventListener('fullscreenchange', onFs);
  }, []);

  if (!session) {
    return ended ? (
      <div className="rounded-2xl border border-gray-200 dark:border-gray-800 bg-gray-50 dark:bg-gray-900 p-4 text-sm text-gray-600 dark:text-gray-300" data-testid="live-ended">
        {t('liveEnded')}
      </div>
    ) : null;
  }

  const page = following ? teacherSlide : mySlide;
  const max = numPages || session.slideCount || 1;
  const go = (n: number) => {
    setFollowing(false);
    setMySlide(Math.min(Math.max(1, n), max));
  };
  const teacher = session.teacherName ? (session.teacherName as any)[locale] || session.teacherName.az : '';
  const toggleFull = () => {
    if (document.fullscreenElement) document.exitFullscreen().catch(() => undefined);
    else boxRef.current?.requestFullscreen?.().catch(() => undefined);
  };

  return (
    <div className="rounded-2xl border-2 border-red-200 dark:border-red-900/50 bg-white dark:bg-gray-900 overflow-hidden" data-testid="live-panel">
      <div className="flex flex-wrap items-center gap-3 px-4 py-3 bg-red-50 dark:bg-red-900/20">
        <span className="inline-flex items-center gap-1.5 text-sm font-bold text-red-600 dark:text-red-400">
          <span className="relative flex w-2.5 h-2.5"><span className="absolute inline-flex w-full h-full rounded-full bg-red-400 opacity-75 animate-ping" /><span className="relative inline-flex w-2.5 h-2.5 rounded-full bg-red-500" /></span>
          <Radio className="w-4 h-4" /> {t('liveInProgress')}
        </span>
        <span className="text-xs text-gray-600 dark:text-gray-300 flex-1 min-w-[12rem]">{t('liveBannerText', { teacher })}</span>
        {following ? (
          <button onClick={() => { setMySlide(teacherSlide); setFollowing(false); }}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-green-700 text-white text-xs font-semibold" data-testid="live-following">
            <Eye className="w-3.5 h-3.5" /> {t('liveFollowing')}
          </button>
        ) : (
          <button onClick={() => setFollowing(true)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-red-600 hover:bg-red-700 text-white text-xs font-semibold" data-testid="live-follow">
            <Radio className="w-3.5 h-3.5" /> {t('liveFollow')}
          </button>
        )}
      </div>
      {status === 'error' && <p className="px-4 py-1 text-xs text-amber-600 bg-amber-50 dark:bg-amber-900/20">{t('liveReconnecting')}</p>}
      {session.materialId ? (
        <div ref={boxRef} className={`bg-gray-100 dark:bg-gray-800/60 ${full ? 'flex flex-col h-screen p-2' : 'p-2 sm:p-3'}`}>
          <PdfDeck
            lessonId={lessonId}
            materialId={session.materialId}
            page={page}
            fit={full ? 'contain' : 'width'}
            className={full ? 'flex-1 min-h-0' : ''}
            onLoaded={setNumPages}
          >
            <LaserView on={on} page={page} />
          </PdfDeck>
          <div className="flex items-center justify-between gap-2 mt-2">
            <button onClick={() => go(page - 1)} disabled={page <= 1} aria-label={t('livePrev')}
              className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 disabled:opacity-40">
              <ChevronLeft className="w-5 h-5" />
            </button>
            <div className="text-center text-xs text-gray-600 dark:text-gray-300">
              <span data-testid="live-student-slide">{t('liveSlideOf', { n: page, total: max })}</span>
              {!following && <span className="block text-[11px] text-red-700 dark:text-red-400">{t('liveTeacherOnSlide', { n: teacherSlide })}</span>}
            </div>
            <div className="flex items-center gap-1">
              <button onClick={toggleFull} aria-label={full ? t('liveExitFullscreen') : t('liveFullscreen')}
                className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700">
                {full ? <Minimize2 className="w-5 h-5" /> : <Maximize2 className="w-5 h-5" />}
              </button>
              <button onClick={() => go(page + 1)} disabled={page >= max} aria-label={t('liveNext')}
                className="p-2 rounded-lg bg-white dark:bg-gray-900 border border-gray-200 dark:border-gray-700 disabled:opacity-40">
                <ChevronRight className="w-5 h-5" />
              </button>
            </div>
          </div>
        </div>
      ) : (
        <p className="p-4 text-sm text-gray-500 dark:text-gray-400">{t('liveNoDeck')}</p>
      )}
      <div className="border-t border-gray-100 dark:border-gray-800">
        <StudentLiveTools session={session} snapshot={snapshot} page={page} on={on} />
      </div>
    </div>
  );
}

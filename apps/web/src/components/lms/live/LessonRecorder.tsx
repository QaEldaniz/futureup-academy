'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Mic, Pause, Play, Square, Loader2, AlertTriangle, CheckCircle2, MonitorPlay, Monitor, AppWindow } from 'lucide-react';
import { authFetch } from '@/lib/auth-fetch';
import { liveFetch, liveUrl, fmtDuration } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';

/**
 * Teacher's lesson audio recorder (live view).
 * - MediaRecorder, mono ~32 kbps: audio/webm;codecs=opus, Safari → audio/mp4.
 * - Timeslice 10 s: every chunk (~40 KB) is uploaded right away in order (PUT …/chunks/:seq, retried
 *   with backoff; the server is idempotent per seq), followed by a progress call with the duration and the
 *   slide timeline — closing the tab loses at most the last few seconds (the server finalizes the rest).
 * - Slide timeline: { slide, t } with t = audio time in ms (pauses excluded).
 */

const TIMESLICE_MS = 10_000;
const BITRATE = 32_000;
// Screen mode («Экран + голос»): 1280×720 max, 15 fps, ~500 kbps video + 48 kbps audio ≈ 250 MB/hour
const VIDEO_TIMESLICE_MS = 5_000;
const VIDEO_BITRATE = 500_000;
const SCREEN_AUDIO_BITRATE = 48_000;
// Whole screen / other tab or window: code and terminals need 1080p, ~1.1 Mbps ≈ 500 MB/hour
const VIDEO_BITRATE_HD = 1_100_000;
const MAX_PART = 512 * 1024;

export type RecMode = 'audio' | 'screen';
/** What the teacher wants to share: the whole screen, another tab/window, or just this lesson tab. */
export type RecSurface = 'monitor' | 'other' | 'lesson';

/** getDisplayMedia options: the browser picker opens on the chosen kind of surface (a hint — the teacher can still switch). */
export function displayOptions(surface: RecSurface) {
  const [w, h] = surface === 'lesson' ? [1280, 720] : [1920, 1080];
  return {
    video: {
      width: { ideal: w, max: w }, height: { ideal: h, max: h }, frameRate: { ideal: 15, max: 15 },
      ...(surface === 'monitor' ? { displaySurface: 'monitor' } : surface === 'other' ? { displaySurface: 'browser' } : {}),
    },
    audio: true,
    ...(surface === 'lesson' ? { preferCurrentTab: true } : {}),
    selfBrowserSurface: 'include',
    monitorTypeSurfaces: 'include',
    surfaceSwitching: 'include',
    systemAudio: 'include',
  };
}

function pickVideoMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['video/webm;codecs=vp9,opus', 'video/webm;codecs=vp8,opus', 'video/webm', 'video/mp4;codecs=avc1,mp4a.40.2', 'video/mp4']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
  }
  return null;
}

function pickMime(): string | null {
  if (typeof MediaRecorder === 'undefined') return null;
  for (const m of ['audio/webm;codecs=opus', 'audio/mp4;codecs=mp4a.40.2', 'audio/mp4', 'audio/webm', 'audio/ogg;codecs=opus']) {
    try { if (MediaRecorder.isTypeSupported(m)) return m; } catch { /* ignore */ }
  }
  return null;
}

interface Props {
  lessonId: string;
  groupId: string;
  sessionId: string | null;
  slide: number;
  onStateChange?: (recording: boolean) => void;
  onSaved?: () => void;
  /** Recording start → relative offset of every later event (questions, polls…) in this audio */
  onRecordingInfo?: (info: { id: string; elapsedMs: () => number } | null) => void;
}

type Phase = 'idle' | 'starting' | 'recording' | 'paused' | 'saving' | 'saved' | 'error';

export default function LessonRecorder({ lessonId, groupId, sessionId, slide, onStateChange, onSaved, onRecordingInfo }: Props) {
  const { t } = useLmsT();
  const [phase, setPhase] = useState<Phase>('idle');
  const [error, setError] = useState<string | null>(null);
  const [elapsed, setElapsed] = useState(0);
  const [level, setLevel] = useState(0);
  const [pending, setPending] = useState(0);
  const [uploadTrouble, setUploadTrouble] = useState(false);

  const rec = useRef<MediaRecorder | null>(null);
  const stream = useRef<MediaStream | null>(null);
  const extraStreams = useRef<MediaStream[]>([]);
  const stopRef = useRef<(() => void) | null>(null);
  const [mode, setMode] = useState<RecMode>('audio');
  const [choosing, setChoosing] = useState(false);
  const audioCtx = useRef<AudioContext | null>(null);
  const recId = useRef<string | null>(null);
  const seq = useRef(0);
  const queue = useRef<Array<{ seq: number; blob: Blob }>>([]);
  const pumping = useRef(false);
  const timeline = useRef<Array<{ slide: number; t: number }>>([]);
  const acc = useRef(0);
  const segStart = useRef<number | null>(null);
  const slideRef = useRef(slide);
  const phaseRef = useRef<Phase>('idle');
  const stopWaiter = useRef<(() => void) | null>(null);

  const setP = (p: Phase) => { phaseRef.current = p; setPhase(p); };
  const elapsedMs = () => acc.current + (segStart.current !== null ? performance.now() - segStart.current : 0);
  const active = phase === 'recording' || phase === 'paused' || phase === 'starting' || phase === 'saving';

  useEffect(() => { onStateChange?.(active); }, [active, onStateChange]);

  // Slide changes while recording → timeline
  useEffect(() => {
    slideRef.current = slide;
    if (phaseRef.current !== 'recording' && phaseRef.current !== 'paused') return;
    const last = timeline.current[timeline.current.length - 1];
    if (!last || last.slide !== slide) timeline.current.push({ slide, t: Math.round(elapsedMs()) });
  }, [slide]);

  // Timer
  useEffect(() => {
    if (phase !== 'recording' && phase !== 'paused') return;
    const id = setInterval(() => setElapsed(elapsedMs()), 500);
    return () => clearInterval(id);
  }, [phase]);

  // Leaving the page while recording
  useEffect(() => {
    if (!active) return;
    const onBefore = (e: BeforeUnloadEvent) => {
      e.preventDefault();
      e.returnValue = t('liveRecLeaveWarning');
      return e.returnValue;
    };
    // Tab really closing: hand over the last seconds with keepalive requests (< 64 KB each)
    const onHide = () => {
      try { rec.current?.state === 'recording' && rec.current.requestData(); } catch { /* ignore */ }
    };
    window.addEventListener('beforeunload', onBefore);
    window.addEventListener('pagehide', onHide);
    return () => {
      window.removeEventListener('beforeunload', onBefore);
      window.removeEventListener('pagehide', onHide);
    };
  }, [active, t]);

  const progress = useCallback(async () => {
    if (!recId.current) return;
    await liveFetch(`/recordings/${recId.current}/progress`, {
      method: 'POST',
      body: JSON.stringify({ durationMs: Math.round(elapsedMs()), slideTimeline: timeline.current }),
    }).catch(() => undefined);
  }, []);

  const pump = useCallback(async () => {
    if (pumping.current) return;
    pumping.current = true;
    try {
      let attempt = 0;
      while (queue.current.length && recId.current) {
        const item = queue.current[0];
        let ok = false;
        try {
          const res = await authFetch(liveUrl(`/recordings/${recId.current}/chunks/${item.seq}`), {
            method: 'PUT',
            headers: { 'Content-Type': 'application/octet-stream' },
            body: item.blob,
            keepalive: item.blob.size < 60_000,
          });
          if (res.ok) ok = true;
          else if (res.status === 409) {
            const b = await res.json().catch(() => ({}));
            if (b.code === 'SEQ_GAP' && typeof b.expected === 'number' && b.expected > item.seq) ok = true; // already stored
            if (b.code === 'NOT_RECORDING') { queue.current = []; break; }
          } else if (res.status === 403 || res.status === 404 || res.status === 413) {
            queue.current = [];
            setError(`HTTP ${res.status}`);
            break;
          }
        } catch { /* network: retry */ }
        if (ok) {
          queue.current.shift();
          attempt = 0;
          setUploadTrouble(false);
          setPending(queue.current.length);
          progress();
        } else {
          attempt++;
          setUploadTrouble(true);
          await new Promise((r) => setTimeout(r, Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4))));
        }
      }
    } finally {
      pumping.current = false;
      if (!queue.current.length && stopWaiter.current) {
        const w = stopWaiter.current;
        stopWaiter.current = null;
        w();
      }
    }
  }, [progress]);

  const cleanupMedia = () => {
    for (const st of [stream.current, ...extraStreams.current]) st?.getTracks().forEach((tr) => tr.stop());
    stream.current = null;
    extraStreams.current = [];
    audioCtx.current?.close().catch(() => undefined);
    audioCtx.current = null;
  };

  useEffect(() => () => {
    // Unmount (navigation inside the app): stop recording and hand over what is left
    try { if (rec.current && rec.current.state !== 'inactive') rec.current.stop(); } catch { /* ignore */ }
    cleanupMedia();
  }, []);

  /** Level meter on an analyser node. */
  const meter = (ctx: AudioContext, node: AudioNode) => {
    const an = ctx.createAnalyser();
    an.fftSize = 512;
    node.connect(an);
    const buf = new Uint8Array(an.fftSize);
    let last = 0;
    const tick = (now: number) => {
      if (!audioCtx.current) return;
      if (now - last > 100) {
        last = now;
        an.getByteTimeDomainData(buf);
        let sum = 0;
        for (const v of buf) sum += ((v - 128) / 128) ** 2;
        setLevel(Math.min(1, Math.sqrt(sum / buf.length) * 4));
      }
      requestAnimationFrame(tick);
    };
    requestAnimationFrame(tick);
  };

  const start = async (wanted: RecMode, surface: RecSurface = 'lesson') => {
    setError(null);
    setChoosing(false);
    const mime = wanted === 'screen' ? pickVideoMime() : pickMime();
    const md = navigator.mediaDevices as MediaDevices | undefined;
    if (!mime || !md?.getUserMedia || (wanted === 'screen' && !md.getDisplayMedia)) {
      setError(t(wanted === 'screen' ? 'liveRecScreenUnsupported' : 'liveRecUnsupported'));
      setP('error');
      return;
    }
    setP('starting');
    let mic: MediaStream | null = null;
    let display: MediaStream | null = null;
    try {
      if (wanted === 'screen') {
        // The browser asks which screen/window/tab to share
        display = await md.getDisplayMedia(displayOptions(surface) as any);
      }
    } catch (err) {
      // Chrome on macOS without the Screen Recording permission: "Permission denied by system"
      const bySystem = /by system/i.test((err as Error)?.message || '');
      setError(t(bySystem ? 'liveRecScreenSystemDenied' : 'liveRecScreenDenied'));
      setP('error');
      return;
    }
    try {
      mic = await md.getUserMedia({ audio: { channelCount: 1, echoCancellation: true, noiseSuppression: true, autoGainControl: true } });
    } catch {
      if (!display) {
        setError(t('liveRecMicError'));
        setP('error');
        return;
      }
      setError(t('liveRecMicError')); // screen without voice still records (tab audio, if any)
    }

    // Recorded stream: voice (+ tab/system audio mixed with Web Audio) and, in screen mode, the screen video
    let recStream: MediaStream;
    try {
      const ctx = new AudioContext();
      audioCtx.current = ctx;
      const dest = ctx.createMediaStreamDestination();
      const mix = ctx.createGain();
      mix.connect(dest);
      if (mic) ctx.createMediaStreamSource(mic).connect(mix);
      if (display && display.getAudioTracks().length) ctx.createMediaStreamSource(new MediaStream(display.getAudioTracks())).connect(mix);
      meter(ctx, mix);
      recStream = new MediaStream([...(display ? display.getVideoTracks() : []), ...dest.stream.getAudioTracks()]);
    } catch {
      recStream = new MediaStream([...(display ? display.getVideoTracks() : []), ...(mic ? mic.getAudioTracks() : [])]);
    }
    stream.current = recStream;
    extraStreams.current = [mic, display].filter(Boolean) as MediaStream[];

    const created = await liveFetch('/recordings', { method: 'POST', body: JSON.stringify({ lessonId, groupId, sessionId, mime }) });
    if (!created.ok || !created.data) {
      cleanupMedia();
      setError(created.body?.code === 'LOW_DISK' ? t('liveRecLowDisk') : created.body?.message || `HTTP ${created.status}`);
      setP('error');
      return;
    }
    recId.current = created.data.id;
    seq.current = 0;
    queue.current = [];
    acc.current = 0;
    timeline.current = [{ slide: slideRef.current, t: 0 }];
    setMode(wanted);

    const mr = new MediaRecorder(recStream, wanted === 'screen'
      ? { mimeType: mime, videoBitsPerSecond: surface === 'lesson' ? VIDEO_BITRATE : VIDEO_BITRATE_HD, audioBitsPerSecond: SCREEN_AUDIO_BITRATE }
      : { mimeType: mime, audioBitsPerSecond: BITRATE });
    mr.ondataavailable = (e) => {
      if (!e.data || !e.data.size) return;
      // Every upload request stays well under 1 MB: big blobs (keyframes, motion) are cut into pieces —
      // the server concatenates bytes in order, so the cut points don't matter
      for (let i = 0; i < e.data.size; i += MAX_PART) queue.current.push({ seq: seq.current++, blob: e.data.slice(i, i + MAX_PART) });
      setPending(queue.current.length);
      pump();
    };
    mr.onstop = () => {
      if (segStart.current !== null) acc.current += performance.now() - segStart.current;
      segStart.current = null;
    };
    rec.current = mr;
    mr.start(wanted === 'screen' ? VIDEO_TIMESLICE_MS : TIMESLICE_MS);
    segStart.current = performance.now();
    setElapsed(0);
    setP('recording');
    onRecordingInfo?.({ id: created.data.id, elapsedMs });
    // «Stop sharing» in the browser bar → finalize cleanly
    display?.getVideoTracks()[0]?.addEventListener('ended', () => { if (rec.current) stopRef.current?.(); });
  };

  const pause = () => {
    if (rec.current?.state !== 'recording') return;
    rec.current.pause();
    if (segStart.current !== null) acc.current += performance.now() - segStart.current;
    segStart.current = null;
    setElapsed(elapsedMs());
    setP('paused');
  };

  const resume = () => {
    if (rec.current?.state !== 'paused') return;
    rec.current.resume();
    segStart.current = performance.now();
    setP('recording');
  };

  const stop = async () => {
    const mr = rec.current;
    if (!mr || !recId.current) return;
    setP('saving');
    const stopped = new Promise<void>((resolve) => {
      const prev = mr.onstop;
      mr.onstop = (ev) => { prev?.call(mr, ev); setTimeout(resolve, 0); };
    });
    try { mr.stop(); } catch { /* already stopped */ }
    await stopped;
    cleanupMedia();
    // wait until every chunk is uploaded
    if (queue.current.length || pumping.current) {
      await new Promise<void>((resolve) => { stopWaiter.current = resolve; pump(); });
    }
    const id = recId.current;
    const r = await liveFetch(`/recordings/${id}/finish`, {
      method: 'POST',
      body: JSON.stringify({ durationMs: Math.round(acc.current), slideTimeline: timeline.current }),
    });
    rec.current = null;
    recId.current = null;
    onRecordingInfo?.(null);
    if (r.ok) {
      setP('saved');
      onSaved?.();
      setTimeout(() => phaseRef.current === 'saved' && setP('idle'), 4000);
    } else {
      setError(r.body?.message || `HTTP ${r.status}`);
      setP('error');
    }
  };

  stopRef.current = stop;

  return (
    <div className="flex flex-wrap items-center gap-2" data-testid="recorder" data-phase={phase}>
      {(phase === 'idle' || phase === 'error' || phase === 'saved') && (
        choosing ? (
          <span className="inline-flex flex-wrap items-center gap-2">
            {([
              ['monitor', Monitor, 'liveRecSurfaceMonitor'],
              ['other', AppWindow, 'liveRecSurfaceOther'],
              ['lesson', MonitorPlay, 'liveRecSurfaceLesson'],
            ] as const).map(([surface, Icon, label]) => (
              <button key={surface} onClick={() => start('screen', surface)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold" data-testid={`rec-start-${surface}`}>
                <Icon className="w-4 h-4" /> {t(label)}
              </button>
            ))}
            <button onClick={() => start('audio')} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg border border-red-300 text-red-600 text-sm font-semibold" data-testid="rec-start-audio">
              <Mic className="w-4 h-4" /> {t('liveRecModeAudio')}
            </button>
            <button onClick={() => setChoosing(false)} className="text-xs text-gray-500 dark:text-gray-400">{t('cancel')}</button>
            <span className="basis-full text-xs text-gray-500 dark:text-gray-400" data-testid="rec-hint">{t('liveRecSurfaceHint')}</span>
          </span>
        ) : (
          <button onClick={() => setChoosing(true)} className="inline-flex items-center gap-1.5 px-3 py-2 rounded-lg bg-red-600 hover:bg-red-700 text-white text-sm font-semibold" data-testid="rec-start">
            <Mic className="w-4 h-4" /> {t('liveRecord')}
          </button>
        )
      )}
      {phase === 'starting' && <Loader2 className="w-5 h-5 animate-spin text-gray-500 dark:text-gray-400" />}
      {(phase === 'recording' || phase === 'paused') && (
        <>
          <span className={`inline-flex items-center gap-1.5 text-sm font-semibold ${phase === 'recording' ? 'text-red-700 dark:text-red-400' : 'text-amber-700 dark:text-amber-500'}`}>
            <span className={`w-2.5 h-2.5 rounded-full ${phase === 'recording' ? 'bg-red-500 animate-pulse' : 'bg-amber-500'}`} />
            {mode === 'screen' && <MonitorPlay className="w-4 h-4" />}
            {phase === 'recording' ? t('liveRecOn') : t('liveRecPaused')}
            <span className="font-mono tabular-nums" data-testid="rec-timer">{fmtDuration(elapsed / 1000)}</span>
          </span>
          <span className="w-20 h-2 rounded-full bg-gray-200 dark:bg-gray-700 overflow-hidden" aria-hidden>
            <span className="block h-full bg-green-500 transition-[width] duration-100" style={{ width: `${Math.round((phase === 'recording' ? level : 0) * 100)}%` }} />
          </span>
          {phase === 'recording' ? (
            <button onClick={pause} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-200" data-testid="rec-pause">
              <Pause className="w-3.5 h-3.5" /> {t('liveRecPause')}
            </button>
          ) : (
            <button onClick={resume} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg border border-gray-200 dark:border-gray-700 text-xs text-gray-700 dark:text-gray-200" data-testid="rec-resume">
              <Play className="w-3.5 h-3.5" /> {t('liveRecResume')}
            </button>
          )}
          <button onClick={stop} className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-gray-900 dark:bg-white text-white dark:text-gray-900 text-xs font-semibold" data-testid="rec-stop">
            <Square className="w-3.5 h-3.5" /> {t('liveRecStop')}
          </button>
        </>
      )}
      {phase === 'saving' && (
        <span className="inline-flex items-center gap-1.5 text-sm text-gray-500 dark:text-gray-400"><Loader2 className="w-4 h-4 animate-spin" /> {t('liveRecSaving')}</span>
      )}
      {phase === 'saved' && (
        <span className="inline-flex items-center gap-1.5 text-sm text-green-600" data-testid="rec-saved"><CheckCircle2 className="w-4 h-4" /> {t('liveRecSaved')}</span>
      )}
      {pending > 1 && <span className="text-xs text-gray-500 dark:text-gray-400">{t('liveRecPending', { n: pending })}</span>}
      {uploadTrouble && <span className="text-xs text-amber-600">{t('liveRecUploadError')}</span>}
      {error && (
        <span className="inline-flex items-center gap-1 text-xs text-red-600"><AlertTriangle className="w-3.5 h-3.5" /> {error}</span>
      )}
      {active && <span className="w-full text-[11px] text-gray-500 dark:text-gray-400">{t('liveRecLeaveWarning')}</span>}
    </div>
  );
}

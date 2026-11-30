'use client';

import { useEffect, useMemo, useRef, useState } from 'react';
import { liveFetch, liveUrl, fmtDuration, type Recording } from '@/lib/live';
import { useLmsT } from '@/hooks/useLmsT';
import PdfDeck from './PdfDeck';

/** Slide shown at audio position `ms` according to the recorded timeline. */
export function slideAt(timeline: Recording['slideTimeline'], ms: number) {
  let slide = timeline[0]?.slide ?? 1;
  for (const e of timeline) {
    if (e.t <= ms) slide = e.slide;
    else break;
  }
  return slide;
}

/** Consecutive timeline entries merged into segments [{slide, t}] (a slide shown again = a new segment). */
export function segments(timeline: Recording['slideTimeline']) {
  const out: Array<{ slide: number; t: number }> = [];
  for (const e of timeline) if (!out.length || out[out.length - 1].slide !== e.slide) out.push(e);
  return out;
}

interface Props {
  recording: Recording;
  lessonId: string;
  /** Extra content under the player (conspect, questions…), gets the seek function. */
  renderExtra?: (seek: (ms: number) => void, currentMs: number) => React.ReactNode;
  initialSeekMs?: number;
}

export default function RecordingPlayer({ recording, lessonId, renderExtra, initialSeekMs }: Props) {
  const { t } = useLmsT();
  const audioRef = useRef<HTMLMediaElement | null>(null);
  const isVideo = recording.mime.startsWith('video/');
  const [rate, setRate] = useState(1);
  const [ms, setMs] = useState(0);
  const timeline = useMemo(() => [...(recording.slideTimeline || [])].sort((a, b) => a.t - b.t), [recording.slideTimeline]);
  const segs = useMemo(() => segments(timeline), [timeline]);
  const slide = slideAt(timeline, ms);
  const [src, setSrc] = useState(() => liveUrl(`/recordings/${recording.id}/audio`));
  const recovering = useRef(false);

  const seek = (toMs: number) => {
    const a = audioRef.current;
    if (!a) return;
    a.currentTime = toMs / 1000;
    setMs(toMs);
    a.play().catch(() => undefined);
  };

  useEffect(() => {
    if (initialSeekMs && audioRef.current) {
      audioRef.current.currentTime = initialSeekMs / 1000;
      setMs(initialSeekMs);
    }
  }, [initialSeekMs]);

  // The access token (cookie) lives 15 min: when a range request fails mid-playback, refresh the session
  // through the API (authFetch refreshes on 401), then reload the source at the same position.
  const onError = async () => {
    if (recovering.current) return;
    recovering.current = true;
    const pos = audioRef.current?.currentTime || 0;
    const r = await liveFetch(`/recordings/${recording.id}`);
    if (r.ok) {
      setSrc(liveUrl(`/recordings/${recording.id}/audio?r=${Date.now()}`));
      setTimeout(() => {
        if (audioRef.current) audioRef.current.currentTime = pos;
        recovering.current = false;
      }, 300);
    }
  };

  const activeSeg = segs.reduce((acc, s, i) => (s.t <= ms ? i : acc), 0);

  return (
    <div className="space-y-3" data-testid="recording-player">
      {!isVideo && recording.materialId !== null && (
        <div className="rounded-xl bg-gray-100 dark:bg-gray-800/60 p-2">
          <PdfDeck lessonId={lessonId} materialId={recording.materialId} page={slide} />
        </div>
      )}
      {isVideo ? (
        <video
          ref={(el) => { audioRef.current = el; }}
          src={src}
          controls
          playsInline
          preload="metadata"
          className="w-full rounded-xl bg-black max-h-[70vh]"
          onTimeUpdate={(e) => setMs(Math.round(e.currentTarget.currentTime * 1000))}
          onSeeked={(e) => setMs(Math.round(e.currentTarget.currentTime * 1000))}
          onLoadedMetadata={(e) => { e.currentTarget.playbackRate = rate; }}
          onError={onError}
          data-testid="recording-video"
        />
      ) : (
        <audio
          ref={(el) => { audioRef.current = el; }}
          src={src}
          controls
          preload="metadata"
          className="w-full"
          onTimeUpdate={(e) => setMs(Math.round(e.currentTarget.currentTime * 1000))}
          onSeeked={(e) => setMs(Math.round(e.currentTarget.currentTime * 1000))}
          onLoadedMetadata={(e) => { e.currentTarget.playbackRate = rate; }}
          onError={onError}
          data-testid="recording-audio"
        />
      )}
      <div className="flex items-center gap-1 text-xs text-gray-500 dark:text-gray-400">
        {t('liveSpeed')}:
        {[0.75, 1, 1.25, 1.5, 2].map((r) => (
          <button key={r} onClick={() => { setRate(r); if (audioRef.current) audioRef.current.playbackRate = r; }} data-testid="speed"
            className={`px-1.5 py-0.5 rounded ${rate === r ? 'bg-primary-500 text-white' : 'bg-gray-100 dark:bg-gray-800'}`}>{r}×</button>
        ))}
      </div>
      {segs.length > 0 && (
        <div>
          <p className="text-xs font-medium text-gray-500 dark:text-gray-400 mb-1.5">
            {isVideo ? t('liveChapters') : t('liveSlidesByTime')} · <span data-testid="player-slide">{t('liveSlide')} {slide}</span>
          </p>
          <div className="flex gap-1.5 overflow-x-auto pb-1">
            {segs.map((s, i) => (
              <button
                key={`${s.t}-${i}`}
                onClick={() => seek(s.t)}
                className={`shrink-0 px-2.5 py-1 rounded-lg text-xs font-medium border transition-colors ${
                  i === activeSeg
                    ? 'bg-primary-500 text-white border-primary-500'
                    : 'bg-white dark:bg-gray-900 text-gray-600 dark:text-gray-300 border-gray-200 dark:border-gray-700 hover:border-primary-300'
                }`}
                data-testid="timeline-seg"
              >
                {t('liveSlideAt', { n: s.slide, time: fmtDuration(s.t / 1000) })}
              </button>
            ))}
          </div>
        </div>
      )}
      {renderExtra?.(seek, ms)}
    </div>
  );
}

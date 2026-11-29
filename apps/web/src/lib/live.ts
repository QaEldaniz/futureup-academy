/**
 * Live lesson client: API helpers + the SSE subscription.
 *
 * The stream is read with fetch() (not EventSource) so it goes through authFetch: cookies, the "view as"
 * header, and a session refresh when the 15-minute access token has expired at (re)connect time.
 * Reconnects with backoff; the server sends a full "state" snapshot on every connect.
 */
import { authFetch } from './auth-fetch';

export const API_BASE = (process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000').replace(/\/+$/, '').replace(/\/api$/, '');
export const liveUrl = (path: string) => `${API_BASE}/api/live${path}`;

export async function liveFetch<T = any>(path: string, init: RequestInit = {}): Promise<{ ok: boolean; status: number; data: T | null; body: any }> {
  const headers = new Headers(init.headers);
  if (init.body && typeof init.body === 'string' && !headers.has('Content-Type')) headers.set('Content-Type', 'application/json');
  const res = await authFetch(liveUrl(path), { ...init, headers });
  let body: any = null;
  try { body = await res.json(); } catch { /* empty */ }
  return { ok: res.ok, status: res.status, data: body?.data ?? null, body };
}

export interface LiveSession {
  id: string;
  lessonId: string;
  groupId: string;
  materialId: string | null;
  deckFileId: string | null;
  slideCount: number | null;
  currentSlide: number;
  startedAt: string;
  endedAt: string | null;
  teacherName: { az: string; ru: string; en: string } | null;
}

export interface Recording {
  id: string;
  lessonId: string;
  groupId: string;
  title: string;
  mime: string;
  sizeBytes: number;
  durationSec: number;
  status: 'RECORDING' | 'READY' | 'FAILED';
  slideTimeline: Array<{ slide: number; t: number }>;
  materialId: string | null;
  createdAt: string;
  finishedAt: string | null;
  group?: { id: string; name: string; isDefault: boolean };
  aiStatus: 'TRANSCRIBING' | 'SUMMARIZING' | 'AWAITING_LOCAL' | 'READY' | 'FAILED' | null;
  aiError: string | null;
  hasTranscript: boolean;
  courseId: string;
  catchUpQuizId: string | null;
  catchUpQuizStatus: 'GENERATING' | 'AWAITING_LOCAL' | 'READY' | 'FAILED' | null;
  catchUpQuizPublished: boolean | null;
  summary: {
    language: string;
    overview: string;
    keyPoints: string[];
    slides: Array<{ slide: number; start: number; title: string; points: string[] }>;
  } | null;
}

export type LiveHandler = (event: string, data: any) => void;

/** Subscribes to the lesson's live channel. Returns an unsubscribe function. */
export function subscribeLive(
  lessonId: string,
  groupId: string | null,
  onEvent: LiveHandler,
  onStatus?: (s: 'connecting' | 'open' | 'error' | 'forbidden') => void,
): () => void {
  let stopped = false;
  let ctrl: AbortController | null = null;
  let attempt = 0;
  let timer: ReturnType<typeof setTimeout> | null = null;

  const connect = async () => {
    if (stopped) return;
    ctrl = new AbortController();
    onStatus?.('connecting');
    try {
      const qs = groupId ? `?groupId=${encodeURIComponent(groupId)}` : '';
      const res = await authFetch(liveUrl(`/lessons/${lessonId}/stream${qs}`), {
        signal: ctrl.signal,
        headers: { Accept: 'text/event-stream' },
        cache: 'no-store',
      });
      if (res.status === 403 || res.status === 404) {
        onStatus?.('forbidden');
        return; // no access: don't retry
      }
      if (!res.ok || !res.body) throw new Error(`stream ${res.status}`);
      attempt = 0;
      onStatus?.('open');
      const reader = res.body.getReader();
      const dec = new TextDecoder();
      let buf = '';
      for (;;) {
        const { value, done } = await reader.read();
        if (done) break;
        buf += dec.decode(value, { stream: true });
        let i;
        while ((i = buf.indexOf('\n\n')) >= 0) {
          const block = buf.slice(0, i);
          buf = buf.slice(i + 2);
          let ev = 'message';
          const data: string[] = [];
          for (const line of block.split('\n')) {
            if (line.startsWith('event:')) ev = line.slice(6).trim();
            else if (line.startsWith('data:')) data.push(line.slice(5).trimStart());
          }
          if (!data.length) continue; // heartbeat comment / retry line
          try { onEvent(ev, JSON.parse(data.join('\n'))); } catch { /* bad frame */ }
        }
      }
      throw new Error('stream closed');
    } catch {
      if (stopped) return;
      onStatus?.('error');
      attempt++;
      const delay = Math.min(15_000, 1000 * 2 ** Math.min(attempt, 4)) + Math.random() * 1000;
      timer = setTimeout(connect, delay);
    }
  };
  connect();
  return () => {
    stopped = true;
    if (timer) clearTimeout(timer);
    ctrl?.abort();
  };
}

export const fmtDuration = (sec: number) => {
  const s = Math.max(0, Math.floor(sec));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, '0');
  return h ? `${h}:${String(m).padStart(2, '0')}:${ss}` : `${m}:${ss}`;
};

export const fmtBytes = (n: number) => (n > 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : `${Math.max(1, Math.round(n / 1024))} KB`);

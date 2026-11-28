'use client';

import { useEffect, useRef } from 'react';
import { isViewAsTab } from '@/lib/view-as';
import { usePathname } from 'next/navigation';
import { authFetch } from '@/lib/auth-fetch';
import { useAuthStore } from '@/stores/auth';

/**
 * Activity tracker for authenticated LMS / admin users (mounted in the LMS and admin layouts;
 * the public site is never tracked).
 *
 * 1. Journal (all user types): page views, clicks on buttons/links/[data-track], form submits
 *    (fact + form name only), tab visibility, copy (length only), video play/pause, downloads /
 *    material links, frontend errors. Batched: every 10 s or 50 events; flushed with
 *    fetch keepalive when the page is hidden/closed. NEVER sends input/textarea values,
 *    passwords, tokens or form contents — only short labels of the clicked element.
 * 2. Time on site (students only): every second of a visible tab is "active" if there was
 *    mouse/keyboard/scroll/touch input in the last 2 minutes, otherwise "passive"; a hidden tab
 *    is not counted unless a video/audio is playing (then passive). Sent every 60 s (and on
 *    section change / leaving) to POST /api/student/activity/ping.
 */

const API_URL = process.env.NEXT_PUBLIC_API_URL || 'http://localhost:4000';
const FLUSH_MS = 10_000;
const MAX_BATCH = 50;
const PING_MS = 60_000;
const IDLE_MS = 120_000;
const TICK_MS = 5_000;

type TrackEvent = {
  type: string;
  path?: string;
  target?: string;
  courseId?: string;
  lessonId?: string;
  quizId?: string;
  assignmentId?: string;
  meta?: Record<string, string | number | boolean>;
  ts: string;
};

/** Query params that are ids/tabs (safe to keep); every other query value is dropped. */
const SAFE_PARAMS = ['lessonId', 'assignmentId', 'courseId', 'quizId', 'tab', 'period', 'studentId'];

function safePath(): string {
  if (typeof window === 'undefined') return '';
  const u = new URL(window.location.href);
  const kept = SAFE_PARAMS.filter((k) => u.searchParams.has(k)).map((k) => `${k}=${encodeURIComponent((u.searchParams.get(k) || '').slice(0, 40))}`);
  return u.pathname + (kept.length ? `?${kept.join('&')}` : '');
}

/** courseId / lessonId / quizId / assignmentId from the current URL. */
function contextIds(): Partial<TrackEvent> {
  if (typeof window === 'undefined') return {};
  const p = window.location.pathname;
  const sp = new URLSearchParams(window.location.search);
  const seg = (name: string) => {
    const m = p.match(new RegExp(`/${name}/([^/?#]+)`));
    return m && !['new', 'edit'].includes(m[1]) ? decodeURIComponent(m[1]) : undefined;
  };
  return {
    courseId: seg('courses') || sp.get('courseId') || undefined,
    lessonId: seg('lessons') || sp.get('lessonId') || undefined,
    quizId: seg('quizzes') || sp.get('quizId') || undefined,
    assignmentId: seg('assignments') || sp.get('assignmentId') || undefined,
  };
}

function sectionOf(path: string): string {
  if (/\/ai-tutor/.test(path)) return 'ai-tutor';
  if (/\/practice/.test(path)) return 'practice';
  if (/\/quizzes/.test(path)) return 'quizzes';
  if (/\/lessons\//.test(path)) return 'lesson';
  if (/\/courses/.test(path)) return 'courses';
  if (/^\/lms\/student\/?$/.test(path)) return 'dashboard';
  return 'other';
}

const clean = (s: string | null | undefined, max = 80) => (s || '').replace(/\s+/g, ' ').trim().slice(0, max);

const CLICKABLE = 'a,button,[role="button"],[role="tab"],[role="menuitem"],[role="link"],[data-track],summary,input[type="submit"],input[type="button"],input[type="checkbox"],input[type="radio"],select,label';
const DOWNLOAD_EXT = /\.(pdf|docx?|xlsx?|pptx?|zip|rar|csv|txt|ipynb|py|js|ts|sql|png|jpe?g|mp4|mp3)(\?|$)/i;
const PRESENTATION = /docs\.google\.com\/presentation|slides\.com|canva\.com|pitch\.com|\.pptx?(\?|$)/i;

/** Short, value-free description of a clicked element. */
function describe(el: Element): { target: string; href?: string; kind: string } {
  const tag = el.tagName.toLowerCase();
  const kind = el.getAttribute('data-track') ? 'track' : (el.getAttribute('role') || tag);
  const label = el.getAttribute('data-track')
    || el.getAttribute('aria-label')
    || el.getAttribute('title')
    || (tag === 'input' || tag === 'select' || tag === 'textarea'
      ? (el.getAttribute('name') || el.id || (el as HTMLInputElement).type) // never the value
      : (el as HTMLElement).innerText)
    || el.id
    || tag;
  let href: string | undefined;
  if (tag === 'a') {
    const raw = (el as HTMLAnchorElement).href;
    try {
      const u = new URL(raw);
      href = u.origin === window.location.origin ? u.pathname : `${u.origin}${u.pathname}`;
    } catch { href = undefined; }
  }
  return { target: clean(label), href, kind };
}

function sessionId(): string {
  try {
    let id = sessionStorage.getItem('fu_track_sid');
    if (!id) {
      id = (crypto as any).randomUUID ? crypto.randomUUID() : `${Date.now()}-${Math.random().toString(36).slice(2)}`;
      sessionStorage.setItem('fu_track_sid', id);
    }
    return id;
  } catch {
    return `${Date.now()}-${Math.random().toString(36).slice(2)}`;
  }
}

export function ActivityTracker() {
  const { user, isAuthenticated } = useAuthStore();
  const pathname = usePathname();
  const queue = useRef<TrackEvent[]>([]);
  const sid = useRef<string>('');
  const isStudent = user?.type === 'student';
  // Never in a read-only "view as student" tab: nothing is recorded on behalf of the student
  // (the API ignores / refuses it too).
  const enabled = !!(isAuthenticated && user) && !isViewAsTab();

  // time accumulators (students)
  const time = useRef({ active: 0, passive: 0, lastTick: 0, lastInput: 0, lastPing: 0, section: 'other', courseId: undefined as string | undefined, playing: 0 });

  const send = (url: string, body: unknown, keepalive: boolean) =>
    authFetch(`${API_URL}${url}`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      keepalive,
    }).catch(() => {});

  const flushEvents = (keepalive = false) => {
    while (queue.current.length) {
      const batch = queue.current.splice(0, MAX_BATCH);
      send('/api/activity/events', { sessionId: sid.current, events: batch }, keepalive);
      if (!keepalive) break; // normal flushes send one batch per tick
    }
  };

  const push = (ev: Omit<TrackEvent, 'ts' | 'path'> & { path?: string }) => {
    if (!enabled) return;
    queue.current.push({ path: safePath(), ...contextIds(), ...ev, ts: new Date().toISOString() });
    if (queue.current.length >= MAX_BATCH) flushEvents();
  };

  const tick = () => {
    const t = time.current;
    const now = Date.now();
    const dt = Math.min(now - (t.lastTick || now), 10_000) / 1000;
    t.lastTick = now;
    if (dt <= 0) return;
    const visible = document.visibilityState === 'visible';
    if (visible && now - t.lastInput < IDLE_MS) t.active += dt;
    else if (visible || t.playing > 0) t.passive += dt;
  };

  const flushPing = (keepalive = false) => {
    if (!isStudent || !enabled) return;
    tick();
    const t = time.current;
    const active = Math.round(t.active);
    const passive = Math.round(t.passive);
    if (active + passive < 1) return;
    t.active -= active; t.passive -= passive;
    if (t.active < 0) t.active = 0;
    if (t.passive < 0) t.passive = 0;
    t.lastPing = Date.now();
    send('/api/student/activity/ping', { activeSeconds: active, passiveSeconds: passive, section: t.section, courseId: t.courseId }, keepalive);
  };

  // Global listeners + timers
  useEffect(() => {
    if (!enabled) return;
    sid.current = sessionId();
    const t = time.current;
    t.lastTick = Date.now();
    t.lastInput = Date.now();
    t.lastPing = Date.now();

    const onInput = () => { t.lastInput = Date.now(); };
    let lastMove = 0;
    const onMove = () => { const n = Date.now(); if (n - lastMove > 1000) { lastMove = n; t.lastInput = n; } };

    const onClick = (e: MouseEvent) => {
      onInput();
      const el = (e.target as Element | null)?.closest?.(CLICKABLE);
      if (!el || el.closest('[data-track-ignore]')) return;
      const { target, href, kind } = describe(el);
      let type = 'click';
      if (href) {
        if (el.hasAttribute('download') || DOWNLOAD_EXT.test(href)) type = 'download';
        else if (PRESENTATION.test(href)) type = 'presentation_open';
        else if (/cloudinary|\/materials?\//i.test(href)) type = 'material_open';
        else if (!href.startsWith('/')) type = 'link_open';
      }
      push({ type, target, meta: { el: kind.slice(0, 20), ...(href ? { href: href.slice(0, 200) } : {}) } });
    };

    const onSubmit = (e: Event) => {
      const f = e.target as HTMLFormElement;
      const name = f.getAttribute('data-track') || f.getAttribute('name') || f.id || f.getAttribute('aria-label') || 'form';
      push({ type: 'submit', target: clean(name), meta: { fields: f.elements.length } });
    };

    const onCopy = () => {
      const len = (window.getSelection()?.toString() || '').length;
      push({ type: 'copy', meta: { chars: len } });
    };

    const media = (action: string) => (e: Event) => {
      const m = e.target as HTMLMediaElement;
      if (!(m instanceof HTMLMediaElement)) return;
      if (action === 'play') t.playing++;
      else if (t.playing > 0 && (action === 'pause' || action === 'ended')) t.playing--;
      let src = '';
      try { src = new URL(m.currentSrc || m.src, window.location.href).pathname.split('/').pop() || ''; } catch {}
      push({ type: 'video', target: clean(m.getAttribute('aria-label') || m.title || src), meta: { action, at: Math.round(m.currentTime || 0), duration: Math.round(m.duration || 0) } });
    };
    const onPlay = media('play'), onPause = media('pause'), onEnded = media('ended');

    const onVisibility = () => {
      push({ type: 'visibility', target: document.visibilityState });
      if (document.visibilityState === 'hidden') { flushPing(true); flushEvents(true); }
      else { t.lastInput = Date.now(); t.lastTick = Date.now(); }
    };
    const onPageHide = () => { flushPing(true); flushEvents(true); };

    let errorsSent = 0;
    const onError = (e: ErrorEvent) => {
      if (errorsSent++ > 20) return;
      let file = '';
      try { file = e.filename ? new URL(e.filename).pathname.split('/').pop() || '' : ''; } catch {}
      push({ type: 'error', target: clean(e.message, 120), meta: { file: file.slice(0, 80), line: e.lineno || 0 } });
    };
    const onRejection = (e: PromiseRejectionEvent) => {
      if (errorsSent++ > 20) return;
      const msg = e.reason instanceof Error ? e.reason.message : String(e.reason);
      push({ type: 'error', target: clean(msg, 120), meta: { kind: 'unhandledrejection' } });
    };

    document.addEventListener('click', onClick, true);
    document.addEventListener('submit', onSubmit, true);
    document.addEventListener('copy', onCopy, true);
    document.addEventListener('play', onPlay, true);
    document.addEventListener('pause', onPause, true);
    document.addEventListener('ended', onEnded, true);
    document.addEventListener('visibilitychange', onVisibility);
    window.addEventListener('pagehide', onPageHide);
    window.addEventListener('error', onError);
    window.addEventListener('unhandledrejection', onRejection);
    window.addEventListener('keydown', onInput, true);
    window.addEventListener('scroll', onInput, true);
    window.addEventListener('wheel', onInput, { passive: true, capture: true } as any);
    window.addEventListener('touchstart', onInput, { passive: true, capture: true } as any);
    window.addEventListener('pointerdown', onInput, true);
    window.addEventListener('mousemove', onMove, { passive: true } as any);

    const flushTimer = window.setInterval(() => flushEvents(), FLUSH_MS);
    const tickTimer = window.setInterval(() => {
      tick();
      if (isStudent && Date.now() - t.lastPing >= PING_MS) flushPing();
    }, TICK_MS);

    return () => {
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('submit', onSubmit, true);
      document.removeEventListener('copy', onCopy, true);
      document.removeEventListener('play', onPlay, true);
      document.removeEventListener('pause', onPause, true);
      document.removeEventListener('ended', onEnded, true);
      document.removeEventListener('visibilitychange', onVisibility);
      window.removeEventListener('pagehide', onPageHide);
      window.removeEventListener('error', onError);
      window.removeEventListener('unhandledrejection', onRejection);
      window.removeEventListener('keydown', onInput, true);
      window.removeEventListener('scroll', onInput, true);
      window.removeEventListener('wheel', onInput, true);
      window.removeEventListener('touchstart', onInput, true);
      window.removeEventListener('pointerdown', onInput, true);
      window.removeEventListener('mousemove', onMove);
      window.clearInterval(flushTimer);
      window.clearInterval(tickTimer);
      // logout / unmount: send what is left
      flushPing(true);
      flushEvents(true);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [enabled, isStudent, user?.id]);

  // Route changes: page_view + attribute time to the new section
  useEffect(() => {
    if (!enabled || !pathname) return;
    const t = time.current;
    const nextSection = sectionOf(pathname);
    const nextCourse = contextIds().courseId;
    if (isStudent && (nextSection !== t.section || nextCourse !== t.courseId)) {
      tick();
      if (t.active + t.passive >= 5) flushPing();
    }
    t.section = nextSection;
    t.courseId = nextCourse;
    push({ type: 'page_view', target: clean(typeof document !== 'undefined' ? document.title : '', 80) });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pathname, enabled]);

  return null;
}

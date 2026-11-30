/**
 * Runtime of the AI buddy: feeds the rule engine (rules.ts) with screen views, durations, quiz
 * results and submissions, checks it every 15 s while the app is in the foreground, and holds the
 * one bubble on screen. Also owns the first-run tour (onboarding) state and opening the chat.
 * Everything here is local: the rules never call the AI.
 */
import { useQuery } from '@tanstack/react-query';
import { router, useFocusEffect } from 'expo-router';
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { AccessibilityInfo, AppState, Keyboard } from 'react-native';
import { qk } from '@/hooks/queries';
import { endpoints } from '../api';
import { useI18n } from '../i18n';
import { useSession } from '../session';
import {
  commit, evaluate, expirePending, firstNameOf, reduce, type BuddyAction, type BuddyContext, type BuddyEvent,
  type BuddyMemory, type Bubble, type ChatContext, type DueItem, type ScreenInfo,
} from './rules';
import { buddyStore, firstRun } from './store';

const TICK_MS = 15_000;
/** back from the background after this long = a new session */
const NEW_SESSION_AFTER_MS = 30 * 60_000;
/** screens opened FROM a lesson: going there is not "leaving the lesson" */
const LESSON_CHILDREN = new Set(['assignment', 'quizzes', 'quiz', 'results', 'chat']);
/** an unanswered bubble folds back into the robot */
const BUBBLE_TTL_MS = 30_000;

interface Ctx {
  enabled: boolean;
  bubble: Bubble | null;
  muted: boolean;
  setMuted: (on: boolean) => void;
  keyboardOpen: boolean;
  onboardingOpen: boolean;
  openOnboarding: () => void;
  closeOnboarding: () => void;
  /** opens the AI tutor chat (course picker when there is no course in the context) */
  openChat: (chat?: ChatContext) => void;
  /** the student pressed a bubble button */
  act: (action: BuddyAction) => void;
  closeBubble: () => void;
  enter: (s: ScreenInfo) => void;
  /** title / done of the focused screen changed (data loaded, assignment submitted) */
  update: (s: ScreenInfo) => void;
  leave: (s: ScreenInfo) => void;
  quizResult: (r: Omit<Extract<BuddyEvent, { type: 'quizResult' }>, 'type' | 'at'>) => void;
  submitted: (assignmentId: string) => void;
  /** the screen currently focused (for the robot's chat context) */
  currentScreen: () => ScreenInfo | null;
}

const noop = () => {};
const BuddyCtx = createContext<Ctx>({
  enabled: false, bubble: null, muted: false, setMuted: noop, keyboardOpen: false, onboardingOpen: false,
  openOnboarding: noop, closeOnboarding: noop, openChat: noop, act: noop, closeBubble: noop, enter: noop, update: noop, leave: noop,
  quizResult: noop, submitted: noop, currentScreen: () => null,
});

/** Builds the chat route with its context. */
export function chatRoute(chat: ChatContext | undefined, prefill?: string): string {
  const p: string[] = [];
  const add = (k: string, v?: string) => { if (v) p.push(`${k}=${encodeURIComponent(v)}`); };
  add('courseId', chat?.courseId);
  add('lessonId', chat?.lessonId);
  add('assignmentId', chat?.assignmentId);
  add('prefill', prefill);
  return `/tutor${p.length ? `?${p.join('&')}` : ''}`;
}

export function BuddyProvider({ children }: { children: ReactNode }) {
  const { status, user, mustChangePassword, locked } = useSession();
  const { t, tField } = useI18n();
  const userId = user?.id ?? null;
  const enabled = status === 'signedIn' && !mustChangePassword && !!userId;
  const firstName = firstNameOf(user?.name);

  const mem = useRef<BuddyMemory | null>(null);
  const session = useRef({ startedAt: 0, previousVisitAt: null as number | null });
  const current = useRef<(ScreenInfo & { enteredAt: number }) | null>(null);
  const submittedIds = useRef<string[]>([]);
  /** a short lesson visit, counted as a "quick leave" unless the next screen is one of the lesson's tasks */
  const heldLeave = useRef<Extract<BuddyEvent, { type: 'leave' }> | null>(null);
  const [bubble, setBubble] = useState<Bubble | null>(null);
  const [muted, setMutedState] = useState(false);
  const [onboardingOpen, setOnboardingOpen] = useState(false);
  const [keyboardOpen, setKeyboardOpen] = useState(false);

  // Data for the rules: the same queries as the dashboard (shared cache, no extra requests)
  const courses = useQuery({ queryKey: qk.courses, queryFn: endpoints.courses, enabled, staleTime: 5 * 60_000 });
  const assignments = useQuery({ queryKey: qk.myAssignments, queryFn: () => endpoints.myAssignments(), enabled, staleTime: 5 * 60_000 });
  const data = useRef<{ resume: BuddyContext['resume']; due: DueItem[] }>({ resume: null, due: [] });
  useEffect(() => {
    const active = (courses.data ?? []).filter((e) => e.status === 'ACTIVE');
    const r = active.find((e) => e.nextLesson);
    data.current.resume = r?.nextLesson ? { courseId: r.course.id, lessonId: r.nextLesson.id, title: tField(r.nextLesson, 'title') } : null;
  }, [courses.data, tField]);
  useEffect(() => {
    data.current.due = (assignments.data ?? [])
      .filter((a) => a.dueDate && ['NOT_SUBMITTED', 'RETURNED'].includes(a.submission?.status ?? 'NOT_SUBMITTED'))
      .map((a) => ({ assignmentId: a.id, courseId: a.courseId, title: a.title, dueAt: Date.parse(a.dueDate!) }))
      .filter((d) => Number.isFinite(d.dueAt));
  }, [assignments.data]);

  const save = useCallback(() => {
    if (userId && mem.current) buddyStore.saveMemory(userId, mem.current);
  }, [userId]);

  // Load the student's memory, start a session, open the tour on the very first login
  // (state is synced from the per-student store when the signed-in student changes)
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- reset when the student signs out
    if (!enabled || !userId) { mem.current = null; setBubble(null); return; }
    const m = buddyStore.loadMemory(userId);
    const now = Date.now();
    session.current = { startedAt: now, previousVisitAt: m.lastSeenAt };
    mem.current = { ...m, lastSeenAt: now };
    submittedIds.current = [];
    buddyStore.saveMemory(userId, mem.current);
    setMutedState(buddyStore.muted(userId));
    setBubble(null);
    setOnboardingOpen(!firstRun.onboardingSeen(userId));
  }, [enabled, userId]);

  useEffect(() => {
    const a = Keyboard.addListener('keyboardDidShow', () => setKeyboardOpen(true));
    const b = Keyboard.addListener('keyboardDidHide', () => setKeyboardOpen(false));
    return () => { a.remove(); b.remove(); };
  }, []);

  const dispatch = useCallback((ev: BuddyEvent) => {
    if (!mem.current) return;
    mem.current = reduce(mem.current, ev, { firstName });
    save();
  }, [firstName, save]);

  const show = useCallback((b: Bubble) => {
    if (!mem.current) return;
    mem.current = commit(mem.current, b, Date.now());
    save();
    setBubble(b);
    AccessibilityInfo.announceForAccessibility(t(b.textKey, b.params));
  }, [save, t]);

  const blocked = !enabled || locked || onboardingOpen || keyboardOpen || !!bubble;
  const releaseLeave = useCallback(() => {
    const ev = heldLeave.current;
    heldLeave.current = null;
    if (ev) dispatch(ev);
  }, [dispatch]);

  const check = useCallback(() => {
    if (!mem.current || !userId) return;
    const now = Date.now();
    if (heldLeave.current && now - heldLeave.current.at > 3000) releaseLeave();
    mem.current = { ...expirePending(mem.current, now), lastSeenAt: now };
    if (blocked || !firstRun.onboardingSeen(userId)) return;
    const b = evaluate(mem.current, {
      now, muted, quizRunning: current.current?.section === 'quiz',
      sessionStartedAt: session.current.startedAt, previousVisitAt: session.current.previousVisitAt,
      firstName, current: current.current, resume: data.current.resume, due: data.current.due, submitted: submittedIds.current,
    });
    if (b) show(b);
  }, [blocked, userId, muted, firstName, show, releaseLeave]);

  // Foreground ticks; background ends the session clock
  useEffect(() => {
    if (!enabled) return;
    let timer: ReturnType<typeof setInterval> | null = setInterval(check, TICK_MS);
    const sub = AppState.addEventListener('change', (s) => {
      if (s === 'active') {
        const now = Date.now();
        const last = mem.current?.lastSeenAt ?? now;
        if (now - last >= NEW_SESSION_AFTER_MS) session.current = { startedAt: now, previousVisitAt: last };
        if (!timer) timer = setInterval(check, TICK_MS);
      } else {
        if (mem.current) { mem.current = { ...mem.current, lastSeenAt: Date.now() }; save(); }
        if (timer) clearInterval(timer);
        timer = null;
        setBubble(null);
      }
    });
    return () => { if (timer) clearInterval(timer); sub.remove(); save(); };
  }, [enabled, check, save]);

  // An unanswered bubble folds away
  useEffect(() => {
    if (!bubble) return;
    const id = setTimeout(() => setBubble(null), BUBBLE_TTL_MS);
    return () => clearTimeout(id);
  }, [bubble]);

  const openChat = useCallback((chat?: ChatContext) => {
    setBubble(null);
    const prefill = chat?.prefillKey ? t(chat.prefillKey, chat.prefillParams) : undefined;
    router.push(chatRoute(chat, prefill) as never);
  }, [t]);

  const act = useCallback((a: BuddyAction) => {
    const b = bubble;
    setBubble(null);
    if (!b) return;
    dispatch({ type: a.kind === 'dismiss' ? 'dismissed' : 'accepted', at: Date.now(), rule: b.rule });
    if (a.kind === 'chat') openChat(a.chat);
    else if (a.kind === 'route') router.push(a.route as never);
  }, [bubble, dispatch, openChat]);

  const enter = useCallback((s: ScreenInfo) => {
    if (heldLeave.current) {
      if (LESSON_CHILDREN.has(s.section)) heldLeave.current = null;
      else releaseLeave();
    }
    current.current = { ...s, enteredAt: Date.now() };
    if (s.section === 'quiz') setBubble(null);
    dispatch({ type: 'enter', at: Date.now(), screen: s });
  }, [dispatch, releaseLeave]);

  const leave = useCallback((s: ScreenInfo) => {
    const cur = current.current;
    const same = cur && cur.section === s.section && cur.lessonId === s.lessonId && cur.assignmentId === s.assignmentId;
    if (!same) return;
    const ev = { type: 'leave' as const, at: Date.now(), screen: { ...s, title: cur.title }, durationMs: Date.now() - cur.enteredAt };
    current.current = null;
    if (s.section === 'lesson') heldLeave.current = ev;
    else dispatch(ev);
  }, [dispatch]);

  const update = useCallback((s: ScreenInfo) => {
    const cur = current.current;
    if (cur && cur.section === s.section && cur.lessonId === s.lessonId && cur.assignmentId === s.assignmentId) {
      current.current = { ...cur, ...s, enteredAt: cur.enteredAt };
    }
  }, []);

  const value = useMemo<Ctx>(() => ({
    enabled,
    bubble,
    muted,
    setMuted: (on) => {
      if (!userId) return;
      buddyStore.setMuted(userId, on);
      setMutedState(on);
      if (on) setBubble(null);
    },
    keyboardOpen,
    onboardingOpen,
    openOnboarding: () => { setBubble(null); setOnboardingOpen(true); },
    closeOnboarding: () => {
      if (userId) firstRun.markOnboardingSeen(userId);
      setOnboardingOpen(false);
    },
    openChat,
    act,
    closeBubble: () => {
      if (bubble) dispatch({ type: 'dismissed', at: Date.now(), rule: bubble.rule });
      setBubble(null);
    },
    enter,
    update,
    leave,
    quizResult: (r) => dispatch({ type: 'quizResult', at: Date.now(), ...r }),
    submitted: (assignmentId) => {
      submittedIds.current = [...submittedIds.current, assignmentId];
      dispatch({ type: 'submitted', at: Date.now(), assignmentId });
    },
    currentScreen: () => current.current,
  }), [enabled, bubble, muted, userId, keyboardOpen, onboardingOpen, openChat, act, dispatch, enter, update, leave]);

  return <BuddyCtx.Provider value={value}>{children}</BuddyCtx.Provider>;
}

export function useBuddy() {
  return useContext(BuddyCtx);
}

/**
 * Tells the buddy which screen is focused (and for how long). Pass `null` while the screen's data
 * is loading. Titles are only used in bubble texts on this phone.
 */
export function useBuddyScreen(info: ScreenInfo | null) {
  const { enter, update, leave } = useBuddy();
  const id = info ? `${info.section}|${info.courseId ?? ''}|${info.lessonId ?? ''}|${info.assignmentId ?? ''}` : '';
  const latest = useRef(info);
  const extra = `${info?.title ?? ''}|${info?.done ? 1 : 0}`;
  useEffect(() => {
    latest.current = info;
    if (info) update(info);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- only when the identity / title / done flag change
  }, [id, extra, update]);
  useFocusEffect(useCallback(() => {
    const s = latest.current;
    if (!s || !id) return;
    enter(s);
    return () => leave(s);
  }, [id, enter, leave]));
}

/**
 * Rule engine of the AI buddy's proactive bubbles. Rule-based and on-device only: no LLM call,
 * nothing leaves the phone. Pure TypeScript (no React, no storage), unit-tested in rules.test.ts.
 *
 * - `reduce(memory, event, ctx)` records what the student did (screen enter/leave, quiz results,
 *   submissions) and may queue a "pending" bubble for event-driven rules.
 * - `evaluate(memory, ctx)` picks at most ONE bubble for right now: pending event bubbles first,
 *   then condition rules (time spent, time of day, days away, due dates), filtered by the gates.
 * - `commit(memory, bubble, now)` records that a bubble was shown (cooldowns, once-keys).
 *
 * Gates: muted, a running quiz, the first 20 s of a session, ≥ 10 min since the last bubble,
 * ≤ 4 bubbles a day, every rule at most once per its scope (day / lesson / assignment / week).
 * Texts are i18n keys (packages/shared/i18n/mobile.ts, prefix mBuddy); the UI translates them.
 */

export const SEC = 1000;
export const MIN = 60 * SEC;
export const HOUR = 60 * MIN;
export const DAY = 24 * HOUR;

export const LIMITS = {
  /** no bubble in the first seconds of a session */
  sessionGraceMs: 20 * SEC,
  /** global pause between two bubbles */
  globalCooldownMs: 10 * MIN,
  maxPerDay: 4,
  /** an event bubble (quiz result, quick leaves…) is dropped if it could not be shown in time */
  pendingTtlMs: 5 * MIN,
  awayDays: 3,
  lessonLongMs: 8 * MIN,
  quickLeaveMs: 60 * SEC,
  quickLeavesToTrigger: 2,
  assignmentStuckMs: 5 * MIN,
  assignmentOpensToTrigger: 2,
  dueSoonMs: 24 * HOUR,
  lateNightHour: 23,
  lateNightSessionMs: 20 * MIN,
  lateNightGapMs: 7 * DAY,
  morningFrom: 6,
  morningTo: 12,
  /** the morning greeting belongs to the start of the first session of the day */
  morningWindowMs: 5 * MIN,
  quizTopScore: 90,
  memoryTtlMs: 30 * DAY,
} as const;

export type RuleId =
  | 'comeback' | 'morning' | 'lessonLong' | 'quickLeave' | 'quizFail' | 'quizTop'
  | 'assignmentStuck' | 'dueSoon' | 'lateNight';

export const RULE_IDS: RuleId[] = ['comeback', 'morning', 'lessonLong', 'quickLeave', 'quizFail', 'quizTop', 'assignmentStuck', 'dueSoon', 'lateNight'];

export type Section = 'dashboard' | 'courses' | 'course' | 'lesson' | 'quizzes' | 'quiz' | 'results' | 'assignment' | 'assignments' | 'chat' | 'other';

export interface ScreenInfo {
  section: Section;
  courseId?: string;
  lessonId?: string;
  assignmentId?: string;
  /** lesson / assignment title (already localized) for the bubble text */
  title?: string;
  /** assignment already submitted / graded: the "stuck" rule ignores it */
  done?: boolean;
}

/** Context passed to the AI tutor chat when the student accepts help. */
export interface ChatContext {
  courseId?: string;
  lessonId?: string;
  assignmentId?: string;
  /** i18n key of a ready-made first question (the student can edit it before sending) */
  prefillKey?: string;
  prefillParams?: Record<string, string | number>;
}

export type BuddyAction =
  | { kind: 'chat'; labelKey: string; chat: ChatContext }
  | { kind: 'route'; labelKey: string; route: string }
  | { kind: 'dismiss'; labelKey: string };

export interface Bubble {
  rule: RuleId;
  /** once-key: the rule never fires again for the same key */
  key: string;
  textKey: string;
  params: Record<string, string | number>;
  actions: BuddyAction[];
  /** set for pending (event) bubbles */
  at?: number;
}

export interface BuddyMemory {
  v: 1;
  /** last time a bubble was shown (global cooldown) */
  lastShownAt: number;
  /** local day (YYYY-MM-DD) of `shownToday` */
  day: string;
  shownToday: number;
  /** once-key -> time it fired */
  fired: Record<string, number>;
  /** quick lesson leaves today */
  quickLeaves: { day: string; count: number };
  /** assignment id -> times opened (reset on submit) */
  assignmentOpens: Record<string, number>;
  /** last time the app was used (updated while the app is open) */
  lastSeenAt: number | null;
  /** event bubble waiting for the gates */
  pending: Bubble | null;
  /** local analytics: rule -> counters */
  stats: Partial<Record<RuleId, { shown: number; accepted: number; dismissed: number }>>;
}

export function emptyMemory(): BuddyMemory {
  return {
    v: 1, lastShownAt: 0, day: '', shownToday: 0, fired: {}, quickLeaves: { day: '', count: 0 },
    assignmentOpens: {}, lastSeenAt: null, pending: null, stats: {},
  };
}

/** Accepts anything read from storage; broken data becomes an empty memory. */
export function normalizeMemory(raw: unknown): BuddyMemory {
  const m = emptyMemory();
  if (!raw || typeof raw !== 'object') return m;
  const r = raw as Partial<BuddyMemory>;
  if (r.v !== 1) return m;
  const num = (v: unknown, d: number) => (typeof v === 'number' && Number.isFinite(v) ? v : d);
  m.lastShownAt = num(r.lastShownAt, 0);
  m.day = typeof r.day === 'string' ? r.day : '';
  m.shownToday = num(r.shownToday, 0);
  m.fired = r.fired && typeof r.fired === 'object' ? { ...r.fired } : {};
  m.quickLeaves = r.quickLeaves && typeof r.quickLeaves.day === 'string' ? { day: r.quickLeaves.day, count: num(r.quickLeaves.count, 0) } : m.quickLeaves;
  m.assignmentOpens = r.assignmentOpens && typeof r.assignmentOpens === 'object' ? { ...r.assignmentOpens } : {};
  m.lastSeenAt = typeof r.lastSeenAt === 'number' ? r.lastSeenAt : null;
  m.pending = r.pending && typeof r.pending === 'object' && typeof r.pending.rule === 'string' ? r.pending : null;
  m.stats = r.stats && typeof r.stats === 'object' ? { ...r.stats } : {};
  return m;
}

export interface DueItem { assignmentId: string; courseId: string; title: string; dueAt: number }

export interface BuddyContext {
  now: number;
  /** proactive bubbles switched off in Profile */
  muted: boolean;
  quizRunning: boolean;
  sessionStartedAt: number;
  /** lastSeenAt as it was when this session started (null = first time ever) */
  previousVisitAt: number | null;
  firstName: string;
  /** focused screen and when it was entered */
  current: (ScreenInfo & { enteredAt: number }) | null;
  /** lesson to continue (dashboard "continue learning") */
  resume: { courseId: string; lessonId: string; title: string } | null;
  /** not-submitted assignments with a due date */
  due: DueItem[];
  /** assignment ids submitted in this session (the "stuck" rule skips them) */
  submitted?: string[];
}

export type BuddyEvent =
  | { type: 'enter'; at: number; screen: ScreenInfo }
  | { type: 'leave'; at: number; screen: ScreenInfo; durationMs: number }
  | { type: 'quizResult'; at: number; attemptId: string; quizId?: string; courseId?: string; title?: string; score: number | null; passed: boolean | null }
  | { type: 'submitted'; at: number; assignmentId: string }
  | { type: 'shown'; at: number; rule: RuleId }
  | { type: 'accepted'; at: number; rule: RuleId }
  | { type: 'dismissed'; at: number; rule: RuleId };

/** Local calendar day, e.g. 2026-11-30. */
export function dayKey(ts: number): string {
  const d = new Date(ts);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
}

const lessonRoute = (courseId: string, lessonId: string) => `/course/${courseId}/lesson/${lessonId}`;
const assignmentRoute = (courseId: string, assignmentId: string) => `/assignment/${assignmentId}?courseId=${courseId}`;
const NO: BuddyAction = { kind: 'dismiss', labelKey: 'mBuddyNoThanks' };

function bump(m: BuddyMemory, rule: RuleId, k: 'shown' | 'accepted' | 'dismissed') {
  const s = m.stats[rule] ?? { shown: 0, accepted: 0, dismissed: 0 };
  m.stats = { ...m.stats, [rule]: { ...s, [k]: s[k] + 1 } };
}

/** Records an event. Returns a new memory (the input is not changed). */
export function reduce(memory: BuddyMemory, ev: BuddyEvent, ctx: Pick<BuddyContext, 'firstName'>): BuddyMemory {
  const m: BuddyMemory = { ...memory, fired: { ...memory.fired }, assignmentOpens: { ...memory.assignmentOpens } };
  const today = dayKey(ev.at);
  switch (ev.type) {
    case 'enter': {
      const s = ev.screen;
      if (s.section === 'assignment' && s.assignmentId && !s.done) {
        const n = (m.assignmentOpens[s.assignmentId] ?? 0) + 1;
        m.assignmentOpens[s.assignmentId] = n;
        if (n >= LIMITS.assignmentOpensToTrigger && s.courseId) {
          m.pending = stuckBubble(s.courseId, s.assignmentId, s.title, ev.at, ctx.firstName);
        }
      }
      return m;
    }
    case 'leave': {
      const s = ev.screen;
      if (s.section === 'lesson' && s.courseId && s.lessonId && ev.durationMs < LIMITS.quickLeaveMs) {
        const count = (m.quickLeaves.day === today ? m.quickLeaves.count : 0) + 1;
        m.quickLeaves = { day: today, count };
        if (count >= LIMITS.quickLeavesToTrigger) {
          m.pending = {
            rule: 'quickLeave', key: `quickLeave:${today}`, at: ev.at,
            textKey: 'mBuddyQuickLeave', params: { name: ctx.firstName },
            actions: [
              { kind: 'chat', labelKey: 'mBuddyYesHelp', chat: { courseId: s.courseId, lessonId: s.lessonId, prefillKey: 'mBuddyPrefillFind' } },
              NO,
            ],
          };
        }
      }
      return m;
    }
    case 'quizResult': {
      if (ev.score == null || !Number.isFinite(ev.score)) return m; // manual grading: nothing to say yet
      const score = Math.round(ev.score);
      const title = ev.title ?? '';
      if (ev.passed === false) {
        m.pending = {
          rule: 'quizFail', key: `quizFail:${ev.attemptId}`, at: ev.at,
          textKey: 'mBuddyQuizFail', params: { name: ctx.firstName, score, title },
          actions: [
            ev.courseId
              ? { kind: 'chat', labelKey: 'mBuddyReviewMistakes', chat: { courseId: ev.courseId, prefillKey: 'mBuddyPrefillQuiz', prefillParams: { title, score } } }
              : NO,
            ...(ev.courseId ? [NO] : []),
          ],
        };
      } else if (ev.passed === true && score >= LIMITS.quizTopScore) {
        m.pending = {
          rule: 'quizTop', key: `quizTop:${ev.attemptId}`, at: ev.at,
          textKey: 'mBuddyQuizTop', params: { name: ctx.firstName, score, title },
          actions: ev.courseId
            ? [{ kind: 'route', labelKey: 'mBuddyMoreQuizzes', route: `/course/${ev.courseId}/quizzes` }, { kind: 'dismiss', labelKey: 'mBuddyLater' }]
            : [{ kind: 'dismiss', labelKey: 'mBuddyThanks' }],
        };
      }
      return m;
    }
    case 'submitted': {
      delete m.assignmentOpens[ev.assignmentId];
      if (m.pending?.rule === 'assignmentStuck' && m.pending.key.includes(ev.assignmentId)) m.pending = null;
      // submitted: no "due soon" reminder for it any more
      m.fired[`dueSoon:${ev.assignmentId}`] = ev.at;
      return m;
    }
    case 'shown':
      bump(m, ev.rule, 'shown');
      return m;
    case 'accepted':
      bump(m, ev.rule, 'accepted');
      return m;
    case 'dismissed':
      bump(m, ev.rule, 'dismissed');
      return m;
  }
}

function stuckBubble(courseId: string, assignmentId: string, title: string | undefined, now: number, name: string): Bubble {
  return {
    rule: 'assignmentStuck', key: `assignmentStuck:${assignmentId}:${dayKey(now)}`, at: now,
    textKey: 'mBuddyAssignmentStuck', params: { name, title: title ?? '' },
    actions: [
      { kind: 'chat', labelKey: 'mBuddyYesHelp', chat: { courseId, assignmentId, prefillKey: 'mBuddyPrefillAssignment', prefillParams: { title: title ?? '' } } },
      NO,
    ],
  };
}

/** Condition rules, in priority order. Each returns a bubble or null. */
function conditionRules(m: BuddyMemory, ctx: BuddyContext): (Bubble | null)[] {
  const { now, current, firstName: name } = ctx;
  const today = dayKey(now);
  const hour = new Date(now).getHours();
  const sessionAge = now - ctx.sessionStartedAt;
  const away = ctx.previousVisitAt != null ? now - ctx.previousVisitAt : 0;
  const rules: (Bubble | null)[] = [];

  // returned after ≥ 3 days
  rules.push(ctx.previousVisitAt != null && away >= LIMITS.awayDays * DAY ? {
    rule: 'comeback', key: `comeback:${today}`, textKey: ctx.resume ? 'mBuddyComeback' : 'mBuddyComebackNoLesson',
    params: { name, title: ctx.resume?.title ?? '' },
    actions: ctx.resume
      ? [{ kind: 'route', labelKey: 'mBuddyContinueLesson', route: lessonRoute(ctx.resume.courseId, ctx.resume.lessonId) }, { kind: 'dismiss', labelKey: 'mBuddyLater' }]
      : [{ kind: 'dismiss', labelKey: 'mBuddyThanks' }],
  } : null);

  // assignment due within 24 h and not submitted: once per assignment
  const submitted = new Set(ctx.submitted ?? []);
  const soon = ctx.due
    .filter((d) => d.dueAt > now && d.dueAt - now <= LIMITS.dueSoonMs && !submitted.has(d.assignmentId) && !m.fired[`dueSoon:${d.assignmentId}`])
    .sort((a, b) => a.dueAt - b.dueAt)[0];
  rules.push(soon ? {
    rule: 'dueSoon', key: `dueSoon:${soon.assignmentId}`, textKey: 'mBuddyDueSoon',
    params: { name, title: soon.title, hours: Math.max(1, Math.round((soon.dueAt - now) / HOUR)) },
    actions: [{ kind: 'route', labelKey: 'mBuddyOpenAssignment', route: assignmentRoute(soon.courseId, soon.assignmentId) }, { kind: 'dismiss', labelKey: 'mBuddyLater' }],
  } : null);

  // first open of the day, in the morning, with something open to do
  const firstToday = ctx.previousVisitAt == null || dayKey(ctx.previousVisitAt) !== today;
  const todo = ctx.resume
    ? { route: lessonRoute(ctx.resume.courseId, ctx.resume.lessonId), title: ctx.resume.title, textKey: 'mBuddyMorningLesson' }
    : ctx.due.filter((d) => d.dueAt > now && !submitted.has(d.assignmentId)).sort((a, b) => a.dueAt - b.dueAt).map((d) => ({
      route: assignmentRoute(d.courseId, d.assignmentId), title: d.title, textKey: 'mBuddyMorningAssignment',
    }))[0];
  rules.push(firstToday && hour >= LIMITS.morningFrom && hour < LIMITS.morningTo && sessionAge <= LIMITS.morningWindowMs && todo ? {
    rule: 'morning', key: `morning:${today}`, textKey: todo.textKey, params: { name, title: todo.title },
    actions: [{ kind: 'route', labelKey: 'mBuddyLetsGo', route: todo.route }, { kind: 'dismiss', labelKey: 'mBuddyLater' }],
  } : null);

  // ≥ 8 min on a lesson's materials
  rules.push(current?.section === 'lesson' && current.courseId && current.lessonId && now - current.enteredAt >= LIMITS.lessonLongMs ? {
    rule: 'lessonLong', key: `lessonLong:${current.lessonId}:${today}`, textKey: 'mBuddyLessonLong',
    params: { name, title: current.title ?? '' },
    actions: [
      { kind: 'chat', labelKey: 'mBuddyExplain', chat: { courseId: current.courseId, lessonId: current.lessonId, prefillKey: 'mBuddyPrefillLesson', prefillParams: { title: current.title ?? '' } } },
      { kind: 'dismiss', labelKey: 'mBuddyAllClear' },
    ],
  } : null);

  // assignment open ≥ 5 min without a submission
  rules.push(current?.section === 'assignment' && current.courseId && current.assignmentId && !current.done && !submitted.has(current.assignmentId)
    && now - current.enteredAt >= LIMITS.assignmentStuckMs
    ? stuckBubble(current.courseId, current.assignmentId, current.title, now, name) : null);

  // late evening, long session: once a week
  const lastLate = m.fired.lateNight ?? 0;
  rules.push((hour >= LIMITS.lateNightHour || hour < 4) && sessionAge >= LIMITS.lateNightSessionMs && now - lastLate >= LIMITS.lateNightGapMs ? {
    rule: 'lateNight', key: 'lateNight', textKey: 'mBuddyLateNight', params: { name },
    actions: [{ kind: 'dismiss', labelKey: 'mBuddyOkThanks' }],
  } : null);

  return rules;
}

/** Why nothing may be shown right now (null = the gates are open). */
export function blockedBy(m: BuddyMemory, ctx: BuddyContext): string | null {
  if (ctx.muted) return 'muted';
  if (ctx.quizRunning || ctx.current?.section === 'quiz') return 'quiz';
  if (ctx.current?.section === 'chat') return 'chat';
  if (ctx.now - ctx.sessionStartedAt < LIMITS.sessionGraceMs) return 'grace';
  if (ctx.now - m.lastShownAt < LIMITS.globalCooldownMs) return 'cooldown';
  if (m.day === dayKey(ctx.now) && m.shownToday >= LIMITS.maxPerDay) return 'dailyLimit';
  return null;
}

/** At most one bubble for right now, or null. Does not change the memory. */
export function evaluate(m: BuddyMemory, ctx: BuddyContext): Bubble | null {
  if (blockedBy(m, ctx)) return null;
  const pending = m.pending && ctx.now - (m.pending.at ?? 0) <= LIMITS.pendingTtlMs && !m.fired[m.pending.key] ? m.pending : null;
  if (pending) return pending;
  for (const b of conditionRules(m, ctx)) {
    if (!b) continue;
    if (b.rule === 'lateNight') return b; // its own 7-day gap was checked above
    if (!m.fired[b.key]) return b;
  }
  return null;
}

/** Records that `b` was shown at `now`. */
export function commit(memory: BuddyMemory, b: Bubble, now: number): BuddyMemory {
  const today = dayKey(now);
  const fired: Record<string, number> = {};
  for (const [k, ts] of Object.entries(memory.fired)) if (now - ts < LIMITS.memoryTtlMs) fired[k] = ts;
  fired[b.key] = now;
  // the comeback greeting replaces the morning one
  if (b.rule === 'comeback') fired[`morning:${today}`] = now;
  const m: BuddyMemory = {
    ...memory,
    fired,
    lastShownAt: now,
    shownToday: memory.day === today ? memory.shownToday + 1 : 1,
    day: today,
    pending: memory.pending && memory.pending.key === b.key ? null : memory.pending,
  };
  bump(m, b.rule, 'shown');
  return m;
}

/** Drops an expired pending bubble. */
export function expirePending(m: BuddyMemory, now: number): BuddyMemory {
  if (m.pending && now - (m.pending.at ?? 0) > LIMITS.pendingTtlMs) return { ...m, pending: null };
  return m;
}

/** "Aysel Məmmədova" -> "Aysel". */
export function firstNameOf(name: string | null | undefined): string {
  return (name ?? '').trim().split(/\s+/)[0] ?? '';
}

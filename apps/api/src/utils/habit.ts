import { Prisma, type PrismaClient, type StudentHabit, type StudyDay } from '@prisma/client';
import { notify } from './notify.js';

/**
 * Daily goal + streak («серия дней»), computed on the server only.
 *
 * Days are local calendar days of the student's timezone at the moment of the activity (StudyDay.date).
 * Study = credited activity-ping time (minutes), completed lessons, completed quizzes, submitted
 * assignments. The daily goal is either N minutes (5 | 10 | 20) or 1 completed lesson.
 *
 * Streak bookkeeping:
 * - `streak` counts consecutive goal days up to `settledThrough` (the last local day already processed);
 * - settling a past day: goal met → +1; inside vacation → unchanged; else a freeze is used (day marked
 *   frozen); else the streak resets to 0;
 * - on read, the goal days after `settledThrough` (today; after a westward timezone change also the
 *   "future" day) are added, so today's progress shows immediately and a calendar day counts once.
 * Freezes: +1 per 200 XP (Student.xpTotal) earned after the habit was created, at most 2 held.
 */

export const GOAL_OPTIONS = { minutes: [5, 10, 20], lessons: [1] } as const;
export type GoalType = keyof typeof GOAL_OPTIONS;
export const DEFAULT_TIMEZONE = 'Asia/Baku';
export const XP_PER_FREEZE = 200;
export const MAX_FREEZES = 2;
export const MAX_VACATION_DAYS = 60;
export const DEFAULT_REMINDER_HOUR = 19;
/** activity-ping sections that do not count as study */
export const NON_STUDY_SECTIONS = new Set(['dashboard']);
/**
 * Activity-ping sections (as sent by the client) whose time counts toward the daily goal. Anything else
 * (dashboard, "other", unknown values) is still logged as time on site but is not study.
 */
export const STUDY_SECTIONS = new Set(['lesson', 'quiz', 'quizzes', 'assignment', 'assignments', 'practice', 'courses', 'ai-tutor']);
export const isStudySection = (section: unknown) => typeof section === 'string' && STUDY_SECTIONS.has(section);

// ---------- dates ----------

export function isValidTimeZone(tz: unknown): tz is string {
  if (typeof tz !== 'string' || !tz || tz.length > 64) return false;
  try {
    new Intl.DateTimeFormat('en-US', { timeZone: tz });
    return true;
  } catch {
    return false;
  }
}

/** YYYY-MM-DD of `d` in `tz`. */
export function localDate(d: Date, tz: string): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** Local hour (0..23) of `d` in `tz`. */
export function localHour(d: Date, tz: string): number {
  const h = Number(new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', hourCycle: 'h23' }).format(d));
  return Number.isFinite(h) ? h % 24 : 0;
}

export const dbDate = (day: string) => new Date(`${day}T00:00:00.000Z`);
export const dayOf = (d: Date) => d.toISOString().slice(0, 10);
export const addDays = (day: string, n: number) => dayOf(new Date(dbDate(day).getTime() + n * 86400_000));
export const isDay = (v: unknown): v is string =>
  typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v) && !Number.isNaN(dbDate(v).getTime()) && dayOf(dbDate(v)) === v;

// ---------- goal ----------

export function goalReached(habit: Pick<StudentHabit, 'goalType' | 'goalValue'>, day: Pick<StudyDay, 'seconds' | 'lessonsCompleted'> | null | undefined) {
  if (!day) return false;
  if (habit.goalType === 'lessons') return day.lessonsCompleted >= habit.goalValue;
  return Math.floor(day.seconds / 60) >= habit.goalValue;
}

// ---------- habit row ----------

export async function ensureHabit(prisma: PrismaClient, studentId: string, now: Date = new Date()): Promise<StudentHabit> {
  const existing = await prisma.studentHabit.findUnique({ where: { studentId } });
  if (existing) return existing;
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { xpTotal: true } });
  const today = localDate(now, DEFAULT_TIMEZONE);
  try {
    return await prisma.studentHabit.upsert({
      where: { studentId },
      // A new habit starts clean: earlier XP is not converted into freezes, earlier days are not counted
      create: { studentId, freezeXpBase: student?.xpTotal ?? 0, settledThrough: dbDate(addDays(today, -1)) },
      update: {},
    });
  } catch (err) {
    // two first requests at once: the other one created it
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return prisma.studentHabit.findUniqueOrThrow({ where: { studentId } });
    }
    throw err;
  }
}

interface SettleResult { streak: number; bestStreak: number; freezes: number; frozenDays: string[] }

/** Pure settlement of the local days (from, yesterday] — see the header. */
export function settleDays(
  habit: Pick<StudentHabit, 'streak' | 'bestStreak' | 'freezes' | 'vacationUntil'>,
  from: string,
  yesterday: string,
  met: Set<string>,
): SettleResult {
  let { streak, bestStreak, freezes } = habit;
  const frozenDays: string[] = [];
  const vacation = habit.vacationUntil ? dayOf(habit.vacationUntil) : null;
  for (let d = addDays(from, 1), guard = 0; d <= yesterday && guard < 800; d = addDays(d, 1), guard++) {
    if (met.has(d)) streak++;
    else if (vacation && d <= vacation) { /* vacation: the streak waits */ }
    // a freeze protects an existing streak only: with nothing to keep it is not spent
    else if (streak > 0 && freezes > 0) { freezes--; frozenDays.push(d); }
    else streak = 0;
    bestStreak = Math.max(bestStreak, streak);
  }
  return { streak, bestStreak, freezes, frozenDays };
}

async function metDaysBetween(prisma: PrismaClient, studentId: string, from: string, to: string) {
  const rows = await prisma.studyDay.findMany({
    where: { studentId, date: { gt: dbDate(from), lte: dbDate(to) }, goalMet: true },
    select: { date: true },
  });
  return new Set(rows.map((r) => dayOf(r.date)));
}

/** Pure: XP since freezeXpBase converted into freezes (null when nothing changes). */
function freezeAccrual(habit: Pick<StudentHabit, 'freezes' | 'freezeXpBase'>, xpTotal: number) {
  const earned = Math.floor((xpTotal - habit.freezeXpBase) / XP_PER_FREEZE);
  if (earned <= 0) return null;
  // XP above the cap is not banked: the base moves on even when the freezes are full
  return { freezes: Math.min(MAX_FREEZES, habit.freezes + earned), freezeXpBase: habit.freezeXpBase + earned * XP_PER_FREEZE };
}

/**
 * Processes the local days between `settledThrough` and yesterday (see the header), then converts new
 * XP into freezes. Safe to run concurrently (optimistic update on settledThrough / freezeXpBase).
 */
export async function settleHabit(prisma: PrismaClient, habit: StudentHabit, now: Date = new Date()): Promise<StudentHabit> {
  for (let attempt = 0; attempt < 3; attempt++) {
    const today = localDate(now, habit.timezone);
    const yesterday = addDays(today, -1);
    const from = habit.settledThrough ? dayOf(habit.settledThrough) : null;
    if (from === null || from < yesterday) {
      const r = from === null
        ? { streak: habit.streak, bestStreak: habit.bestStreak, freezes: habit.freezes, frozenDays: [] }
        : settleDays(habit, from, yesterday, await metDaysBetween(prisma, habit.studentId, from, yesterday));
      const { count } = await prisma.studentHabit.updateMany({
        where: { id: habit.id, settledThrough: habit.settledThrough },
        data: { streak: r.streak, bestStreak: r.bestStreak, freezes: r.freezes, settledThrough: dbDate(yesterday) },
      });
      if (count === 1) {
        for (const d of r.frozenDays) {
          await prisma.studyDay.upsert({
            where: { studentId_date: { studentId: habit.studentId, date: dbDate(d) } },
            create: { studentId: habit.studentId, date: dbDate(d), frozen: true },
            update: { frozen: true },
          });
        }
      }
      habit = (await prisma.studentHabit.findUnique({ where: { id: habit.id } }))!;
      if (count !== 1) continue; // another request settled meanwhile: re-check with the fresh row
    }
    break;
  }
  return accrueFreezes(prisma, habit);
}

async function accrueFreezes(prisma: PrismaClient, habit: StudentHabit): Promise<StudentHabit> {
  const student = await prisma.student.findUnique({ where: { id: habit.studentId }, select: { xpTotal: true } });
  const next = freezeAccrual(habit, student?.xpTotal ?? 0);
  if (!next) return habit;
  const { count } = await prisma.studentHabit.updateMany({
    where: { id: habit.id, freezeXpBase: habit.freezeXpBase },
    data: next,
  });
  return count === 1 ? (await prisma.studentHabit.findUnique({ where: { id: habit.id } }))! : habit;
}

// ---------- recording study ----------

export interface StudyInput {
  seconds?: number;
  lessons?: number;
  quizzes?: number;
  assignments?: number;
}

/** Adds study to the student's current local day. Returns the day and whether the goal is (now) met. */
export async function recordStudy(prisma: PrismaClient, studentId: string, input: StudyInput, now: Date = new Date()) {
  const habit = await settleHabit(prisma, await ensureHabit(prisma, studentId, now), now);
  const day = localDate(now, habit.timezone);
  const inc = {
    seconds: Math.max(0, Math.floor(input.seconds || 0)),
    lessonsCompleted: Math.max(0, Math.floor(input.lessons || 0)),
    quizzesCompleted: Math.max(0, Math.floor(input.quizzes || 0)),
    assignmentsSubmitted: Math.max(0, Math.floor(input.assignments || 0)),
  };
  const where = { studentId_date: { studentId, date: dbDate(day) } };
  const upsert = () => prisma.studyDay.upsert({
    where,
    create: { studentId, date: dbDate(day), ...inc, firstActivityAt: now, lastActivityAt: now },
    update: {
      seconds: { increment: inc.seconds },
      lessonsCompleted: { increment: inc.lessonsCompleted },
      quizzesCompleted: { increment: inc.quizzesCompleted },
      assignmentsSubmitted: { increment: inc.assignmentsSubmitted },
      lastActivityAt: now,
    },
  });
  let row: StudyDay;
  try {
    row = await upsert();
  } catch (err) {
    // two first events of the day at once: the second create hits the unique key — retry as update
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') row = await upsert();
    else throw err;
  }
  if (!row.firstActivityAt) row = await prisma.studyDay.update({ where, data: { firstActivityAt: now } });
  let justMet = false;
  if (!row.goalMet && goalReached(habit, row)) {
    const { count } = await prisma.studyDay.updateMany({ where: { id: row.id, goalMet: false }, data: { goalMet: true } });
    justMet = count === 1;
    row = { ...row, goalMet: true };
  }
  return { date: day, day: row, goalMet: row.goalMet, justMet, habit };
}

/** Same as recordStudy, but never throws (used from request handlers: study tracking must not break them). */
export async function recordStudySafe(prisma: PrismaClient, studentId: string, input: StudyInput, log?: { warn: (o: object, m: string) => void }) {
  try {
    return await recordStudy(prisma, studentId, input);
  } catch (err) {
    log?.warn({ err }, 'habit: recording study failed');
    return null;
  }
}

// ---------- view ----------

/** The most frequent local hour of the first activity over the last 14 study days (null if none). */
async function usualStudyHour(prisma: PrismaClient, habit: StudentHabit): Promise<number | null> {
  const rows = await prisma.studyDay.findMany({
    where: { studentId: habit.studentId, firstActivityAt: { not: null } },
    orderBy: { date: 'desc' },
    take: 14,
    select: { firstActivityAt: true },
  });
  return usualHourFrom(rows, habit.timezone);
}

function usualHourFrom(rows: Array<{ firstActivityAt: Date | null }>, timezone: string): number | null {
  const habit = { timezone };
  if (!rows.length) return null;
  const counts = new Map<number, number>();
  for (const r of rows) {
    const h = localHour(r.firstActivityAt!, habit.timezone);
    counts.set(h, (counts.get(h) || 0) + 1);
  }
  return [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])[0][0];
}

export async function reminderHourOf(prisma: PrismaClient, habit: StudentHabit): Promise<number> {
  return habit.preferredHour ?? (await usualStudyHour(prisma, habit)) ?? DEFAULT_REMINDER_HOUR;
}

export interface HabitView {
  dailyGoal: { type: GoalType; value: number };
  timezone: string;
  streak: number;
  bestStreak: number;
  freezes: number;
  vacationUntil: string | null;
  remindersEnabled: boolean;
  preferredHour: number | null;
  reminderHour: number;
  today: { date: string; minutes: number; lessonsCompleted: number; quizzesCompleted: number; assignmentsSubmitted: number; goalMet: boolean };
  last7: Array<{ date: string; goalMet: boolean; frozen: boolean }>;
}

export async function habitView(prisma: PrismaClient, studentId: string, now: Date = new Date()): Promise<HabitView> {
  const habit = await settleHabit(prisma, await ensureHabit(prisma, studentId, now), now);
  return buildHabitView(prisma, habit, now);
}

/**
 * Read-only habit view ("view as student"): the same numbers as habitView, computed in memory —
 * no habit row is created, nothing is settled, no freeze is spent or accrued in the database.
 */
export async function habitViewReadOnly(prisma: PrismaClient, studentId: string, now: Date = new Date()): Promise<HabitView> {
  const student = await prisma.student.findUnique({ where: { id: studentId }, select: { xpTotal: true } });
  const stored = await prisma.studentHabit.findUnique({ where: { studentId } });
  let habit: StudentHabit = stored ?? {
    id: '', studentId, goalType: 'minutes', goalValue: 10, timezone: DEFAULT_TIMEZONE, streak: 0, bestStreak: 0, freezes: 0,
    freezeXpBase: student?.xpTotal ?? 0, vacationUntil: null, remindersEnabled: true, preferredHour: null,
    settledThrough: dbDate(addDays(localDate(now, DEFAULT_TIMEZONE), -1)), lastReminderDate: null, createdAt: now, updatedAt: now,
  };
  const virtualFrozen = new Set<string>();
  const yesterday = addDays(localDate(now, habit.timezone), -1);
  const from = habit.settledThrough ? dayOf(habit.settledThrough) : null;
  if (from !== null && from < yesterday) {
    const r = settleDays(habit, from, yesterday, await metDaysBetween(prisma, studentId, from, yesterday));
    r.frozenDays.forEach((d) => virtualFrozen.add(d));
    habit = { ...habit, streak: r.streak, bestStreak: r.bestStreak, freezes: r.freezes, settledThrough: dbDate(yesterday) };
  }
  const acc = freezeAccrual(habit, student?.xpTotal ?? 0);
  if (acc) habit = { ...habit, ...acc };
  return buildHabitView(prisma, habit, now, virtualFrozen);
}

async function buildHabitView(prisma: PrismaClient, habit: StudentHabit, now: Date, extraFrozen: Set<string> = new Set()): Promise<HabitView> {
  const studentId = habit.studentId;
  const today = localDate(now, habit.timezone);
  const settled = habit.settledThrough ? dayOf(habit.settledThrough) : addDays(today, -1);
  const rows = await prisma.studyDay.findMany({
    where: { studentId, date: { gte: dbDate(addDays(today, -6)), lte: dbDate(addDays(today, 1)) } },
  });
  const byDay = new Map(rows.map((r) => [dayOf(r.date), r]));
  // Settled days show what was counted (stored goalMet); open days are evaluated with the current goal
  const metOn = (d: string) => {
    const r = byDay.get(d);
    if (!r) return false;
    return d <= settled ? r.goalMet : r.goalMet || goalReached(habit, r);
  };

  // goal days not yet settled (today, or a day "ahead" after a westward timezone change) extend the streak
  let streak = habit.streak;
  for (let d = addDays(settled, 1); d <= addDays(today, 1) && metOn(d); d = addDays(d, 1)) streak++;

  const t = byDay.get(today);
  const last7 = [];
  for (let i = 6; i >= 0; i--) {
    const d = addDays(today, -i);
    last7.push({ date: d, goalMet: metOn(d), frozen: !!byDay.get(d)?.frozen || extraFrozen.has(d) });
  }
  return {
    dailyGoal: { type: habit.goalType as GoalType, value: habit.goalValue },
    timezone: habit.timezone,
    streak,
    bestStreak: Math.max(habit.bestStreak, streak),
    freezes: habit.freezes,
    vacationUntil: habit.vacationUntil ? dayOf(habit.vacationUntil) : null,
    remindersEnabled: habit.remindersEnabled,
    preferredHour: habit.preferredHour,
    reminderHour: await reminderHourOf(prisma, habit),
    today: {
      date: today,
      minutes: Math.floor((t?.seconds || 0) / 60),
      lessonsCompleted: t?.lessonsCompleted || 0,
      quizzesCompleted: t?.quizzesCompleted || 0,
      assignmentsSubmitted: t?.assignmentsSubmitted || 0,
      goalMet: metOn(today),
    },
    last7,
  };
}

// ---------- settings ----------

export type HabitPatch = Partial<{
  dailyGoal: { type: GoalType; value: number };
  timezone: string;
  remindersEnabled: boolean;
  preferredHour: number | null;
  vacationUntil: string | null;
}>;

/** Validates a PUT body. Returns the patch or an error code. */
export function parseHabitPatch(body: unknown, today: string): { patch: HabitPatch } | { error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return { error: 'INVALID_BODY' };
  const b = body as Record<string, unknown>;
  const patch: HabitPatch = {};
  if (b.dailyGoal !== undefined) {
    const g = b.dailyGoal as { type?: unknown; value?: unknown } | null;
    const type = g?.type as GoalType;
    if (!g || typeof g !== 'object' || typeof type !== 'string' || !Object.hasOwn(GOAL_OPTIONS, type)
      || !(GOAL_OPTIONS[type] as readonly number[]).includes(g.value as number)) {
      return { error: 'INVALID_DAILY_GOAL' };
    }
    patch.dailyGoal = { type, value: g.value as number };
  }
  if (b.timezone !== undefined) {
    if (!isValidTimeZone(b.timezone)) return { error: 'INVALID_TIMEZONE' };
    patch.timezone = b.timezone;
  }
  if (b.remindersEnabled !== undefined) {
    if (typeof b.remindersEnabled !== 'boolean') return { error: 'INVALID_REMINDERS_ENABLED' };
    patch.remindersEnabled = b.remindersEnabled;
  }
  if (b.preferredHour !== undefined) {
    if (b.preferredHour !== null && !(Number.isInteger(b.preferredHour) && (b.preferredHour as number) >= 0 && (b.preferredHour as number) <= 23)) {
      return { error: 'INVALID_PREFERRED_HOUR' };
    }
    patch.preferredHour = b.preferredHour as number | null;
  }
  if (b.vacationUntil !== undefined) {
    if (b.vacationUntil !== null && !(isDay(b.vacationUntil) && b.vacationUntil >= today && b.vacationUntil <= addDays(today, MAX_VACATION_DAYS))) {
      return { error: 'INVALID_VACATION_UNTIL' };
    }
    patch.vacationUntil = b.vacationUntil as string | null;
  }
  return { patch };
}

export async function updateHabit(prisma: PrismaClient, studentId: string, patch: HabitPatch, now: Date = new Date()) {
  // Settle with the old timezone first, so the past days keep the dates they were studied on
  const habit = await settleHabit(prisma, await ensureHabit(prisma, studentId, now), now);
  const data: Prisma.StudentHabitUpdateInput = {};
  if (patch.dailyGoal) { data.goalType = patch.dailyGoal.type; data.goalValue = patch.dailyGoal.value; }
  if (patch.timezone !== undefined) data.timezone = patch.timezone;
  if (patch.remindersEnabled !== undefined) data.remindersEnabled = patch.remindersEnabled;
  if (patch.preferredHour !== undefined) data.preferredHour = patch.preferredHour;
  if (patch.vacationUntil !== undefined) data.vacationUntil = patch.vacationUntil ? dbDate(patch.vacationUntil) : null;
  if (!Object.keys(data).length) return habitView(prisma, studentId, now);
  if (patch.timezone !== undefined && patch.timezone !== habit.timezone && habit.settledThrough) {
    // Moving west can make "today" in the new zone a day that is already settled (e.g. a habit created
    // at 01:00 Baku = 22:00 the day before in Berlin). Those days are handed back to the new zone when
    // they contributed nothing yet (no goal met, no freeze), so today's study still counts.
    const newYesterday = addDays(localDate(now, patch.timezone), -1);
    const settled = dayOf(habit.settledThrough);
    if (settled > newYesterday) {
      const counted = await prisma.studyDay.count({
        where: { studentId, date: { gt: dbDate(newYesterday), lte: dbDate(settled) }, OR: [{ goalMet: true }, { frozen: true }] },
      });
      if (counted === 0) data.settledThrough = dbDate(newYesterday);
    }
  }
  const updated = await prisma.studentHabit.update({ where: { id: habit.id }, data });
  // a goal that is already reached today with the new setting counts at once (sticky goalMet)
  if (patch.dailyGoal) {
    const row = await prisma.studyDay.findUnique({
      where: { studentId_date: { studentId, date: dbDate(localDate(now, updated.timezone)) } },
    });
    if (row && !row.goalMet && goalReached(updated, row)) {
      await prisma.studyDay.update({ where: { id: row.id }, data: { goalMet: true } });
    }
  }
  return habitView(prisma, studentId, now);
}

// ---------- smart reminders (job every 15 min) ----------

/**
 * Daily-goal reminder push: at most one per local day, only when today's goal is not met yet, at the
 * preferred hour (or the usual study hour), never on vacation or with reminders off, only for students
 * with the app installed (a DeviceToken). Idempotent: the day is claimed via lastReminderDate.
 */
export async function runStreakReminderJob(prisma: PrismaClient, now: Date = new Date()) {
  const devices = await prisma.deviceToken.findMany({ where: { userType: 'student' }, select: { userId: true }, distinct: ['userId'] });
  if (!devices.length) return 0;
  const habits = await prisma.studentHabit.findMany({
    where: { remindersEnabled: true, studentId: { in: devices.map((d) => d.userId) }, student: { isActive: true } },
  });
  // usual study hours of everybody without a preferred hour, in one query (last 14 study days each)
  const needUsual = habits.filter((h) => h.preferredHour === null).map((h) => h.studentId);
  const recent = needUsual.length
    ? await prisma.studyDay.findMany({
        where: { studentId: { in: needUsual }, firstActivityAt: { not: null }, date: { gte: dbDate(addDays(localDate(now, DEFAULT_TIMEZONE), -60)) } },
        orderBy: { date: 'desc' },
        select: { studentId: true, firstActivityAt: true },
      })
    : [];
  const byStudent = new Map<string, Array<{ firstActivityAt: Date | null }>>();
  for (const r of recent) {
    const list = byStudent.get(r.studentId) ?? [];
    if (list.length < 14) list.push(r);
    byStudent.set(r.studentId, list);
  }
  let sent = 0;
  for (const h of habits) {
    const today = localDate(now, h.timezone);
    if (h.lastReminderDate && dayOf(h.lastReminderDate) === today) continue;
    if (h.vacationUntil && dayOf(h.vacationUntil) >= today) continue;
    const hour = h.preferredHour ?? usualHourFrom(byStudent.get(h.studentId) ?? [], h.timezone) ?? DEFAULT_REMINDER_HOUR;
    if (localHour(now, h.timezone) !== hour) continue;
    const view = await habitView(prisma, h.studentId, now);
    if (view.today.goalMet || !view.remindersEnabled) continue;
    const claim = await prisma.studentHabit.updateMany({
      where: { id: h.id, OR: [{ lastReminderDate: null }, { lastReminderDate: { not: dbDate(today) } }] },
      data: { lastReminderDate: dbDate(today) },
    });
    if (claim.count !== 1) continue;
    await notify(prisma, {
      recipients: [{ userId: h.studentId, userType: 'student' }],
      type: 'SYSTEM',
      title: 'Daily goal reminder',
      message: view.streak > 0
        ? `Today's goal is not done yet — keep your ${view.streak}-day streak`
        : "Today's goal is not done yet — a few minutes start a streak",
      link: '/lms/student',
      push: view.streak > 0 ? { key: 'STREAK_REMINDER', params: { streak: view.streak } } : { key: 'STREAK_REMINDER_START' },
    });
    sent++;
  }
  return sent;
}

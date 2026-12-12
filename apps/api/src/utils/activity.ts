import type { PrismaClient } from '@prisma/client';

/** LMS sections a ping can be attributed to. Anything else is stored as "other". */
export const ACTIVITY_SECTIONS = ['dashboard', 'courses', 'lesson', 'quizzes', 'practice', 'ai-tutor', 'other'] as const;
export type ActivitySection = typeof ACTIVITY_SECTIONS[number];

/** Max seconds (active + passive) credited per ping. */
export const MAX_SECONDS_PER_PING = 75;
/** Pings closer than this to the previous one are credited at most the wall-clock time since it. */
export const MIN_PING_INTERVAL_SEC = 45;

const TZ = 'Asia/Baku';

/** YYYY-MM-DD of `d` in Asia/Baku. */
export function bakuDateString(d: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', { timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit' }).format(d);
}

/** The Baku calendar day of `d` as a Date at 00:00 UTC (what Prisma stores into a @db.Date column). */
export function bakuDay(d: Date = new Date()): Date {
  return new Date(`${bakuDateString(d)}T00:00:00.000Z`);
}

/** Baku day `days` days before today (0 = today). */
export function bakuDayOffset(days: number, now: Date = new Date()): Date {
  const today = bakuDay(now);
  return new Date(today.getTime() - days * 86400_000);
}

type AP = { a: number; p: number };
export type APMap = Record<string, AP>;

export function asApMap(v: unknown): APMap {
  if (!v || typeof v !== 'object' || Array.isArray(v)) return {};
  const out: APMap = {};
  for (const [k, raw] of Object.entries(v as Record<string, any>)) {
    out[k] = { a: Number(raw?.a) || 0, p: Number(raw?.p) || 0 };
  }
  return out;
}

export function addAp(map: APMap, key: string, a: number, p: number) {
  const cur = map[key] || { a: 0, p: 0 };
  map[key] = { a: cur.a + a, p: cur.p + p };
}

export interface ActivityTotals { active: number; passive: number; total: number }
const tot = (active: number, passive: number): ActivityTotals => ({ active, passive, total: active + passive });

/** 7-day totals and last visit for a set of students (for list columns). */
export async function activitySummaryFor(prisma: PrismaClient, studentIds: string[]) {
  const result = new Map<string, { last7: ActivityTotals; lastSeenAt: Date | null }>();
  if (studentIds.length === 0) return result;
  const since = bakuDayOffset(6);
  const [week, last] = await Promise.all([
    prisma.studentActivity.groupBy({
      by: ['studentId'],
      where: { studentId: { in: studentIds }, date: { gte: since } },
      _sum: { activeSeconds: true, passiveSeconds: true },
    }),
    prisma.studentActivity.groupBy({
      by: ['studentId'],
      where: { studentId: { in: studentIds } },
      _max: { lastPingAt: true },
    }),
  ]);
  for (const id of studentIds) result.set(id, { last7: tot(0, 0), lastSeenAt: null });
  for (const w of week) {
    result.get(w.studentId)!.last7 = tot(w._sum.activeSeconds || 0, w._sum.passiveSeconds || 0);
  }
  for (const l of last) result.get(l.studentId)!.lastSeenAt = l._max.lastPingAt;
  return result;
}

/** Full activity report of one student: today / 7 / 30 days / all time, 30-day chart, sections, courses. */
export async function activityReport(prisma: PrismaClient, studentId: string) {
  const rows = await prisma.studentActivity.findMany({
    where: { studentId },
    orderBy: { date: 'asc' },
  });
  const todayStr = bakuDateString();
  const d7 = bakuDayOffset(6).getTime();
  const d30 = bakuDayOffset(29).getTime();

  const sum = (filter: (t: number) => boolean) => {
    let a = 0, p = 0;
    for (const r of rows) if (filter(r.date.getTime())) { a += r.activeSeconds; p += r.passiveSeconds; }
    return tot(a, p);
  };

  const byDay = new Map(rows.map((r) => [r.date.toISOString().slice(0, 10), r]));
  const daily: Array<{ date: string; active: number; passive: number }> = [];
  for (let i = 29; i >= 0; i--) {
    const key = bakuDayOffset(i).toISOString().slice(0, 10);
    const r = byDay.get(key);
    daily.push({ date: key, active: r?.activeSeconds || 0, passive: r?.passiveSeconds || 0 });
  }

  const sections30: APMap = {};
  const courses30: APMap = {};
  for (const r of rows) {
    if (r.date.getTime() < d30) continue;
    for (const [k, v] of Object.entries(asApMap(r.pages))) addAp(sections30, k, v.a, v.p);
    for (const [k, v] of Object.entries(asApMap(r.courses))) addAp(courses30, k, v.a, v.p);
  }

  const courseIds = Object.keys(courses30);
  const courseRows = courseIds.length
    ? await prisma.course.findMany({ where: { id: { in: courseIds } }, select: { id: true, titleAz: true, titleRu: true, titleEn: true } })
    : [];
  const courseMap = new Map(courseRows.map((c) => [c.id, c]));

  const lastSeenAt = rows.reduce<Date | null>((m, r) => (r.lastPingAt && (!m || r.lastPingAt > m) ? r.lastPingAt : m), null);

  return {
    today: sum((t) => new Date(t).toISOString().slice(0, 10) === todayStr),
    last7: sum((t) => t >= d7),
    last30: sum((t) => t >= d30),
    allTime: sum(() => true),
    lastSeenAt,
    activeDays30: rows.filter((r) => r.date.getTime() >= d30 && r.activeSeconds + r.passiveSeconds > 0).length,
    daily,
    sections: Object.entries(sections30)
      .map(([section, v]) => ({ section, active: v.a, passive: v.p, total: v.a + v.p }))
      .sort((a, b) => b.total - a.total),
    courses: Object.entries(courses30)
      .map(([courseId, v]) => ({ courseId, course: courseMap.get(courseId) || null, active: v.a, passive: v.p, total: v.a + v.p }))
      .sort((a, b) => b.total - a.total),
  };
}

/** Teacher may see a student when the student is enrolled (any status) in one of the teacher's courses. */
export async function teacherHasStudent(prisma: PrismaClient, teacherId: string, studentId: string) {
  const link = await prisma.studentCourse.findFirst({
    // a self-paced enrollment (Group.selfPaced) does not make the student the teacher's
    where: { studentId, course: { teachers: { some: { teacherId } } }, OR: [{ groupId: null }, { group: { selfPaced: false } }] },
    select: { courseId: true },
  });
  return !!link;
}

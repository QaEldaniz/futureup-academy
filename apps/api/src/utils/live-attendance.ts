import type { PrismaClient } from '@prisma/client';

/**
 * Live-lesson participants and the attendance draft.
 *
 * A student is a participant when their SSE stream of the lesson was open while the session ran (joined after
 * the start, or already on the lesson page when it started). On session end — or on demand — participants are
 * written to the existing Attendance model for the session's date: PRESENT, or LATE when they first joined more
 * than LIVE_LATE_AFTER_MIN minutes after the start. Existing rows are never touched (createMany skipDuplicates
 * on the (student, course, date) unique key), so attendance a teacher already set always wins. The teacher
 * reviews/confirms the draft in the usual attendance page (rows carry the note "… (авто)").
 */

const LATE_AFTER_MS = () => Number(process.env.LIVE_LATE_AFTER_MIN || 10) * 60_000;

export async function markParticipant(prisma: PrismaClient, sessionId: string, studentId: string, at = new Date()) {
  await prisma.liveParticipant.upsert({
    where: { sessionId_studentId: { sessionId, studentId } },
    create: { sessionId, studentId, firstJoinedAt: at, lastSeenAt: at },
    update: { lastSeenAt: at },
  });
}

export async function touchParticipant(prisma: PrismaClient, sessionId: string, studentId: string, extra: { followMs?: number } = {}) {
  await prisma.liveParticipant.updateMany({
    where: { sessionId, studentId },
    data: { lastSeenAt: new Date(), ...(extra.followMs ? { followMs: { increment: Math.round(extra.followMs) } } : {}) },
  });
}

// ---------------------------------------------------------------------------------------------
// Following time (report): in memory while connected, added to LiveParticipant.followMs on stop.
// ---------------------------------------------------------------------------------------------
const followSince = new Map<string, number>();
const fkey = (sessionId: string, studentId: string) => `${sessionId}:${studentId}`;

export function followStart(sessionId: string, studentId: string) {
  const k = fkey(sessionId, studentId);
  if (!followSince.has(k)) followSince.set(k, Date.now());
}

export async function followStop(prisma: PrismaClient, sessionId: string, studentId: string) {
  const k = fkey(sessionId, studentId);
  const since = followSince.get(k);
  if (since === undefined) return;
  followSince.delete(k);
  await touchParticipant(prisma, sessionId, studentId, { followMs: Date.now() - since });
}

export async function followStopAll(prisma: PrismaClient, sessionId: string) {
  for (const k of [...followSince.keys()]) {
    if (k.startsWith(`${sessionId}:`)) await followStop(prisma, sessionId, k.slice(sessionId.length + 1));
  }
}

const hhmm = (d: Date) => `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;

export async function draftAttendance(prisma: PrismaClient, sessionId: string) {
  const s = await prisma.liveSession.findUnique({ where: { id: sessionId } });
  if (!s) return { created: 0, skipped: 0 };
  const participants = await prisma.liveParticipant.findMany({ where: { sessionId } });
  if (!participants.length) return { created: 0, skipped: 0 };
  // Only students still enrolled in the course (attendance UI lists enrollments)
  const enrolled = new Set((await prisma.studentCourse.findMany({
    where: { courseId: s.courseId, studentId: { in: participants.map((p) => p.studentId) }, status: { not: 'DROPPED' } },
    select: { studentId: true },
  })).map((e) => e.studentId));
  // Same date convention as POST /api/teacher/courses/:courseId/attendance (server-local midnight)
  const date = new Date(s.startedAt);
  date.setHours(0, 0, 0, 0);
  const rows = participants.filter((p) => enrolled.has(p.studentId)).map((p) => {
    const late = p.firstJoinedAt.getTime() - s.startedAt.getTime() > LATE_AFTER_MS();
    return {
      studentId: p.studentId,
      courseId: s.courseId,
      groupId: s.groupId,
      teacherId: s.actorType === 'teacher' ? s.actorId : null,
      date,
      status: (late ? 'LATE' : 'PRESENT') as 'LATE' | 'PRESENT',
      note: `Живой урок: вход в ${hhmm(p.firstJoinedAt)} (авто)`,
    };
  });
  const res = await prisma.attendance.createMany({ data: rows, skipDuplicates: true });
  return { created: res.count, skipped: rows.length - res.count };
}

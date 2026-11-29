import type { FastifyInstance } from 'fastify';
import { studentAccess, ensureDefaultGroup, defaultGroupId } from './lesson-access.js';

/**
 * Who may do what in a live lesson / with lesson recordings:
 * - staff = an admin (any admin role may read; writes are limited to ADMIN/SUPER_ADMIN by adminOrTeacherAuth)
 *   or a teacher of the course (TeacherCourse);
 * - a student = enrolled in the course (not DROPPED), the lesson published and opened for the student's group;
 *   the student sees only the live session / recordings of that group.
 */

export type Viewer =
  | { kind: 'staff'; userId: string; userType: 'admin' | 'teacher' }
  | { kind: 'student'; userId: string; groupId: string };

export async function isCourseStaff(server: FastifyInstance, user: { id: string; type: string }, courseId: string) {
  if (user.type === 'admin') return true;
  if (user.type !== 'teacher') return false;
  const tc = await server.prisma.teacherCourse.findUnique({
    where: { teacherId_courseId: { teacherId: user.id, courseId } },
    select: { teacherId: true },
  });
  return !!tc;
}

/** Group of the student for this lesson when they may see it; null = no access. */
export async function studentLessonGroup(server: FastifyInstance, studentId: string, lesson: { id: string; courseId: string; isPublished: boolean }) {
  if (!lesson.isPublished) return null;
  const enr = await server.prisma.studentCourse.findUnique({
    where: { studentId_courseId: { studentId, courseId: lesson.courseId } },
    select: { status: true },
  });
  if (!enr || enr.status === 'DROPPED') return null;
  const access = await studentAccess(server.prisma, studentId, lesson.courseId);
  if (!access.openIds.has(lesson.id)) return null;
  return access.groupId;
}

/** Resolves the viewer of a lesson; null = 403. */
export async function lessonViewer(
  server: FastifyInstance,
  user: { id: string; type: string },
  lesson: { id: string; courseId: string; isPublished: boolean },
): Promise<Viewer | null> {
  if (user.type === 'admin' || user.type === 'teacher') {
    return (await isCourseStaff(server, user, lesson.courseId))
      ? { kind: 'staff', userId: user.id, userType: user.type }
      : null;
  }
  if (user.type === 'student') {
    const groupId = await studentLessonGroup(server, user.id, lesson);
    return groupId ? { kind: 'student', userId: user.id, groupId } : null;
  }
  return null;
}

/** A group id of the course from a client value ("default" = the course default group); null when foreign. */
export async function resolveCourseGroup(server: FastifyInstance, courseId: string, raw: unknown): Promise<string | null> {
  if (typeof raw !== 'string' || !raw || raw.length > 64) return null;
  if (raw === 'default' || raw === defaultGroupId(courseId)) return (await ensureDefaultGroup(server.prisma, courseId)).id;
  const g = await server.prisma.group.findFirst({ where: { id: raw, courseId }, select: { id: true } });
  return g?.id ?? null;
}

export async function actorName(server: FastifyInstance, actorId: string, actorType: string) {
  if (actorType === 'teacher') {
    const t = await server.prisma.teacher.findUnique({ where: { id: actorId }, select: { nameAz: true, nameRu: true, nameEn: true } });
    return t ? { az: t.nameAz, ru: t.nameRu, en: t.nameEn } : null;
  }
  const u = await server.prisma.user.findUnique({ where: { id: actorId }, select: { name: true } });
  return u ? { az: u.name, ru: u.name, en: u.name } : null;
}

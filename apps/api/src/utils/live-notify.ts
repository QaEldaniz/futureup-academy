import type { PrismaClient } from '@prisma/client';
import { defaultGroupId } from './lesson-access.js';

/**
 * «Урок начался» — in-app notification to the students of the group when a live session starts.
 * Kept as one small call site: when utils/notify.ts (push + in-app) lands on main, replace the
 * createMany below with its group helper.
 */
export async function notifyLiveStarted(
  prisma: PrismaClient,
  p: { courseId: string; groupId: string; lessonId: string; lessonTitle: { az: string; ru: string; en: string }; teacherName?: string | null },
) {
  const isDefault = p.groupId === defaultGroupId(p.courseId);
  const enrollments = await prisma.studentCourse.findMany({
    where: {
      courseId: p.courseId,
      status: 'ACTIVE',
      ...(isDefault
        ? { OR: [{ groupId: null }, { groupId: p.groupId }, { group: { courseId: { not: p.courseId } } }] }
        : { groupId: p.groupId }),
    },
    select: { studentId: true },
  });
  if (!enrollments.length) return 0;
  const who = p.teacherName ? ` — ${p.teacherName}` : '';
  await prisma.notification.createMany({
    data: enrollments.map((e) => ({
      userId: e.studentId,
      userType: 'student',
      type: 'COURSE_UPDATE' as const,
      title: 'Dərs başladı · Урок начался · Lesson started',
      message: `${p.lessonTitle.az || p.lessonTitle.ru} / ${p.lessonTitle.ru || p.lessonTitle.az}${who}`,
      link: `/lms/student/courses/${p.courseId}/lessons/${p.lessonId}`,
    })),
  });
  return enrollments.length;
}

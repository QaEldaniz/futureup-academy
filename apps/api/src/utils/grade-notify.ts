import type { PrismaClient } from '@prisma/client';
import { notify } from './notify.js';
import { awardXP } from './gamification.js';
import { sendEmail, emailAssignmentGraded } from './email.js';

/**
 * What happens after a submission is graded or returned for revision — by a teacher / admin
 * (PUT /api/assignments/submissions/:id/grade) or by the AI grader (services/ai-grading.ts):
 * - RETURNED: bell + push to the student only;
 * - GRADED: bell + push, XP for ≥ 80 %, e-mail to the student, bell to the parents.
 */
export async function notifySubmissionGraded(
  prisma: PrismaClient,
  s: {
    studentId: string;
    studentName: string;
    assignment: { id: string; title: string; courseId: string; maxScore: number };
    grade: number | null;
    feedback: string | null;
    returned: boolean;
  },
) {
  const { assignment: a } = s;
  const studentLink = `/lms/student/courses/${a.courseId}/assignments?assignment=${a.id}`;
  if (s.returned) {
    await notify(prisma, {
      recipients: [{ userId: s.studentId, userType: 'student' }],
      type: 'ASSIGNMENT_GRADED',
      title: 'Assignment Returned',
      message: `Your submission for "${a.title}" was returned for revision`,
      link: studentLink,
      push: { key: 'ASSIGNMENT_RETURNED', params: { title: a.title } },
    });
    return;
  }
  const grade = s.grade ?? 0;
  await notify(prisma, {
    recipients: [{ userId: s.studentId, userType: 'student' }],
    type: 'ASSIGNMENT_GRADED',
    title: 'Assignment Graded',
    message: `Your submission for "${a.title}" has been graded: ${grade}/${a.maxScore}`,
    link: studentLink,
    push: { key: 'ASSIGNMENT_GRADED', params: { title: a.title, grade, maxScore: a.maxScore } },
  });

  // XP for a high grade (≥80%)
  if (a.maxScore > 0 && (grade / a.maxScore) * 100 >= 80) {
    awardXP(s.studentId, 25, 'assignment_high_grade', a.id).catch(() => {});
  }

  const studentFull = await prisma.student.findUnique({
    where: { id: s.studentId },
    select: { email: true, name: true, emailNotifications: true },
  });
  if (studentFull?.emailNotifications) {
    const { subject, html } = emailAssignmentGraded(studentFull.name, a.title, grade, a.maxScore, s.feedback || undefined);
    sendEmail(studentFull.email, subject, html).catch(() => {});
  }

  const parentLinks = await prisma.studentParent.findMany({ where: { studentId: s.studentId }, select: { parentId: true } });
  if (parentLinks.length > 0) {
    await notify(prisma, {
      recipients: parentLinks.map((pl) => ({ userId: pl.parentId, userType: 'parent' })),
      type: 'ASSIGNMENT_GRADED',
      title: 'Assignment Graded',
      message: `${s.studentName}'s submission for "${a.title}" has been graded: ${grade}/${a.maxScore}`,
      link: `/lms/parent`,
      inApp: { key: 'CHILD_ASSIGNMENT_GRADED', params: { student: s.studentName, title: a.title, grade, maxScore: a.maxScore } },
    });
  }
}

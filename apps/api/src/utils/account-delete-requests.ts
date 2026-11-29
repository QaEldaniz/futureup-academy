import { Prisma, type PrismaClient } from '@prisma/client';

/**
 * Account deletion requests of students (model AccountDeleteRequest).
 * Written by POST /api/student/account/delete-request, processed by an admin at /admin/mobile
 * (routes/admin-mobile.routes.ts). Processing only records what was done: the data is deleted or
 * anonymised by hand under the school's rules, never automatically.
 */

export const MAX_DELETE_NOTE = 1000;

/**
 * Records the request. At most one open (PENDING) request per student: a repeated request keeps the
 * first one (its date and reason); after the previous one was processed, a new one is opened.
 */
export async function recordDeleteRequest(
  prisma: PrismaClient,
  student: { id: string; name: string; email: string },
  reason: string,
) {
  const where = { pendingStudentId: student.id };
  try {
    return await prisma.accountDeleteRequest.upsert({
      where,
      create: {
        studentId: student.id,
        pendingStudentId: student.id,
        email: student.email,
        name: student.name,
        reason: reason || null,
      },
      update: {},
    });
  } catch (err) {
    // two requests at once: the other one opened it
    if (err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002') {
      return prisma.accountDeleteRequest.findUniqueOrThrow({ where });
    }
    throw err;
  }
}

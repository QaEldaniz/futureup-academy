import type { Prisma } from '@prisma/client';

/** Filter for "real" students in reports (CEO dashboard, payments, grades): test accounts are excluded. */
export function realStudentWhere(): Prisma.StudentWhereInput {
  return { isTest: false };
}

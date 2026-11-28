import type { Prisma } from '@prisma/client';

/**
 * Filter for "real" students in reports (CEO dashboard, payments, grades).
 *
 * TODO isTest: once `Student.isTest Boolean @default(false)` lands (separate change), return
 * `{ isTest: false }` here — every CEO / payments list goes through this one helper.
 */
export function realStudentWhere(): Prisma.StudentWhereInput {
  return {};
}

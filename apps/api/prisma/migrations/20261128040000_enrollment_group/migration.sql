-- Group membership per enrollment (StudentCourse.groupId) instead of a single Student.groupId.

-- AlterTable
ALTER TABLE "student_courses" ADD COLUMN "groupId" TEXT;

-- CreateIndex
CREATE INDEX "student_courses_groupId_idx" ON "student_courses"("groupId");

-- AddForeignKey
ALTER TABLE "student_courses" ADD CONSTRAINT "student_courses_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Data: keep existing memberships — where Student.groupId points to a (non-default) group of the enrolled course
UPDATE "student_courses" sc
SET "groupId" = s."groupId"
FROM "students" s
JOIN "groups" g ON g."id" = s."groupId"
WHERE sc."studentId" = s."id"
  AND g."courseId" = sc."courseId"
  AND g."isDefault" = false;

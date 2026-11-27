-- AlterTable
ALTER TABLE "lessons" ADD COLUMN     "teacherGuide" TEXT;

-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "lessonId" TEXT;

-- AlterTable
ALTER TABLE "quizzes" ADD COLUMN     "lessonId" TEXT;

-- CreateIndex
CREATE INDEX "assignments_lessonId_idx" ON "assignments"("lessonId");

-- CreateIndex
CREATE INDEX "quizzes_lessonId_idx" ON "quizzes"("lessonId");

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quizzes" ADD CONSTRAINT "quizzes_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;


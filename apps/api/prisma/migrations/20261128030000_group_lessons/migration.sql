-- Per-group lesson order/access (teacher opens lessons for a group) + module-trainer question source lesson.

-- AlterTable
ALTER TABLE "groups" ADD COLUMN     "isDefault" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "quiz_questions" ADD COLUMN     "sourceLessonId" TEXT;

-- CreateTable
CREATE TABLE "group_lessons" (
    "groupId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3),
    "openedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "group_lessons_pkey" PRIMARY KEY ("groupId","lessonId")
);

-- CreateTable
CREATE TABLE "group_quiz_access" (
    "groupId" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3),
    "openedById" TEXT,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "group_quiz_access_pkey" PRIMARY KEY ("groupId","quizId")
);

-- CreateIndex
CREATE INDEX "group_lessons_lessonId_idx" ON "group_lessons"("lessonId");

-- CreateIndex
CREATE INDEX "group_quiz_access_quizId_idx" ON "group_quiz_access"("quizId");

-- CreateIndex
CREATE INDEX "quiz_questions_sourceLessonId_idx" ON "quiz_questions"("sourceLessonId");

-- AddForeignKey
ALTER TABLE "group_lessons" ADD CONSTRAINT "group_lessons_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_lessons" ADD CONSTRAINT "group_lessons_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_quiz_access" ADD CONSTRAINT "group_quiz_access_groupId_fkey" FOREIGN KEY ("groupId") REFERENCES "groups"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "group_quiz_access" ADD CONSTRAINT "group_quiz_access_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quiz_questions" ADD CONSTRAINT "quiz_questions_sourceLessonId_fkey" FOREIGN KEY ("sourceLessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

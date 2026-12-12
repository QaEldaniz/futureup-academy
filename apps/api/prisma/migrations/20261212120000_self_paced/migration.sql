-- AlterTable
ALTER TABLE "assignment_submissions" ADD COLUMN     "aiAttemptedAt" TIMESTAMP(3),
ADD COLUMN     "aiAttempts" INTEGER NOT NULL DEFAULT 0,
ADD COLUMN     "aiGradeMeta" JSONB,
ADD COLUMN     "aiState" TEXT,
ADD COLUMN     "gradedByAi" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "gradedById" TEXT,
ADD COLUMN     "gradedByType" TEXT;

-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "soloNote" TEXT;

-- AlterTable
ALTER TABLE "groups" ADD COLUMN     "selfPaced" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "student_lesson_unlocks" (
    "studentId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reason" TEXT NOT NULL DEFAULT 'progress',

    CONSTRAINT "student_lesson_unlocks_pkey" PRIMARY KEY ("studentId","lessonId")
);

-- CreateTable
CREATE TABLE "student_quiz_unlocks" (
    "studentId" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "unlockedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "student_quiz_unlocks_pkey" PRIMARY KEY ("studentId","quizId")
);

-- CreateTable
CREATE TABLE "ai_grading_runs" (
    "id" TEXT NOT NULL,
    "submissionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "model" TEXT NOT NULL,
    "ok" BOOLEAN NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_grading_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_lesson_unlocks_lessonId_idx" ON "student_lesson_unlocks"("lessonId");

-- CreateIndex
CREATE INDEX "student_quiz_unlocks_quizId_idx" ON "student_quiz_unlocks"("quizId");

-- CreateIndex
CREATE INDEX "ai_grading_runs_studentId_createdAt_idx" ON "ai_grading_runs"("studentId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_grading_runs_submissionId_idx" ON "ai_grading_runs"("submissionId");

-- CreateIndex
CREATE INDEX "assignment_submissions_status_aiState_idx" ON "assignment_submissions"("status", "aiState");

-- AddForeignKey
ALTER TABLE "student_lesson_unlocks" ADD CONSTRAINT "student_lesson_unlocks_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_lesson_unlocks" ADD CONSTRAINT "student_lesson_unlocks_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_quiz_unlocks" ADD CONSTRAINT "student_quiz_unlocks_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "student_quiz_unlocks" ADD CONSTRAINT "student_quiz_unlocks_quizId_fkey" FOREIGN KEY ("quizId") REFERENCES "quizzes"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_grading_runs" ADD CONSTRAINT "ai_grading_runs_submissionId_fkey" FOREIGN KEY ("submissionId") REFERENCES "assignment_submissions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_grading_runs" ADD CONSTRAINT "ai_grading_runs_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;


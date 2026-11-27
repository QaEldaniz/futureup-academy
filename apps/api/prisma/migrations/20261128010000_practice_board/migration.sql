-- CreateEnum
CREATE TYPE "QuizKind" AS ENUM ('LESSON', 'PRACTICE', 'EXAM');

-- AlterTable
ALTER TABLE "quizzes" ADD COLUMN     "category" TEXT,
ADD COLUMN     "kind" "QuizKind" NOT NULL DEFAULT 'LESSON',
ADD COLUMN     "questionsPerAttempt" INTEGER;

-- AlterTable
ALTER TABLE "quiz_attempts" ADD COLUMN     "questionIds" JSONB;


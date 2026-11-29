-- AlterTable
ALTER TABLE "lesson_recordings" ADD COLUMN     "aiError" TEXT,
ADD COLUMN     "aiMaterialId" TEXT,
ADD COLUMN     "aiStatus" TEXT,
ADD COLUMN     "aiUpdatedAt" TIMESTAMP(3),
ADD COLUMN     "summary" JSONB,
ADD COLUMN     "transcript" JSONB;


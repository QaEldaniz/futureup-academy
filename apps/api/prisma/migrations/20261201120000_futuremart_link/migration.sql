-- AlterTable
ALTER TABLE "assignments" ADD COLUMN     "taskTemplateId" TEXT;

-- CreateTable
CREATE TABLE "lesson_task_templates" (
    "id" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "level" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "description" TEXT NOT NULL,
    "estimatedMinutes" INTEGER,
    "check" TEXT,
    "source" TEXT NOT NULL,
    "position" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "lesson_task_templates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "bug_reports" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT,
    "tenant" TEXT,
    "release" TEXT,
    "title" TEXT NOT NULL,
    "steps" TEXT NOT NULL,
    "expected" TEXT NOT NULL,
    "actual" TEXT NOT NULL,
    "environment" TEXT,
    "severity" TEXT,
    "priority" TEXT,
    "attachments" TEXT,
    "verdict" TEXT NOT NULL,
    "bugId" TEXT,
    "score" DOUBLE PRECISION,
    "reasons" JSONB,
    "candidates" JSONB,
    "qualityScore" INTEGER,
    "qualityFeedback" JSONB,
    "teacherVerdict" TEXT,
    "teacherBugId" TEXT,
    "teacherNote" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "bug_reports_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "lesson_task_templates_lessonId_source_key" ON "lesson_task_templates"("lessonId", "source");

-- CreateIndex
CREATE INDEX "bug_reports_courseId_createdAt_idx" ON "bug_reports"("courseId", "createdAt");

-- CreateIndex
CREATE INDEX "bug_reports_studentId_courseId_idx" ON "bug_reports"("studentId", "courseId");

-- CreateIndex
CREATE UNIQUE INDEX "assignments_taskTemplateId_key" ON "assignments"("taskTemplateId");

-- AddForeignKey
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_taskTemplateId_fkey" FOREIGN KEY ("taskTemplateId") REFERENCES "lesson_task_templates"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "lesson_task_templates" ADD CONSTRAINT "lesson_task_templates_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "bug_reports" ADD CONSTRAINT "bug_reports_lessonId_fkey" FOREIGN KEY ("lessonId") REFERENCES "lessons"("id") ON DELETE SET NULL ON UPDATE CASCADE;

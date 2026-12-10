-- AlterTable
ALTER TABLE "group_lessons" ADD COLUMN "dueAt" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "assignment_due_reminders" (
    "assignmentId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "dueAt" TIMESTAMP(3) NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "assignment_due_reminders_pkey" PRIMARY KEY ("assignmentId","studentId","dueAt")
);

-- CreateIndex
CREATE INDEX "assignment_due_reminders_studentId_idx" ON "assignment_due_reminders"("studentId");

-- AddForeignKey
ALTER TABLE "assignment_due_reminders" ADD CONSTRAINT "assignment_due_reminders_assignmentId_fkey" FOREIGN KEY ("assignmentId") REFERENCES "assignments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "assignment_due_reminders" ADD CONSTRAINT "assignment_due_reminders_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Backfill per-group deadlines (timestamps are stored as UTC without time zone; Asia/Baku = UTC+4, no DST).
-- Lessons opened within the last 14 days: greatest(openedAt + 7 days, now + 3 days), moved to 23:59:59 Baku
-- of that day, so no student becomes overdue the moment this ships. Lessons opened earlier stay NULL
-- (no deadline; the teacher can set one in «Уроки группы»). Closed lessons stay NULL.
UPDATE "group_lessons"
SET "dueAt" = date_trunc('day', GREATEST("openedAt" + INTERVAL '7 days', (now() AT TIME ZONE 'UTC') + INTERVAL '3 days') + INTERVAL '4 hours')
              + INTERVAL '23 hours 59 minutes 59 seconds' - INTERVAL '4 hours'
WHERE "openedAt" IS NOT NULL
  AND "dueAt" IS NULL
  AND "openedAt" >= (now() AT TIME ZONE 'UTC') - INTERVAL '14 days';

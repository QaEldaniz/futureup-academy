-- Test teachers (LMS QA accounts) are hidden from students.
ALTER TABLE "teachers" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;

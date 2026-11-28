-- Test student accounts: full LMS access, excluded from all statistics and staff lists.

-- AlterTable
ALTER TABLE "students" ADD COLUMN "isTest" BOOLEAN NOT NULL DEFAULT false;

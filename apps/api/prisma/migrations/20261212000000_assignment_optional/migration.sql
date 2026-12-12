-- AlterTable
ALTER TABLE "assignments" ADD COLUMN "isOptional" BOOLEAN NOT NULL DEFAULT false;

-- Backfill: assignments issued from the FutureMart task bank («Выдать группе») are extra work
UPDATE "assignments" SET "isOptional" = true WHERE "taskTemplateId" IS NOT NULL;

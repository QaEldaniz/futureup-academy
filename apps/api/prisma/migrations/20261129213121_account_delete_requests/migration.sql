-- CreateEnum
CREATE TYPE "AccountDeleteRequestStatus" AS ENUM ('PENDING', 'PROCESSED');

-- CreateTable
CREATE TABLE "account_delete_requests" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "reason" TEXT,
    "status" "AccountDeleteRequestStatus" NOT NULL DEFAULT 'PENDING',
    "pendingStudentId" TEXT,
    "processedAt" TIMESTAMP(3),
    "processedById" TEXT,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "account_delete_requests_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "account_delete_requests_pendingStudentId_key" ON "account_delete_requests"("pendingStudentId");

-- CreateIndex
CREATE INDEX "account_delete_requests_status_createdAt_idx" ON "account_delete_requests"("status", "createdAt");

-- CreateIndex
CREATE INDEX "account_delete_requests_studentId_idx" ON "account_delete_requests"("studentId");

-- Backfill: requests made before this table existed (the endpoint only wrote the audit event then).
-- One open request per student whose account is still deactivated, with the reason of the first request.
INSERT INTO "account_delete_requests" ("id", "studentId", "email", "name", "reason", "status", "pendingStudentId", "createdAt", "updatedAt")
SELECT DISTINCT ON (a."userId")
    'adr_' || a."id", a."userId", s."email", s."name", NULLIF(BTRIM(a."metadata"->>'reason'), ''),
    'PENDING', a."userId", a."createdAt", CURRENT_TIMESTAMP
FROM "audit_logs" a
JOIN "students" s ON s."id" = a."userId"
WHERE a."event" = 'ACCOUNT_DELETE_REQUESTED' AND a."userType" = 'student' AND s."isActive" = false
ORDER BY a."userId", a."createdAt" ASC;

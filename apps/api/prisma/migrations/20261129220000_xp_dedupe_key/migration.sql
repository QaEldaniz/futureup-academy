-- New nullable column: existing rows stay NULL and NULLs never conflict in a unique index,
-- so this is safe even where old duplicate XP rows exist.

-- AlterTable
ALTER TABLE "xp_transactions" ADD COLUMN     "dedupeKey" TEXT;

-- CreateIndex
CREATE UNIQUE INDEX "xp_transactions_studentId_dedupeKey_key" ON "xp_transactions"("studentId", "dedupeKey");

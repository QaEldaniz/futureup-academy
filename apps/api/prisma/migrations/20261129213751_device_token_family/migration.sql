-- AlterTable
ALTER TABLE "device_tokens" ADD COLUMN     "family" TEXT;

-- CreateIndex
CREATE INDEX "device_tokens_family_idx" ON "device_tokens"("family");

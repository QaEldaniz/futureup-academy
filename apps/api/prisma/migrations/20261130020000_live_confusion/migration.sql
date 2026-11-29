-- CreateTable
CREATE TABLE "live_confusions" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "slide" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "live_confusions_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "live_confusions_sessionId_slide_idx" ON "live_confusions"("sessionId", "slide");

-- CreateIndex
CREATE UNIQUE INDEX "live_confusions_sessionId_studentId_slide_key" ON "live_confusions"("sessionId", "studentId", "slide");

-- AddForeignKey
ALTER TABLE "live_confusions" ADD CONSTRAINT "live_confusions_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "live_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- CreateTable
CREATE TABLE "live_questions" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "slide" INTEGER NOT NULL,
    "text" TEXT NOT NULL,
    "answer" TEXT,
    "answeredAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "live_questions_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "recording_bookmarks" (
    "id" TEXT NOT NULL,
    "recordingId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userType" TEXT NOT NULL,
    "t" INTEGER NOT NULL,
    "note" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "recording_bookmarks_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "live_questions_sessionId_idx" ON "live_questions"("sessionId");

-- CreateIndex
CREATE INDEX "recording_bookmarks_recordingId_userId_idx" ON "recording_bookmarks"("recordingId", "userId");

-- AddForeignKey
ALTER TABLE "live_questions" ADD CONSTRAINT "live_questions_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "live_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "recording_bookmarks" ADD CONSTRAINT "recording_bookmarks_recordingId_fkey" FOREIGN KEY ("recordingId") REFERENCES "lesson_recordings"("id") ON DELETE CASCADE ON UPDATE CASCADE;


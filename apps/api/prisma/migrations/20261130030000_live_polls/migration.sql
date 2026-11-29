-- CreateTable
CREATE TABLE "live_polls" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT NOT NULL,
    "question" TEXT NOT NULL,
    "options" JSONB NOT NULL,
    "multiple" BOOLEAN NOT NULL DEFAULT false,
    "correct" JSONB,
    "xp" INTEGER NOT NULL DEFAULT 10,
    "slide" INTEGER,
    "status" TEXT NOT NULL DEFAULT 'OPEN',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "closedAt" TIMESTAMP(3),

    CONSTRAINT "live_polls_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "live_poll_answers" (
    "pollId" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "optionIds" JSONB NOT NULL,
    "correct" BOOLEAN,
    "xpAwarded" INTEGER NOT NULL DEFAULT 0,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "live_poll_answers_pkey" PRIMARY KEY ("pollId","studentId")
);

-- CreateIndex
CREATE INDEX "live_polls_sessionId_idx" ON "live_polls"("sessionId");

-- AddForeignKey
ALTER TABLE "live_polls" ADD CONSTRAINT "live_polls_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "live_sessions"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "live_poll_answers" ADD CONSTRAINT "live_poll_answers_pollId_fkey" FOREIGN KEY ("pollId") REFERENCES "live_polls"("id") ON DELETE CASCADE ON UPDATE CASCADE;


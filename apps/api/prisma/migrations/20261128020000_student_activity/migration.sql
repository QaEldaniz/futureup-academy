-- AlterTable
ALTER TABLE "student_parents" ADD COLUMN     "aiChatsAccessAt" TIMESTAMP(3),
ADD COLUMN     "aiChatsAccessById" TEXT,
ADD COLUMN     "canViewAiChats" BOOLEAN NOT NULL DEFAULT false;

-- AlterTable
ALTER TABLE "ai_chat_sessions" ADD COLUMN     "clearedAt" TIMESTAMP(3),
ADD COLUMN     "clearedIndex" INTEGER NOT NULL DEFAULT 0;

-- CreateTable
CREATE TABLE "student_activity" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "activeSeconds" INTEGER NOT NULL DEFAULT 0,
    "passiveSeconds" INTEGER NOT NULL DEFAULT 0,
    "lastPingAt" TIMESTAMP(3),
    "pages" JSONB,
    "courses" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "student_activity_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "activity_events" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userType" TEXT NOT NULL,
    "sessionId" TEXT,
    "type" TEXT NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'client',
    "path" TEXT,
    "target" TEXT,
    "courseId" TEXT,
    "lessonId" TEXT,
    "quizId" TEXT,
    "assignmentId" TEXT,
    "meta" JSONB,
    "clientTs" TIMESTAMP(3),
    "ip" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "activity_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_chat_messages" (
    "id" TEXT NOT NULL,
    "sessionId" TEXT,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT,
    "assignmentId" TEXT,
    "role" TEXT NOT NULL,
    "content" TEXT NOT NULL,
    "model" TEXT,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "error" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_chat_messages_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "student_activity_date_idx" ON "student_activity"("date");

-- CreateIndex
CREATE UNIQUE INDEX "student_activity_studentId_date_key" ON "student_activity"("studentId", "date");

-- CreateIndex
CREATE INDEX "activity_events_userId_createdAt_idx" ON "activity_events"("userId", "createdAt");

-- CreateIndex
CREATE INDEX "activity_events_courseId_createdAt_idx" ON "activity_events"("courseId", "createdAt");

-- CreateIndex
CREATE INDEX "activity_events_type_createdAt_idx" ON "activity_events"("type", "createdAt");

-- CreateIndex
CREATE INDEX "ai_chat_messages_studentId_courseId_createdAt_idx" ON "ai_chat_messages"("studentId", "courseId", "createdAt");

-- CreateIndex
CREATE INDEX "ai_chat_messages_courseId_lessonId_idx" ON "ai_chat_messages"("courseId", "lessonId");

-- CreateIndex
CREATE INDEX "ai_chat_messages_courseId_createdAt_idx" ON "ai_chat_messages"("courseId", "createdAt");

-- AddForeignKey
ALTER TABLE "student_activity" ADD CONSTRAINT "student_activity_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_chat_messages" ADD CONSTRAINT "ai_chat_messages_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "ai_chat_sessions"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_chat_messages" ADD CONSTRAINT "ai_chat_messages_studentId_fkey" FOREIGN KEY ("studentId") REFERENCES "students"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_chat_messages" ADD CONSTRAINT "ai_chat_messages_courseId_fkey" FOREIGN KEY ("courseId") REFERENCES "courses"("id") ON DELETE CASCADE ON UPDATE CASCADE;


-- Backfill: copy the existing AI-tutor conversations (ai_chat_sessions.messages JSON) into the
-- append-only ai_chat_messages log, keeping order and the original timestamps. Deterministic ids
-- (mig_<session>_<index>) so migrated rows are recognisable; the JSON column is left untouched.
INSERT INTO "ai_chat_messages" ("id", "sessionId", "studentId", "courseId", "lessonId", "role", "content", "createdAt")
SELECT
    'mig_' || s."id" || '_' || m.idx,
    s."id",
    s."studentId",
    s."courseId",
    NULL, -- the session only remembers its latest lesson, so per-message lesson is unknown
    COALESCE(m.msg->>'role', 'user'),
    COALESCE(m.msg->>'content', ''),
    COALESCE(
        CASE WHEN (m.msg->>'timestamp') ~ '^\d{4}-\d{2}-\d{2}T' THEN (m.msg->>'timestamp')::timestamptz AT TIME ZONE 'UTC' END,
        s."createdAt"
    )
FROM "ai_chat_sessions" s
CROSS JOIN LATERAL jsonb_array_elements(
    CASE WHEN jsonb_typeof(s."messages") = 'array' THEN s."messages" ELSE '[]'::jsonb END
) WITH ORDINALITY AS m(msg, idx);

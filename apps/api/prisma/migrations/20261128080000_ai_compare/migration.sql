-- AI model comparison («Сравнение ИИ»): blind rating of AI-tutor answers by teachers / CEO / admins. Not student data.

-- CreateTable
CREATE TABLE "ai_compare_runs" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "userType" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT,
    "question" TEXT NOT NULL,
    "locale" VARCHAR(5) NOT NULL,
    "source" TEXT NOT NULL DEFAULT 'api',
    "promptChars" INTEGER,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ai_compare_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_compare_answers" (
    "id" TEXT NOT NULL,
    "runId" TEXT NOT NULL,
    "label" VARCHAR(1) NOT NULL,
    "model" TEXT NOT NULL,
    "text" TEXT NOT NULL,
    "latencyMs" INTEGER NOT NULL,
    "inputTokens" INTEGER,
    "outputTokens" INTEGER,
    "cacheReadTokens" INTEGER,
    "cacheWriteTokens" INTEGER,
    "costUsd" DECIMAL(10,5),

    CONSTRAINT "ai_compare_answers_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ai_compare_ratings" (
    "id" TEXT NOT NULL,
    "answerId" TEXT NOT NULL,
    "raterId" TEXT NOT NULL,
    "raterType" TEXT NOT NULL,
    "raterRole" TEXT NOT NULL,
    "score" INTEGER NOT NULL,
    "comment" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ai_compare_ratings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ai_compare_runs_createdAt_idx" ON "ai_compare_runs"("createdAt");

-- CreateIndex
CREATE INDEX "ai_compare_runs_courseId_idx" ON "ai_compare_runs"("courseId");

-- CreateIndex
CREATE INDEX "ai_compare_runs_userId_userType_createdAt_idx" ON "ai_compare_runs"("userId", "userType", "createdAt");

-- CreateIndex
CREATE INDEX "ai_compare_answers_model_idx" ON "ai_compare_answers"("model");

-- CreateIndex
CREATE UNIQUE INDEX "ai_compare_answers_runId_label_key" ON "ai_compare_answers"("runId", "label");

-- CreateIndex
CREATE INDEX "ai_compare_ratings_raterId_raterType_idx" ON "ai_compare_ratings"("raterId", "raterType");

-- CreateIndex
CREATE UNIQUE INDEX "ai_compare_ratings_answerId_raterId_raterType_key" ON "ai_compare_ratings"("answerId", "raterId", "raterType");

-- AddForeignKey
ALTER TABLE "ai_compare_answers" ADD CONSTRAINT "ai_compare_answers_runId_fkey" FOREIGN KEY ("runId") REFERENCES "ai_compare_runs"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ai_compare_ratings" ADD CONSTRAINT "ai_compare_ratings_answerId_fkey" FOREIGN KEY ("answerId") REFERENCES "ai_compare_answers"("id") ON DELETE CASCADE ON UPDATE CASCADE;

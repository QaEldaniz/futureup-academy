-- CEO admin role (read-only simplified dashboard) + monthly tuition payments per enrollment.

-- AlterEnum
ALTER TYPE "Role" ADD VALUE IF NOT EXISTS 'CEO';

-- AlterTable
ALTER TABLE "student_courses" ADD COLUMN "monthlyFee" DECIMAL(10,2);

-- CreateTable
CREATE TABLE "payments" (
    "id" TEXT NOT NULL,
    "studentId" TEXT NOT NULL,
    "courseId" TEXT NOT NULL,
    "month" VARCHAR(7) NOT NULL,
    "amount" DECIMAL(10,2) NOT NULL,
    "paidAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "method" TEXT,
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "payments_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "payments_studentId_courseId_month_key" ON "payments"("studentId", "courseId", "month");

-- CreateIndex
CREATE INDEX "payments_courseId_idx" ON "payments"("courseId");

-- CreateIndex
CREATE INDEX "payments_month_idx" ON "payments"("month");

-- AddForeignKey
ALTER TABLE "payments" ADD CONSTRAINT "payments_studentId_courseId_fkey" FOREIGN KEY ("studentId", "courseId") REFERENCES "student_courses"("studentId", "courseId") ON DELETE CASCADE ON UPDATE CASCADE;

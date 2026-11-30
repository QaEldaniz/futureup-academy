-- Time on the platform split by client (website vs mobile app), filled by POST /api/student/activity/ping
-- from the X-Client header. activeSeconds / passiveSeconds stay the totals; older rows keep 0 / 0 (not split).
ALTER TABLE "student_activity" ADD COLUMN "webSeconds" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "student_activity" ADD COLUMN "mobileSeconds" INTEGER NOT NULL DEFAULT 0;
ALTER TABLE "student_activity" ADD COLUMN "lastWebAt" TIMESTAMP(3);
ALTER TABLE "student_activity" ADD COLUMN "lastMobileAt" TIMESTAMP(3);

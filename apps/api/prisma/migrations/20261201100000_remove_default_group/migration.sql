-- Removes the course "default group" concept (Group.isDefault = true, id "default-<courseId>").
-- Students without a real group of the course now see no lessons until the school assigns a group.
--
-- Idempotent and safe to re-run:
--   1. Lesson openings (and exam openings) of default groups are archived first, nothing is lost silently.
--   2. Enrollments (and the legacy students."groupId") pointing to a default group get groupId = NULL.
--   3. A default group still referenced by a live session, a lesson recording or an attendance row is NOT
--      deleted (deleting would cascade-delete live sessions / recordings): it is renamed to
--      «Архив (бывшая группа по умолчанию)» and gets isDefault = false.
--   4. Every other default group is deleted (group_lessons / group_quiz_access cascade).
-- The groups."isDefault" column is kept for backward compatibility; the code never sets it to true.
-- Statements are separated by statement-break comment lines (test/remove-default-group.migration.test.ts re-runs this file).

CREATE TABLE IF NOT EXISTS "removed_default_group_openings" (
    "courseId" TEXT NOT NULL,
    "lessonId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "position" INTEGER NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "openedById" TEXT,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "removed_default_group_openings_pkey" PRIMARY KEY ("courseId","lessonId")
);

-- statement-break

CREATE TABLE IF NOT EXISTS "removed_default_group_exam_openings" (
    "courseId" TEXT NOT NULL,
    "quizId" TEXT NOT NULL,
    "groupId" TEXT NOT NULL,
    "openedAt" TIMESTAMP(3) NOT NULL,
    "openedById" TEXT,
    "removedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "removed_default_group_exam_openings_pkey" PRIMARY KEY ("courseId","quizId")
);

-- statement-break

DO $$
DECLARE
  n_openings INTEGER;
  n_exams INTEGER;
  n_ungrouped INTEGER;
  n_legacy INTEGER;
  n_archived INTEGER;
  n_deleted INTEGER;
BEGIN
  -- 1. Archive the openings of default groups
  INSERT INTO "removed_default_group_openings" ("courseId", "lessonId", "groupId", "position", "openedAt", "openedById")
  SELECT g."courseId", gl."lessonId", g."id", gl."position", gl."openedAt", gl."openedById"
  FROM "group_lessons" gl
  JOIN "groups" g ON g."id" = gl."groupId"
  WHERE g."isDefault" = true AND gl."openedAt" IS NOT NULL
  ON CONFLICT ("courseId", "lessonId") DO NOTHING;
  GET DIAGNOSTICS n_openings = ROW_COUNT;

  INSERT INTO "removed_default_group_exam_openings" ("courseId", "quizId", "groupId", "openedAt", "openedById")
  SELECT g."courseId", qa."quizId", g."id", qa."openedAt", qa."openedById"
  FROM "group_quiz_access" qa
  JOIN "groups" g ON g."id" = qa."groupId"
  WHERE g."isDefault" = true AND qa."openedAt" IS NOT NULL
  ON CONFLICT ("courseId", "quizId") DO NOTHING;
  GET DIAGNOSTICS n_exams = ROW_COUNT;

  -- 2. Students of default groups are left without a group
  UPDATE "student_courses" sc SET "groupId" = NULL
  FROM "groups" g
  WHERE sc."groupId" = g."id" AND g."isDefault" = true;
  GET DIAGNOSTICS n_ungrouped = ROW_COUNT;

  UPDATE "students" s SET "groupId" = NULL
  FROM "groups" g
  WHERE s."groupId" = g."id" AND g."isDefault" = true;
  GET DIAGNOSTICS n_legacy = ROW_COUNT;

  -- 3. Default groups with live sessions / recordings / attendance are kept as an archive group
  UPDATE "groups" g SET "name" = 'Архив (бывшая группа по умолчанию)', "isDefault" = false
  WHERE g."isDefault" = true
    AND (
      EXISTS (SELECT 1 FROM "live_sessions" ls WHERE ls."groupId" = g."id")
      OR EXISTS (SELECT 1 FROM "lesson_recordings" lr WHERE lr."groupId" = g."id")
      OR EXISTS (SELECT 1 FROM "attendance" a WHERE a."groupId" = g."id")
    );
  GET DIAGNOSTICS n_archived = ROW_COUNT;

  -- 4. Delete the remaining default groups (group_lessons / group_quiz_access cascade)
  DELETE FROM "groups" WHERE "isDefault" = true;
  GET DIAGNOSTICS n_deleted = ROW_COUNT;

  RAISE NOTICE 'remove_default_group: archived % lesson openings and % exam openings, ungrouped % enrollments (% legacy students), kept % default groups as archive, deleted % default groups',
    n_openings, n_exams, n_ungrouped, n_legacy, n_archived, n_deleted;
END $$;

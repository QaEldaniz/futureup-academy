-- Localized in-app texts of a notification (additive, nullable): {"az"|"ru"|"en": {"title", "message"}}.
-- NULL (older rows, untranslated notifications) → the stored title/message are shown.
ALTER TABLE "notifications" ADD COLUMN "texts" JSONB;

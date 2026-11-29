/**
 * LMS translation dictionary (az / ru / en).
 * The dictionary itself lives in packages/shared/i18n/lms.ts so the mobile app uses the
 * same texts; this module keeps the web's existing import path working.
 */
export { default } from '@shared/types/i18n/lms';
export type { LmsLocale } from '@shared/types/i18n/lms';

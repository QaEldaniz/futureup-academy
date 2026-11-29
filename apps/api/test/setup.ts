import { testDatabaseUrl } from './db-url';

// Runs in every test worker before the test file is imported.
process.env.DATABASE_URL = testDatabaseUrl();
process.env.NODE_ENV = 'test';
process.env.LOG_LEVEL = 'silent';
process.env.JWT_SECRET = 'test-jwt-secret-not-for-production';
process.env.COOKIE_SECRET = 'test-cookie-secret';
process.env.JOBS_ENABLED = 'false';
// Never talk to real external services from tests.
for (const key of [
  'RESEND_API_KEY', 'SMTP_USER', 'SMTP_PASS', 'CLOUDINARY_CLOUD_NAME', 'CLOUDINARY_API_KEY',
  'CLOUDINARY_API_SECRET', 'ANTHROPIC_API_KEY', 'GROQ_API_KEY', 'EXPO_ACCESS_TOKEN',
]) delete process.env[key];
// utils/resend.ts constructs the Resend client at import time and throws without a key; helpers.ts
// removes this placeholder right after the app is imported, so sendEmail() skips sending.
process.env.RESEND_API_KEY = 're_test_placeholder';

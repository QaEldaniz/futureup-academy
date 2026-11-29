import { defineConfig } from 'vitest/config';

// API tests run against a real PostgreSQL test database (see test/db-url.ts).
// Files run one after another: they share one database and truncate it between tests.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    setupFiles: ['test/setup.ts'],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

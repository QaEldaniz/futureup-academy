import { defineConfig } from 'vitest/config';

// Integration tests run against a real local PostgreSQL database `futuremart_test`
// (see test/db-url.ts). Files run one after another; each test creates its own tenants,
// so no truncation is needed between tests.
export default defineConfig({
  test: {
    include: ['test/**/*.test.ts'],
    globalSetup: ['test/global-setup.ts'],
    pool: 'forks',
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 60_000,
  },
});

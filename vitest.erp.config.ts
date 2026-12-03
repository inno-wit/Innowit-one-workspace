import { defineConfig } from 'vitest/config';
import path from 'path';

/**
 * Isolated config for the Phase 5 ERP API-backing acceptance tests.
 *
 * Deliberately does NOT reuse the root `vitest.config.ts`, whose `setupFiles`
 * entry (`server/tests/db-singleton.ts`) asserts and opens a PostgreSQL
 * connection. These tests are DB-free and mock `fetch`.
 */
export default defineConfig({
  test: {
    include: ['src/tests/erp/**/*.test.ts'],
    environment: 'node',
    fileParallelism: false,
    sequence: { shuffle: false, concurrent: false },
    testTimeout: 30000,
    hookTimeout: 30000,
  },
  resolve: {
    alias: {
      '@': path.resolve(process.cwd(), 'src'),
    },
  },
});

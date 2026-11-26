/**
 * P5-AUD-001: Database Isolation — Automated Fail-Closed Tests
 *
 * Directly imports and tests the real exported guards from:
 *   - server/tests/global-setup.ts (assertTestDatabaseUrl, globalSetup)
 *   - server/tests/db-singleton.ts (assertTestDatabaseUrl, initializeTestDatabase, testState)
 *   - server/tests/integration.setup.ts (assertTestDatabaseUrl, setupTestDatabase)
 *
 * Verifies that missing DATABASE_URL, production "innowit_one", and any unapproved
 * database not ending in "_test" are rejected synchronously/immediately BEFORE any
 * database connection is attempted.
 */

import { describe, it, expect, afterEach } from 'vitest';
import globalSetup, { assertTestDatabaseUrl as assertGlobalGuard } from './global-setup';
import {
  assertTestDatabaseUrl as assertSingletonGuard,
  initializeTestDatabase,
  testState,
} from './db-singleton';
import {
  assertTestDatabaseUrl as assertIntegrationGuard,
  setupTestDatabase,
} from './integration.setup';

const guards = [
  { name: 'global-setup.ts', fn: assertGlobalGuard },
  { name: 'db-singleton.ts', fn: assertSingletonGuard },
  { name: 'integration.setup.ts', fn: assertIntegrationGuard },
];

describe('P5-AUD-001: Real Fail-Closed Database Guards', () => {
  const originalDbUrl = process.env.DATABASE_URL;
  const originalInitialized = testState.initialized;

  afterEach(() => {
    if (originalDbUrl === undefined) {
      delete process.env.DATABASE_URL;
    } else {
      process.env.DATABASE_URL = originalDbUrl;
    }
    testState.initialized = originalInitialized;
  });

  for (const guard of guards) {
    describe(guard.name, () => {
      it('rejects undefined DATABASE_URL', () => {
        expect(() => guard.fn(undefined)).toThrowError(/P5-AUD-001/);
      });

      it('rejects empty string DATABASE_URL', () => {
        expect(() => guard.fn('')).toThrowError(/P5-AUD-001/);
      });

      it('rejects production database "innowit_one"', () => {
        expect(() =>
          guard.fn('postgresql://postgres:postgres@localhost:5432/innowit_one')
        ).toThrowError(/P5-AUD-001/);
      });

      it('rejects production database with query params', () => {
        expect(() =>
          guard.fn('postgresql://postgres:postgres@localhost:5432/innowit_one?schema=public')
        ).toThrowError(/P5-AUD-001/);
      });

      it('rejects unapproved database "innowit_one_staging"', () => {
        expect(() =>
          guard.fn('postgresql://localhost:5432/innowit_one_staging')
        ).toThrowError(/P5-AUD-001/);
      });

      it('rejects "innowit_one_test_backup" (does not end with _test)', () => {
        expect(() =>
          guard.fn('postgresql://localhost:5432/innowit_one_test_backup')
        ).toThrowError(/P5-AUD-001/);
      });

      it('accepts "innowit_one_phase5_test"', () => {
        const url = 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public';
        expect(guard.fn(url)).toBe(url);
      });
    });
  }

  describe('Entrypoint fail-closed before DB connection', () => {
    it('globalSetup() rejects missing DATABASE_URL before connecting', async () => {
      delete process.env.DATABASE_URL;
      await expect(globalSetup()).rejects.toThrowError(/P5-AUD-001/);
    });

    it('globalSetup() rejects production innowit_one before connecting', async () => {
      process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one';
      await expect(globalSetup()).rejects.toThrowError(/P5-AUD-001/);
    });

    it('setupTestDatabase() rejects production innowit_one before connecting', async () => {
      process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one';
      await expect(setupTestDatabase()).rejects.toThrowError(/P5-AUD-001/);
    });

    it('initializeTestDatabase() rejects missing DATABASE_URL before connecting', async () => {
      testState.initialized = false;
      delete process.env.DATABASE_URL;
      await expect(initializeTestDatabase()).rejects.toThrowError(/P5-AUD-001/);
    });

    it('initializeTestDatabase() rejects production innowit_one before connecting', async () => {
      testState.initialized = false;
      process.env.DATABASE_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one';
      await expect(initializeTestDatabase()).rejects.toThrowError(/P5-AUD-001/);
    });
  });
});

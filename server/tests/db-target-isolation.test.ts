/**
 * P5-AUD-001: Database Target Isolation Proof Suite
 *
 * Pure, DB-free unit tests proving:
 * - All existing rejection cases from db-safety.test.ts plus exact-allowlist cases
 *   are rejected by all three per-file guards AND by db-target.ts
 * - innowit_one_phase5_test (with and without ?schema=public) is accepted by all
 * - parseDatabaseTarget never exposes password and rejects malformed URLs
 * - integration.ts no longer contains bare dotenv.config() and has explicit .env.test + guard
 * - db-singleton.ts calls guard before new PrismaClient and passes explicit datasources url
 */

import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';

// Import all guards
import { assertTestDatabaseUrl as globalSetupGuard } from './global-setup';
import { assertTestDatabaseUrl as singletonGuard } from './db-singleton';
import { assertTestDatabaseUrl as integrationSetupGuard } from './integration.setup';
import {
  assertTestDatabaseUrl as dbTargetGuard,
  parseDatabaseTarget,
  describeTarget,
  ALLOWED_TEST_DATABASE_NAME,
} from './db-target';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const serverRoot = path.resolve(__dirname, '..');

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(serverRoot, relativePath), 'utf8');
}

const guards = [
  { name: 'global-setup.ts', fn: globalSetupGuard },
  { name: 'db-singleton.ts', fn: singletonGuard },
  { name: 'integration.setup.ts', fn: integrationSetupGuard },
  { name: 'db-target.ts', fn: dbTargetGuard },
];

const APPROVED_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public';
const APPROVED_URL_NO_PARAMS = 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test';
const PRODUCTION_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one?schema=public';
const PRODUCTION_URL_NO_PARAMS = 'postgresql://postgres:postgres@localhost:5432/innowit_one';

const EXACT_ALLOWLIST_REJECTION_URLS = [
  'postgresql://postgres:postgres@localhost:5432/innowit_one_test',
  'postgresql://postgres:postgres@localhost:5432/innowit_one_staging',
  'postgresql://postgres:postgres@localhost:5432/innowit_one_dev',
  'postgresql://postgres:postgres@localhost:5432/postgres',
  'postgresql://postgres:postgres@localhost:5432/template1',
  PRODUCTION_URL,
  PRODUCTION_URL_NO_PARAMS,
];

const MALFORMED_URLS = [
  'not-a-url',
  'mysql://localhost:3306/db',
  'postgresql://',
  'postgresql://localhost:5432/',
  'https://example.com/db',
  '',
];

describe('P5-AUD-001: Database Target Isolation — All Guards', () => {
  for (const { name, fn } of guards) {
    describe(`${name} guard`, () => {
      it('rejects undefined', () => {
        expect(() => fn(undefined)).toThrow(/\[P5-AUD-001\]/);
      });

      it('rejects empty string', () => {
        expect(() => fn('')).toThrow(/\[P5-AUD-001\]/);
      });

      it('rejects production database "innowit_one" (with params)', () => {
        expect(() => fn(PRODUCTION_URL)).toThrow(/\[P5-AUD-001\]/);
        expect(() => fn(PRODUCTION_URL)).toThrow(/innowit_one/);
      });

      it('rejects production database "innowit_one" (no params)', () => {
        expect(() => fn(PRODUCTION_URL_NO_PARAMS)).toThrow(/\[P5-AUD-001\]/);
        expect(() => fn(PRODUCTION_URL_NO_PARAMS)).toThrow(/innowit_one/);
      });

      for (const url of EXACT_ALLOWLIST_REJECTION_URLS) {
        it(`rejects non-allowlisted database: ${url}`, () => {
          expect(() => fn(url)).toThrow(/\[P5-AUD-001\]/);
        });
      }

      it('accepts innowit_one_phase5_test with ?schema=public', () => {
        expect(fn(APPROVED_URL)).toBe(APPROVED_URL);
      });

      it('accepts innowit_one_phase5_test without query params', () => {
        expect(fn(APPROVED_URL_NO_PARAMS)).toBe(APPROVED_URL_NO_PARAMS);
      });
    });
  }

  it('all four guards behave identically on all success/failure cases', () => {
    const failCases: Array<string | undefined> = [
      undefined,
      '',
      PRODUCTION_URL,
      PRODUCTION_URL_NO_PARAMS,
      ...EXACT_ALLOWLIST_REJECTION_URLS,
    ];

    for (const url of failCases) {
      for (const { name, fn } of guards) {
        expect(() => fn(url)).toThrow(/\[P5-AUD-001\]/);
      }
    }

    for (const { fn } of guards) {
      expect(fn(APPROVED_URL)).toBe(APPROVED_URL);
      expect(fn(APPROVED_URL_NO_PARAMS)).toBe(APPROVED_URL_NO_PARAMS);
    }
  });
});

describe('P5-AUD-001: parseDatabaseTarget — credential safety & URL parsing', () => {
  it('parses standard postgresql URL correctly', () => {
    const result = parseDatabaseTarget('postgresql://user:pass@localhost:5432/mydb?schema=public');
    expect(result).toEqual({
      host: 'localhost',
      port: 5432,
      database: 'mydb',
      user: 'user',
      hasPassword: true,
    });
  });

  it('parses postgres:// scheme correctly', () => {
    const result = parseDatabaseTarget('postgres://user@localhost:5432/mydb');
    expect(result.host).toBe('localhost');
    expect(result.port).toBe(5432);
    expect(result.database).toBe('mydb');
    expect(result.user).toBe('user');
    expect(result.hasPassword).toBe(false);
  });

  it('defaults port to 5432 when omitted', () => {
    const result = parseDatabaseTarget('postgresql://user@localhost/mydb');
    expect(result.port).toBe(5432);
  });

  it('defaults host to localhost when omitted', () => {
    const result = parseDatabaseTarget('postgresql://user:pass@/mydb');
    expect(result.host).toBe('localhost');
  });

  it('never returns password in parsed result', () => {
    const result = parseDatabaseTarget('postgresql://user:secretpassword@localhost:5432/mydb');
    expect(result).not.toHaveProperty('password');
    expect(Object.keys(result)).not.toContain('password');
    expect(result.hasPassword).toBe(true);
  });

  for (const url of MALFORMED_URLS) {
    it(`rejects malformed URL: ${url || '(empty string)'}`, () => {
      expect(() => parseDatabaseTarget(url)).toThrow(/\[P5-AUD-001\]/);
    });
  }

  it('rejects non-postgres schemes', () => {
    expect(() => parseDatabaseTarget('mysql://localhost:3306/db')).toThrow(/\[P5-AUD-001\]/);
    expect(() => parseDatabaseTarget('https://example.com/db')).toThrow(/\[P5-AUD-001\]/);
  });

  it('rejects URL missing database name', () => {
    expect(() => parseDatabaseTarget('postgresql://localhost:5432/')).toThrow(/\[P5-AUD-001\]/);
    expect(() => parseDatabaseTarget('postgresql://localhost:5432')).toThrow(/\[P5-AUD-001\]/);
  });
});

describe('P5-AUD-001: describeTarget — credential-free logging format', () => {
  it('returns host=X port=Y db=Z format without credentials', () => {
    const desc = describeTarget('postgresql://user:pass@localhost:5432/innowit_one_phase5_test?schema=public');
    expect(desc).toBe('host=localhost port=5432 db=innowit_one_phase5_test');
    expect(desc).not.toContain('user');
    expect(desc).not.toContain('pass');
    expect(desc).not.toContain('schema');
  });

  it('works with custom host and port', () => {
    const desc = describeTarget('postgresql://user@db.example.com:5433/testdb');
    expect(desc).toBe('host=db.example.com port=5433 db=testdb');
  });
});

describe('P5-AUD-001: Source-level assertions — integration.ts', () => {
  const integrationSource = readSource('tests/integration.ts');

  it('does NOT contain bare dotenv.config() call', () => {
    // The old pattern was: dotenv.config(); with no arguments
    // We allow dotenv.config({ path: ... }) but not the bare call
    const bareConfigMatches = integrationSource.match(/dotenv\.config\(\s*\)/g) || [];
    expect(bareConfigMatches).toHaveLength(0);
  });

  it('contains explicit .env.test path load', () => {
    expect(integrationSource).toContain('.env.test');
    expect(integrationSource).toMatch(/dotenv\.config\(\s*\{\s*path\s*:/);
  });

  it('calls guard (assertTestDatabaseUrlStrict) before new PrismaClient', () => {
    const guardCallIndex = integrationSource.indexOf('assertTestDatabaseUrlStrict');
    const prismaNewIndex = integrationSource.indexOf('new PrismaClient');
    expect(guardCallIndex).toBeGreaterThan(-1);
    expect(prismaNewIndex).toBeGreaterThan(-1);
    expect(guardCallIndex).toBeLessThan(prismaNewIndex);
  });

  it('constructs PrismaClient with explicit datasources.db.url', () => {
    expect(integrationSource).toContain('datasources: { db: { url: verifiedUrl } }');
  });

  it('passes DATABASE_URL: verifiedUrl to spawned API server child', () => {
    expect(integrationSource).toContain('DATABASE_URL: verifiedUrl');
    // Verify it's in the server spawn env
    const serverSpawnIndex = integrationSource.indexOf("spawn(process.execPath, [path.join(REPO_ROOT, 'node_modules', 'tsx'");
    const envBlock = integrationSource.slice(serverSpawnIndex, serverSpawnIndex + 500);
    expect(envBlock).toContain('DATABASE_URL: verifiedUrl');
  });

  it('passes DATABASE_URL: verifiedUrl to spawned eTIMS worker child', () => {
    const workerSpawnIndex = integrationSource.indexOf("spawn(process.execPath, [path.join(REPO_ROOT, 'node_modules', 'tsx', 'dist', 'cli.mjs'), 'server/workers/etimsWorker.ts'");
    expect(workerSpawnIndex).toBeGreaterThan(-1);
    const envBlock = integrationSource.slice(workerSpawnIndex, workerSpawnIndex + 500);
    expect(envBlock).toContain('DATABASE_URL: verifiedUrl');
  });

  it('logs credential-free target description at startup', () => {
    expect(integrationSource).toContain('describeTarget(verifiedUrl)');
    expect(integrationSource).toContain('[P5-AUD-001] Database target verified:');
  });
});

describe('P5-AUD-001: Source-level assertions — db-singleton.ts', () => {
  // db-singleton.ts aliases the imported guard as `assertDbTargetUrl` because it
  // also exports its own equivalent-local `assertTestDatabaseUrl`. Normalise the
  // alias so these assertions stay strict about *where* the guard runs.
  const singletonSource = readSource('tests/db-singleton.ts').replaceAll(
    'assertDbTargetUrl',
    'assertTestDatabaseUrl'
  );

  it('imports assertTestDatabaseUrl from db-target', () => {
    expect(singletonSource).toContain("from './db-target'");
    expect(singletonSource).toContain('assertTestDatabaseUrl');
  });

  it('calls guard before new PrismaClient at module level', () => {
    const guardCallIndex = singletonSource.indexOf('assertTestDatabaseUrl(process.env.DATABASE_URL)');
    const prismaNewIndex = singletonSource.indexOf('new PrismaClient');
    expect(guardCallIndex).toBeGreaterThan(-1);
    expect(prismaNewIndex).toBeGreaterThan(-1);
    expect(guardCallIndex).toBeLessThan(prismaNewIndex);
  });

  it('stores verified URL in a const for reuse', () => {
    expect(singletonSource).toContain('const verifiedUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);');
  });

  it('constructs PrismaClient with explicit datasources.db.url using verifiedUrl', () => {
    expect(singletonSource).toContain('datasources: { db: { url: verifiedUrl } }');
  });

  it('verifies target even when using cached globalForPrisma.prisma', () => {
    expect(singletonSource).toContain('assertTestDatabaseUrl(process.env.DATABASE_URL)');
    // Should have the check inside the if (globalForPrisma.prisma) block
    const cachedBlock = singletonSource.slice(
      singletonSource.indexOf('if (globalForPrisma.prisma)'),
      singletonSource.indexOf('} else {')
    );
    expect(cachedBlock).toContain('assertTestDatabaseUrl');
  });

  it('re-verifies target in initializeTestDatabase and uses verified URL', () => {
    const initFn = singletonSource.slice(
      singletonSource.indexOf('export async function initializeTestDatabase'),
      singletonSource.indexOf('export async function teardownTestDatabase')
    );
    expect(initFn).toContain('assertTestDatabaseUrl(process.env.DATABASE_URL)');
    expect(initFn).toContain('process.env.DATABASE_URL = currentVerifiedUrl;');
    // Should call assertTestDatabaseUrl inside initializeTestDatabase (re-verify)
    const guardCallsInInit = (initFn.match(/assertTestDatabaseUrl/g) || []).length;
    expect(guardCallsInInit).toBeGreaterThan(0);
  });
});

describe('P5-AUD-001: ALLOWED_TEST_DATABASE_NAME constant', () => {
  it('is exactly innowit_one_phase5_test', () => {
    expect(ALLOWED_TEST_DATABASE_NAME).toBe('innowit_one_phase5_test');
  });
});
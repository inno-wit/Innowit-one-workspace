/**
 * P5-AUD-001 / HIGH-003 / LOW-002 — Database safety regression suite.
 *
 * This suite is UNIT LEVEL ONLY. It must never construct a PrismaClient, never
 * connect, and never trigger the destructive cleanup in db-singleton.ts.
 *
 * Strategy:
 *  - `./global-setup` and `./integration.setup` only declare state and functions
 *    at module scope (no client construction), so their guards are imported and
 *    exercised directly.
 *  - `./db-singleton` constructs a PrismaClient at module top level (lines 20-24),
 *    so it is NOT imported. Its guard is extracted from the source text and
 *    compiled in isolation, which keeps this suite free of any client creation
 *    while still exercising the real implementation.
 */
import { describe, it, expect } from 'vitest';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { assertTestDatabaseUrl as globalSetupGuard } from './global-setup';
import { assertTestDatabaseUrl as integrationSetupGuard } from './integration.setup';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const serverRoot = path.resolve(__dirname, '..');

function readSource(relativePath: string): string {
  return fs.readFileSync(path.join(serverRoot, relativePath), 'utf8');
}

/**
 * Extract a function declaration from source text by brace matching and strip
 * the TypeScript-only signature annotations so it can be compiled as plain JS.
 * The guard bodies contain no TypeScript syntax.
 */
function extractGuard(source: string, fileLabel: string): (url?: string) => string {
  const start = source.indexOf('export function assertTestDatabaseUrl');
  if (start === -1) {
    throw new Error(`assertTestDatabaseUrl not found in ${fileLabel}`);
  }

  const bodyStart = source.indexOf('{', start);
  let depth = 0;
  let end = bodyStart;
  for (; end < source.length; end++) {
    if (source[end] === '{') depth++;
    else if (source[end] === '}') {
      depth--;
      if (depth === 0) break;
    }
  }

  const fnText = source
    .slice(start, end + 1)
    .replace(/^export\s+/, '')
    .replace(/\(url:\s*string\s*\|\s*undefined\)/, '(url)')
    .replace(/\):\s*string\s*\{/, ') {');

  if (!fnText.includes('[P5-AUD-001]')) {
    throw new Error(`extracted guard from ${fileLabel} is not the P5-AUD-001 guard`);
  }

  // eslint-disable-next-line no-new-func
  return new Function(`${fnText}\nreturn assertTestDatabaseUrl;`)() as (url?: string) => string;
}

const dbSingletonSource = readSource('tests/db-singleton.ts');
const dbSingletonGuard = extractGuard(dbSingletonSource, 'db-singleton.ts');

const APPROVED_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one_phase5_test?schema=public';
const PRODUCTION_URL = 'postgresql://postgres:postgres@localhost:5432/innowit_one?schema=public';
const NON_ALLOWLISTED_URLS = [
  'postgresql://postgres:postgres@localhost:5432/innowit_one_dev?schema=public',
  'postgresql://postgres:postgres@localhost:5432/postgres',
];

const guards: Array<{ name: string; guard: (url?: string) => string }> = [
  { name: 'global-setup', guard: globalSetupGuard },
  { name: 'integration.setup', guard: integrationSetupGuard },
  { name: 'db-singleton (source-extracted)', guard: dbSingletonGuard },
];

describe('P5-AUD-001 database URL guards', () => {
  for (const { name, guard } of guards) {
    describe(name, () => {
      it('throws synchronously when DATABASE_URL is absent', () => {
        expect(() => guard(undefined)).toThrow(/\[P5-AUD-001\]/);
        expect(() => guard(undefined)).toThrow(/DATABASE_URL is not set/);
        // Pure guard: it throws before any client could exist, no connection attempt.
        expect(() => guard(undefined)).toThrow();
      });

      it('throws when DATABASE_URL is an empty string', () => {
        expect(() => guard('')).toThrow(/\[P5-AUD-001\]/);
      });

      it('rejects the production database "innowit_one"', () => {
        expect(() => guard(PRODUCTION_URL)).toThrow(/\[P5-AUD-001\]/);
        expect(() => guard(PRODUCTION_URL)).toThrow(/innowit_one/);
      });

      it('rejects database names that are not allowlisted', () => {
        for (const url of NON_ALLOWLISTED_URLS) {
          expect(() => guard(url)).toThrow(/\[P5-AUD-001\]/);
        }
      });

      it('accepts the approved test database and returns it unchanged', () => {
        expect(guard(APPROVED_URL)).toBe(APPROVED_URL);
      });
    });
  }

  it('all three guard implementations behave identically on success and all throw on failure', () => {
    const failCases: Array<string | undefined> = [undefined, '', PRODUCTION_URL, ...NON_ALLOWLISTED_URLS];
    for (const url of failCases) {
      for (const { name, guard } of guards) {
        expect(() => guard(url)).toThrow(/\[P5-AUD-001\]/);
      }
    }

    for (const { guard } of guards) {
      expect(guard(APPROVED_URL)).toBe(APPROVED_URL);
    }
  });
});

describe('LOW-002 — no hardcoded integration-test fallback URLs', () => {
  const fallbackFiles = ['tests/test-db.ts', 'tests/phase5-integration.test.ts'];

  for (const relativePath of fallbackFiles) {
    it(`${relativePath} has no hardcoded localhost:5432 fallback`, () => {
      const source = readSource(relativePath);
      expect(source).not.toContain('localhost:5432');
      expect(source).not.toMatch(/\|\|\s*['"`]postgresql:\/\//);
    });
  }

  it('test-db.ts routes the URL through the fail-closed guard', () => {
    const source = readSource('tests/test-db.ts');
    expect(source).toContain('assertTestDatabaseUrl(process.env.DATABASE_URL)');
    expect(source).toMatch(/from '\.\/integration\.setup'/);
  });

  it('phase5-integration.test.ts passes process.env.DATABASE_URL straight to the guard', () => {
    const source = readSource('tests/phase5-integration.test.ts');
    expect(source).toContain('assertTestDatabaseUrl(process.env.DATABASE_URL)');
  });
});

describe('HIGH-003 — no unguarded Prisma clients in Phase 5 production code', () => {
  it('productionService.ts has no new PrismaClient and no PrismaClient import', () => {
    const source = readSource('services/production/productionService.ts');
    expect(source).not.toContain('new PrismaClient');
    expect(source).not.toMatch(/\bPrismaClient\b/);
    expect(source).toMatch(/import \{\s*Prisma,/);
  });

  it('routes/sales.ts uses the shared guarded singleton', () => {
    const source = readSource('routes/sales.ts');
    expect(source).not.toContain('new PrismaClient');
    expect(source).toMatch(/import \{ prisma \} from '\.\.\/prisma';/);
    expect(source).not.toMatch(/\bPrismaClient\b/);
  });
});

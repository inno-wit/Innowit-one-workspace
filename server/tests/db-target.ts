/**
 * P5-AUD-001: Authoritative Fail-Closed Database Target Validator
 *
 * Single source of truth for database target validation across all test entry points.
 * All per-file guards should delegate to these functions to ensure consistent behavior.
 */

export const ALLOWED_TEST_DATABASE_NAME = 'innowit_one_phase5_test';

export interface ParsedTarget {
  host: string;
  port: number;
  database: string;
  user: string;
  hasPassword: boolean;
}

/**
 * Parses a PostgreSQL connection URL into its components.
 * Never returns or logs the password.
 * Throws on malformed URLs or non-postgres schemes.
 */
export function parseDatabaseTarget(url: string): ParsedTarget {
  if (!url || typeof url !== 'string') {
    throw new Error('[P5-AUD-001] Database URL is empty or not a string');
  }

  // Handle PostgreSQL shorthand: postgresql://user:pass@/dbname -> empty host means localhost
  const normalizedUrl = url.replace(/^(postgresql?:\/\/[^@]+)@\//, '$1@localhost/');

  let parsed: URL;
  try {
    parsed = new URL(normalizedUrl);
  } catch {
    throw new Error('[P5-AUD-001] Database URL is not a valid URL');
  }

  const protocol = parsed.protocol.toLowerCase();
  if (protocol !== 'postgresql:' && protocol !== 'postgres:') {
    throw new Error(`[P5-AUD-001] Database URL must use postgresql:// or postgres:// scheme, got ${protocol}`);
  }

  const host = parsed.hostname || 'localhost';
  const port = parsed.port ? parseInt(parsed.port, 10) : 5432;
  const database = parsed.pathname.slice(1).split('?')[0] || '';
  const user = parsed.username || '';
  const hasPassword = Boolean(parsed.password);

  if (!database) {
    throw new Error('[P5-AUD-001] Database URL is missing database name');
  }

  return { host, port, database, user, hasPassword };
}

/**
 * Fail-closed database URL guard — the authoritative implementation.
 * Throws an error whose message starts with [P5-AUD-001] when:
 * - url is absent/empty
 * - url is not a parsable postgresql URL
 * - the database name is exactly 'innowit_one' (production)
 * - the database name is anything other than 'innowit_one_phase5_test'
 * Returns the url unchanged on success.
 */
export function assertTestDatabaseUrl(url: string | undefined): string {
  if (!url) {
    throw new Error(
      '[P5-AUD-001] DATABASE_URL is not set. ' +
      'Set DATABASE_URL=postgresql://...innowit_one_phase5_test before running tests. ' +
      'No production fallback is allowed.'
    );
  }

  const parsed = parseDatabaseTarget(url);
  const dbName = parsed.database;

  if (dbName === 'innowit_one') {
    throw new Error(
      `[P5-AUD-001] Rejected database "${dbName}". ` +
      'Production database "innowit_one" is explicitly blocked. ' +
      'Only innowit_one_phase5_test is permitted.'
    );
  }

  if (dbName !== ALLOWED_TEST_DATABASE_NAME) {
    throw new Error(
      `[P5-AUD-001] Rejected database "${dbName}". ` +
      `Only "${ALLOWED_TEST_DATABASE_NAME}" is allowed for testing. ` +
      'Set DATABASE_URL explicitly to the authorized test database.'
    );
  }

  return url;
}

/**
 * Returns a credential-free one-line description for logging.
 * Example: "host=localhost port=5432 db=innowit_one_phase5_test"
 */
export function describeTarget(url: string): string {
  const parsed = parseDatabaseTarget(url);
  return `host=${parsed.host} port=${parsed.port} db=${parsed.database}`;
}

/**
 * Strict assertion reading from process.env.DATABASE_URL directly.
 * Throws with [P5-AUD-001] prefix if the environment variable is not set
 * or does not point to the exactly authorized test database.
 */
export function assertTestDatabaseUrlStrict(): string {
  return assertTestDatabaseUrl(process.env.DATABASE_URL);
}
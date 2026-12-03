/**
 * Phase 5 E4 blocker remediation — test database lifecycle tool.
 *
 * SAFETY CONTRACT (fail-closed):
 *  - Reads DATABASE_URL ONLY from <repo>/.env.test (never .env).
 *  - Refuses to run unless the database name is exactly innowit_one_phase5_test.
 *  - Refuses to run if the URL is missing/unparsable/non-postgres.
 *  - Explicitly blocks the production database name innowit_one.
 *  - Connects with an explicit datasource URL (never ambient env).
 *  - Verifies SELECT current_database() before acting.
 *  - Never prints credentials.
 *
 * Subcommands:
 *   baseline   read-only: record every public table row count + full AuditLog rows
 *              into docs/evidence/phase5-e4/baseline-snapshot.json
 *   seed       test-only demo seed (org P051234567X, 2 branches, 12 RBAC users, 12 accounts)
 *   teardown   truncate every public table except _prisma_migrations, then restore the
 *              recorded baseline rows, then assert the result equals the recorded baseline
 *   verify     read-only: assert current state equals the recorded baseline (exit 1 otherwise)
 *
 * NOTE ON CASCADE: AuditLog has an FK to User, so `TRUNCATE "User" CASCADE` also
 * empties AuditLog. The pre-existing 20 AuditLog rows are therefore snapshotted and
 * re-inserted verbatim (same ids/timestamps) so residue proof is byte-exact.
 */
const fs = require('fs');
const path = require('path');

const repo = process.argv[2];
const command = process.argv[3];
const ALLOWED = 'innowit_one_phase5_test';
const MIGRATIONS_TABLE = '_prisma_migrations';
const EVIDENCE_DIR = path.join(repo || '.', 'docs', 'evidence', 'phase5-e4');
const SNAPSHOT_PATH = path.join(EVIDENCE_DIR, 'baseline-snapshot.json');

function out(payload, code = 0) {
  console.log(JSON.stringify(payload, null, 2));
  process.exit(code);
}

if (!repo || !command) {
  out({ ok: false, error: 'usage: node db-phase5-e4.cjs <repo> <baseline|seed|teardown|verify>' }, 2);
}
if (!['baseline', 'seed', 'teardown', 'verify'].includes(command)) {
  out({ ok: false, error: `unknown command: ${command}` }, 2);
}

const envPath = path.join(repo, '.env.test');
if (!fs.existsSync(envPath)) out({ ok: false, error: '.env.test not found' }, 1);

const envText = fs.readFileSync(envPath, 'utf8');
const match = envText.match(/^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/m);
if (!match) out({ ok: false, error: 'DATABASE_URL not found in .env.test' }, 1);
const url = match[1].trim();

let parsed;
try {
  parsed = new URL(url);
} catch {
  out({ ok: false, error: 'DATABASE_URL in .env.test is not a valid URL' }, 1);
}
if (!/^postgres(ql)?:$/.test(parsed.protocol)) {
  out({ ok: false, error: `refused non-postgres protocol: ${parsed.protocol}` }, 1);
}
const dbName = parsed.pathname.replace(/^\//, '').split('?')[0];
if (dbName === 'innowit_one') {
  out({ ok: false, error: 'REFUSED: production database innowit_one is explicitly blocked' }, 1);
}
if (dbName !== ALLOWED) {
  out({ ok: false, error: `REFUSED: database "${dbName}" is not the authorized test database` }, 1);
}

const target = {
  host: parsed.hostname,
  port: parsed.port || '5432',
  database: dbName,
  user: parsed.username || '(none)',
  hasPassword: Boolean(parsed.password),
};

process.env.DATABASE_URL = url;
const { PrismaClient } = require(path.join(repo, 'node_modules', '@prisma', 'client'));
const prisma = new PrismaClient({ datasources: { db: { url } } });

async function publicTables() {
  const rows = await prisma.$queryRawUnsafe(
    `SELECT tablename FROM pg_tables WHERE schemaname = 'public' AND tablename <> '${MIGRATIONS_TABLE}' ORDER BY tablename`
  );
  return rows.map((r) => r.tablename);
}

async function counts(tables) {
  const result = {};
  for (const table of tables) {
    const rows = await prisma.$queryRawUnsafe(`SELECT count(*)::bigint AS n FROM "${table}"`);
    result[table] = Number(rows[0].n);
  }
  return result;
}

function totals(tableCounts) {
  return Object.values(tableCounts).reduce((a, b) => a + b, 0);
}

function readSnapshot() {
  if (!fs.existsSync(SNAPSHOT_PATH)) return null;
  try {
    return JSON.parse(fs.readFileSync(SNAPSHOT_PATH, 'utf8'));
  } catch {
    return null;
  }
}

async function auditLogRows() {
  const rows = await prisma.auditLog.findMany({ orderBy: [{ timestamp: 'asc' }, { id: 'asc' }] });
  return rows.map((r) => ({
    id: r.id,
    userId: r.userId,
    action: r.action,
    entityType: r.entityType,
    entityId: r.entityId,
    changesJson: r.changesJson,
    ipAddress: r.ipAddress,
    timestamp: r.timestamp.toISOString(),
    organizationId: r.organizationId,
    branchId: r.branchId,
    correlationId: r.correlationId,
  }));
}

function diffAgainstSnapshot(tableCounts, currentAuditRows, snapshot) {
  const expected = snapshot.tables || {};
  const mismatches = [];
  for (const [table, count] of Object.entries(tableCounts)) {
    if ((expected[table] ?? 0) !== count) {
      mismatches.push({ table, expected: expected[table] ?? 0, actual: count });
    }
  }
  for (const table of Object.keys(expected)) {
    if (!(table in tableCounts)) mismatches.push({ table, expected: expected[table], actual: 'MISSING TABLE' });
  }
  const expectedIds = (snapshot.auditLog || []).map((r) => r.id).sort();
  const actualIds = currentAuditRows.map((r) => r.id).sort();
  const auditIdsMatch =
    expectedIds.length === actualIds.length && expectedIds.every((id, i) => id === actualIds[i]);
  return { mismatches, auditIdsMatch, expectedAuditIds: expectedIds.length, actualAuditIds: actualIds.length };
}

async function seed() {
  const bcrypt = require(path.join(repo, 'node_modules', 'bcryptjs'));
  const passwordHash = await bcrypt.hash('DemoUser#2026', 12);

  const org = await prisma.organization.upsert({
    where: { kraPin: 'P051234567X' },
    update: {},
    create: {
      legalName: 'Innowit One Demo Ltd',
      tradeName: 'Innowit One',
      kraPin: 'P051234567X',
      vatNumber: 'VAT-DEMO-001',
    },
  });

  const branches = [
    { branchCode: '00', name: 'Headquarters - Nairobi', isHq: true, address: 'Riverside Drive, Nairobi' },
    { branchCode: '01', name: 'Mombasa Branch', isHq: false, address: 'Nyali Road, Mombasa' },
  ];
  const branchIds = {};
  for (const b of branches) {
    const branch = await prisma.branch.upsert({
      where: { organizationId_branchCode: { organizationId: org.id, branchCode: b.branchCode } },
      update: {},
      create: { ...b, organizationId: org.id },
    });
    branchIds[b.branchCode] = branch.id;
  }

  const users = [
    ['super@innowit.ke', 'System Super Admin', 'SUPER_ADMIN', '00'],
    ['admin@innowit.ke', 'Wanjiku Kamau', 'ADMIN', '00'],
    ['executive@innowit.ke', 'Peter Njoroge', 'EXECUTIVE', '00'],
    ['finance@innowit.ke', 'Mary Wambui', 'FINANCE_MANAGER', '00'],
    ['accountant@innowit.ke', 'John Mwangi', 'ACCOUNTANT', '00'],
    ['sales.dir@innowit.ke', 'David Ochieng', 'SALES_MANAGER', '00'],
    ['sales@innowit.ke', 'Kevin Mutiso', 'SALES_REP', '01'],
    ['procure@innowit.ke', 'Grace Mutua', 'PROCUREMENT_OFFICER', '00'],
    ['inventory@innowit.ke', 'Hassan Abdi', 'INVENTORY_MANAGER', '01'],
    ['hr@innowit.ke', 'Lilian Ndinda', 'HR_MANAGER', '00'],
    ['pm@innowit.ke', 'Brian Kiprono', 'PROJECT_MANAGER', '00'],
    ['staff@innowit.ke', 'Mercy Achieng', 'EMPLOYEE', '01'],
  ];
  let usersCreated = 0;
  for (const [email, fullName, role, branchCode] of users) {
    const existing = await prisma.user.findUnique({ where: { email } });
    if (!existing) {
      await prisma.user.create({
        data: {
          email,
          passwordHash,
          fullName,
          role,
          organizationId: org.id,
          branchId: branchIds[branchCode] ?? null,
          isActive: true,
        },
      });
      usersCreated++;
    }
  }

  const accounts = [
    ['1000', 'Cash and Bank', 'ASSET'],
    ['1100', 'Accounts Receivable', 'ASSET'],
    ['1200', 'Inventory', 'ASSET'],
    ['1400', 'VAT Receivable', 'ASSET'],
    ['2000', 'Accounts Payable', 'LIABILITY'],
    ['2200', 'VAT Payable', 'LIABILITY'],
    ['2300', 'PAYE Payable', 'LIABILITY'],
    ['3000', 'Share Capital', 'EQUITY'],
    ['3100', 'Retained Earnings', 'EQUITY'],
    ['4000', 'Sales Revenue', 'REVENUE'],
    ['5000', 'Cost of Goods Sold', 'EXPENSE'],
    ['6000', 'Operating Expenses', 'EXPENSE'],
  ];
  let accountsCreated = 0;
  for (const [accountNumber, name, type] of accounts) {
    const existing = await prisma.account.findFirst({
      where: { organizationId: org.id, accountNumber },
    });
    if (!existing) {
      await prisma.account.create({
        data: { accountNumber, name, type, currentBalance: 0, organizationId: org.id, currency: 'KES' },
      });
      accountsCreated++;
    }
  }

  return {
    organizationId: org.id,
    branches: branches.length,
    users: users.length,
    usersCreated,
    accounts: accounts.length,
    accountsCreated,
  };
}

(async () => {
  const identity = await prisma.$queryRawUnsafe('SELECT current_database() AS db, current_user AS usr');
  const actualDb = identity[0].db;
  if (actualDb !== ALLOWED) {
    out({ ok: false, error: `REFUSED: connected database is "${actualDb}", expected ${ALLOWED}` }, 1);
  }

  const tables = await publicTables();
  const targetInfo = { ...target, database: actualDb, user: identity[0].usr };

  if (command === 'baseline') {
    const tableCounts = await counts(tables);
    const snapshot = {
      ok: true,
      command: 'baseline',
      target: targetInfo,
      readOnly: true,
      tableCount: tables.length,
      totalRows: totals(tableCounts),
      tables: tableCounts,
      auditLog: await auditLogRows(),
      capturedAt: new Date().toISOString(),
    };
    fs.mkdirSync(EVIDENCE_DIR, { recursive: true });
    fs.writeFileSync(SNAPSHOT_PATH, JSON.stringify(snapshot, null, 2));
    out(snapshot);
  }

  if (command === 'seed') {
    const before = await counts(tables);
    const seeded = await seed();
    const after = await counts(tables);
    out({
      ok: true,
      command,
      target: targetInfo,
      seeded,
      totalRowsBefore: totals(before),
      totalRowsAfter: totals(after),
      tables: after,
      capturedAt: new Date().toISOString(),
    });
  }

  if (command === 'verify') {
    const snapshot = readSnapshot();
    if (!snapshot) out({ ok: false, error: 'baseline snapshot missing; run `baseline` first' }, 1);
    const tableCounts = await counts(tables);
    const currentAudit = await auditLogRows();
    const diff = diffAgainstSnapshot(tableCounts, currentAudit, snapshot);
    const ok = diff.mismatches.length === 0 && diff.auditIdsMatch;
    out({
      ok,
      command: 'verify',
      target: targetInfo,
      readOnly: true,
      comparedTo: { capturedAt: snapshot.capturedAt, totalRows: snapshot.totalRows },
      currentTotalRows: totals(tableCounts),
      nonZeroTables: Object.fromEntries(Object.entries(tableCounts).filter(([, v]) => v !== 0)),
      auditLogIdsMatch: diff.auditIdsMatch,
      expectedAuditRows: diff.expectedAuditIds,
      actualAuditRows: diff.actualAuditIds,
      mismatches: diff.mismatches,
      capturedAt: new Date().toISOString(),
    }, ok ? 0 : 1);
  }

  if (command === 'teardown') {
    const snapshot = readSnapshot();
    if (!snapshot) out({ ok: false, error: 'baseline snapshot missing; run `baseline` first' }, 1);

    const before = await counts(tables);
    const list = tables.map((t) => `"${t}"`).join(', ');
    if (list.length > 0) {
      await prisma.$executeRawUnsafe(`TRUNCATE TABLE ${list} RESTART IDENTITY CASCADE`);
    }

    // Restore the recorded baseline rows verbatim (ids, timestamps, payloads).
    const baselineAudit = snapshot.auditLog || [];
    if (baselineAudit.length > 0) {
      await prisma.auditLog.createMany({
        data: baselineAudit.map((r) => ({
          ...r,
          timestamp: new Date(r.timestamp),
        })),
      });
    }

    const after = await counts(tables);
    const currentAudit = await auditLogRows();
    const diff = diffAgainstSnapshot(after, currentAudit, snapshot);
    const ok = diff.mismatches.length === 0 && diff.auditIdsMatch;

    out({
      ok,
      command: 'teardown',
      target: targetInfo,
      truncatedTables: tables.length,
      preserved: MIGRATIONS_TABLE,
      restoredBaselineRows: baselineAudit.length,
      totalRowsBefore: totals(before),
      totalRowsAfter: totals(after),
      baselineTotalRows: snapshot.totalRows,
      restoredToRecordedBaseline: ok,
      auditLogIdsMatch: diff.auditIdsMatch,
      mismatches: diff.mismatches,
      capturedAt: new Date().toISOString(),
    }, ok ? 0 : 1);
  }
})().catch(async (e) => {
  console.log(JSON.stringify({ ok: false, error: e.message }, null, 2));
  try { await prisma.$disconnect(); } catch (_) {}
  process.exit(1);
});

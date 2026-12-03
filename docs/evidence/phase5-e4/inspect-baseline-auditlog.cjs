/**
 * Read-only inspection of the pre-existing AuditLog rows in the authorized
 * test database. Used to build an exact preservation/restore manifest.
 *
 * Fail-closed: reads DATABASE_URL only from <repo>/.env.test and refuses any
 * database other than innowit_one_phase5_test. Never prints credentials.
 */
const fs = require('fs');
const path = require('path');

const repo = process.argv[2];
const ALLOWED = 'innowit_one_phase5_test';

if (!repo) {
  console.log(JSON.stringify({ ok: false, error: 'usage: node inspect-baseline-auditlog.cjs <repo>' }));
  process.exit(2);
}

const envPath = path.join(repo, '.env.test');
const envText = fs.readFileSync(envPath, 'utf8');
const match = envText.match(/^DATABASE_URL\s*=\s*"?([^"\r\n]+)"?/m);
if (!match) {
  console.log(JSON.stringify({ ok: false, error: 'DATABASE_URL not found in .env.test' }));
  process.exit(1);
}
const url = match[1].trim();
const parsed = new URL(url);
const dbName = parsed.pathname.replace(/^\//, '').split('?')[0];
if (dbName !== ALLOWED) {
  console.log(JSON.stringify({ ok: false, error: `REFUSED: database "${dbName}" is not authorized` }));
  process.exit(1);
}

const { PrismaClient } = require(path.join(repo, 'node_modules', '@prisma', 'client'));
const prisma = new PrismaClient({ datasources: { db: { url } } });

(async () => {
  const identity = await prisma.$queryRawUnsafe('SELECT current_database() AS db');
  if (identity[0].db !== ALLOWED) {
    console.log(JSON.stringify({ ok: false, error: `REFUSED: connected to "${identity[0].db}"` }));
    process.exit(1);
  }

  const rows = await prisma.$queryRawUnsafe(
    'SELECT id, action, "entityType", "entityId", "organizationId", timestamp FROM "AuditLog" ORDER BY timestamp ASC, id ASC'
  );

  const result = {
    ok: true,
    readOnly: true,
    database: identity[0].db,
    auditLogRowCount: rows.length,
    rows: rows.map((r) => ({
      id: r.id,
      action: r.action,
      entityType: r.entityType,
      entityId: r.entityId,
      organizationId: r.organizationId,
      timestamp: r.timestamp instanceof Date ? r.timestamp.toISOString() : String(r.timestamp),
    })),
    capturedAt: new Date().toISOString(),
  };

  fs.writeFileSync(
    path.join(repo, 'docs', 'evidence', 'phase5-e4', '00-baseline-auditlog-rows.json'),
    JSON.stringify(result, null, 2)
  );

  console.log(JSON.stringify(result, null, 2));
  await prisma.$disconnect();
})().catch(async (e) => {
  console.log(JSON.stringify({ ok: false, error: e.message }));
  try { await prisma.$disconnect(); } catch (_) {}
  process.exit(1);
});

# Innowit One — Production Backup, Restore & Rollback Runbook

**Document ID:** `OPS-B02-RUNBOOK`  
**Owner:** DevOps / DBA  
**Target Database Engine:** PostgreSQL 16+ (`innowit_one`)  
**Status:** Phase 8 Blocker B-02 Remediation Deliverable

---

## 1. Recovery Objectives & Schedule

| Metric | Target | Mechanism |
|---|---|---|
| **RPO (Recovery Point Objective)** | <= 1 hour (with WAL archiving) / <= 24 hours (base dump only) | Continuous WAL archiving + daily `pg_dump` custom-format archive |
| **RTO (Recovery Time Objective)** | <= 2 hours | Isolated `pg_restore` + Prisma schema verification + smoke health check |
| **Retention** | 30 daily, 12 weekly, 12 monthly | Encrypted off-host storage with SHA-256 manifest |

> [!CAUTION]
> **Production Protection Rule:** Never run test harnesses, `db-phase5-e4.cjs`, or unapproved migrations against `innowit_one`. Automated test tooling fails closed via `[P5-AUD-001]` (`server/tests/db-target.ts`).

---

## 2. Backup Procedure (Logical Custom-Format Archive)

Logical backups use PostgreSQL custom format (`-Fc`), which is compressed, supports selective table restore via `pg_restore`, and is portable across minor versions.

### 2.1 Execution Steps

1. Set the target connection string in a secure session (never commit credentials):
   ```powershell
   $timestamp = Get-Date -Format "yyyyMMdd-HHmmss"
   $backupDir = "D:\Backups\innowit_one\$timestamp"
   New-Item -ItemType Directory -Path $backupDir -Force | Out-Null
   $dumpFile = Join-Path $backupDir "innowit_one_$timestamp.dump"
   ```
2. Run `pg_dump` (read-only snapshot, consistent transaction; strip any Prisma `?schema=...` query parameter because `libpq` rejects it):
   ```powershell
   $pgUrl = $env:PROD_DATABASE_URL -replace '\?schema=[^&]*', ''
   & "C:\Program Files\PostgreSQL\17\bin\pg_dump.exe" `
     --dbname="$pgUrl" `
     --format=custom `
     --compress=6 `
     --no-owner `
     --no-acl `
     --file="$dumpFile"
   if ($LASTEXITCODE -ne 0) { throw "pg_dump failed with exit code $LASTEXITCODE" }
   ```
3. Generate and record the SHA-256 checksum:
   ```powershell
   Get-FileHash -Path $dumpFile -Algorithm SHA256 | Format-List | Out-File "$dumpFile.sha256"
   ```
4. Verify archive readability before marking backup successful:
   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --list "$dumpFile" | Measure-Object -Line
   ```
5. Transfer `$dumpFile` and `$dumpFile.sha256` to encrypted off-host storage and verify destination hash matches source hash.

### 2.2 Physical Base Backup & WAL Archiving (PITR)

For RPO <= 1 hour in production:
- Enable `wal_level = replica`, `archive_mode = on`, and `archive_command` shipping WAL segments to encrypted object storage.
- Schedule weekly `pg_basebackup -Ft -z -P` snapshots paired with continuous WAL archiving.

---

## 3. Isolated Restore & Verification Procedure

**Never restore directly onto live production without an approved maintenance window and pre-restore snapshot.** Always validate restores against an isolated staging or recovery database first.

### 3.1 Pre-Restore Checks

1. Verify archive integrity:
   ```powershell
   $expected = (Get-Content "$dumpFile.sha256" | Select-String "Hash").ToString().Split(":")[1].Trim()
   $actual = (Get-FileHash -Path $dumpFile -Algorithm SHA256).Hash
   if ($expected -ne $actual) { throw "SHA-256 mismatch! Abort restore." }
   ```
2. Inspect archive contents:
   ```powershell
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" --list "$dumpFile"
   ```

### 3.2 Restore to Isolated Target

1. Create a fresh isolated target database (e.g. `innowit_one_restore_verify`):
   ```sql
   CREATE DATABASE innowit_one_restore_verify;
   ```
2. Restore using `pg_restore` with `--exit-on-error` (strip `?schema=...` from URI):
   ```powershell
   $restoreUrl = $env:RESTORE_TARGET_DATABASE_URL -replace '\?schema=[^&]*', ''
   & "C:\Program Files\PostgreSQL\17\bin\pg_restore.exe" `
     --dbname="$restoreUrl" `
     --no-owner `
     --no-acl `
     --exit-on-error `
     "$dumpFile"
   if ($LASTEXITCODE -ne 0) { throw "pg_restore failed with exit code $LASTEXITCODE" }
   ```
3. Verify schema & migration alignment:
   ```powershell
   $env:DATABASE_URL = $env:RESTORE_TARGET_DATABASE_URL
   npx prisma migrate status
   ```
4. Verify row counts and application readiness:
   - Confirm `_prisma_migrations` count matches expected release version.
   - Confirm critical tables (`Organization`, `User`, `Account`, `JournalEntry`, `StockMovement`) have expected non-zero counts.
   - Start application against isolated target and verify `GET /health` and `GET /ready` return HTTP 200.

---

## 4. Migration Rollback & Version Matching

1. **Application + Schema Coupling:** Tag every backend build (`npm run server:build`) with the latest Prisma migration ID in `_prisma_migrations`.
2. **Pre-Migration Mandatory Snapshot:** Before running `npx prisma migrate deploy` on production, execute Section 2 (`pg_dump -Fc`) and verify the archive.
3. **Destructive Backfill Note:** Migrations that backfill `organizationId` (such as `20261128_phase5_idempotency` on `StockMovement` and `Warehouse`) cannot be Losslessly reversed by SQL alone; rollback requires restoring from the pre-migration `pg_dump` archive.

---

## 5. Drill Verification Log

| Date | Target | Tooling | Result | Notes |
|---|---|---|---|---|
| 2026-12-03 | `innowit_one_phase5_test` (authorized test DB) | `pg_dump` 17 + `pg_restore --list` + SHA-256 | **PASS** (`565,578` bytes, `1,144` TOC entries) | Non-destructive archive & TOC verification; production `innowit_one` untouched |
| 2026-12-03 | `innowit_one_phase8_restore_drill` (isolated drill DB) | `pg_restore.exe` 17 (`--no-owner --no-privileges`) | **PASS** (`6,858 ms`, `0` errors; 1:1 parity on `123` tables, `507` indexes, `416` constraints, `2` triggers, `15` migrations) | Full isolated restore & parity verification against `innowit_one_phase5_test`; drill DB dropped cleanly; WAL `archive_mode = off` recorded as `OUTSTANDING` |

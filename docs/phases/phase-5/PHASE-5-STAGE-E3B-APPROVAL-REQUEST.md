# Phase 5 Stage E3B Approval Request

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Status:** `BLOCKED — DATA PREFLIGHT REQUIRED` / `BLOCKED — USER APPROVAL REQUIRED`  
**Prerequisite:** Antigravity Design Review PASS on E3A.1 artifacts

---

## 1. Approval Request

This document requests **explicit user approval** to proceed with Stage E3B:
1. Executing the read-only preflight queries against `innowit_one_phase5_test`.
2. Applying migration `20261128_phase5_idempotency` (contingent on preflight returning zero unsafe rows).
3. Executing the 12 PostgreSQL concurrency/rollback scenarios (`PG-01`..`PG-12`) and `phase5-integration.test.ts` with scoped fixture cleanup.

**Antigravity design PASS is not migration authorization.**

---

## 2. Exact Proposed Migration

| Field | Value |
|-------|-------|
| **Migration Name** | `20261128_phase5_idempotency` |
| **Migration Directory** | `prisma/migrations/20261128_phase5_idempotency/` |
| **Target Database** | `innowit_one_phase5_test` (isolated test database) |
| **Expected Host** | Local/isolated PostgreSQL host from `DATABASE_URL` (credentials omitted) |
| **Production Database** | `innowit_one` — **PROHIBITED** |

---

## 3. Exact Schema, Constraints, Triggers, and Indexes Affected

### 3.1 `Branch` Table
- **New Composite Unique Index:** `Branch_id_organizationId_key` ON `("id", "organizationId")` (FK target for `Warehouse`)
- **Immutability Trigger:** `trg_prevent_branch_org_change_with_warehouses` (blocks changing `Branch.organizationId` while warehouses exist)

### 3.2 `Warehouse` Table
- **New Column:** `organizationId` TEXT NOT NULL (backfilled from `Branch.organizationId`)
- **New Composite Unique Index:** `Warehouse_id_organizationId_key` ON `("id", "organizationId")` (FK target for `StockMovement`)
- **New Composite FK:** `Warehouse_branchId_organizationId_fkey` (`branchId`, `organizationId`) → `Branch(id, organizationId)` ON DELETE RESTRICT
- **Immutability Trigger:** `trg_prevent_warehouse_branch_org_change` (blocks reassigning `Warehouse.branchId` across organizations)

### 3.3 `StockMovement` Table
- **New Column:** `organizationId` TEXT NOT NULL (backfilled from `Warehouse -> Branch -> Organization`, never `Warehouse.branchId`)
- **New Column:** `idempotencyKey` TEXT NULLABLE
- **New Column:** `transferLineId` TEXT NULLABLE
- **New Composite FK:** `StockMovement_warehouseId_organizationId_fkey` (`warehouseId`, `organizationId`) → `Warehouse(id, organizationId)` ON DELETE RESTRICT
- **New Unique Index (unconditional, NULLs distinct):** `StockMovement_org_idem_key` ON `("organizationId", "idempotencyKey")`

### 3.4 `StockTransferOperation` and `StockTransferLine` Tables (New)
- **New Enum:** `TransferOperationStatus` (`PENDING`, `COMPLETED`, `FAILED`, `PARTIAL`)
- **New Table:** `StockTransferOperation` with `StockTransferOperation_org_idem_key` ON `("organizationId", "idempotencyKey")`
- **New Table:** `StockTransferLine` with `StockTransferLine_op_line_key` ON `("transferOperationId", "lineNumber")` and unique `outMovementId` / `inMovementId` references to `StockMovement(id)`

### 3.5 `Shipment` Table
- **New Columns:** `idempotencyKey` TEXT NULLABLE, `payloadHash` TEXT NULLABLE
- **New Unique Index (unconditional, NULLs distinct):** `Shipment_organizationId_idempotencyKey_key` ON `("organizationId", "idempotencyKey")`

### 3.6 `Reservation` Table
- **New Columns:** `idempotencyKey` TEXT NULLABLE, `payloadHash` TEXT NULLABLE
- **Optional Backfill:** active/fulfilled `idempotencyKey` from `sourceType:sourceDocumentId[:sourceLineId]`
- **New Unique Index (unconditional, NULLs distinct):** `Reservation_organizationId_idempotencyKey_key` ON `("organizationId", "idempotencyKey")`

### 3.7 `ThreeWayMatch` Table
- **Drop Constraint:** `ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key`
- **New Unique Index (unconditional, NULLs distinct):** `ThreeWayMatch_org_supplierBill_grn_po_key` ON `("organizationId", "supplierBillId", "grnId", "purchaseOrderId")`

---

## 4. Exact SQL, Safety Guard, and Rollback SQL

Complete SQL and `DO $$ ... RAISE EXCEPTION ... $$` migration-time safety guard are defined in `docs/PHASE-5-STAGE-E3A1-MIGRATION-PROPOSAL.md` Section 2 and Section 4.

- **Safety guard:** Runs after `ADD COLUMN` and `UPDATE` backfill, before `SET NOT NULL` and `ADD CONSTRAINT`. Aborts the migration with `RAISE EXCEPTION` if any `Warehouse.organizationId` is NULL, any `StockMovement.organizationId` is NULL, or any `StockMovement.organizationId != Branch.organizationId`.
- **ThreeWayMatch rollback SQL:**
  ```sql
  DROP INDEX IF EXISTS "ThreeWayMatch_org_supplierBill_grn_po_key";
  ALTER TABLE "ThreeWayMatch" ADD CONSTRAINT "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key" UNIQUE ("supplierBillId", "grnId", "purchaseOrderId");
  ```
- **Rollback limitations:** `Warehouse.organizationId` and `StockMovement.organizationId` backfill cannot restore prior NULLs without pre-migration snapshot tables.

---

## 5. Data Preflight Queries (Must Return 0 Unsafe Rows Before Migration)

All six preflight queries from `docs/PHASE-5-STAGE-E3A1-MIGRATION-PROPOSAL.md` Section 3 must return zero unsafe/duplicate rows against `innowit_one_phase5_test`. A non-zero preflight result halts all migration steps immediately and requires a separate data-remediation approval.

---

## 6. Exact PowerShell Commands Proposed (E3B Only)

### 6.1 Migration Application & Verification
```powershell
$env:DATABASE_URL = "postgresql://<user>:<pass>@<host>:5432/innowit_one_phase5_test?schema=public"
npx prisma migrate deploy
npx prisma validate
```

### 6.2 PostgreSQL Concurrency & Integration Tests
```powershell
$env:RUN_PG_CONCURRENCY = '1'; npx vitest run server/tests/phase5-idempotency-concurrency.integration.test.ts
npx vitest run server/tests/phase5-integration.test.ts
```

### 6.3 Static & Standalone Strict Test Typecheck
```powershell
npx tsc --noEmit -p tsconfig.server.json
npx tsc --ignoreConfig --noEmit --strict --target ES2022 --module ES2022 --moduleResolution bundler --esModuleInterop --skipLibCheck --types node server/tests/phase5-idempotency-concurrency.integration.test.ts
```

---

## 7. Exact PostgreSQL Tests (`PG-01` through `PG-12`) & Cleanup Scope

- File: `server/tests/phase5-idempotency-concurrency.integration.test.ts`
- Scenarios: `PG-01`..`PG-05` (Shipment sequential, barriered concurrent replay, payload conflict, failure/retry, `postInvoiceFromShipment` downstream posting), `PG-06`..`PG-08` (ThreeWayMatch barriered concurrent replay, tenant isolation, payload conflict), `PG-09` (barriered Reservation concurrency), `PG-10`..`PG-12` (Adjustment, GRN, Production missing-COA rollback).
- Cleanup scope: `teardownTenant` deletes only records created under each test's unique `runTag` / `organizationId` in strict FK order (`stockTransferLine` -> `stockTransferOperation` -> `stockMovement`, and `accountingPeriod` before `fiscalYear`).

---

## 8. Production Database Confirmation

**`innowit_one` (production) access is PROHIBITED.**
Shared fail-closed DB guards (`global-setup.ts`, `integration.setup.ts`, `db-singleton.ts`) verify database name and host and reject any non-test database.

---

## 9. Sign-Off

| Role | Approval | Date |
|------|----------|------|
| Antigravity Design Review | [PENDING] | — |
| User (Explicit E3B Approval) | [PENDING] | — |

# Phase 5 Stage E3A.1 Test Evidence

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  

---

## 1. Safe Static/Unit Verification Commands and Results

### 1.1 Prisma Schema Validation
```bash
npx prisma validate
```
**Result:** ✅ PASS — "The schema at prisma/schema.prisma is valid"

### 1.2 Prisma Client Generation
```bash
npx prisma generate
```
**Result:** ✅ PASS — "Generated Prisma Client (v5.22.0) to ./node_modules/@prisma/client in 2.86s"
- Generated client includes new models: `StockTransferOperation`, `StockTransferLine`
- Generated client includes new fields: `Warehouse.organizationId`, `StockMovement.organizationId`, `StockMovement.idempotencyKey`, `StockMovement.transferLineId`, `Shipment.idempotencyKey`, `Shipment.payloadHash`, `Reservation.idempotencyKey`, `Reservation.payloadHash`
- No database connection made during generation

### 1.3 TypeScript Typecheck (Application Source)
```bash
npx tsc --noEmit -p tsconfig.server.json
```
**Result:** 50 pre-existing legacy errors (0 in Phase 5 source files)
- All 50 errors are in legacy files unrelated to Phase 5 (crmPremium, payroll, quotations, meetings, etc.)
- **0 new errors** introduced by E3A.1 changes
- Phase 5 service files (`inventoryService.ts`, `salesService.ts`, `procurementService.ts`, `productionService.ts`, `context.ts`) — **0 errors**

### 1.4 Standalone Strict Typecheck (Test Files)
```bash
npx tsc --ignoreConfig --noEmit --strict --target ES2022 --module ES2022 --moduleResolution bundler --esModuleInterop --skipLibCheck --types node server/tests/phase5-idempotency-concurrency.integration.test.ts
```
**Result:** ✅ PASS — 0 diagnostics (exit 0)
- Fixed `Warehouse` create to include `organizationId: orgId`

### 1.5 Database-Free Unit Tests (Poisoned DATABASE_URL)
```powershell
$env:DATABASE_URL='postgresql://invalid:invalid@127.0.0.1:1/innowit_one_phase5_test'
npx vitest run server/tests/r2-accounting-policy.test.ts server/tests/r3-inventory-idempotency-reservation.test.ts server/tests/r4-shipment-threewaymatch-idempotency.test.ts server/tests/db-safety.test.ts
```
**Result:** ✅ PASS — 4 test files, 57 tests passed, 0 failed, exit 0
- No database connection attempted (poisoned URL)
- All tests use mocks and in-memory logic

### 1.6 Canonical Payload Unit Tests (Poisoned DATABASE_URL)
```powershell
$env:DATABASE_URL='postgresql://invalid:invalid@127.0.0.1:1/innowit_one_phase5_test'
npx vitest run server/tests/canonical-payload.test.ts
```
**Result:** ✅ PASS — 34 tests passed, 0 failed
- Tests cover: immutability, decimal normalization, array sorting, field sensitivity, duplicate line semantics, omitted/nullish handling, transfer payload, reservation payload, ThreeWayMatch key, schema version, match functions

---

## 2. PostgreSQL Concurrency Tests — PREPARED, NOT EXECUTED

**Target File:** `server/tests/phase5-idempotency-concurrency.integration.test.ts`

**Gating:** Tests only run when BOTH:
1. `RUN_PG_CONCURRENCY === '1'`
2. `DATABASE_URL` ends with `_test`

**Current Status:** All 12 scenarios structurally compatible, explicitly `PREPARED — NOT EXECUTED`

| Test ID | Scenario | Status | Key Design |
|---------|----------|--------|------------|
| PG-01 | Shipment sequential replay | PREPARED | Single transaction, idempotency key replay |
| PG-02 | Shipment concurrent replay | PREPARED | Dual `prismaA`/`prismaB` + `Promise.all` → **REQUIRES deterministic barrier** |
| PG-03 | Shipment payload conflict | PREPARED | Same key, different quantity → 409 |
| PG-04 | Shipment failure rollback & retry | PREPARED | No stock → fail → seed stock → retry succeeds |
| PG-05 | Shipment downstream invoice | PREPARED | **Direct `salesInvoice.create` → MUST use `postInvoiceFromShipment`** |
| PG-06 | ThreeWayMatch concurrent replay | PREPARED | Dual transaction + `Promise.all` → **REQUIRES deterministic barrier** |
| PG-07 | ThreeWayMatch tenant isolation | PREPARED | Cross-tenant attempt rejected |
| PG-08 | ThreeWayMatch payload conflict | PREPARED | Variance status → replay → 409 |
| PG-09 | Reservation concurrency | PREPARED | `Promise.allSettled` + conditional reserve → **REQUIRES deterministic barrier** |
| PG-10 | Inventory adjustment rollback | PREPARED | Missing COA mapping → ACCOUNT_MAPPING_REQUIRED |
| PG-11 | GRN rollback | PREPARED | Missing COA mapping → full rollback |
| PG-12 | Production completion rollback | PREPARED | Missing FG account → rollback |

**Barrier Design Required (E3A1-04):**
- PG-02, PG-06, PG-09: Replace `Promise.all`/`Promise.allSettled` with in-process rendezvous barrier
- Synchronize independent Prisma transactions at contested insert point
- Bounded timeout, failed worker releases barrier
- Verify distinct PostgreSQL backend connections via `pg_backend_pid()`

**Invoice Posting Path Required (E3A1-04):**
- PG-05: Replace direct `prisma.salesInvoice.create` with call to `salesService.postInvoiceFromShipment` or actual production orchestrator

---

## 3. Integration Test Suite (Not Executed)

**File:** `server/tests/phase5-integration.test.ts`
- Teardown order corrected: `accountingPeriod` before `fiscalYear` (FK `onDelete: Restrict`)
- Added mandatory accounting fixture accounts
- **Status:** SOURCE VERIFIED — RUNTIME NOT VERIFIED
- **Not executed** during E3A.1 (requires database)

---

## 4. TypeScript Caveat

**`tsconfig.server.json` excludes `server/tests/**`:**
```json
"exclude": ["node_modules", "dist", "server/tests/**"]
```
- `npx tsc --noEmit -p tsconfig.server.json` does **not** typecheck test files
- Test files require standalone strict `tsc --ignoreConfig --module ES2022` (as shown in §1.4)
- This is by design and documented in Antigravity re-review §11

---

## 5. No Database Access Evidence

| Check | Result |
|-------|--------|
| `npx prisma validate` | Local-only, no DB connection |
| `npx prisma generate` | Local-only, no DB connection (generator is `prisma-client-js`) |
| Unit tests (r2, r3, r4, db-safety, canonical-payload) | Run with poisoned `DATABASE_URL`; no socket/connection attempts |
| PG concurrency tests | Gated by `RUN_PG_CONCURRENCY === '1'` AND `_test` suffix; not executed |
| Integration tests | Not executed |
| Preflight 3.2 | Not executed |
| Migration commands | Not executed |

---

## 6. Summary

| Verification | Status | Evidence |
|--------------|--------|----------|
| Prisma schema valid | ✅ | Exit 0 |
| Prisma Client generated | ✅ | New models/fields in client |
| App source typecheck | ✅ | 0 new Phase 5 errors |
| PG test file typecheck | ✅ | Standalone strict pass |
| Unit tests (4 suites) | ✅ | 57/57 pass, poisoned DB |
| Canonical payload tests | ✅ | 34/34 pass |
| PG tests executed | ❌ | Explicitly NOT EXECUTED (gated) |
| Database contacted | ❌ | No — all checks local/static |
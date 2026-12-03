# Phase 5 Stage E3A — Antigravity Independent Re-Review

**Reviewer:** Antigravity  
**Implementation Agent:** OpenCode  
**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build` (tracking `innowit/work/innowit-one-build`, `[ahead 5]`)  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**External Backup:** `C:\Users\thee-keem\Projects\e3a-backup-20261128-152738`  
**Mode:** STRICT READ-ONLY (only this review report created)  
**Date:** 2026-11-29  

---

## 1. Final Recommendation

**`CONDITIONAL — SPECIFIC DESIGN GAPS MUST BE CORRECTED`**

The nine previously reported defects were genuinely corrected in the primary E3A documents, `server/tests/phase5-integration.test.ts`, `server/tests/phase5-idempotency-concurrency.integration.test.ts`, and `SHA256SUMS.txt`. Git state and external backup checksums are intact, and no database connection or mutation occurred.

However, four specific design and artifact-consistency gaps prevent `APPROVE E3A DESIGN FOR USER REVIEW`:
1. **`StockMovement` cross-tenant warehouse integrity (Criterion 8):** `StockMovement.organizationId` only has a foreign key to `Organization(id)`. There is no database-enforced constraint guaranteeing `StockMovement.organizationId === Warehouse -> Branch.organizationId`.
2. **`transferStock` multi-row uniqueness collision (Criterion 9):** `transferStock` writes two `StockMovement` rows (`TRANSFER_OUT` and `TRANSFER_IN`) in the same `organizationId`. Assigning both the same `idempotencyKey` under `@@unique([organizationId, idempotencyKey])` will cause `P2002` on the second row of every legitimate transfer.
3. **Stale `PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` (Criterion 1):** Still specifies `WHERE "idempotencyKey" IS NOT NULL` partial indexes (contradicting `MIGRATION-PROPOSAL.md` and Prisma `@@unique`), still states the original `ThreeWayMatch` constraint cannot be restored without knowing its exact name, and omits `RUN_PG_CONCURRENCY=1` from the PG test command.
4. **Concurrency & downstream test-design gaps (Criterion 14):** `PG-02`, `PG-06`, and `PG-09` use `Promise.all` / `Promise.allSettled` without deterministic barrier synchronization, and `PG-05` creates `SalesInvoice` directly rather than exercising `postInvoiceFromShipment`.

---

## 2. Actual Branch, HEAD, and Git Status (`VERIFIED`)

Executed `git status --short --branch`, `git rev-parse HEAD`, `git diff --cached --stat`, and `git diff --stat`:
- **Branch:** `work/innowit-one-build...innowit/work/innowit-one-build [ahead 5]`
- **HEAD / Stage B Recovery SHA:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051` (verified as current HEAD; `a3fb54b`, `ed7612f`, `64949f4`, `2501755` in history)
- **Staged changes:** 0 files
- **Modified tracked files (8):**
  - `server/routes/sales.ts`
  - `server/services/accounting/context.ts`
  - `server/services/inventory/inventoryService.ts`
  - `server/services/procurement/procurementService.ts`
  - `server/services/production/productionService.ts`
  - `server/services/sales/salesService.ts`
  - `server/tests/phase5-integration.test.ts`
  - `server/tests/test-db.ts`
  - Diff total: `8 files changed, 435 insertions(+), 202 deletions(-)`
- **Untracked files (20):**
  - 3 root files: `REVIEW_REPORT.md`, `REVIEW_REPORT_SUMMARY.md`, `baseline-diffs.patch`
  - 4 pre-existing unit test files: `server/tests/db-safety.test.ts`, `server/tests/r2-accounting-policy.test.ts`, `server/tests/r3-inventory-idempotency-reservation.test.ts`, `server/tests/r4-shipment-threewaymatch-idempotency.test.ts`
  - 12 Stage E3A/E3B docs under `docs/PHASE-5-STAGE-E3A-*.md` and `docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md`
  - 1 new PG test file: `server/tests/phase5-idempotency-concurrency.integration.test.ts`
- **No commits were made** during E3A or this review.

---

## 3. Backup Inventory & Checksum Review (`VERIFIED`)

- **Location:** `C:\Users\thee-keem\Projects\e3a-backup-20261128-152738` (confirmed outside repository).
- **File count:** 16 files total (15 backed-up files + `SHA256SUMS.txt`).
- **Checksum verification:** All 15 entries in `SHA256SUMS.txt` were recomputed via `Get-FileHash -Algorithm SHA256` without modifying backup content. **15/15 MATCH** (`baseline-diffs.patch`, `REVIEW_REPORT_SUMMARY.md`, `REVIEW_REPORT.md`, `server/routes/sales.ts`, `server/services/accounting/context.ts`, `server/services/inventory/inventoryService.ts`, `server/services/procurement/procurementService.ts`, `server/services/production/productionService.ts`, `server/services/sales/salesService.ts`, `server/tests/db-safety.test.ts`, `server/tests/phase5-integration.test.ts`, `server/tests/r2-accounting-policy.test.ts`, `server/tests/r3-inventory-idempotency-reservation.test.ts`, `server/tests/r4-shipment-threewaymatch-idempotency.test.ts`, `server/tests/test-db.ts`).

---

## 4. Artifact-by-Artifact Matrix

| # | Artifact | Status | Consistency & Findings |
|---|---|---|---|
| 1 | `docs/PHASE-5-STAGE-E3A-BASELINE.md` | `VERIFIED` | Accurately records 8 modified tracked + 7 pre-existing untracked at E3A-0, 15 backup hashes, HEAD `28f3beb`, 50 legacy TS errors, 57/57 unit tests. |
| 2 | `docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md` | `CONDITIONAL` | Uses `@@unique([organizationId, idempotencyKey])` in all 3 snippets. **Gap:** §3.2 (`transferStock`) assigns same `idempotencyKey` to both `TRANSFER_OUT` and `TRANSFER_IN`; no DB-level org/warehouse consistency. |
| 3 | `docs/PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md` | `CONDITIONAL` | Status `BLOCKED — DATA PREFLIGHT REQUIRED`. Single `Warehouse -> Branch -> Organization` backfill, no `WHERE` partial index predicates, `ThreeWayMatch` rollback restored, accurate PostgreSQL NULL semantics. **Gap:** No DB-level org/warehouse constraint on `StockMovement`; inline `SELECT ... LIMIT 10` does not raise an exception by itself inside SQL. |
| 4 | `docs/PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` | `CONDITIONAL` | Documents P2002 recovery in a new `prisma.$transaction` and canonical payload helpers. **Gap:** §2.2 repeats `transferStock` sharing one key across 2 movements; §5.1 lacks a `canonicalizeTransferPayload` helper; changes are post-migration and not yet in source. |
| 5 | `docs/PHASE-5-STAGE-E3A-POSTGRES-TEST-PLAN.md` | `CONDITIONAL` | All 12 scenarios (`PG-01`..`PG-12`) specified and marked `PREPARED — NOT EXECUTED`. **Minor:** §3/§5 snippets differ slightly from `phase5-idempotency-concurrency.integration.test.ts` (e.g., `PG-05` direct `salesInvoice.create` vs `postInvoiceFromShipment`). |
| 6 | `docs/PHASE-5-STAGE-E3A-TEARDOWN-CORRECTION.md` | `VERIFIED` (minor stale line) | Documents full FK graph and source edit in `phase5-integration.test.ts` lines 241-244. **Stale note:** Line 242 still says "will be applied ... during E3B", contradicting line 222. |
| 7 | `docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-BASELINE.md` | `VERIFIED` | Properly labeled `RECONSTRUCTED AFTER STAGE E.2` with `VERIFIED`/`REPORTED`/`NOT VERIFIED` qualifiers. |
| 8 | `docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-REGISTER.md` | `VERIFIED` | Properly qualified; records `GAP-01`..`GAP-08`. |
| 9 | `docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-TEST-EVIDENCE.md` | `VERIFIED` | Properly qualifies Stage B/E.1 counts as `REPORTED` without fabricating logs. |
| 10 | `docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-CLOSEOUT.md` | `VERIFIED` | Properly labeled and qualified. |
| 11 | `docs/PHASE-5-STAGE-E3A-CLOSEOUT.md` | `VERIFIED` (minor stale line) | Sections 12-13 record audit pass, `tsconfig.server.json` caveat, and executed checks. **Stale note:** Line 198 still mentions "PostgreSQL partial index behavior accepted" for `ThreeWayMatch`. |
| 12 | `docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` | `FAILED` (stale) | **Contradicts corrected `MIGRATION-PROPOSAL.md`:** retains `WHERE "idempotencyKey" IS NOT NULL` on lines 34, 40, 46, 60, 65, 69; retains outdated rollback comment on line 134; omits `RUN_PG_CONCURRENCY=1` on line 182. |
| 13 | External backup `e3a-backup-20261128-152738` | `VERIFIED` | Outside repo; 15/15 files + `SHA256SUMS.txt` verified. |

---

## 5. Nine-Defect Verification Matrix

| # | Severity | Defect | Verification Result | Evidence |
|---|---|---|---|---|
| 1 | Blocker | Teardown source still deleted `FiscalYear` before `AccountingPeriod` | `VERIFIED` (source) / `NOT VERIFIED` (runtime) | `server/tests/phase5-integration.test.ts` lines 243-244 now delete `accountingPeriod` before `fiscalYear`. |
| 2 | Blocker | `StockMovement` backfill assigned `Warehouse.branchId` to `organizationId` | `VERIFIED` (SQL) / `BLOCKED — DATA PREFLIGHT REQUIRED` | `MIGRATION-PROPOSAL.md` lines 180-184 use single `JOIN "Branch" b ON w."branchId" = b.id`; `branchId` assignment removed. |
| 3 | High | `ThreeWayMatch` rollback left original constraint commented out | `VERIFIED` in `MIGRATION-PROPOSAL.md` / `FAILED` in `E3B-APPROVAL-REQUEST.md` | `MIGRATION-PROPOSAL.md` line 395 restores `ALTER TABLE "ThreeWayMatch" ADD CONSTRAINT "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key" UNIQUE (...)`; `E3B-APPROVAL-REQUEST.md` line 134 still stale. |
| 4 | High | Per-field `@unique(map:)` made `idempotencyKey` globally unique | `VERIFIED` | `IDEMPOTENCY-DESIGN.md` (3 snippets) and `MIGRATION-PROPOSAL.md` use `@@unique([organizationId, idempotencyKey])`. |
| 5 | High | Partial indexes `WHERE idempotencyKey IS NOT NULL` conflicted with Prisma `@@unique` | `VERIFIED` in `MIGRATION-PROPOSAL.md` / `FAILED` in `E3B-APPROVAL-REQUEST.md` | `MIGRATION-PROPOSAL.md` removed `WHERE` predicates; `E3B-APPROVAL-REQUEST.md` lines 34, 40, 46, 60, 65, 69 still retain them. |
| 6 | High | `PG-01`–`PG-12` test file absent | `VERIFIED` (exists, 12 gated tests) | `server/tests/phase5-idempotency-concurrency.integration.test.ts` exists (959 lines, 12 `it` blocks `PG-01`..`PG-12`, gated by `PG_ENABLED`). |
| 7 | Medium | Migration omitted `BLOCKED — DATA PREFLIGHT REQUIRED` | `VERIFIED` | Present in `MIGRATION-PROPOSAL.md` line 7 & line 422, and `E3B-APPROVAL-REQUEST.md` §6/§14. |
| 8 | Medium | Closeout said tests not executed / TS pending | `VERIFIED` | Independently re-run: `prisma validate` exit 0; `tsc` 50 errors (0 Phase 5); 4 unit suites 57/57 passed exit 0; standalone strict `tsc` on PG file exit 0. |
| 9 | Low | Baseline said 11 untracked; no backup manifest | `VERIFIED` | `BASELINE.md` corrected to 7 untracked at E3A-0; `SHA256SUMS.txt` present and 15/15 matched. |

**ThreeWayMatch NULL-semantics comments:** `VERIFIED` — `MIGRATION-PROPOSAL.md` lines 227-233 accurately state PostgreSQL permits `NULL` in unique indexes and treats each `NULL` as distinct.

---

## 6. Operation & Model Assessments (`Shipment`, `StockMovement`, `Reservation`, `ThreeWayMatch`)

| Operation / Model | Current Source Protection | Proposed E3A Design | Assessment |
|---|---|---|---|
| `shipSalesOrder` / `Shipment` | `APPLICATION LOOKUP ONLY` (`tx.shipment.findFirst` on `organizationId` + `referenceDocument` in `salesService.ts` lines 194-197) | `DATABASE UNIQUE` (`@@unique([organizationId, idempotencyKey])`) + new-TX `P2002` recovery | `VERIFIED` (design): `Shipment` has native `organizationId`, nullable `idempotencyKey` preserves legacy rows, `referenceDocument` is decoupled. Not yet implemented in `salesService.ts` (post-migration). |
| `createStockMovement` / `StockMovement` | `APPLICATION LOOKUP ONLY` (`tx.stockMovement.findFirst` on `referenceDocument: idempotencyReference(key)` + `warehouse.branch.organizationId` in `inventoryService.ts` lines 261-268) | `DATABASE UNIQUE` (`@@unique([organizationId, idempotencyKey])` + FK to `Organization(id)`) | `FAILED` (DB tenant consistency): FK to `Organization` does not prevent `StockMovement.organizationId` from disagreeing with `Warehouse -> Branch.organizationId`. |
| `transferStock` / `StockMovement` | `APPLICATION LOOKUP ONLY` (checks `fromWarehouseId` `TRANSFER_OUT` row; line 725 returns `{ outMovement: existing, inMovement: existing }` on replay) | Same `StockMovement` `@@unique([organizationId, idempotencyKey])` shared across `TRANSFER_OUT` and `TRANSFER_IN` | `FAILED` (cardinality): Writing 2 rows in the same `organizationId` with the same `idempotencyKey` will trigger `P2002` on `inMovement` during the first transfer. |
| `reserveStock` / `Reservation` | `ATOMIC CONDITIONAL WRITE` (`$executeRaw` `UPDATE "WarehouseStock"` in `inventoryService.ts` lines 553-559) + `APPLICATION LOOKUP ONLY` (`tx.reservation.findFirst` lines 534-541) | `DATABASE UNIQUE` (`@@unique([organizationId, idempotencyKey])`) + new-TX `P2002` recovery | `CONDITIONAL`: Works for 1-row-per-call `reserveStock`, but non-partial `@@unique` on derived `${sourceType}:${sourceDocumentId}:${sourceLineId}` would block re-reserving after a reservation is `RELEASED` unless a new key is supplied. |
| `runThreeWayMatch` / `ThreeWayMatch` | `DATABASE UNIQUE` (global `@@unique([supplierBillId, grnId, purchaseOrderId])` in `schema.prisma` line 2214) + org-scoped `findFirst` (`procurementService.ts` lines 931-938) | `DATABASE UNIQUE` (`@@unique([organizationId, supplierBillId, grnId, purchaseOrderId])`) + new-TX `P2002` recovery | `VERIFIED` (with nullable-column caveat): `grnId` and `purchaseOrderId` are nullable in schema, so PostgreSQL treats NULLs as distinct; acceptable only when service requires both IDs (`procurementService.ts` lines 911-912). |

---

## 7. Organization/Warehouse Integrity and Transfer Multi-Row Analysis

1. **`StockMovement.organizationId` vs `Warehouse -> Branch.organizationId` (`FAILED`):**
   - In `prisma/schema.prisma` line 1419, `Warehouse` belongs to `Branch` (`branchId`), not directly to `Organization`.
   - Adding `StockMovement.organizationId` with only `FOREIGN KEY ("organizationId") REFERENCES "Organization"(id)` allows a buggy or raw write to insert a `StockMovement` referencing Org A while `warehouseId` belongs to Org B.
   - **Required fix:** Enforce at the database level (e.g., denormalize/composite-unique `(id, organizationId)` on `Warehouse` or enforce via a PostgreSQL `BEFORE INSERT OR UPDATE` trigger verifying `NEW."organizationId" = b."organizationId"` from `Warehouse JOIN Branch`).

2. **`transferStock` Multi-Row & Replay Semantics (`FAILED`):**
   - `inventoryService.ts` lines 821-867 create two `StockMovement` rows (`TRANSFER_OUT` at `fromWarehouseId` and `TRANSFER_IN` at `toWarehouseId`) in the same `organizationId`.
   - Sharing one `idempotencyKey` across both rows violates `@@unique([organizationId, idempotencyKey])` on the `TRANSFER_IN` insert.
   - **Required fix:** Either suffix the leg keys (`${key}:OUT` / `${key}:IN` or `${key}:1` / `${key}:2`) or introduce a parent transfer/idempotency record, and fix replay to return both distinct movements (`outMovement` and `inMovement`) rather than `{ outMovement: existing, inMovement: existing }`.

---

## 8. P2002 Recovery and Canonical Payload Assessment

- **P2002 Recovery (`DESIGNED IN DOCS — NOT IMPLEMENTED IN SOURCE`):**
  - `APPLICATION-CHANGES.md` correctly specifies catching only the expected `P2002` constraint, rethrowing unrelated `P2002`s, and recovering in a **new** `prisma.$transaction(async (recoveryTx) => ...)` outside the aborted PostgreSQL transaction.
  - **Architectural note:** In current source (`salesService.ts`, `inventoryService.ts`, `procurementService.ts`), all 5 functions accept `tx: Prisma.TransactionClient` from the caller. A service method cannot exit a caller-owned aborted `tx` unless it either owns the outer `$transaction` or propagates the `P2002` to a transaction-owning wrapper.
- **Canonical Payload (`PARTIAL`):**
  - `APPLICATION-CHANGES.md` §5.1 defines `normalizeDecimal` (`toFixed(2)`), `sortByProductId`, and canonical helpers for Shipment, StockMovement, and Reservation, but omits `transferStock`, mutates `serialNumbers` in place via `.sort()`, and relies on object literal key order.
  - Current source (`salesService.ts`, `inventoryService.ts`) does not yet check `warehouseId`/`batchId`/`serialNumbers` on Shipment or `unitCost`/`landedCost`/`batchId`/`serialNumbers` on StockMovement.

---

## 9. Migration SQL and Preflight 3.2 Review

- **Migration `20261128_phase5_idempotency` (`BLOCKED — DATA PREFLIGHT REQUIRED`):**
  - `MIGRATION-PROPOSAL.md` SQL matches the Prisma schema draft in §1 (non-partial unique indexes, `StockMovement` backfill via `Warehouse -> Branch -> Organization`, `ThreeWayMatch` rollback restored).
  - **Preflight 3.2 (`NOT VERIFIED` — DB prohibited):** `MIGRATION-PROPOSAL.md` lines 260-270 correctly use `LEFT JOIN "Warehouse" w ... LEFT JOIN "Branch" b ... WHERE b."organizationId" IS NULL` to catch NULLs, orphans, and broken chains, and §3.6 checks for `sm."organizationId" != b."organizationId"`.
  - **SQL guard note:** Line 188 inside the draft migration (`SELECT sm.id FROM "StockMovement" sm WHERE sm."organizationId" IS NULL LIMIT 10;`) is a `SELECT`, not an exception-raising `DO $$ ... RAISE EXCEPTION ... END $$;` block, so it will not abort `prisma migrate deploy` on its own if preflight 3.2 is skipped.

---

## 10. PG-01–PG-12 Test Design Assessment

Inspected `server/tests/phase5-idempotency-concurrency.integration.test.ts` (959 lines, gated by `PG_ENABLED = process.env.RUN_PG_CONCURRENCY === '1' && process.env.DATABASE_URL?.endsWith('_test')`).

| ID | Exact Title | Tx / Concurrency | Persisted Assertions | Classification |
|---|---|---|---|---|
| `PG-01` | `PG-01 Shipment sequential replay returns one logical shipment and one stock issue` | Sequential (`prismaA`) | `shipment.count == 1`, `ISSUE` movement `count == 1`, `quantityOnHand == 5` | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-02` | `PG-02 Shipment concurrent replay creates exactly one shipment across independent transactions` | Dual `prismaA`/`prismaB` + `Promise.all` (no barrier) | Same `shipment.id`, `movements.length` sum `1`, `shipment.count == 1`, `quantityOnHand == 7` | `TEST DESIGN PARTIAL` (no barrier; no `P2002` recovery in source yet) |
| `PG-03` | `PG-03 Shipment same key with a materially different payload returns 409 IDEMPOTENCY_CONFLICT` | Sequential (`prismaA`) | `409 IDEMPOTENCY_CONFLICT`, `shipment.count == 1`, `quantityOnHand == 5` | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-04` | `PG-04 Failed shipment leaves no partial shipment, stock, AR or GL state and a retry succeeds once` | Sequential (`prismaA`) | 0 shipments/movements/journals/invoices after fail; 1 shipment & `quantityOnHand == 0` after retry | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-05` | `PG-05 Shipment replay creates no duplicate AR invoice or journal entry` | Sequential (`prismaA`) | `salesInvoice.count == 1`, `journalEntry.count == journalsBefore`, `shipment.count == 1` | `TEST DESIGN PARTIAL` (inserts `salesInvoice` directly instead of calling `postInvoiceFromShipment`) |
| `PG-06` | `PG-06 ThreeWayMatch concurrent replay creates one logical match with no duplicate AP or GL effect` | Dual `prismaA`/`prismaB` + `Promise.all` (no barrier) | Same `match.id`, `EXACT_MATCH`, `threeWayMatch.count == 1`, `journalEntry.count <= 1` | `TEST DESIGN PARTIAL` (no barrier; no `P2002` recovery in source yet) |
| `PG-07` | `PG-07 ThreeWayMatch cannot retrieve, reuse or expose another organization match` | Sequential (`prismaA`, 2 orgs) | Tenant B rejected; Tenant A matches once; counts 0 vs 1 | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-08` | `PG-08 ThreeWayMatch same identity with a different semantic outcome returns a controlled conflict` | Sequential (`prismaA`) | First `PRICE_VARIANCE`/`BOTH_VARIANCE`; replay `IDEMPOTENCY_CONFLICT`; `count == 1` | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-09` | `PG-09 Concurrent reservations cannot oversell and reserved totals reconcile` | Dual `prismaA`/`prismaB` + `Promise.allSettled` (no barrier) + replay | 1 fulfilled, 1 rejected, `quantityReserved == 6`, 1 active reservation after replay | `TEST DESIGN PARTIAL` (no barrier) |
| `PG-10` | `PG-10 Inventory adjustment rollback leaves no partial movement, inventory or journal` | Sequential (`prismaA`, no accounts) | `ACCOUNT_MAPPING_REQUIRED`, 0 movements, 0 journals, `quantityOnHand == 0` | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-11` | `PG-11 GRN rollback leaves no partial receipt, stock, AP or GL effect` | Sequential (`prismaA`, no accounts) | `ACCOUNT_MAPPING_REQUIRED`, 0 GRNs/items/movements/stock/journals | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |
| `PG-12` | `PG-12 Production completion rollback leaves no partial output, stock or journal` | Sequential (`prismaA`, no FIN/var accounts) | `ACCOUNT_MAPPING_REQUIRED`, order not `COMPLETED`, 0 outputs/FIN receipts/new journals | `BLOCKED — SCHEMA/MIGRATION REQUIRED` |

---

## 11. TypeScript & Test Verification Caveat (`VERIFIED`)

- `tsconfig.server.json` line 20 contains `"exclude": ["node_modules", "dist", "server/tests/**"]`.
- **Executed read-only checks:**
  - `npx prisma validate`: **PASS** (exit 0).
  - `npx tsc --noEmit -p tsconfig.server.json`: **50 diagnostics** (exit 1), 0 in Phase 5 source files, all in 14 legacy files. **Does not typecheck any file under `server/tests/**`**.
  - Standalone strict TypeScript on `server/tests/phase5-idempotency-concurrency.integration.test.ts` (`npx tsc --ignoreConfig --noEmit --strict --target ES2022 --module ES2022 --moduleResolution bundler --esModuleInterop --skipLibCheck --types node ...`): **0 diagnostics** (exit 0). Other test files (`r2`, `r3`, `r4`, `db-safety`, `phase5-integration.test.ts`) remain Vitest-transpile-only.
  - Safe unit suites (`r2-accounting-policy.test.ts`, `r3-inventory-idempotency-reservation.test.ts`, `r4-shipment-threewaymatch-idempotency.test.ts`, `db-safety.test.ts`) with poisoned `DATABASE_URL="postgresql://invalid:invalid@127.0.0.1:1/innowit_one_phase5_test"`: **4 files passed, 57/57 tests passed, 0 failed, exit 0**.

---

## 12. Teardown Source Verification & Runtime Limitation

- **Status:** `SOURCE VERIFIED — RUNTIME NOT VERIFIED`
- `server/tests/phase5-integration.test.ts` lines 241-244 delete `accountingPeriod` before `fiscalYear` (`onDelete: Restrict` in `prisma/schema.prisma` line 2563). All deletes in `afterAll` (lines 201-248) are scoped to `orgId` or `branchId`, no broad `deleteMany({})` is present, and errors propagate to fail the test process.
- `server/tests/phase5-idempotency-concurrency.integration.test.ts` `teardownTenant` (lines 210-263) also deletes `accountingPeriod` before `fiscalYear` and additionally cleans `salesInvoiceItem` and `salesInvoice` (created in `PG-05`).
- Runtime remains `NOT VERIFIED` until executed against `innowit_one_phase5_test` under E3B.

---

## 13. Fast-Tier Dispatch Provenance Limitation

- OpenCode reported four fast-tier audit dispatches failed because `opencode/glm-5.3-flash-free` was unavailable, and completed the work directly.
- Treated as a **non-material provenance limitation**: all claimed artifacts and checks were independently verified on disk and via read-only commands in this review.

---

## 14. E3B Approval Readiness (`BLOCKED — USER APPROVAL REQUIRED` & `BLOCKED — DATA PREFLIGHT REQUIRED`)

`docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` is **NOT READY** for user sign-off until corrected:
- It specifies `innowit_one_phase5_test`, prohibits `innowit_one`, omits credentials, and lists preflight 3.2 and PG-01..PG-12.
- However, it still contains **stale partial-index SQL** (`WHERE "idempotencyKey" IS NOT NULL`), **stale `ThreeWayMatch` rollback commentary**, and **omits `RUN_PG_CONCURRENCY=1`** from the PG test command.
- **Note:** Even after corrections, E3B remains `BLOCKED — DATA PREFLIGHT REQUIRED` (preflight 3.2 must return 0 rows in E3B before migration) and `BLOCKED — USER APPROVAL REQUIRED`.

---

## 15. Exact Blockers & Measurable Closure Criteria

To achieve `APPROVE E3A DESIGN FOR USER REVIEW`:
1. **Enforce `StockMovement` org/warehouse consistency at DB level:** Update `MIGRATION-PROPOSAL.md` and `IDEMPOTENCY-DESIGN.md` with a database-level mechanism (e.g., trigger or composite FK) guaranteeing `StockMovement.organizationId = Branch.organizationId` for `warehouseId`.
2. **Fix `transferStock` multi-row uniqueness collision:** Update `IDEMPOTENCY-DESIGN.md`, `APPLICATION-CHANGES.md`, and `inventoryService.ts` replay design so `TRANSFER_OUT` and `TRANSFER_IN` do not collide on `@@unique([organizationId, idempotencyKey])` and replay returns both distinct movements.
3. **Sync `PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` (and minor stale lines in `CLOSEOUT.md` / `TEARDOWN-CORRECTION.md`):** Remove all `WHERE "idempotencyKey" IS NOT NULL` clauses, restore the exact `ThreeWayMatch` rollback `ADD CONSTRAINT`, and include `RUN_PG_CONCURRENCY=1` in the PG test command.
4. **Strengthen PG test design (`PG-02`, `PG-06`, `PG-09`, `PG-05`):** Add deterministic barrier synchronization for concurrent races and exercise `postInvoiceFromShipment` in `PG-05` (or explicitly scope `PG-05` if `postInvoiceFromShipment` is separate), and add a `DO $$ ... RAISE EXCEPTION ... $$` guard in the migration SQL if `organizationId IS NULL` after backfill.

---

## 16. Database & Scope Lock Confirmations

- **No database connection or mutation:** Explicitly confirmed. No connection was made to `innowit_one` or `innowit_one_phase5_test`; no migration, seed, preflight query, or integration test was executed; `npx vitest run` on unit suites ran with poisoned `DATABASE_URL`.
- **No out-of-scope work started:** Explicitly confirmed. Wave 5.6, Fixed Assets, Projects, Phase 6, Huddles/SFU, and unrelated Phase 1–4 cleanup were not started.

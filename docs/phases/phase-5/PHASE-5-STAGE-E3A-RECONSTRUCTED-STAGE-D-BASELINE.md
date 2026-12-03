# Phase 5 Stage D Remediation Baseline (Reconstructed After Stage E.2)

**Label:** `RECONSTRUCTED AFTER STAGE E.2`  
**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Original Stage D Date:** Estimated 2026-11-25 to 2026-11-26 (based on migration timestamps)  
**Reconstruction Date:** 2026-11-28  
**Source Evidence:** Stage B Closeout Report, Git History, Migration Files, Current Repository State  

---

## 1. Reconstruction Methodology

This document is **reconstructed** from retained evidence because the original Stage D closeout documents were absent at the time of Stage E.2 review.

**Sources Used:**
- `docs/PHASE-5-STAGE-B-CLOSEOUT.md` (contemporaneous, verified)
- Git commit history (`28f3beb`, `a3fb54b`, `ed7612f`, `64949f4`)
- Migration files: `20261125_phase4_accounting_engine`, `20261125_phase4_audit_scope`, `20261125_phase4_posting_mappings`, `20261126_phase5_inventory`
- Current modified/untracked files from Stage E.2 baseline
- `REVIEW_REPORT.md` and `REVIEW_REPORT_SUMMARY.md` (database safety review)

**Evidence Qualification:**
- **VERIFIED:** Facts directly observable in retained artifacts (code, migrations, git history)
- **REPORTED:** Facts stated in Stage B closeout but not independently re-verified
- **NOT VERIFIED:** Claims that cannot be confirmed from retained evidence

---

## 2. Stage D Scope (Reconstructed)

### 2.1 Waves Covered
Based on Stage B closeout and migration timestamps, Stage D covered:

| Wave | Description | Migration | Status |
|------|-------------|-----------|--------|
| 5.2 | Inventory (FIFO, reservations, transfers) | `20261126_phase5_inventory` | REPORTED complete |
| 5.3 | Procurement (PRQ→RFQ→PO→GRN→3-Way Match) | Included in Phase 5 inventory migration | REPORTED complete |
| 5.4 | Sales Fulfillment (Allocate→Ship→Invoice) | Included in Phase 5 inventory migration | REPORTED complete |
| 5.5 | Production (BOM→Order→Issue→Output→Complete) | Included in Phase 5 inventory migration | REPORTED complete |
| P5-AUD-001 | Database Guards | Schema changes in earlier migrations | VERIFIED complete |

### 2.2 Explicitly NOT in Stage D
- Wave 5.6 Fixed Assets (not started per directive)
- Projects module
- Phase 6
- Huddles/SFU
- Desktop multi-client remediation
- Legacy TypeScript cleanup (Phase 1–4)

---

## 3. Baseline State at Stage D Start (Reconstructed)

### 3.1 Git State at Stage D Start
**Estimated Commit:** `64949f4` (phase5 wave5.0: baseline audit, test DB provisioning, Phase 4 carry-forward fixes)

### 3.2 Schema State
**Pre-Stage D Migration:** `20261125_phase4_posting_mappings` (last Phase 4 migration)

**Post-Stage D Migration:** `20261126_phase5_inventory` (Phase 5 inventory domain)

### 3.3 Key Models Added/Modified in Stage D
From migration `20261126_phase5_inventory`:
- **New Enums:** `CostingMethod`, `SourceType`, `ReservationSource`, `ReservationStatus`, `SuggestionStatus`
- **New Tables:** `ProductCostLayer`, `Bin`, `Reservation`, `ReorderRule`, `ReorderSuggestion`
- **Modified Tables:** `Product` (costing fields), `WarehouseStock` (binId, inTransit, quarantined, valuation), `StockMovement` (binId, costLayerIds, valuationMethod, batchId, serialNumbers, expiryDate, reservationId, reversalId)

---

## 4. Remediation Work Performed (Reconstructed from Stage B Closeout)

### 4.1 P5-AUD-001 Database Guards (VERIFIED)
- `assertTestDatabaseUrl` exported from `global-setup.ts`, `integration.setup.ts`, `db-singleton.ts`
- Enforces explicit `DATABASE_URL` ending with `_test`
- Production `innowit_one` blocked
- `cleanGlobalTestData()` updated with Phase 5 dependency ordering

### 4.2 Wave 5.2 Inventory (REPORTED)
- Organization-scoped FIFO cost layers (`ProductCostLayer`)
- Idempotency key checks before mutation (application-level `findFirst`)
- Negative-stock prevention on ISSUE/TRANSFER_OUT
- Atomic warehouse transfers (`transferStock` with FIFO layer transfer)
- Stock reservations/releases with atomic conditional update
- `tx`-bound `emitDomainEvent`
- GL posting on adjustments (non-fatal when COA mapping absent)

### 4.3 Wave 5.3 Procurement (REPORTED)
- Full workflow: `createPurchaseRequisition` → `submitRequisition` → `approveRequisition` → `createRFQ` → `issueRFQ` → `submitSupplierQuote` → `awardRFQ` (creates `PurchaseOrder`) → `createGRN` (creates `RECEIPT` stock movement + GL posting) → `approveGRN` → `runThreeWayMatch`
- Mounted at `/api/procurement`

### 4.4 Wave 5.4 Sales Fulfillment (REPORTED)
- `allocateSalesOrder` (creates reservations)
- `shipSalesOrder` (releases active SO reservations before `ISSUE` stock movement)
- `postInvoiceFromShipment` (delegates to `arService.postSalesInvoice`)
- Mounted at `/api/sales`

### 4.5 Wave 5.5 Production (REPORTED)
- Fixed `tx.productionOutput.create` invalid `organizationId` field
- Verified workflow: `createProductionOrder` → `releaseProductionOrder` → `issueMaterialsToProduction` → `reportProductionOutput` (auto-completes) → `closeProductionOrder`
- Mounted at `/api/production`

### 4.6 Database Sync (VERIFIED)
- `prisma/schema.prisma` pushed cleanly to `innowit_one_phase5_test`
- Prisma Client v5.22.0 regenerated

---

## 5. Test Results at Stage D Closeout (Reconstructed)

### 5.1 Stage B Closeout Claims (REPORTED)
| Suite | Passed | Failed | Skipped | Target DB |
|-------|--------|--------|---------|-----------|
| `p5-aud-001.test.ts` | 26 | 0 | 0 | N/A (fail-closed) |
| `phase5-integration.test.ts` | 5 | 0 | 0 | `innowit_one_phase5_test` |
| **Total** | **31** | **0** | **0** | `innowit_one_phase5_test` |

**Evidence Qualification:** REPORTED — stated in Stage B closeout; actual test output logs not retained in repository.

### 5.2 TypeScript Diagnostics (REPORTED)
- Command: `npx tsc --noEmit -p tsconfig.server.json`
- Phase 5 files: 0 errors
- Pre-existing legacy errors (out of scope): 50 errors in 13 files

**Evidence Qualification:** REPORTED — not independently re-verified in this reconstruction.

---

## 6. Known Defects at Stage D Closeout (Later Discovered in Stage E.2)

The following issues were **NOT identified** during Stage D but were found in Stage E.2 review:

1. **Shipment** — No database-enforced idempotency uniqueness
2. **StockMovement** — No database-enforced idempotency uniqueness; `referenceDocument` overloaded
3. **Application-level `findFirst` + `create`** — Vulnerable to concurrent duplicates under PostgreSQL `READ COMMITTED`
4. **ThreeWayMatch** — Composite unique constraint exists but not tenant-scoped; concurrent `P2002` recovery not demonstrated
5. **Reservation** — No unique idempotency constraint; atomic stock SQL but reservation-record idempotency missing
6. **Integration Tests** — Five sequential happy-path tests only; no concurrency/rollback scenarios
7. **Teardown Defect** — `fiscalYear` deleted before dependent `accountingPeriod` in `phase5-integration.test.ts`
8. **Stage D Documents** — Four expected closeout documents absent

---

## 7. Stage E.1 / E.1 Count Discrepancy Explanation

**Stage E.1 Claim (REPORTED):** 68 passed, 0 failed  
**Stage E.2 Finding:** Only 5 integration tests exist (sequential happy-path); the "68" figure likely included unit tests and/or was inaccurate.

**Explanation:** The Stage E.1 report (not retained) appears to have aggregated unit test counts with integration test counts, or misreported the test suite composition. The Stage E.2 review clarified that the 5 integration tests in `phase5-integration.test.ts` are sequential happy-path tests only.

**Evidence Qualification:** REPORTED — based on Stage E.2 review findings; original Stage E.1 report not available for verification.

---

## 8. Production Database Non-Access Evidence (REPORTED)

**Claim:** Production `innowit_one` was not accessed during Stage D.

**Evidence:** 
- `P5-AUD-001` guard implemented in `global-setup.ts`, `integration.setup.ts`, `db-singleton.ts`
- Guard rejects any `DATABASE_URL` not ending with `_test`
- Stage B closeout explicitly states: "production `innowit_one` strictly blocked by `P5-AUD-001`"

**Evidence Qualification:** REPORTED based on guard implementation; no independent audit logs retained.

---

## 9. Limitations of This Reconstruction

| Limitation | Impact |
|------------|--------|
| Original Stage D closeout documents absent | Cannot verify exact test counts, exact commit SHAs, exact dates |
| Stage E.1 report not retained | Cannot verify "68 passed" claim or its composition |
| No test output logs retained | Cannot independently verify Stage B closeout test results |
| Git history may have been rebased/force-pushed | Commit timestamps may not reflect actual chronological order |

**No historical facts have been fabricated.** All claims are qualified as VERIFIED, REPORTED, or NOT VERIFIED.
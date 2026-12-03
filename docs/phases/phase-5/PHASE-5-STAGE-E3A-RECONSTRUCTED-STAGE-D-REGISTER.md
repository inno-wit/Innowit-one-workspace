# Phase 5 Stage D Remediation Register (Reconstructed After Stage E.2)

**Label:** `RECONSTRUCTED AFTER STAGE E.2`  
**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Reconstruction Date:** 2026-11-28  

---

## 1. Reconstruction Basis

This register is reconstructed from:
- Stage B Closeout Report (verified contemporaneous document)
- Migration files and git history
- Current repository state (Stage E.2 baseline)
- Stage E.2 review findings (which identified gaps in Stage D work)

**Evidence Qualification:**
- **VERIFIED:** Observable in code/migrations/git
- **REPORTED:** Stated in Stage B closeout
- **NOT VERIFIED:** Cannot be confirmed from retained evidence

---

## 2. Remediation Items Register

| ID | Wave | Component | Description | Status | Evidence |
|----|------|-----------|-------------|--------|----------|
| RD-01 | P5-AUD-001 | `db-singleton.ts` | Export `assertTestDatabaseUrl` guard | VERIFIED | Code exists |
| RD-02 | P5-AUD-001 | `global-setup.ts` | Export `assertTestDatabaseUrl` guard | VERIFIED | Code exists |
| RD-03 | P5-AUD-001 | `integration.setup.ts` | Export `assertTestDatabaseUrl` guard | VERIFIED | Code exists |
| RD-04 | P5-AUD-001 | `cleanGlobalTestData` | Phase 5 dependency-ordered cleanup | VERIFIED | Code exists |
| RD-05 | 5.2 | `inventoryService.ts` | FIFO cost layers org-scoped | REPORTED | Stage B closeout |
| RD-06 | 5.2 | `inventoryService.ts` | Idempotency key check before mutation | REPORTED | Stage B closeout |
| RD-07 | 5.2 | `inventoryService.ts` | Negative-stock prevention | REPORTED | Stage B closeout |
| RD-08 | 5.2 | `inventoryService.ts` | Atomic `transferStock` with FIFO transfer | REPORTED | Stage B closeout |
| RD-09 | 5.2 | `inventoryService.ts` | Stock reservations/releases (atomic) | REPORTED | Stage B closeout |
| RD-10 | 5.2 | `inventoryService.ts` | `tx`-bound `emitDomainEvent` | REPORTED | Stage B closeout |
| RD-11 | 5.2 | `inventoryService.ts` | GL posting on adjustments (non-fatal) | REPORTED | Stage B closeout |
| RD-12 | 5.3 | `procurementService.ts` | Full PRQ→RFQ→PO→GRN→3WM workflow | REPORTED | Stage B closeout |
| RD-13 | 5.3 | `procurementService.ts` | `createGRN` with RECEIPT + GL | REPORTED | Stage B closeout |
| RD-14 | 5.3 | `procurementService.ts` | `runThreeWayMatch` implementation | REPORTED | Stage B closeout |
| RD-15 | 5.4 | `salesService.ts` | `allocateSalesOrder` with reservations | REPORTED | Stage B closeout |
| RD-16 | 5.4 | `salesService.ts` | `shipSalesOrder` releases reservations | REPORTED | Stage B closeout |
| RD-17 | 5.4 | `salesService.ts` | `postInvoiceFromShipment` delegates to AR | REPORTED | Stage B closeout |
| RD-18 | 5.5 | `productionService.ts` | Fixed `productionOutput.create` orgId | REPORTED | Stage B closeout |
| RD-19 | 5.5 | `productionService.ts` | Full workflow verified | REPORTED | Stage B closeout |
| RD-20 | Schema | `prisma/schema.prisma` | Phase 5 models pushed to test DB | VERIFIED | Migration `20261126_phase5_inventory` |
| RD-21 | Schema | Prisma Client | Regenerated v5.22.0 | REPORTED | Stage B closeout |

---

## 3. Gaps Identified in Stage E.2 (Not in Stage D Register)

The following items were **not remediated in Stage D** and were discovered in Stage E.2:

| Gap ID | Wave | Component | Description | Severity |
|--------|------|-----------|-------------|----------|
| GAP-01 | 5.4 | `Shipment` model | No DB-enforced idempotency uniqueness | MED-003 |
| GAP-02 | 5.2 | `StockMovement` model | No DB-enforced idempotency uniqueness | MED-001 |
| GAP-03 | 5.2/5.4 | Application logic | `findFirst` + `create` vulnerable to concurrent duplicates | MED-001/003 |
| GAP-04 | 5.3 | `ThreeWayMatch` model | Unique constraint not tenant-scoped | LOW-001 |
| GAP-05 | 5.2 | `Reservation` model | No unique idempotency constraint | MED-002 adjacent |
| GAP-06 | 5.2-5.5 | Integration tests | Only 5 sequential happy-path tests | All PG scenarios |
| GAP-07 | Test | `phase5-integration.test.ts` | Teardown: `fiscalYear` before `accountingPeriod` | Blocker |
| GAP-08 | Docs | Stage D closeout | Four expected documents absent | Process |

---

## 4. Register Status Summary

| Category | Total | VERIFIED | REPORTED | NOT VERIFIED | Gaps (Post-D) |
|----------|-------|----------|----------|--------------|---------------|
| Database Guards | 4 | 4 | 0 | 0 | 0 |
| Wave 5.2 Inventory | 7 | 0 | 7 | 0 | 2 (GAP-01, GAP-02) |
| Wave 5.3 Procurement | 3 | 0 | 3 | 0 | 1 (GAP-04) |
| Wave 5.4 Sales | 3 | 0 | 3 | 0 | 1 (GAP-03) |
| Wave 5.5 Production | 2 | 0 | 2 | 0 | 0 |
| Schema/Client | 2 | 1 | 1 | 0 | 0 |
| **Total** | **21** | **5** | **16** | **0** | **8** |

---

## 5. Notes

1. **No fabrication:** Items marked REPORTED are from Stage B closeout; items marked VERIFIED are directly observable. Gaps are from Stage E.2 findings.
2. **Stage D did not claim** to address GAP-01 through GAP-08 — these are identified retroactively.
3. **Stage E.3A** is authorized to address GAP-01 through GAP-08 via durable idempotency design, migration, application changes, and test preparation.
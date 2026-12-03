# Phase 5 Stage E3A Migration Proposal

**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-28  
**Status:** `BLOCKED — DATA PREFLIGHT REQUIRED`

This migration cannot be declared safely applicable until the read-only preflight queries in Section 3 are
run against the target database and return clean during separately authorized E3B. In particular,
`StockMovement.organizationId` is added as `NOT NULL` with a foreign key to `Organization(id)`, and the
backfill depends entirely on existing `warehouse -> branch -> organization` integrity. If any
`StockMovement` row cannot resolve that chain, the migration must not run.

---

## 1. Draft Prisma Schema Changes

### 1.1 Shipment Model
```prisma
model Shipment {
  id               String         @id @default(uuid())
  organizationId   String
  salesOrderId     String
  warehouseId      String?
  shipmentNumber   String
  referenceDocument String?
  notes            String?
  trackingNumber   String?
  carrier          String?
  shippedBy        String
  shippedAt        DateTime       @default(now())
  status           ShipmentStatus @default(DRAFT)
  createdAt        DateTime       @default(now())
  idempotencyKey   String?        // NEW: Dedicated idempotency key

  salesOrder       SalesOrder     @relation(fields: [salesOrderId], references: [id], onDelete: Restrict)
  warehouse        Warehouse?     @relation(fields: [warehouseId], references: [id], onDelete: SetNull)
  lines            ShipmentLine[]

  @@index([organizationId])
  @@index([salesOrderId])
  @@index([status])
  @@unique([organizationId, idempotencyKey], map: "Shipment_organizationId_idempotencyKey_key") // NEW
}
```

### 1.2 StockMovement Model
```prisma
model StockMovement {
  id               String         @id @default(uuid())
  productId        String
  warehouseId      String
  binId            String?
  movementType     StockMovementType
  quantity         Decimal        @db.Decimal(12, 2)
  unitCost         Decimal        @db.Decimal(14, 2)
  landedCost       Decimal        @default(0.00) @db.Decimal(14, 2)
  referenceDocument String?
  notes            String?
  costLayerIds     String[]       @default([])
  valuationMethod  CostingMethod  @default(FIFO)
  batchId          String?
  serialNumbers    String[]       @default([])
  expiryDate       DateTime?
  reservationId    String?
  timestamp        DateTime       @default(now())
  organizationId   String         // NEW: Denormalized for tenant-scoped uniqueness
  idempotencyKey   String?        // NEW: Dedicated idempotency key

  product          Product        @relation(fields: [productId], references: [id], onDelete: Restrict)
  warehouse        Warehouse      @relation(fields: [warehouseId], references: [id], onDelete: Restrict)
  bin              Bin?           @relation(fields: [binId], references: [id], onDelete: SetNull)
  reservation      Reservation?   @relation(fields: [reservationId], references: [id], onDelete: SetNull)

  @@index([productId, warehouseId])
  @@index([timestamp])
  @@index([reservationId])
  @@unique([organizationId, idempotencyKey], map: "StockMovement_organizationId_idempotencyKey_key") // NEW
}
```

### 1.3 Reservation Model
```prisma
model Reservation {
  id               String            @id @default(uuid())
  organizationId   String
  sourceType       ReservationSource
  sourceDocumentId String
  sourceLineId     String?
  productId        String
  warehouseId      String
  binId            String?
  quantity         Decimal           @db.Decimal(12, 2)
  status           ReservationStatus @default(ACTIVE)
  releasedAt       DateTime?
  releasedBy       String?
  releaseReason    String?
  createdAt        DateTime          @default(now())
  updatedAt        DateTime          @updatedAt
  idempotencyKey   String?           // NEW: Dedicated idempotency key

  product          Product           @relation(fields: [productId], references: [id], onDelete: Restrict)
  warehouse        Warehouse         @relation(fields: [warehouseId], references: [id], onDelete: Restrict)
  bin              Bin?              @relation(fields: [binId], references: [id], onDelete: SetNull)
  movements        StockMovement[]

  @@index([organizationId, productId, warehouseId, status])
  @@index([sourceDocumentId])
  @@unique([organizationId, idempotencyKey], map: "Reservation_organizationId_idempotencyKey_key") // NEW
}
```

### 1.4 ThreeWayMatch Model
```prisma
model ThreeWayMatch {
  id              String      @id @default(uuid())
  organizationId  String
  supplierBillId  String
  purchaseOrderId String?
  grnId           String?
  status          MatchStatus @default(PENDING)
  matchType       MatchType
  quantity        Decimal     @db.Decimal(12, 2)
  unitPrice       Decimal     @db.Decimal(14, 2)
  priceVariance   Decimal     @default(0) @db.Decimal(14, 2)
  qtyVariance     Decimal     @default(0) @db.Decimal(12, 2)
  toleranceCheck  Boolean     @default(false)
  exceptionReason String?
  approvedById    String?
  approvedAt      DateTime?
  createdAt       DateTime    @default(now())
  updatedAt       DateTime    @updatedAt

  organization    Organization      @relation(fields: [organizationId], references: [id], onDelete: Restrict)
  supplierBill    SupplierBill      @relation(fields: [supplierBillId], references: [id], onDelete: Restrict)
  purchaseOrder   PurchaseOrder?    @relation(fields: [purchaseOrderId], references: [id], onDelete: SetNull)
  grn             GoodsReceiptNote? @relation(fields: [grnId], references: [id], onDelete: SetNull)

  @@unique([organizationId, supplierBillId, grnId, purchaseOrderId], map: "ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key") // MODIFIED
  @@index([organizationId, status])
}
```

---

## 2. Draft Migration SQL

### Migration: `20261128_phase5_idempotency`

```sql
-- Phase 5 Idempotency Migration
-- Adds durable database-enforced idempotency for Shipment, StockMovement, Reservation, ThreeWayMatch

-- ============================================================================
-- 1. Shipment: Add idempotencyKey column and unique constraint
-- ============================================================================
ALTER TABLE "Shipment" ADD COLUMN "idempotencyKey" TEXT;

-- Create unique index. No WHERE predicate is needed: PostgreSQL treats NULLs as
-- distinct in a unique index, so any number of legacy rows with NULL idempotencyKey
-- coexist while non-NULL keys are enforced per organization.
-- This matches the Prisma model-level @@unique([organizationId, idempotencyKey]).
CREATE UNIQUE INDEX "Shipment_organizationId_idempotencyKey_key" 
  ON "Shipment" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 2. StockMovement: Add organizationId (denormalized) and idempotencyKey
-- ============================================================================
ALTER TABLE "StockMovement" ADD COLUMN "organizationId" TEXT;
ALTER TABLE "StockMovement" ADD COLUMN "idempotencyKey" TEXT;

-- Backfill organizationId from warehouse -> branch -> organization.
-- Warehouse.branchId -> Branch.organizationId is the ONLY correct tenancy path:
-- StockMovement carries no direct organizationId, so it must be derived.
-- (An earlier draft of this migration first set organizationId = Warehouse.branchId,
--  which is a Branch id, not an Organization id. That statement was wrong and has
--  been removed: it populated a non-NULL branch id, which defeated the corrective
--  UPDATE's `IS NULL` guard and would then fail the FK to Organization(id).)
UPDATE "StockMovement" sm
SET "organizationId" = b."organizationId"
FROM "Warehouse" w
JOIN "Branch" b ON w."branchId" = b.id
WHERE sm."warehouseId" = w.id;

-- Preflight (see section 3.2): if this returns any row, the migration MUST be BLOCKED
-- and the orphaned StockMovement rows remediated before retrying.
SELECT sm.id FROM "StockMovement" sm WHERE sm."organizationId" IS NULL LIMIT 10;

-- Verify no NULLs remain
-- If any NULLs exist, migration must be BLOCKED — manual remediation required
-- (Should not happen if all StockMovements have valid warehouseId)

-- Make organizationId NOT NULL after backfill verified
ALTER TABLE "StockMovement" ALTER COLUMN "organizationId" SET NOT NULL;

-- Create unique index (non-partial; NULLs are distinct, matching Prisma @@unique).
CREATE UNIQUE INDEX "StockMovement_organizationId_idempotencyKey_key" 
  ON "StockMovement" ("organizationId", "idempotencyKey");

-- Add foreign key for organizationId (referential integrity)
ALTER TABLE "StockMovement" 
  ADD CONSTRAINT "StockMovement_organizationId_fkey" 
  FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

-- ============================================================================
-- 3. Reservation: Add idempotencyKey column and unique constraint
-- ============================================================================
ALTER TABLE "Reservation" ADD COLUMN "idempotencyKey" TEXT;

-- Optional backfill: derive from sourceDocumentId + sourceLineId for existing ACTIVE reservations
UPDATE "Reservation" r
SET "idempotencyKey" = CONCAT(r."sourceType", ':', r."sourceDocumentId", COALESCE(':' || r."sourceLineId", ''))
WHERE r."idempotencyKey" IS NULL
  AND r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED', 'FULFILLED');

-- Create unique index (non-partial; NULLs are distinct, matching Prisma @@unique).
CREATE UNIQUE INDEX "Reservation_organizationId_idempotencyKey_key" 
  ON "Reservation" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 4. ThreeWayMatch: Extend unique constraint to include organizationId
-- ============================================================================
-- Drop existing unique constraint
ALTER TABLE "ThreeWayMatch" DROP CONSTRAINT IF EXISTS "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key";

-- Note: PostgreSQL permits NULL in a unique index and treats each NULL as DISTINCT.
-- Therefore uniqueness is enforced only when every key column is non-NULL.
-- grnId and purchaseOrderId are nullable, so two matches that both carry NULL grnId
-- for the same organization + supplierBill will NOT conflict. The business rule
-- requires all three ids before a match is created, so this is accepted and recorded
-- as a known limitation rather than assumed away. (The earlier comment claiming
-- "PostgreSQL requires all columns to be NOT NULL for a unique constraint" was wrong.)
CREATE UNIQUE INDEX "ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key" 
  ON "ThreeWayMatch" ("organizationId", "supplierBillId", "grnId", "purchaseOrderId");
```

---

## 3. Data Preflight Queries (Not Executed in E3A)

The following read-only queries must be run during **separately authorized E3B** before applying the migration:

### 3.1 Shipment Idempotency Key Collisions
```sql
-- Check for existing referenceDocument values that would collide with new idempotencyKey namespace
SELECT "referenceDocument", COUNT(*) as cnt
FROM "Shipment"
WHERE "referenceDocument" IS NOT NULL
GROUP BY "referenceDocument"
HAVING COUNT(*) > 1;

-- Check for NULL/empty referenceDocument
SELECT COUNT(*) FROM "Shipment" WHERE "referenceDocument" IS NULL OR "referenceDocument" = '';
```

### 3.2 StockMovement OrganizationId Backfill Verification
```sql
-- Verify all StockMovements have a valid warehouse -> branch -> organization chain
SELECT sm.id, sm."warehouseId", w.id as w_id, w."branchId", b.id as b_id, b."organizationId"
FROM "StockMovement" sm
LEFT JOIN "Warehouse" w ON sm."warehouseId" = w.id
LEFT JOIN "Branch" b ON w."branchId" = b.id
WHERE b."organizationId" IS NULL;

-- Count of rows that would have NULL organizationId after backfill
SELECT COUNT(*) FROM "StockMovement" sm
LEFT JOIN "Warehouse" w ON sm."warehouseId" = w.id
LEFT JOIN "Branch" b ON w."branchId" = b.id
WHERE b."organizationId" IS NULL;
```

### 3.3 StockMovement Idempotency Key Collisions
```sql
-- Check existing referenceDocument usage (currently overloaded for idempotency)
SELECT "referenceDocument", COUNT(*) as cnt
FROM "StockMovement"
WHERE "referenceDocument" IS NOT NULL
  AND "referenceDocument" LIKE 'idem:%'
GROUP BY "referenceDocument"
HAVING COUNT(*) > 1;

-- Check for business referenceDocuments that look like idempotency keys
SELECT "referenceDocument", COUNT(*) as cnt
FROM "StockMovement"
WHERE "referenceDocument" IS NOT NULL
  AND "referenceDocument" NOT LIKE 'idem:%'
GROUP BY "referenceDocument"
HAVING COUNT(*) > 1;
```

### 3.4 Reservation Idempotency Key Collisions
```sql
-- Check sourceDocumentId + sourceLineId uniqueness within organization
SELECT "organizationId", "sourceDocumentId", "sourceLineId", COUNT(*) as cnt
FROM "Reservation"
WHERE "status" NOT IN ('RELEASED', 'EXPIRED')
GROUP BY "organizationId", "sourceDocumentId", "sourceLineId"
HAVING COUNT(*) > 1;
```

### 3.5 ThreeWayMatch Cross-Tenant Collisions
```sql
-- Check if the existing global unique constraint has cross-tenant duplicates
-- (Should be impossible if supplierBillId, grnId, purchaseOrderId are globally unique PKs)
SELECT "supplierBillId", "grnId", "purchaseOrderId", COUNT(*) as cnt
FROM "ThreeWayMatch"
GROUP BY "supplierBillId", "grnId", "purchaseOrderId"
HAVING COUNT(*) > 1;

-- Verify organizationId is populated for all existing matches
SELECT COUNT(*) FROM "ThreeWayMatch" WHERE "organizationId" IS NULL;
```

### 3.6 Organization/Resource Ownership Consistency
```sql
-- Verify StockMovement warehouse belongs to the same organization as derived
SELECT COUNT(*) FROM "StockMovement" sm
JOIN "Warehouse" w ON sm."warehouseId" = w.id
JOIN "Branch" b ON w."branchId" = b.id
WHERE sm."organizationId" IS NOT NULL AND sm."organizationId" != b."organizationId";
-- (Should be 0 after backfill; this validates denormalization correctness)
```

---

## 4. Existing-Record Compatibility Analysis

| Model | Existing Rows | NULL Handling | Collision Risk | Backfill Required |
|-------|---------------|---------------|----------------|-------------------|
| `Shipment` | ~unknown | `idempotencyKey` nullable; unique index treats NULLs as distinct | Low — new column | No |
| `StockMovement` | ~unknown | `organizationId` must be NOT NULL after backfill; `idempotencyKey` nullable | Medium — `referenceDocument` currently overloaded | Yes — `organizationId` from warehouse chain |
| `Reservation` | ~unknown | `idempotencyKey` nullable; unique index treats NULLs as distinct | Low — new column | Optional — derive from `sourceDocumentId` + `sourceLineId` |
| `ThreeWayMatch` | ~unknown | All columns in unique constraint are NOT NULL (except grnId, purchaseOrderId which are nullable in schema but required for match) | Low — extending existing unique | No |

### 4.1 StockMovement Backfill Detail
The `organizationId` denormalization is **critical path**:
1. Every `StockMovement` has `warehouseId` (NOT NULL)
2. Every `Warehouse` has `branchId` (NOT NULL) 
3. Every `Branch` has `organizationId` (NOT NULL)
4. Therefore backfill should succeed for 100% of rows
5. **BLOCKER if any `Warehouse` or `Branch` is missing** — preflight query 3.2 must return zero rows

### 4.2 ThreeWayMatch Nullable Columns
The existing unique constraint `[supplierBillId, grnId, purchaseOrderId]` works because:
- `supplierBillId` is NOT NULL
- `grnId` and `purchaseOrderId` are nullable but a match requires at least one
- PostgreSQL unique constraint treats NULL as distinct (multiple NULLs allowed)

Adding `organizationId` (NOT NULL) to the front makes the constraint tenant-scoped while preserving NULL semantics for the other columns.

---

## 5. Backfill Requirements

| Column | Source | Method | Validation |
|--------|--------|--------|------------|
| `StockMovement.organizationId` | `warehouse.branch.organizationId` | UPDATE with JOIN | Preflight 3.2 returns 0 |
| `Reservation.idempotencyKey` (optional) | `sourceType:sourceDocumentId[:sourceLineId]` | UPDATE with CONCAT | Preflight 3.4 returns 0 duplicates |

---

## 6. Unique Collision Risks

| Risk | Likelihood | Impact | Mitigation |
|------|------------|--------|------------|
| Existing `Shipment.referenceDocument` values collide with future `idempotencyKey` | Low — new column separate from `referenceDocument` | Medium — would cause false conflict on replay | Dedicated column eliminates this |
| `StockMovement.referenceDocument` has `idem:` prefix collisions | Medium — current code uses `idem:` prefix in `referenceDocument` | High — existing data may have duplicates | Preflight 3.3 detects; rename or deduplicate before migration |
| `StockMovement.organizationId` backfill leaves NULLs | Low — FK chain is complete | Blocker — migration cannot proceed | Preflight 3.2 must pass |
| Cross-tenant `ThreeWayMatch` collision | Very low — PKs are globally unique | High — data integrity | Extended unique constraint prevents |

---

## 7. Rollback Plan

```sql
-- Rollback for Shipment
DROP INDEX IF EXISTS "Shipment_organizationId_idempotencyKey_key";
ALTER TABLE "Shipment" DROP COLUMN IF EXISTS "idempotencyKey";

-- Rollback for StockMovement
DROP INDEX IF EXISTS "StockMovement_organizationId_idempotencyKey_key";
ALTER TABLE "StockMovement" DROP CONSTRAINT IF EXISTS "StockMovement_organizationId_fkey";
ALTER TABLE "StockMovement" DROP COLUMN IF EXISTS "idempotencyKey";
ALTER TABLE "StockMovement" DROP COLUMN IF EXISTS "organizationId";

-- Rollback for Reservation
DROP INDEX IF EXISTS "Reservation_organizationId_idempotencyKey_key";
ALTER TABLE "Reservation" DROP COLUMN IF EXISTS "idempotencyKey";

-- Rollback for ThreeWayMatch
DROP INDEX IF EXISTS "ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key";
-- The forward migration DROPs the original constraint, so rollback MUST restore it.
-- Leaving this commented out would roll back to a table with no uniqueness at all.
ALTER TABLE "ThreeWayMatch" ADD CONSTRAINT "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key" UNIQUE ("supplierBillId", "grnId", "purchaseOrderId");
```

**Rollback Limitations:**
- `StockMovement.organizationId` backfill is **destructive to rollback** — original values cannot be perfectly restored without a backup table
- Recommendation: Create a temporary backup table `StockMovement_orgId_backup` before backfill if rollback is a concern

---

## 8. Migration Application Safety Checklist

- [ ] Preflight query 3.1 returns no duplicate `Shipment.referenceDocument`
- [ ] Preflight query 3.2 returns zero rows (all StockMovements have valid org chain)
- [ ] Preflight query 3.3 returns no `idem:` collisions in `StockMovement.referenceDocument`
- [ ] Preflight query 3.4 returns no duplicate active reservations per org+document+line
- [ ] Preflight query 3.5 returns zero cross-tenant ThreeWayMatch duplicates
- [ ] Preflight query 3.6 returns zero org mismatches
- [ ] Migration runs in single transaction (or atomic steps with savepoints)
- [ ] No `DROP TABLE`, `TRUNCATE`, or data-rewriting operations
- [ ] Target database: `innowit_one_phase5_test` (isolated test database)
- [ ] Production `innowit_one` is **prohibited**

---

## 9. Explicit Statement

**This migration has NOT been applied.** This document is a draft proposal for E3A design review. Its status is
`BLOCKED — DATA PREFLIGHT REQUIRED`: the `StockMovement.organizationId` `NOT NULL` + foreign-key step cannot be
declared safe until the Section 3 preflight queries return clean against the target database. Application requires:
1. Antigravity independent design review (PASS)
2. Separate user approval with exact migration name, SQL, target database, and commands
3. Execution only against `innowit_one_phase5_test` isolated test database
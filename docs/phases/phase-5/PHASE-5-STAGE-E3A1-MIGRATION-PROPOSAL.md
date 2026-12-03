# Phase 5 Stage E3A.1 Migration Proposal (Consolidated)

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Status:** `BLOCKED — DATA PREFLIGHT REQUIRED`  

---

This migration cannot be declared safely applicable until the read-only preflight queries in Section 3 are run against the target database and return clean during separately authorized E3B. In particular, `StockMovement.organizationId` and `Warehouse.organizationId` are added as `NOT NULL` with foreign keys, and the backfill depends entirely on existing `warehouse -> branch -> organization` integrity. If any row cannot resolve that chain, the migration must not run.

---

## 1. Draft Prisma Schema Changes (Final E3A.1)

### 1.1 Branch Model — Composite Unique for FK Target
```prisma
model Branch {
  // ... existing fields ...
  @@unique([organizationId, branchCode])
  @@unique([id, organizationId], map: "Branch_id_organizationId_key")
}
```

### 1.2 Warehouse Model — Denormalized organizationId + Composite FK
```prisma
model Warehouse {
  id               String         @id @default(uuid())
  branchId         String
  organizationId   String         // Denormalized from branch.organizationId
  name             String
  code             String
  location         String?

  branch           Branch         @relation(fields: [branchId, organizationId], references: [id, organizationId], onDelete: Restrict)
  stockLevels      WarehouseStock[]
  movements        StockMovement[]
  productionOrders ProductionOrder[]
  productionMaterialIssues ProductionMaterialIssue[]
  productionOutputs        ProductionOutput[]
  transferOutOperations StockTransferOperation[] @relation("TransferSourceWarehouse")
  transferInOperations  StockTransferOperation[] @relation("TransferDestWarehouse")
  bins             Bin[]
  costLayers       ProductCostLayer[]
  reservations     Reservation[]
  reorderRules     ReorderRule[]
  reorderSuggestions ReorderSuggestion[]
  shipments        Shipment[]
  goodsReceiptNotes GoodsReceiptNote[]

  @@unique([branchId, code])
  @@unique([id, organizationId], map: "Warehouse_id_organizationId_key")
  @@index([branchId])
  @@index([organizationId])
}
```

### 1.3 StockMovement Model — Denormalized organizationId + Composite FK to Warehouse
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
  organizationId   String         // Denormalized for tenant-scoped uniqueness and composite FK
  idempotencyKey   String?        // Dedicated idempotency key (not used for transfer legs)
  transferLineId   String?        // Reference to StockTransferLine if this is a transfer leg

  product          Product        @relation(fields: [productId], references: [id], onDelete: Restrict)
  warehouse        Warehouse      @relation(fields: [warehouseId, organizationId], references: [id, organizationId], onDelete: Restrict)
  bin              Bin?           @relation(fields: [binId], references: [id], onDelete: SetNull)
  reservation      Reservation?   @relation(fields: [reservationId], references: [id], onDelete: SetNull)
  outTransferLine  StockTransferLine? @relation("TransferOutMovement")
  inTransferLine   StockTransferLine? @relation("TransferInMovement")

  @@index([productId, warehouseId])
  @@index([timestamp])
  @@index([reservationId])
  @@index([transferLineId])
  @@index([organizationId])
  @@unique([organizationId, idempotencyKey], map: "StockMovement_org_idem_key")
}
```

### 1.4 Transfer Operation Models (New)
```prisma
enum TransferOperationStatus {
  PENDING
  COMPLETED
  FAILED
  PARTIAL
}

model StockTransferOperation {
  id                String    @id @default(uuid())
  organizationId    String
  idempotencyKey    String
  payloadHash       String
  payloadVersion    Int       @default(1)
  sourceWarehouseId String
  destWarehouseId   String
  status            TransferOperationStatus @default(PENDING)
  completedAt       DateTime?
  createdAt         DateTime  @default(now())
  updatedAt         DateTime  @updatedAt

  organization      Organization @relation(fields: [organizationId], references: [id], onDelete: Restrict)
  sourceWarehouse   Warehouse    @relation("TransferSourceWarehouse", fields: [sourceWarehouseId], references: [id], onDelete: Restrict)
  destWarehouse     Warehouse    @relation("TransferDestWarehouse", fields: [destWarehouseId], references: [id], onDelete: Restrict)
  lines             StockTransferLine[]

  @@unique([organizationId, idempotencyKey], map: "StockTransferOperation_org_idem_key")
  @@index([organizationId, status])
  @@index([sourceWarehouseId])
  @@index([destWarehouseId])
  @@index([createdAt])
}

model StockTransferLine {
  id                     String    @id @default(uuid())
  transferOperationId    String
  lineNumber             Int
  productId              String
  quantity               Decimal   @db.Decimal(12, 2)
  batchId                String?
  serialNumbers          String[]  @default([])
  unitCost               Decimal?  @db.Decimal(14, 2)
  landedCost             Decimal?  @db.Decimal(14, 2)
  outMovementId          String?   @unique
  inMovementId           String?   @unique
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  transferOperation      StockTransferOperation @relation(fields: [transferOperationId], references: [id], onDelete: Cascade)
  product                Product    @relation(fields: [productId], references: [id], onDelete: Restrict)
  outMovement            StockMovement? @relation("TransferOutMovement", fields: [outMovementId], references: [id], onDelete: SetNull)
  inMovement             StockMovement? @relation("TransferInMovement", fields: [inMovementId], references: [id], onDelete: SetNull)

  @@unique([transferOperationId, lineNumber], map: "StockTransferLine_op_line_key")
  @@index([transferOperationId])
  @@index([productId])
}
```

### 1.5 Shipment Model — Dedicated Idempotency Key + Payload Hash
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
  idempotencyKey   String?        // Dedicated idempotency key
  payloadHash      String?        // Canonical payload hash for conflict detection

  salesOrder       SalesOrder     @relation(fields: [salesOrderId], references: [id], onDelete: Restrict)
  warehouse        Warehouse?     @relation(fields: [warehouseId], references: [id], onDelete: SetNull)
  lines            ShipmentLine[]

  @@index([organizationId])
  @@index([salesOrderId])
  @@index([status])
  @@unique([organizationId, idempotencyKey], map: "Shipment_organizationId_idempotencyKey_key")
}
```

### 1.6 Reservation Model — Dedicated Idempotency Key + Payload Hash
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
  idempotencyKey   String?           // Dedicated idempotency key
  payloadHash      String?           // Canonical payload hash for conflict detection

  product          Product           @relation(fields: [productId], references: [id], onDelete: Restrict)
  warehouse        Warehouse         @relation(fields: [warehouseId], references: [id], onDelete: Restrict)
  bin              Bin?              @relation(fields: [binId], references: [id], onDelete: SetNull)
  movements        StockMovement[]

  @@index([organizationId, productId, warehouseId, status])
  @@index([sourceDocumentId])
  @@unique([organizationId, idempotencyKey], map: "Reservation_organizationId_idempotencyKey_key")
}
```

### 1.7 ThreeWayMatch Model — Tenant-Scoped Unique Constraint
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

  @@unique([organizationId, supplierBillId, grnId, purchaseOrderId], map: "ThreeWayMatch_org_supplierBill_grn_po_key")
  @@index([organizationId, status])
}
```

### 1.8 Organization Model — Transfer Operations Relation
```prisma
model Organization {
  // ... existing fields ...
  transferOperations        StockTransferOperation[]
}
```

### 1.9 Product Model — Transfer Lines Relation
```prisma
model Product {
  // ... existing fields ...
  transferLines           StockTransferLine[]
}
```

---

## 2. Draft Migration SQL

### Migration: `20261128_phase5_idempotency`

```sql
-- Phase 5 Idempotency Migration (E3A.1 Consolidated)
-- Adds durable database-enforced idempotency for Shipment, StockMovement, Reservation, ThreeWayMatch
-- Adds transfer parent/child models
-- Enforces StockMovement/Warehouse tenant integrity via composite FKs

-- ============================================================================
-- 1. Branch: Composite unique for FK target (id, organizationId)
-- ============================================================================
CREATE UNIQUE INDEX IF NOT EXISTS "Branch_id_organizationId_key" ON "Branch" (id, "organizationId");

-- ============================================================================
-- 2. Warehouse: Add organizationId + backfill from Branch
-- ============================================================================
ALTER TABLE "Warehouse" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;

UPDATE "Warehouse" w
SET "organizationId" = b."organizationId"
FROM "Branch" b
WHERE w."branchId" = b.id
  AND w."organizationId" IS NULL;

-- ============================================================================
-- 3. StockMovement: Add organizationId, idempotencyKey, transferLineId + backfill
-- ============================================================================
ALTER TABLE "StockMovement" ADD COLUMN IF NOT EXISTS "organizationId" TEXT;
ALTER TABLE "StockMovement" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "StockMovement" ADD COLUMN IF NOT EXISTS "transferLineId" TEXT;

-- Backfill from Warehouse -> Branch -> Organization (never Branch.id)
UPDATE "StockMovement" sm
SET "organizationId" = b."organizationId"
FROM "Warehouse" w
JOIN "Branch" b ON w."branchId" = b.id
WHERE sm."warehouseId" = w.id
  AND sm."organizationId" IS NULL;

-- ============================================================================
-- 4. SAFETY GUARD: Abort before NOT NULL / FK if any unsafe rows remain
-- ============================================================================
DO $$
DECLARE
  v_null_warehouse_org integer;
  v_null_movement_org integer;
  v_org_mismatch integer;
BEGIN
  SELECT COUNT(*) INTO v_null_warehouse_org
  FROM "Warehouse" WHERE "organizationId" IS NULL;

  IF v_null_warehouse_org > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % Warehouse rows have NULL organizationId. Run preflight first.', v_null_warehouse_org;
  END IF;

  SELECT COUNT(*) INTO v_null_movement_org
  FROM "StockMovement" WHERE "organizationId" IS NULL;

  IF v_null_movement_org > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % StockMovement rows have NULL organizationId. Run preflight 3.2 first.', v_null_movement_org;
  END IF;

  SELECT COUNT(*) INTO v_org_mismatch
  FROM "StockMovement" sm
  JOIN "Warehouse" w ON sm."warehouseId" = w.id
  JOIN "Branch" b ON w."branchId" = b.id
  WHERE sm."organizationId" != b."organizationId";

  IF v_org_mismatch > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % StockMovement rows have organizationId mismatch with Warehouse/Branch. Data remediation required.', v_org_mismatch;
  END IF;
END $$;

-- ============================================================================
-- 5. Enforce NOT NULL, Composite Unique Targets, and Composite FKs
-- ============================================================================
ALTER TABLE "Warehouse" ALTER COLUMN "organizationId" SET NOT NULL;

CREATE UNIQUE INDEX IF NOT EXISTS "Warehouse_id_organizationId_key" ON "Warehouse" (id, "organizationId");
CREATE INDEX IF NOT EXISTS "Warehouse_organizationId_idx" ON "Warehouse" ("organizationId");

ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_branchId_organizationId_fkey"
  FOREIGN KEY ("branchId", "organizationId") REFERENCES "Branch"(id, "organizationId") ON DELETE RESTRICT;

ALTER TABLE "StockMovement" ALTER COLUMN "organizationId" SET NOT NULL;

ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_warehouseId_organizationId_fkey"
  FOREIGN KEY ("warehouseId", "organizationId") REFERENCES "Warehouse"(id, "organizationId") ON DELETE RESTRICT;

-- Unique index for idempotency (non-partial; NULLs distinct)
CREATE UNIQUE INDEX IF NOT EXISTS "StockMovement_org_idem_key"
  ON "StockMovement" ("organizationId", "idempotencyKey");

CREATE INDEX IF NOT EXISTS "StockMovement_transferLineId_idx" ON "StockMovement" ("transferLineId");
CREATE INDEX IF NOT EXISTS "StockMovement_organizationId_idx" ON "StockMovement" ("organizationId");

-- ============================================================================
-- 6. Transfer Operation Tables (New)
-- ============================================================================
DO $$ BEGIN
  CREATE TYPE "TransferOperationStatus" AS ENUM ('PENDING', 'COMPLETED', 'FAILED', 'PARTIAL');
EXCEPTION
  WHEN duplicate_object THEN null;
END $$;

CREATE TABLE IF NOT EXISTS "StockTransferOperation" (
  id                   TEXT PRIMARY KEY,
  "organizationId"     TEXT NOT NULL,
  "idempotencyKey"     TEXT NOT NULL,
  "payloadHash"        TEXT NOT NULL,
  "payloadVersion"     INTEGER NOT NULL DEFAULT 1,
  "sourceWarehouseId"  TEXT NOT NULL,
  "destWarehouseId"    TEXT NOT NULL,
  "status"             "TransferOperationStatus" NOT NULL DEFAULT 'PENDING',
  "completedAt"        TIMESTAMPTZ,
  "createdAt"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockTransferOperation_org_idem_key"
  ON "StockTransferOperation" ("organizationId", "idempotencyKey");
CREATE INDEX IF NOT EXISTS "StockTransferOperation_org_status_idx"
  ON "StockTransferOperation" ("organizationId", "status");
CREATE INDEX IF NOT EXISTS "StockTransferOperation_src_wh_idx"
  ON "StockTransferOperation" ("sourceWarehouseId");
CREATE INDEX IF NOT EXISTS "StockTransferOperation_dest_wh_idx"
  ON "StockTransferOperation" ("destWarehouseId");
CREATE INDEX IF NOT EXISTS "StockTransferOperation_created_idx"
  ON "StockTransferOperation" ("createdAt");

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_sourceWarehouseId_fkey"
  FOREIGN KEY ("sourceWarehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT;

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_destWarehouseId_fkey"
  FOREIGN KEY ("destWarehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT;

CREATE TABLE IF NOT EXISTS "StockTransferLine" (
  id                       TEXT PRIMARY KEY,
  "transferOperationId"    TEXT NOT NULL,
  "lineNumber"             INTEGER NOT NULL,
  "productId"              TEXT NOT NULL,
  "quantity"               NUMERIC(12,2) NOT NULL,
  "batchId"                TEXT,
  "serialNumbers"          TEXT[] NOT NULL DEFAULT '{}',
  "unitCost"               NUMERIC(14,2),
  "landedCost"             NUMERIC(14,2),
  "outMovementId"          TEXT UNIQUE,
  "inMovementId"           TEXT UNIQUE,
  "createdAt"              TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX IF NOT EXISTS "StockTransferLine_op_line_key" 
  ON "StockTransferLine" ("transferOperationId", "lineNumber");
CREATE INDEX IF NOT EXISTS "StockTransferLine_op_idx" 
  ON "StockTransferLine" ("transferOperationId");
CREATE INDEX IF NOT EXISTS "StockTransferLine_product_idx" 
  ON "StockTransferLine" ("productId");

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_transferOperationId_fkey"
  FOREIGN KEY ("transferOperationId") REFERENCES "StockTransferOperation"(id) ON DELETE CASCADE;

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT;

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_outMovementId_fkey"
  FOREIGN KEY ("outMovementId") REFERENCES "StockMovement"(id) ON DELETE SET NULL;

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_inMovementId_fkey"
  FOREIGN KEY ("inMovementId") REFERENCES "StockMovement"(id) ON DELETE SET NULL;

-- ============================================================================
-- 5. Shipment: Add idempotencyKey + payloadHash
-- ============================================================================
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "payloadHash" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Shipment_organizationId_idempotencyKey_key" 
  ON "Shipment" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 6. Reservation: Add idempotencyKey + payloadHash
-- ============================================================================
ALTER TABLE "Reservation" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Reservation" ADD COLUMN IF NOT EXISTS "payloadHash" TEXT;

-- Optional backfill for existing active reservations
UPDATE "Reservation" r
SET "idempotencyKey" = CONCAT(r."sourceType", ':', r."sourceDocumentId", COALESCE(':' || r."sourceLineId", ''))
WHERE r."idempotencyKey" IS NULL
  AND r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED', 'FULFILLED');

CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_organizationId_idempotencyKey_key" 
  ON "Reservation" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 7. ThreeWayMatch: Extend unique constraint to include organizationId
-- ============================================================================
-- Drop existing unique constraint/index (db push creates a UNIQUE INDEX, migrate creates a CONSTRAINT)
ALTER TABLE "ThreeWayMatch" DROP CONSTRAINT IF EXISTS "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key";
DROP INDEX IF EXISTS "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key";

-- Create tenant-scoped unique index (non-partial; NULLs distinct)
CREATE UNIQUE INDEX IF NOT EXISTS "ThreeWayMatch_org_supplierBill_grn_po_key" 
  ON "ThreeWayMatch" ("organizationId", "supplierBillId", "grnId", "purchaseOrderId");

-- Note: PostgreSQL permits NULL in a unique index and treats each NULL as DISTINCT.
-- grnId and purchaseOrderId are nullable, so two matches that both carry NULL grnId
-- for the same organization + supplierBill will NOT conflict. The business rule
-- requires all three ids before a match is created, so this is accepted.

-- ============================================================================
-- 8. Triggers: Prevent Parent Ownership Changes That Would Invalidate Movements
-- ============================================================================

-- Prevent Warehouse.branchId change if it would change organizationId
CREATE OR REPLACE FUNCTION prevent_warehouse_branch_org_change()
RETURNS trigger AS $$
BEGIN
  IF OLD."branchId" IS DISTINCT FROM NEW."branchId" THEN
    IF (SELECT "organizationId" FROM "Branch" WHERE id = NEW."branchId") IS DISTINCT FROM OLD."organizationId" THEN
      RAISE EXCEPTION 'Warehouse branch reassignment would change organization. Create new warehouse instead.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_warehouse_branch_org_change ON "Warehouse";
CREATE TRIGGER trg_prevent_warehouse_branch_org_change
  BEFORE UPDATE OF "branchId" ON "Warehouse"
  FOR EACH ROW EXECUTE FUNCTION prevent_warehouse_branch_org_change();

-- Prevent Branch.organizationId change if any Warehouse depends on it
CREATE OR REPLACE FUNCTION prevent_branch_org_change_with_warehouses()
RETURNS trigger AS $$
BEGIN
  IF OLD."organizationId" IS DISTINCT FROM NEW."organizationId" THEN
    IF EXISTS (SELECT 1 FROM "Warehouse" WHERE "branchId" = OLD.id) THEN
      RAISE EXCEPTION 'Cannot change Branch organizationId while warehouses exist. Move warehouses first.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

DROP TRIGGER IF EXISTS trg_prevent_branch_org_change_with_warehouses ON "Branch";
CREATE TRIGGER trg_prevent_branch_org_change_with_warehouses
  BEFORE UPDATE OF "organizationId" ON "Branch"
  FOR EACH ROW EXECUTE FUNCTION prevent_branch_org_change_with_warehouses();

-- ============================================================================
-- 9. NOT NULL Constraints (Applied AFTER preflight verification)
-- ============================================================================
-- These are applied conditionally after preflight passes:
-- ALTER TABLE "Warehouse" ALTER COLUMN "organizationId" SET NOT NULL;
-- ALTER TABLE "StockMovement" ALTER COLUMN "organizationId" SET NOT NULL;
```

---

## 3. Data Preflight Queries (Not Executed in E3A)

Run during **separately authorized E3B** before applying migration:

### 3.1 Warehouse OrganizationId Backfill Verification
```sql
SELECT COUNT(*) FROM "Warehouse" WHERE "organizationId" IS NULL;
```

### 3.2 StockMovement OrganizationId Backfill Verification
```sql
SELECT COUNT(*) FROM "StockMovement" WHERE "organizationId" IS NULL;
```

### 3.3 StockMovement/Warehouse Organization Consistency
```sql
SELECT COUNT(*) FROM "StockMovement" sm
JOIN "Warehouse" w ON sm."warehouseId" = w.id
JOIN "Branch" b ON w."branchId" = b.id
WHERE sm."organizationId" != b."organizationId";
```

### 3.4 Shipment Idempotency Key Collisions
```sql
SELECT "referenceDocument", COUNT(*) as cnt
FROM "Shipment"
WHERE "referenceDocument" IS NOT NULL
GROUP BY "referenceDocument"
HAVING COUNT(*) > 1;
```

### 3.5 Reservation Idempotency Key Collisions
```sql
SELECT "organizationId", "sourceDocumentId", "sourceLineId", COUNT(*) as cnt
FROM "Reservation"
WHERE "status" NOT IN ('RELEASED', 'EXPIRED')
GROUP BY "organizationId", "sourceDocumentId", "sourceLineId"
HAVING COUNT(*) > 1;
```

### 3.6 ThreeWayMatch Cross-Tenant Collisions
```sql
SELECT "supplierBillId", "grnId", "purchaseOrderId", COUNT(*) as cnt
FROM "ThreeWayMatch"
GROUP BY "supplierBillId", "grnId", "purchaseOrderId"
HAVING COUNT(*) > 1;
```

---

## 4. Rollback Plan

```sql
-- Shipment
DROP INDEX IF EXISTS "Shipment_organizationId_idempotencyKey_key";
ALTER TABLE "Shipment" DROP COLUMN IF EXISTS "idempotencyKey";
ALTER TABLE "Shipment" DROP COLUMN IF EXISTS "payloadHash";

-- StockMovement
DROP INDEX IF EXISTS "StockMovement_org_idem_key";
DROP INDEX IF EXISTS "StockMovement_transferLineId_idx";
ALTER TABLE "StockMovement" DROP CONSTRAINT IF EXISTS "StockMovement_warehouseId_organizationId_fkey";
ALTER TABLE "StockMovement" DROP CONSTRAINT IF EXISTS "StockMovement_organizationId_fkey";
ALTER TABLE "StockMovement" DROP COLUMN IF EXISTS "transferLineId";
ALTER TABLE "StockMovement" DROP COLUMN IF EXISTS "idempotencyKey";
ALTER TABLE "StockMovement" DROP COLUMN IF EXISTS "organizationId";

-- Transfer Tables
DROP TABLE IF EXISTS "StockTransferLine";
DROP TABLE IF EXISTS "StockTransferOperation";
DROP TYPE IF EXISTS "TransferOperationStatus";

-- Reservation
DROP INDEX IF EXISTS "Reservation_organizationId_idempotencyKey_key";
ALTER TABLE "Reservation" DROP COLUMN IF EXISTS "payloadHash";
ALTER TABLE "Reservation" DROP COLUMN IF EXISTS "idempotencyKey";

-- ThreeWayMatch
DROP INDEX IF EXISTS "ThreeWayMatch_org_supplierBill_grn_po_key";
-- Restore original constraint (if rollback needed)
ALTER TABLE "ThreeWayMatch" ADD CONSTRAINT "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key" UNIQUE ("supplierBillId", "grnId", "purchaseOrderId");

-- Warehouse
DROP TRIGGER IF EXISTS trg_prevent_warehouse_branch_org_change ON "Warehouse";
DROP FUNCTION IF EXISTS prevent_warehouse_branch_org_change();
DROP TRIGGER IF EXISTS trg_prevent_branch_org_change_with_warehouses ON "Branch";
DROP FUNCTION IF EXISTS prevent_branch_org_change_with_warehouses();
ALTER TABLE "Warehouse" DROP CONSTRAINT IF EXISTS "Warehouse_branchId_organizationId_fkey";
ALTER TABLE "Warehouse" DROP CONSTRAINT IF EXISTS "Warehouse_organizationId_fkey";
DROP INDEX IF EXISTS "Warehouse_id_organizationId_key";
ALTER TABLE "Warehouse" DROP COLUMN IF EXISTS "organizationId";

-- Branch
DROP INDEX IF EXISTS "Branch_id_organizationId_key";
```

**Rollback Limitations:**
- `StockMovement.organizationId` and `Warehouse.organizationId` backfill is **destructive to rollback** — original NULL state cannot be perfectly restored without a backup table
- Recommendation: Create temporary backup tables before backfill if rollback capability is required

---

## 5. Migration Application Safety Checklist

- [ ] Preflight query 3.1 returns 0 (all Warehouses have organizationId)
- [ ] Preflight query 3.2 returns 0 (all StockMovements have organizationId)
- [ ] Preflight query 3.3 returns 0 (no org mismatches)
- [ ] Preflight query 3.4 returns no duplicate Shipment referenceDocuments
- [ ] Preflight query 3.5 returns no duplicate active reservations
- [ ] Preflight query 3.6 returns 0 (no cross-tenant ThreeWayMatch duplicates)
- [ ] Migration runs in single transaction (or atomic steps with savepoints)
- [ ] No `DROP TABLE`, `TRUNCATE`, or data-rewriting operations
- [ ] Target database: `innowit_one_phase5_test` (isolated test database)
- [ ] Production `innowit_one` is **prohibited**

---

## 6. Explicit Statement

**This migration has NOT been applied.** This document is a consolidated proposal for E3A.1 design review. Its status is
`BLOCKED — DATA PREFLIGHT REQUIRED`: the `Warehouse.organizationId` and `StockMovement.organizationId` `NOT NULL` + foreign-key steps cannot be
declared safe until the Section 3 preflight queries return clean against the target database. Application requires:
1. Antigravity independent design review (PASS)
2. Separate user approval with exact migration name, SQL, target database, and commands
3. Execution only against `innowit_one_phase5_test` isolated test database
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
-- 7. Shipment: Add idempotencyKey + payloadHash
-- ============================================================================
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Shipment" ADD COLUMN IF NOT EXISTS "payloadHash" TEXT;

CREATE UNIQUE INDEX IF NOT EXISTS "Shipment_organizationId_idempotencyKey_key"
  ON "Shipment" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 8. Reservation: Add idempotencyKey + payloadHash
-- ============================================================================
ALTER TABLE "Reservation" ADD COLUMN IF NOT EXISTS "idempotencyKey" TEXT;
ALTER TABLE "Reservation" ADD COLUMN IF NOT EXISTS "payloadHash" TEXT;

UPDATE "Reservation" r
SET "idempotencyKey" = CONCAT(r."sourceType", ':', r."sourceDocumentId", COALESCE(':' || r."sourceLineId", ''))
WHERE r."idempotencyKey" IS NULL
  AND r."status" IN ('ACTIVE', 'PARTIALLY_FULFILLED', 'FULFILLED');

CREATE UNIQUE INDEX IF NOT EXISTS "Reservation_organizationId_idempotencyKey_key"
  ON "Reservation" ("organizationId", "idempotencyKey");

-- ============================================================================
-- 9. ThreeWayMatch: Extend unique constraint to include organizationId
-- ============================================================================
ALTER TABLE "ThreeWayMatch" DROP CONSTRAINT IF EXISTS "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key";
DROP INDEX IF EXISTS "ThreeWayMatch_supplierBillId_grnId_purchaseOrderId_key";

CREATE UNIQUE INDEX IF NOT EXISTS "ThreeWayMatch_org_supplierBill_grn_po_key"
  ON "ThreeWayMatch" ("organizationId", "supplierBillId", "grnId", "purchaseOrderId");

-- ============================================================================
-- 10. Triggers: Prevent Parent Ownership Changes That Would Invalidate Movements
-- ============================================================================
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

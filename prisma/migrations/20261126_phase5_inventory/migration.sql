-- Phase 5 Inventory Domain Migration
-- Creates new tables: ProductCostLayer, Bin, Reservation, ReorderRule, ReorderSuggestion
-- Adds columns to: Product, WarehouseStock, StockMovement
-- Adds relations to: Organization, Warehouse, Product, Supplier

-- Create new enums
CREATE TYPE "CostingMethod" AS ENUM ('FIFO', 'MOVING_AVERAGE', 'STANDARD', 'SPECIFIC_ID');
CREATE TYPE "SourceType" AS ENUM ('RECEIPT', 'GRN', 'ADJUSTMENT', 'OPENING', 'TRANSFER_IN');
CREATE TYPE "ReservationSource" AS ENUM ('SALES_ORDER', 'PRODUCTION_ORDER', 'PROJECT_TASK', 'TRANSFER_ORDER');
CREATE TYPE "ReservationStatus" AS ENUM ('ACTIVE', 'PARTIALLY_FULFILLED', 'FULFILLED', 'RELEASED', 'EXPIRED');
CREATE TYPE "SuggestionStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED', 'CONVERTED_TO_REQUISITION');

-- Create ProductCostLayer table
-- Note: Using TEXT for UUID columns to match existing schema (id columns are TEXT in DB)
CREATE TABLE "ProductCostLayer" (
    id TEXT NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    quantity DECIMAL(12,2) NOT NULL,
    "unitCost" DECIMAL(14,2) NOT NULL,
    "remainingQty" DECIMAL(12,2) NOT NULL,
    "sourceType" "SourceType" NOT NULL,
    "sourceDocumentId" TEXT,
    "sourceLineId" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "consumedAt" TIMESTAMPTZ,
    CONSTRAINT "ProductCostLayer_pkey" PRIMARY KEY (id)
);

-- Create indexes for ProductCostLayer
CREATE INDEX "ProductCostLayer_organizationId_productId_warehouseId_idx" ON "ProductCostLayer"("organizationId", "productId", "warehouseId");
CREATE INDEX "ProductCostLayer_sourceDocumentId_idx" ON "ProductCostLayer"("sourceDocumentId");
CREATE INDEX "ProductCostLayer_createdAt_idx" ON "ProductCostLayer"("createdAt");

-- Create Bin table
CREATE TABLE "Bin" (
    id TEXT NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    code VARCHAR(50) NOT NULL,
    name VARCHAR(100),
    location VARCHAR(100),
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "Bin_pkey" PRIMARY KEY (id)
);

-- Create unique constraint and indexes for Bin
CREATE UNIQUE INDEX "Bin_warehouseId_code_key" ON "Bin"("warehouseId", code);
CREATE INDEX "Bin_warehouseId_idx" ON "Bin"("warehouseId");
CREATE INDEX "Bin_organizationId_idx" ON "Bin"("organizationId");

-- Create Reservation table
CREATE TABLE "Reservation" (
    id TEXT NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" TEXT NOT NULL,
    "sourceType" "ReservationSource" NOT NULL,
    "sourceDocumentId" TEXT NOT NULL,
    "sourceLineId" TEXT,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT NOT NULL,
    "binId" TEXT,
    quantity DECIMAL(12,2) NOT NULL,
    status "ReservationStatus" NOT NULL DEFAULT 'ACTIVE',
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "releasedAt" TIMESTAMPTZ,
    "releasedBy" TEXT,
    "releaseReason" VARCHAR(500),
    CONSTRAINT "Reservation_pkey" PRIMARY KEY (id)
);

-- Create indexes for Reservation
CREATE INDEX "Reservation_organizationId_status_idx" ON "Reservation"("organizationId", status);
CREATE INDEX "Reservation_sourceDocumentId_sourceLineId_idx" ON "Reservation"("sourceDocumentId", "sourceLineId");

-- Create ReorderRule table
CREATE TABLE "ReorderRule" (
    id TEXT NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "reorderPoint" INTEGER NOT NULL,
    "reorderQuantity" INTEGER NOT NULL,
    "minOrderQty" INTEGER,
    "maxOrderQty" INTEGER,
    "leadTimeDays" INTEGER NOT NULL DEFAULT 7,
    "preferredSupplierId" TEXT,
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMPTZ NOT NULL,
    CONSTRAINT "ReorderRule_pkey" PRIMARY KEY (id)
);

-- Create unique constraint for ReorderRule
CREATE UNIQUE INDEX "ReorderRule_organizationId_productId_warehouseId_key" ON "ReorderRule"("organizationId", "productId", "warehouseId");

-- Create ReorderSuggestion table
CREATE TABLE "ReorderSuggestion" (
    id TEXT NOT NULL DEFAULT gen_random_uuid(),
    "organizationId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "warehouseId" TEXT,
    "currentQty" DECIMAL(12,2) NOT NULL,
    "suggestedQty" INTEGER NOT NULL,
    reason VARCHAR(100) NOT NULL,
    status "SuggestionStatus" NOT NULL DEFAULT 'PENDING',
    "requisitionId" TEXT,
    "createdAt" TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "reviewedAt" TIMESTAMPTZ,
    "reviewedBy" TEXT,
    CONSTRAINT "ReorderSuggestion_pkey" PRIMARY KEY (id)
);

-- Create index for ReorderSuggestion
CREATE INDEX "ReorderSuggestion_organizationId_status_idx" ON "ReorderSuggestion"("organizationId", status);

-- Add columns to Product table
ALTER TABLE "Product" 
    ADD COLUMN "costingMethod" "CostingMethod" NOT NULL DEFAULT 'FIFO',
    ADD COLUMN "landedCostAllocation" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "isBatchTracked" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "isSerialTracked" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "expiryTracking" BOOLEAN NOT NULL DEFAULT false,
    ADD COLUMN "standardCost" DECIMAL(14,2),
    ADD COLUMN "lastMovingAverageCost" DECIMAL(14,2);

-- Add columns to WarehouseStock table
ALTER TABLE "WarehouseStock" 
    ADD COLUMN "binId" TEXT,
    ADD COLUMN "quantityInTransit" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN "quantityQuarantined" DECIMAL(12,2) NOT NULL DEFAULT 0.00,
    ADD COLUMN "lastValuationCost" DECIMAL(14,2),
    ADD COLUMN "lastValuationDate" TIMESTAMPTZ;

-- Add indexes for WarehouseStock binId
CREATE INDEX "WarehouseStock_binId_idx" ON "WarehouseStock"("binId");

-- Add columns to StockMovement table
ALTER TABLE "StockMovement" 
    ADD COLUMN "binId" TEXT,
    ADD COLUMN "costLayerIds" TEXT[],
    ADD COLUMN "valuationMethod" "CostingMethod" NOT NULL DEFAULT 'FIFO',
    ADD COLUMN "batchId" TEXT,
    ADD COLUMN "serialNumbers" TEXT[],
    ADD COLUMN "expiryDate" TIMESTAMPTZ,
    ADD COLUMN "reservationId" TEXT,
    ADD COLUMN "reversalId" TEXT UNIQUE,
    ADD COLUMN "isReversed" BOOLEAN NOT NULL DEFAULT false;

-- Add indexes for StockMovement
CREATE INDEX "StockMovement_binId_idx" ON "StockMovement"("binId");
CREATE INDEX "StockMovement_reservationId_idx" ON "StockMovement"("reservationId");
CREATE INDEX "StockMovement_reversalId_idx" ON "StockMovement"("reversalId");

-- Add foreign key constraints
ALTER TABLE "ProductCostLayer" 
    ADD CONSTRAINT "ProductCostLayer_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ProductCostLayer_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ProductCostLayer_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

ALTER TABLE "Bin" 
    ADD CONSTRAINT "Bin_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "Bin_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

ALTER TABLE "Reservation" 
    ADD CONSTRAINT "Reservation_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "Reservation_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "Reservation_binId_fkey" FOREIGN KEY ("binId") REFERENCES "Bin"(id) ON DELETE SET NULL,
    ADD CONSTRAINT "Reservation_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

ALTER TABLE "ReorderRule" 
    ADD CONSTRAINT "ReorderRule_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ReorderRule_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ReorderRule_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ReorderRule_preferredSupplierId_fkey" FOREIGN KEY ("preferredSupplierId") REFERENCES "Supplier"(id) ON DELETE SET NULL;

ALTER TABLE "ReorderSuggestion" 
    ADD CONSTRAINT "ReorderSuggestion_productId_fkey" FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ReorderSuggestion_warehouseId_fkey" FOREIGN KEY ("warehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT,
    ADD CONSTRAINT "ReorderSuggestion_organizationId_fkey" FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

-- Add binId foreign key to WarehouseStock
ALTER TABLE "WarehouseStock" 
    ADD CONSTRAINT "WarehouseStock_binId_fkey" FOREIGN KEY ("binId") REFERENCES "Bin"(id) ON DELETE SET NULL;

-- Add foreign keys to StockMovement
ALTER TABLE "StockMovement" 
    ADD CONSTRAINT "StockMovement_binId_fkey" FOREIGN KEY ("binId") REFERENCES "Bin"(id) ON DELETE SET NULL,
    ADD CONSTRAINT "StockMovement_reservationId_fkey" FOREIGN KEY ("reservationId") REFERENCES "Reservation"(id) ON DELETE SET NULL,
    ADD CONSTRAINT "StockMovement_reversalId_fkey" FOREIGN KEY ("reversalId") REFERENCES "StockMovement"(id) ON DELETE SET NULL;

-- Add reorderSuggestions relation to Warehouse (already in schema)
-- Add reorderSuggestions relation to Product (already in schema)
-- Add reservations relation to Product (already in schema)
-- Add reservations relation to Warehouse (already in schema)
-- Add stockMovements relation to Bin (already in schema)
-- Add reservations relation to Bin (already in schema)
-- Add reorderRules relation to Warehouse (already in schema)
-- Add reorderRules relation to Product (already in schema)
-- Add reorderSuggestions relation to Product (already in schema)

-- Update StockMovement valuationMethod with default for existing rows
UPDATE "StockMovement" SET "valuationMethod" = 'FIFO' WHERE "valuationMethod" IS NULL;
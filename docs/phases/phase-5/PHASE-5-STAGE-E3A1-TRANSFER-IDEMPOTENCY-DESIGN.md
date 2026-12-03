# Phase 5 Stage E3A.1 Transfer Idempotency Design

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Addresses:** E3A1-02 (Blocker)  

---

## 1. Problem Statement

`transferStock` creates two distinct `StockMovement` rows for one logical transfer:
- `TRANSFER_OUT` at the source warehouse
- `TRANSFER_IN` at the destination warehouse

**Current Defects:**
1. Both legs assigned the same `(organizationId, idempotencyKey)` under `@@unique([organizationId, idempotencyKey])` → second leg collides with first (P2002)
2. Replay returns `{ outMovement: existing, inMovement: existing }` — returns the OUT movement as both `outMovement` and `inMovement` instead of reconstructing both actual movements
3. No logical transfer identity to govern both legs atomically

---

## 2. Design Decision: Logical Transfer Parent Operation

**Selected Approach:** Introduce a parent `StockTransferOperation` model that owns the idempotency identity and governs child movement legs.

**Why Not Per-Leg Keys (`${key}:OUT` / `${key}:IN`):**
- Namespace stability not guaranteed across retries
- Cannot map source and destination legs to same logical operation
- Different operation types could collide in namespace
- Multi-line transfers cannot represent multiple rows per leg
- Partial transfer failure could persist only one leg
- Replay cannot return both exact original movement records
- Payload mismatch detection requires parent logical transfer anyway

**Parent Operation Model Required Because:**
- One transfer request = one logical operation
- Must support multiple products/lines per transfer
- Must support batches, serials, cost layers per line
- Must support partial transfer states (some lines completed, some failed)
- Must return distinct OUT and IN movements on replay
- Must enforce atomicity: all legs succeed or all roll back

---

## 3. Model Design

### 3.1 Parent: StockTransferOperation

```prisma
model StockTransferOperation {
  id                String    @id @default(uuid())
  organizationId    String
  idempotencyKey    String
  payloadHash       String    // Canonical hash of full transfer request
  payloadVersion    Int       @default(1) // Schema version marker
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

  @@unique([organizationId, idempotencyKey], map: "StockTransferOperation_organizationId_idempotencyKey_key")
  @@index([organizationId, status])
  @@index([sourceWarehouseId])
  @@index([destWarehouseId])
  @@index([createdAt])
}

enum TransferOperationStatus {
  PENDING
  COMPLETED
  FAILED
  PARTIAL
}
```

### 3.2 Child: StockTransferLine

```prisma
model StockTransferLine {
  id                     String    @id @default(uuid())
  transferOperationId    String
  lineNumber             Int       // Stable identity per line within operation
  productId              String
  quantity               Decimal   @db.Decimal(12, 2)
  batchId                String?
  serialNumbers          String[]  @default([])
  unitCost               Decimal?  @db.Decimal(14, 2) // For cost layer tracking
  landedCost             Decimal?  @db.Decimal(14, 2)
  createdAt              DateTime  @default(now())
  updatedAt              DateTime  @updatedAt

  transferOperation      StockTransferOperation @relation(fields: [transferOperationId], references: [id], onDelete: Cascade)
  product                Product    @relation(fields: [productId], references: [id], onDelete: Restrict)
  outMovement            StockMovement? @relation("TransferOutMovement", fields: [outMovementId], references: [id], onDelete: SetNull)
  inMovement             StockMovement? @relation("TransferInMovement", fields: [inMovementId], references: [id], onDelete: SetNull)
  outMovementId          String?
  inMovementId           String?

  @@unique([transferOperationId, lineNumber], map: "StockTransferLine_operationId_lineNumber_key")
  @@index([transferOperationId])
  @@index([productId])
}
```

### 3.3 StockMovement Updates (from Tenant Integrity Design)

```prisma
model StockMovement {
  // ... existing fields ...
  organizationId   String
  transferLineId   String? // NEW: Reference to transfer line if this movement is a transfer leg
  
  warehouse        Warehouse @relation(fields: [warehouseId, organizationId], references: [id, organizationId], onDelete: Restrict)
  transferLine     StockTransferLine? @relation("TransferOutMovement", fields: [transferLineId], references: [id], onDelete: SetNull)
  // or @relation("TransferInMovement") for the IN leg
  
  @@unique([organizationId, idempotencyKey], map: "StockMovement_organizationId_idempotencyKey_key")
  @@unique([warehouseId, organizationId]) // implicit from composite FK
  @@index([productId, warehouseId])
  @@index([timestamp])
  @@index([reservationId])
  @@index([transferLineId])
  @@index([organizationId])
}
```

**Note:** `StockMovement` gets optional `transferLineId` to link back to the transfer line. The `StockTransferLine` has two optional FKs to `StockMovement` (`outMovementId`, `inMovementId`) for bidirectional navigation.

---

## 4. Idempotency Identity

### Parent Operation (Logical Transfer)
- **Tenant-scoped unique:** `@@unique([organizationId, idempotencyKey])` on `StockTransferOperation`
- Different organizations can use the same `idempotencyKey` independently
- Same organization + same key + same payload hash → replay returns existing operation with both movements
- Same organization + same key + different payload hash → `409 IDEMPOTENCY_CONFLICT`

### Child Movements (Physical Legs)
- **NO unique constraint on `(organizationId, idempotencyKey)` for transfer legs**
- Child movements identified by `(transferLineId, movementType)` where `movementType` is `TRANSFER_OUT` or `TRANSFER_IN`
- Each leg is a distinct `StockMovement` row with its own `id` and `transferLineId`
- The `idempotencyKey` column on `StockMovement` is **not used for transfer legs** (can be NULL or carry a per-leg derived key if needed for other operations)

---

## 5. Transfer Execution Flow

### First Request (New Transfer)
```typescript
async function transferStock(tx, input) {
  const { organizationId, idempotencyKey, fromWarehouseId, toWarehouseId, lines, ... } = input;
  
  // 1. Check for existing transfer operation
  const existingOp = await tx.stockTransferOperation.findUnique({
    where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
    include: { lines: { include: { outMovement: true, inMovement: true } } }
  });
  
  if (existingOp) {
    // Replay: verify payload hash matches
    const payloadHash = canonicalizeTransferPayloadHash(input);
    if (existingOp.payloadHash !== payloadHash) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Idempotency key reused with different payload');
    }
    // Return existing result with distinct movements
    return reconstructTransferResult(existingOp);
  }
  
  // 2. Compute canonical payload hash
  const payloadHash = canonicalizeTransferPayloadHash(input);
  
  // 3. Create transfer operation + lines + movements atomically
  const operation = await tx.stockTransferOperation.create({
    data: {
      organizationId,
      idempotencyKey,
      payloadHash,
      sourceWarehouseId: fromWarehouseId,
      destWarehouseId: toWarehouseId,
      status: TransferOperationStatus.PENDING,
      lines: {
        create: lines.map((line, idx) => ({
          lineNumber: idx + 1,
          productId: line.productId,
          quantity: line.quantity,
          batchId: line.batchId,
          serialNumbers: line.serialNumbers,
          unitCost: line.unitCost,
          landedCost: line.landedCost,
          // Movements created below
        }))
      }
    },
    include: { lines: true }
  });
  
  // 4. Create both movements for each line
  for (const line of operation.lines) {
    // TRANSFER_OUT at source warehouse
    const outMovement = await tx.stockMovement.create({
      data: {
        organizationId,
        productId: line.productId,
        warehouseId: fromWarehouseId,
        movementType: StockMovementType.TRANSFER_OUT,
        quantity: line.quantity,
        unitCost: line.unitCost ?? (await getFIFOCost(tx, line.productId, fromWarehouseId, line.quantity)),
        landedCost: line.landedCost ?? ZERO,
        batchId: line.batchId,
        serialNumbers: line.serialNumbers,
        transferLineId: line.id,
        valuationMethod: CostingMethod.FIFO,
        referenceDocument: null, // Not used for transfer legs
      }
    });
    
    // TRANSFER_IN at destination warehouse
    const inMovement = await tx.stockMovement.create({
      data: {
        organizationId,
        productId: line.productId,
        warehouseId: toWarehouseId,
        movementType: StockMovementType.TRANSFER_IN,
        quantity: line.quantity,
        unitCost: outMovement.unitCost, // Same cost basis
        landedCost: line.landedCost ?? ZERO,
        batchId: line.batchId,
        serialNumbers: line.serialNumbers,
        transferLineId: line.id,
        valuationMethod: CostingMethod.FIFO,
        referenceDocument: null,
      }
    });
    
    // Link movements to line
    await tx.stockTransferLine.update({
      where: { id: line.id },
      data: { outMovementId: outMovement.id, inMovementId: inMovement.id }
    });
    
    // Update warehouse stock (decrement source, increment dest)
    await adjustStockForTransfer(tx, fromWarehouseId, toWarehouseId, line.productId, line.quantity, outMovement.unitCost);
    
    // Handle cost layers, reservations, etc.
  }
  
  // 5. Mark operation completed
  await tx.stockTransferOperation.update({
    where: { id: operation.id },
    data: { status: TransferOperationStatus.COMPLETED, completedAt: new Date() }
  });
  
  return reconstructTransferResult(operation);
}
```

### Replay Request (Existing Transfer)
```typescript
function reconstructTransferResult(operation: StockTransferOperation & { lines: ... }) {
  return {
    transferOperationId: operation.id,
    outMovements: operation.lines.map(l => l.outMovement).filter(Boolean),
    inMovements: operation.lines.map(l => l.inMovement).filter(Boolean),
    // No duplicate stock/cost/event effects
  };
}
```

---

## 6. Replay Result Shape

**Correct Replay Returns:**
```typescript
{
  transferOperationId: "uuid-of-operation",
  outMovements: [
    { id: "movement-1-out", productId: "prod-A", warehouseId: "wh-source", movementType: "TRANSFER_OUT", quantity: 5, ... },
    { id: "movement-2-out", productId: "prod-B", warehouseId: "wh-source", movementType: "TRANSFER_OUT", quantity: 3, ... }
  ],
  inMovements: [
    { id: "movement-1-in", productId: "prod-A", warehouseId: "wh-dest", movementType: "TRANSFER_IN", quantity: 5, ... },
    { id: "movement-2-in", productId: "prod-B", warehouseId: "wh-dest", movementType: "TRANSFER_IN", quantity: 3, ... }
  ]
}
```

**NOT:** `{ outMovement: existing, inMovement: existing }` (the current bug)

---

## 7. Multi-Line / Multi-Lot / Serial / Cost-Layer Support

- Each `StockTransferLine` represents one product/line in the transfer request
- `lineNumber` provides stable identity within the operation (1, 2, 3...)
- `batchId` and `serialNumbers` captured per line
- `unitCost` and `landedCost` captured per line for cost layer tracking
- Multiple lines per transfer = multiple `StockTransferLine` rows under one `StockTransferOperation`
- Each line produces exactly one `TRANSFER_OUT` and one `TRANSFER_IN` movement

---

## 8. Atomicity and Failure Handling

- All movements created in single `prisma.$transaction`
- If any leg fails (stock insufficient, cost layer error, etc.), entire transaction rolls back
- No partial transfer state persisted
- `StockTransferOperation.status` remains `PENDING` until all lines committed, then `COMPLETED`
- If transaction fails after operation created but before completion, operation stays `PENDING` — next retry with same key will find it and either complete or return conflict

---

## 9. Migration SQL

```sql
-- 1. Create StockTransferOperation table
CREATE TABLE "StockTransferOperation" (
  id                   UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "organizationId"     TEXT NOT NULL,
  "idempotencyKey"     TEXT NOT NULL,
  "payloadHash"        TEXT NOT NULL,
  "payloadVersion"     INTEGER NOT NULL DEFAULT 1,
  "sourceWarehouseId"  UUID NOT NULL,
  "destWarehouseId"    UUID NOT NULL,
  "status"             TEXT NOT NULL DEFAULT 'PENDING',
  "completedAt"        TIMESTAMPTZ,
  "createdAt"          TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "StockTransferOperation_organizationId_idempotencyKey_key" 
  ON "StockTransferOperation" ("organizationId", "idempotencyKey");
CREATE INDEX "StockTransferOperation_organizationId_status_idx" 
  ON "StockTransferOperation" ("organizationId", "status");
CREATE INDEX "StockTransferOperation_sourceWarehouseId_idx" 
  ON "StockTransferOperation" ("sourceWarehouseId");
CREATE INDEX "StockTransferOperation_destWarehouseId_idx" 
  ON "StockTransferOperation" ("destWarehouseId");

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_sourceWarehouseId_fkey"
  FOREIGN KEY ("sourceWarehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT;

ALTER TABLE "StockTransferOperation"
  ADD CONSTRAINT "StockTransferOperation_destWarehouseId_fkey"
  FOREIGN KEY ("destWarehouseId") REFERENCES "Warehouse"(id) ON DELETE RESTRICT;

-- 2. Create StockTransferLine table
CREATE TABLE "StockTransferLine" (
  id                       UUID PRIMARY KEY DEFAULT gen_random_uuid(),
  "transferOperationId"    UUID NOT NULL,
  "lineNumber"             INTEGER NOT NULL,
  "productId"              UUID NOT NULL,
  "quantity"               NUMERIC(12,2) NOT NULL,
  "batchId"                TEXT,
  "serialNumbers"          TEXT[] NOT NULL DEFAULT '{}',
  "unitCost"               NUMERIC(14,2),
  "landedCost"             NUMERIC(14,2),
  "outMovementId"          UUID,
  "inMovementId"           UUID,
  "createdAt"              TIMESTAMPTZ NOT NULL DEFAULT now(),
  "updatedAt"              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE UNIQUE INDEX "StockTransferLine_operationId_lineNumber_key" 
  ON "StockTransferLine" ("transferOperationId", "lineNumber");
CREATE INDEX "StockTransferLine_transferOperationId_idx" 
  ON "StockTransferLine" ("transferOperationId");
CREATE INDEX "StockTransferLine_productId_idx" 
  ON "StockTransferLine" ("productId");

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_transferOperationId_fkey"
  FOREIGN KEY ("transferOperationId") REFERENCES "StockTransferOperation"(id) ON DELETE CASCADE;

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_productId_fkey"
  FOREIGN KEY ("productId") REFERENCES "Product"(id) ON DELETE RESTRICT;

-- 3. Add transferLineId to StockMovement (already has organizationId from tenant integrity)
ALTER TABLE "StockMovement" ADD COLUMN "transferLineId" UUID;

CREATE INDEX "StockMovement_transferLineId_idx" ON "StockMovement" ("transferLineId");

ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_transferLineId_fkey"
  FOREIGN KEY ("transferLineId") REFERENCES "StockTransferLine"(id) ON DELETE SET NULL;

-- 4. Link StockTransferLine to StockMovement (out/in)
ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_outMovementId_fkey"
  FOREIGN KEY ("outMovementId") REFERENCES "StockMovement"(id) ON DELETE SET NULL;

ALTER TABLE "StockTransferLine"
  ADD CONSTRAINT "StockTransferLine_inMovementId_fkey"
  FOREIGN KEY ("inMovementId") REFERENCES "StockMovement"(id) ON DELETE SET NULL;
```

---

## 10. Backward Compatibility

- Existing `transferStock` calls without `idempotencyKey` continue to work (create new operation each time)
- No existing `StockMovement` rows affected (they have no `transferLineId`)
- New `idempotencyKey` parameter on `transferStock` is optional
- Migration does not backfill transfer operations for historical data

---

## 11. Acceptance Criteria (from Master Prompt §15)

- [ ] One logical transfer has one durable tenant-scoped idempotency identity (`StockTransferOperation`)
- [ ] Both OUT and IN legs can exist without unique collision (no unique on movement legs)
- [ ] Multi-line/multi-lot/serial/cost-layer semantics supported (via `StockTransferLine`)
- [ ] Replay returns the actual distinct existing movement results (`outMovements[]`, `inMovements[]`)
- [ ] Same key/different payload conflicts (`409 IDEMPOTENCY_CONFLICT`)
- [ ] Transfer effects remain atomic; no duplicate stock/cost/event effects

---

## 12. Files to Update

1. `prisma/schema.prisma` — Add `StockTransferOperation`, `StockTransferLine`, `transferLineId` on `StockMovement`
2. `server/services/inventory/inventoryService.ts` — Rewrite `transferStock` with parent operation logic
3. `docs/PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md` — Add transfer parent/child DDL
4. `docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md` — Replace transfer section with parent/child design
5. `docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` — Add new tables/constraints
6. `docs/PHASE-5-STAGE-E3A1-MIGRATION-PROPOSAL.md` — Consolidated E3A.1 migration
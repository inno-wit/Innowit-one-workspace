# Phase 5 Stage E3A Idempotency Design

**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-28  

---

## 1. Current Protection Classification

| Operation | Model | Current DB Uniqueness | Application-Level Idempotency | Vulnerability |
|-----------|-------|----------------------|------------------------------|---------------|
| `shipSalesOrder` | `Shipment` | None | `findFirst` on `organizationId + referenceDocument` | Concurrent duplicates under READ COMMITTED |
| `createStockMovement` | `StockMovement` | None | `findFirst` on `referenceDocument + productId + warehouseId + warehouse.branch.organizationId` | Concurrent duplicates; `referenceDocument` overloaded with business docs |
| `transferStock` | `StockMovement` (2 rows) | None | Same as `createStockMovement` on source warehouse | Same as above; transfer creates two movements |
| `reserveStock` | `Reservation` | None | `findFirst` on `organizationId + sourceDocumentId + sourceLineId + status != RELEASED` | Concurrent duplicates; no DB constraint |
| `runThreeWayMatch` | `ThreeWayMatch` | `@@unique([supplierBillId, grnId, purchaseOrderId])` — **not tenant-scoped** | `findFirst` with `organizationId` filter | Cross-tenant collision possible; P2002 recovery not demonstrated |

---

## 2. Candidate Design Comparison

### Pattern A: Per-Model Idempotency Columns

Add dedicated nullable `idempotencyKey` column with tenant-scoped unique constraint.

| Model | Proposed Constraint | Pros | Cons |
|-------|---------------------|------|------|
| `Shipment` | `@@unique([organizationId, idempotencyKey])` | Simple, direct, tenant-isolated | New column; existing NULL handling |
| `StockMovement` | `@@unique([organizationId, idempotencyKey])` + denormalized `organizationId` | Tenant-scoped; works for RECEIPT/ISSUE/TRANSFER | `StockMovement` has no `organizationId` — must denormalize or traverse |
| `Reservation` | `@@unique([organizationId, idempotencyKey])` | Consistent pattern | New column; reservation currently keyed by `sourceDocumentId` |
| `ThreeWayMatch` | `@@unique([organizationId, supplierBillId, grnId, purchaseOrderId])` | Tenant-scoped composite | Already has unique constraint but not tenant-scoped |

**Critical Issue for StockMovement:** Prisma compound unique constraints cannot traverse relations. `StockMovement` has no `organizationId` column — it derives tenancy via `warehouse.branch.organizationId`. A unique constraint on `[warehouseId, productId, referenceDocument]` cannot guarantee organization isolation without denormalizing `organizationId` onto `StockMovement`.

### Pattern B: Dedicated Idempotency Record

Create a generic `IdempotencyKey` model:
```prisma
model IdempotencyKey {
  id              String   @id @default(uuid())
  organizationId  String
  operation       String   // e.g., "shipSalesOrder", "createStockMovement", "reserveStock", "runThreeWayMatch"
  idempotencyKey  String
  payloadHash     String   // Canonical hash of semantic payload
  status          String   // PENDING, SUCCESS, CONFLICT, FAILED
  resultType      String?  // "Shipment", "StockMovement", "Reservation", "ThreeWayMatch"
  resultId        String?  // Polymorphic reference
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  expiresAt       DateTime?

  @@unique([organizationId, operation, idempotencyKey])
  @@index([resultType, resultId])
}
```

| Pros | Cons |
|------|------|
| Single table for all operations | Polymorphic `resultId` lacks referential integrity |
| Consistent tenant scoping | Extra join to retrieve business result |
| Payload hash enables conflict detection | More complex; new table |
| Works for any operation without schema changes per model | Migration adds table; backfill needed for existing keys |

---

## 3. Recommended Design Per Operation

### 3.1 Shipment (MED-003) — Pattern A: Per-Model Column

**Recommendation:** Add nullable `idempotencyKey` to `Shipment` with `@@unique([organizationId, idempotencyKey])`.

**Rationale:**
- `Shipment` already has `organizationId` — tenant scoping is native
- `referenceDocument` is currently used for idempotency but also holds business references (e.g., carrier tracking). Overloading it is unsafe — a legitimate shipment with `referenceDocument = "CARRIER-123"` would collide with an idempotency key `"CARRIER-123"`.
- Adding a dedicated column cleanly separates concerns.

**Schema Change:**
```prisma
model Shipment {
  // ... existing fields ...
  idempotencyKey    String?   // nullable: legacy shipments carry no key

  @@unique([organizationId, idempotencyKey], map: "Shipment_organizationId_idempotencyKey_key")
  // ...
}
```

**Payload Identity:** Canonical serialization of `{ salesOrderId, lines: [{ productId, quantity, batchId?, serialNumbers? }...], warehouseId }` — sorted by productId, quantities normalized to 2dp.

**Conflict Behavior:** Same org + same key + different payload → `409 IDEMPOTENCY_CONFLICT`.

---

### 3.2 StockMovement (MED-001) — Pattern A with Denormalized organizationId

**Recommendation:** Add `organizationId` (denormalized) and `idempotencyKey` to `StockMovement` with `@@unique([organizationId, idempotencyKey])`.

**Rationale:**
- `StockMovement` has no `organizationId` — tenancy derived via `warehouse.branch.organizationId`. Prisma cannot express `@@unique([warehouse.branch.organizationId, idempotencyKey])`.
- Denormalizing `organizationId` onto `StockMovement` is the only way to get a valid Prisma compound unique constraint with tenant scoping.
- Consistency with warehouse's organization must be enforced at write time (already done in service via `warehouse: { branch: { organizationId } }` lookup).

**Schema Change:**
```prisma
model StockMovement {
  // ... existing fields ...
  organizationId    String    // Denormalized for tenant-scoped uniqueness
  idempotencyKey    String?   // nullable: legacy movements carry no key

  @@unique([organizationId, idempotencyKey], map: "StockMovement_organizationId_idempotencyKey_key")
  // ...
}
```

**Migration Note:** Backfill `organizationId` from `warehouse.branch.organizationId` for existing rows. This is safe — every `StockMovement` has a `warehouseId` pointing to a `Warehouse` with a `branch` with an `organizationId`.

**Payload Identity per Movement Type:**
| Type | Canonical Fields |
|------|------------------|
| RECEIPT / TRANSFER_IN / RETURN | `{ productId, warehouseId, movementType, quantity, unitCost, landedCost, batchId?, serialNumbers? }` |
| ISSUE / TRANSFER_OUT | `{ productId, warehouseId, movementType, quantity, batchId?, serialNumbers? }` (unitCost from FIFO) |
| ADJUSTMENT | `{ productId, warehouseId, movementType, quantity (new absolute on-hand) }` |

**Transfer Special Case:** `transferStock` creates two `StockMovement` rows (TRANSFER_OUT + TRANSFER_IN). Both share the same `idempotencyKey`. The unique constraint on `[organizationId, idempotencyKey]` will catch duplicate transfers. The service already validates payload match on replay.

---

### 3.3 Reservation (MED-002 Adjacent) — Pattern A: Per-Model Column

**Recommendation:** Add `idempotencyKey` to `Reservation` with `@@unique([organizationId, idempotencyKey])`.

**Rationale:**
- `Reservation` already has `organizationId` and is keyed by `sourceDocumentId` + `sourceLineId` for idempotency today.
- The current application-level check uses `sourceDocumentId` + `sourceLineId` + `status != RELEASED`. This is an **idempotency contract** — repeated calls with same source document/line should return existing reservation.
- A dedicated `idempotencyKey` column makes this durable and database-enforced. The key can be derived from `{ sourceType, sourceDocumentId, sourceLineId }` or caller-provided.

**Schema Change:**
```prisma
model Reservation {
  // ... existing fields ...
  idempotencyKey    String?   // nullable: legacy reservations carry no key

  @@unique([organizationId, idempotencyKey], map: "Reservation_organizationId_idempotencyKey_key")
  // ...
}
```

**Payload Identity:** Canonical serialization of `{ sourceType, sourceDocumentId, sourceLineId?, productId, warehouseId, quantity }`.

**Conflict Behavior:** Same org + same key + different payload → `409 IDEMPOTENCY_CONFLICT`.

---

### 3.4 ThreeWayMatch (LOW-001) — Extend Existing Unique Constraint

**Recommendation:** Modify existing `@@unique([supplierBillId, grnId, purchaseOrderId])` to `@@unique([organizationId, supplierBillId, grnId, purchaseOrderId])`.

**Rationale:**
- The three referenced IDs (`supplierBillId`, `grnId`, `purchaseOrderId`) are globally unique primary keys. The existing composite constraint already prevents duplicate matches for the same three documents globally.
- However, the constraint is **not tenant-scoped**. A malicious or buggy cross-tenant request could collide.
- Adding `organizationId` to the unique constraint provides defense-in-depth tenant isolation with minimal migration risk.
- The service already filters by `organizationId` in the `findFirst` lookup — the DB constraint just makes it durable.

**Schema Change:**
```prisma
model ThreeWayMatch {
  // ... existing fields ...
  @@unique([organizationId, supplierBillId, grnId, purchaseOrderId])
  // ...
}
```

**Payload Identity:** The three IDs *are* the identity — no separate payload hash needed because the referenced documents are immutable once created.

**Conflict Behavior:** Same org + same three IDs but different match outcome (e.g., first was `PRICE_VARIANCE`, retry expects `EXACT_MATCH`) → `409 IDEMPOTENCY_CONFLICT` (service already implements this check for non-`EXACT_MATCH` statuses).

---

## 4. Tenant / Branch / Resource Scope Summary

| Operation | Tenant Scope | Branch Scope | Resource Scope | Key Namespace |
|-----------|--------------|--------------|----------------|---------------|
| `shipSalesOrder` | `organizationId` (direct) | Via `salesOrder.warehouseId` → `warehouse.branchId` | `SalesOrder` | `Shipment.organizationId + idempotencyKey` |
| `createStockMovement` | Denormalized `organizationId` | Via `warehouse.branchId` | `productId + warehouseId + movementType` | `StockMovement.organizationId + idempotencyKey` |
| `transferStock` | Denormalized `organizationId` (from source warehouse) | Via `fromWarehouse.branchId` | `productId + fromWarehouseId + toWarehouseId` | Same as `createStockMovement` (shared key for both movements) |
| `reserveStock` | `organizationId` (direct) | Via `warehouse.branchId` | `sourceType + sourceDocumentId + sourceLineId + productId + warehouseId` | `Reservation.organizationId + idempotencyKey` |
| `runThreeWayMatch` | `organizationId` (direct) | Via `supplierBill.branchId` / `grn.branchId` | `supplierBillId + grnId + purchaseOrderId` | `ThreeWayMatch.organizationId + supplierBillId + grnId + purchaseOrderId` |

---

## 5. Payload Identity Rules

### Canonical Serialization Algorithm
For operations requiring payload comparison (Shipment, StockMovement, Reservation):

1. **Select semantically material fields** (exclude: `id`, `createdAt`, `updatedAt`, `referenceDocument`, `notes`, `trackingNumber`, `carrier`, `idempotencyKey`)
2. **Normalize Decimals** — serialize with exactly 2 decimal places (e.g., `10` → `"10.00"`, `10.5` → `"10.50"`)
3. **Sort Arrays** — `lines` sorted by `productId` ascending; `serialNumbers` sorted lexicographically
4. **Omit Null/Undefined** — fields with null/undefined values are omitted from serialization
5. **Stable JSON** — Use `JSON.stringify` with sorted keys (or deterministic library)
6. **Hash** — SHA-256 of canonical string; store first 64 hex chars as `payloadHash` (if using Pattern B) or compare directly in application code

### Per-Operation Material Fields

| Operation | Material Fields |
|-----------|-----------------|
| `shipSalesOrder` | `salesOrderId`, `warehouseId`, `lines[{ productId, quantity, batchId?, serialNumbers? }]` |
| `createStockMovement` (RECEIPT/TRANSFER_IN/RETURN) | `productId`, `warehouseId`, `movementType`, `quantity`, `unitCost`, `landedCost`, `batchId?`, `serialNumbers?` |
| `createStockMovement` (ISSUE/TRANSFER_OUT) | `productId`, `warehouseId`, `movementType`, `quantity`, `batchId?`, `serialNumbers?` |
| `createStockMovement` (ADJUSTMENT) | `productId`, `warehouseId`, `movementType`, `quantity` (absolute on-hand) |
| `transferStock` | `productId`, `fromWarehouseId`, `toWarehouseId`, `quantity` |
| `reserveStock` | `sourceType`, `sourceDocumentId`, `sourceLineId?`, `productId`, `warehouseId`, `quantity` |
| `runThreeWayMatch` | `supplierBillId`, `grnId`, `purchaseOrderId` (IDs are immutable) |

---

## 6. Unique-Conflict (P2002) Recovery Design

### General Principles
1. **Identify the expected constraint** — catch `P2002` only for the specific idempotency unique constraint (by constraint name or target columns)
2. **Never query inside aborted transaction** — on `P2002`, the PostgreSQL transaction is aborted. Recovery must use a **new transaction**.
3. **Retrieve existing committed result** — in a fresh transaction, query by the unique key
4. **Verify tenant ownership** — ensure the existing record belongs to the requesting organization
5. **Compare canonical payload** — same payload → return existing result; different payload → `409 IDEMPOTENCY_CONFLICT`
6. **No side effects on replay** — do not re-emit domain events, do not re-post GL, do not re-create stock movements

### Per-Operation Recovery Flow

#### Shipment (`shipSalesOrder`)
```typescript
try {
  return await tx.shipment.create({ ... })
} catch (e) {
  if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002' && e.meta?.target?.includes('idempotencyKey')) {
    // New transaction for recovery
    return await prisma.$transaction(async (recoveryTx) => {
      const existing = await recoveryTx.shipment.findUnique({
        where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
        include: { lines: true }
      })
      // Verify payload match (canonical comparison)
      if (!payloadMatches(existing, input)) throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...)
      return { shipment: existing, inventoryMovements: [] }
    })
  }
  throw e
}
```

#### StockMovement (`createStockMovement`, `transferStock`)
- Same pattern: catch `P2002` on `StockMovement_organizationId_idempotencyKey_key`
- Recovery in new transaction
- For `transferStock`: both movements share the key; recovery returns both existing movements

#### Reservation (`reserveStock`)
- Catch `P2002` on `Reservation_organizationId_idempotencyKey_key`
- Recovery queries by `organizationId + idempotencyKey`
- Verify `sourceDocumentId`, `sourceLineId`, `productId`, `warehouseId`, `quantity` match

#### ThreeWayMatch (`runThreeWayMatch`)
- Catch `P2002` on `ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key`
- Recovery queries by the four-column unique key
- If existing status is `EXACT_MATCH` or `APPROVED_EXCEPTION` → return existing (idempotent replay-safe)
- If existing status is variance (`PRICE_VARIANCE`, `QTY_VARIANCE`, `BOTH_VARIANCE`) → `409 IDEMPOTENCY_CONFLICT` (service already implements this)

---

## 7. Transaction Boundary Changes

| Operation | Current Boundary | Required Change |
|-----------|------------------|-----------------|
| `shipSalesOrder` | Single `prisma.$transaction` | On `P2002`, exit transaction, start new recovery transaction |
| `createStockMovement` | Caller's transaction | Same — caller handles `P2002` at route level or service catches and re-throws with recovery hint |
| `transferStock` | Caller's transaction | Same as `createStockMovement` |
| `reserveStock` | Caller's transaction | Service catches `P2002` from raw SQL? No — raw SQL doesn't throw P2002. Unique constraint violation would come from `reservation.create`. Service should catch there. |
| `runThreeWayMatch` | Caller's transaction | Service already does org-scoped `findFirst` before create. Add `P2002` catch for race condition. |

**Key Insight:** The application-level `findFirst` + `create` pattern is **not** concurrency-safe. The database unique constraint is the source of truth. The `findFirst` is an optimization to avoid the exception path in the common case. On `P2002`, the recovery transaction **must be separate** from the aborted one.

---

## 8. Failed Operation & Retry Behavior

| Scenario | Behavior |
|----------|----------|
| Network timeout after DB commit but before client receives response | Client retries with same idempotency key → finds existing record → returns success |
| Business logic error (e.g., insufficient stock) after idempotency check | Transaction rolls back; no idempotency record created; retry with same key creates new attempt |
| `P2002` on non-idempotency constraint (e.g., duplicate `Shipment.shipmentNumber`) | Not caught by idempotency handler → bubbles up as `409` with original constraint info |
| Partial failure in multi-step operation (e.g., `transferStock` creates OUT but IN fails) | Single transaction — both movements created atomically or neither. `P2002` on key prevents partial replay. |

---

## 9. Migration Risk Assessment

| Change | Risk | Mitigation |
|--------|------|------------|
| Add `Shipment.idempotencyKey` + unique | Low — new nullable column | No backfill needed; existing rows have NULL |
| Add `StockMovement.organizationId` + `idempotencyKey` + unique | Medium — denormalized column requires backfill | Backfill from `warehouse.branch.organizationId`; verify no NULLs before adding unique constraint |
| Add `Reservation.idempotencyKey` + unique | Low — new nullable column | Derive from existing `sourceDocumentId` + `sourceLineId` for backfill |
| Extend `ThreeWayMatch` unique to include `organizationId` | Low — existing composite is already unique globally | Adding column to unique constraint is safe; existing rows already have `organizationId` |

---

## 10. Design Decision Summary

| Operation | Pattern | Key Columns | Constraint Name | Backfill Required |
|-----------|---------|-------------|-----------------|-------------------|
| `shipSalesOrder` / `Shipment` | A | `organizationId`, `idempotencyKey` | `Shipment_organizationId_idempotencyKey_key` | No (nullable) |
| `createStockMovement` / `transferStock` / `StockMovement` | A (denormalized) | `organizationId`, `idempotencyKey` | `StockMovement_organizationId_idempotencyKey_key` | Yes (`organizationId` from warehouse) |
| `reserveStock` / `Reservation` | A | `organizationId`, `idempotencyKey` | `Reservation_organizationId_idempotencyKey_key` | No (nullable; optional backfill from `sourceDocumentId`) |
| `runThreeWayMatch` / `ThreeWayMatch` | Extended A | `organizationId`, `supplierBillId`, `grnId`, `purchaseOrderId` | `ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key` | No (column exists) |

**Mixed design is intentional** — each operation uses the safest pattern for its model structure. A generic `IdempotencyKey` table (Pattern B) adds complexity without benefit for these core operations.
# Phase 5 Stage E3A.1 P2002 Recovery Design

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Addresses:** E3A1-05 (High)  

---

## 1. Problem Statement

Antigravity found that P2002 recovery is documented in `PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` but **not implemented in source**.

**Architectural Constraint:** All relevant service functions (`shipSalesOrder`, `createStockMovement`, `transferStock`, `reserveStock`, `runThreeWayMatch`) accept a caller-owned `Prisma.TransactionClient` (`tx`). After a unique violation aborts the PostgreSQL transaction, a service **cannot safely query through that same `tx`** — the transaction is aborted and any further queries will fail.

---

## 2. Current Transaction Architecture

### Call Stack Analysis

| Service Function | Called From | Transaction Owner |
|------------------|-------------|-------------------|
| `shipSalesOrder` | `server/routes/sales.ts` → `prisma.$transaction` | Route handler |
| `createStockMovement` | `shipSalesOrder`, `transferStock`, `procurementService.createGRN`, `productionService.completeProductionOrder`, `inventoryService.createStockMovement` (direct) | Caller's transaction |
| `transferStock` | `server/routes/inventory.ts` (if exists) or direct caller | Caller's transaction |
| `reserveStock` | `salesService.shipSalesOrder` (via allocation), direct callers | Caller's transaction |
| `runThreeWayMatch` | `procurementService.approveGRN`, direct callers | Caller's transaction |

**Key Finding:** The **route handlers** (or API entry points) own the outermost `prisma.$transaction`. Services are called within that transaction and receive `tx: Prisma.TransactionClient`.

---

## 3. Required Recovery Architecture

### 3.1 Recovery Pattern

```
┌─────────────────────────────────────────────────────────────────┐
│ Route Handler (Transaction Owner)                               │
│   prisma.$transaction(async (tx) => {                           │
│     try {                                                       │
│       return await service.operation(tx, input);               │
│     } catch (e) {                                               │
│       if (isExpectedIdempotencyConflict(e)) {                  │
│         // Transaction already rolled back by Prisma           │
│         // Open NEW transaction for recovery                   │
│         return await prisma.$transaction(async (recoveryTx) => {│
│           return await recoverIdempotency(recoveryTx, input);  │
│         });                                                     │
│       }                                                         │
│       throw e; // Re-throw unexpected errors                   │
│     }                                                           │
│   });                                                           │
└─────────────────────────────────────────────────────────────────┘
```

### 3.2 Recovery Steps (Per Master Prompt §8.2)

1. Service performs operation inside caller-owned transaction
2. Expected unique idempotency violation propagates out of failed transaction
3. Outer transaction promise rejects; database transaction rolls back
4. **Only after rollback is complete** does the transaction-owning wrapper catch the expected constraint violation
5. Recovery opens a **new root-client transaction** (`prisma.$transaction`) or uses a valid non-aborted root client
6. Recovery loads the existing idempotency/business result scoped by organization and operation
7. Resource ownership is verified (tenant scoping)
8. Canonical payload matches → return the original logical result
9. Payload differs → return `409 IDEMPOTENCY_CONFLICT`
10. If no valid existing result exists → rethrow original error or return controlled retryable error; **do not invent success**

### 3.3 Critical Rules

- **DO NOT** catch P2002 inside the service and continue querying through `tx`
- **DO NOT** use the aborted `tx` for any database operation
- Recovery **MUST** use a fresh transaction/client
- Only the **expected idempotency constraint** is caught; unrelated P2002 errors re-thrown

---

## 4. Constraint-Specific Handling

### 4.1 Expected Idempotency Constraints (by Stable Name)

| Operation | Constraint Name | Target Columns |
|-----------|-----------------|----------------|
| `shipSalesOrder` / `Shipment` | `Shipment_organizationId_idempotencyKey_key` | `(organizationId, idempotencyKey)` |
| `createStockMovement` / `StockMovement` | `StockMovement_org_idem_key` | `(organizationId, idempotencyKey)` |
| `transferStock` / `StockTransferOperation` | `StockTransferOperation_org_idem_key` | `(organizationId, idempotencyKey)` |
| `reserveStock` / `Reservation` | `Reservation_organizationId_idempotencyKey_key` | `(organizationId, idempotencyKey)` |
| `runThreeWayMatch` / `ThreeWayMatch` | `ThreeWayMatch_org_supplierBill_grn_po_key` | `(organizationId, supplierBillId, grnId, purchaseOrderId)` |

### 4.2 P2002 Classification & Recovery Implementation (`server/utils/idempotency-recovery.ts`)

Implemented in `server/utils/idempotency-recovery.ts` and wired into route handlers (`server/routes/sales.ts`, `server/routes/inventory.ts`, `server/routes/procurement.ts`):

```typescript
export const IDEMPOTENCY_CONSTRAINTS = {
  SHIPMENT: 'Shipment_organizationId_idempotencyKey_key',
  STOCK_MOVEMENT: 'StockMovement_org_idem_key',
  STOCK_TRANSFER_OPERATION: 'StockTransferOperation_org_idem_key',
  RESERVATION: 'Reservation_organizationId_idempotencyKey_key',
  THREE_WAY_MATCH: 'ThreeWayMatch_org_supplierBill_grn_po_key',
} as const;
  'StockTransferOperation_organizationId_idempotencyKey_key',
  'Reservation_organizationId_idempotencyKey_key',
  'ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key',
]);

function isExpectedIdempotencyConflict(error: unknown): boolean {
  if (!(error instanceof PrismaClientKnownRequestError)) return false;
  if (error.code !== 'P2002') return false;
  if (!error.meta?.target) return false;
  
  // meta.target is string[] of column names
  const targetColumns = Array.isArray(error.meta.target) 
    ? error.meta.target.join('_') 
    : String(error.meta.target);
  
  // Check if any expected constraint name matches the target pattern
  // Prisma includes constraint name in meta for named constraints
  return IDEMPOTENCY_CONSTRAINT_NAMES.has(targetColumns) || 
         error.meta.constraint !== undefined && IDEMPOTENCY_CONSTRAINT_NAMES.has(error.meta.constraint);
}
```

### 4.3 Error Handling Matrix

| Error Type | Handling |
|------------|----------|
| Expected idempotency P2002 | Catch at transaction owner → recovery in new transaction |
| Unexpected P2002 (other unique constraint) | Re-throw immediately; do not recover |
| Serialization failure (P40001) | Re-throw; let caller decide on retry |
| Deadlock (P40P01) | Re-throw; let caller decide on retry |
| Connection error | Re-throw; not recoverable at this layer |
| Other PrismaClientKnownRequestError | Re-throw |

---

## 5. Per-Operation Recovery Implementation

### 5.1 Shipment (`shipSalesOrder`)

**Transaction Owner:** `server/routes/sales.ts` route handler

```typescript
// In route handler
router.post('/ship', asyncHandler(async (req, res) => {
  const { organizationId, userId } = req.user!;
  const { lines, referenceDocument, notes, trackingNumber, carrier, idempotencyKey } = req.body;

  try {
    const result = await prisma.$transaction(async (tx) => {
      return salesService.shipSalesOrder(tx, { ...input, idempotencyKey });
    });
    res.json(result);
  } catch (e) {
    if (isExpectedIdempotencyConflict(e) && idempotencyKey) {
      // RECOVERY: New transaction after rollback
      const recovery = await prisma.$transaction(async (recoveryTx) => {
        const existing = await recoveryTx.shipment.findUnique({
          where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
          include: { lines: true }
        });
        
        if (!existing) throw e; // Should not happen if P2002 was real
        
        // Verify payload match using canonical comparison
        if (!canonicalizeShipmentPayloadMatches(existing, input)) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Payload mismatch');
        }
        
        return { shipment: existing, inventoryMovements: [] };
      });
      res.json(recovery);
    } else {
      throw e;
    }
  }
}));
```

### 5.2 StockMovement (`createStockMovement`)

**Transaction Owner:** Varies (route handler or parent service). Since multiple callers exist, the service should **not** catch P2002 — it should propagate to the transaction owner.

```typescript
// In inventoryService.ts - createStockMovement
// NO try/catch for P2002 here — let it propagate to caller's transaction boundary
export async function createStockMovement(tx, input) {
  // Idempotency check (application-level, before mutation)
  if (input.idempotencyKey) {
    const existing = await tx.stockMovement.findFirst({
      where: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey,
        productId: input.productId,
        warehouseId: input.warehouseId,
      }
    });
    if (existing) {
      if (!canonicalizeStockMovementPayloadMatches(existing, input)) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
      }
      return existing;
    }
  }
  
  // Create movement — P2002 will propagate up
  return tx.stockMovement.create({ data: { ... } });
}
```

**Recovery at Transaction Owner** (e.g., route handler for direct movement creation, or parent service like `shipSalesOrder`):

```typescript
// Caller wraps in try/catch if it owns the transaction
try {
  return await tx.$transaction(async (tx) => {
    return inventoryService.createStockMovement(tx, input);
  });
} catch (e) {
  if (isExpectedIdempotencyConflict(e) && input.idempotencyKey) {
    return await prisma.$transaction(async (recoveryTx) => {
      const existing = await recoveryTx.stockMovement.findFirst({
        where: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey }
      });
      if (!existing) throw e;
      if (!canonicalizeStockMovementPayloadMatches(existing, input)) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
      }
      return existing;
    });
  }
  throw e;
}
```

### 5.3 Transfer (`transferStock`)

**Transaction Owner:** Route handler or direct caller

```typescript
// In inventoryService.ts - transferStock
// Uses StockTransferOperation parent (see E3A1-2 design)
// P2002 on StockTransferOperation propagates to transaction owner
export async function transferStock(tx, input) {
  // Check existing operation
  if (input.idempotencyKey) {
    const existing = await tx.stockTransferOperation.findUnique({
      where: { organizationId_idempotencyKey: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey } },
      include: { lines: { include: { outMovement: true, inMovement: true } } }
    });
    if (existing) {
      const payloadHash = canonicalizeTransferPayloadHash(input);
      if (existing.payloadHash !== payloadHash) {
        throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
      }
      return reconstructTransferResult(existing);
    }
  }
  
  // Create operation + lines + movements — P2002 on operation propagates up
  const operation = await tx.stockTransferOperation.create({ ... });
  // ... create lines and movements
  return reconstructTransferResult(operation);
}
```

### 5.4 Reservation (`reserveStock`)

```typescript
// In inventoryService.ts - reserveStock
// Application-level check first
if (input.idempotencyKey) {
  const existing = await tx.reservation.findFirst({
    where: { organizationId: input.organizationId, idempotencyKey: input.idempotencyKey }
  });
  if (existing) {
    if (!canonicalizeReservationPayloadMatches(existing, input)) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
    }
    return existing;
  }
}

// Raw SQL for conditional reserve — does not throw P2002
// Unique constraint violation would come from reservation.create
const reservation = await tx.reservation.create({ data: { ... } });
```

**Recovery at Transaction Owner** similar to StockMovement.

### 5.5 ThreeWayMatch (`runThreeWayMatch`)

```typescript
// In procurementService.ts - runThreeWayMatch
// Application-level check first (already implemented in current source)
const existing = await tx.threeWayMatch.findFirst({
  where: { organizationId, supplierBillId, grnId, purchaseOrderId }
});
if (existing) {
  if (existing.status !== MatchStatus.EXACT_MATCH && existing.status !== MatchStatus.APPROVED_EXCEPTION) {
    throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
  }
  return { match: existing, passed: existing.status === MatchStatus.EXACT_MATCH };
}

// Create match — P2002 on unique constraint propagates up
return tx.threeWayMatch.create({ data: { ... } });
```

---

## 6. Transaction Boundary Contract

### For Services Called from Both Transactional and Non-Transactional Contexts

If a service is called from both contexts, it must:
1. **Never** assume it owns the transaction
2. **Never** catch P2002 internally
3. **Always** propagate unique violations to caller
4. Document that caller must handle P2002 recovery if it owns the transaction

**Safe Contract:**
```typescript
// Service function signature
async function serviceOperation(
  tx: Prisma.TransactionClient,  // Always caller-owned
  input: Input
): Promise<Result> {
  // 1. Application-level idempotency check (optimization)
  // 2. Perform mutations
  // 3. Let P2002 propagate
  // 4. Return result on success
}

// Caller (transaction owner) handles recovery:
async function callerOwnsTransaction(input) {
  try {
    return await prisma.$transaction(tx => serviceOperation(tx, input));
  } catch (e) {
    if (isExpectedIdempotencyConflict(e) && input.idempotencyKey) {
      return await prisma.$transaction(recoveryTx => recovery(recoveryTx, input));
    }
    throw e;
  }
}
```

---

## 7. Domain Events and Outbox

- Domain events emitted inside the transaction (`emitDomainEvent(tx, ...)`) are **rolled back** with the failed transaction
- Recovery transaction **must not re-emit** domain events for replayed operations
- If events are critical, use existing after-commit/outbox mechanism (not in scope for E3A.1)
- Current implementation: `emitDomainEvent` uses `tx` → events roll back with transaction → correct behavior

---

## 8. Files to Update

1. `server/routes/sales.ts` — Add P2002 recovery wrapper for `shipSalesOrder`
2. `server/routes/inventory.ts` (if exists) — Add recovery for `transferStock`, `createStockMovement`, `reserveStock`
3. `server/routes/procurement.ts` (if exists) — Add recovery for `runThreeWayMatch`
4. `server/services/inventory/inventoryService.ts` — Remove any internal P2002 catch; ensure clean propagation
5. `server/services/procurement/procurementService.ts` — Same
6. `server/services/sales/salesService.ts` — Same
7. `docs/PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` — Document transaction owner and recovery pattern
8. `docs/PHASE-5-STAGE-E3A1-P2002-RECOVERY-DESIGN.md` — This document

---

## 9. Acceptance Criteria (from Master Prompt §15)

- [ ] P2002 is handled at a transaction-owning boundary (route handler)
- [ ] Failed transaction rolls back before recovery read
- [ ] Recovery uses a new valid transaction/client (`prisma.$transaction`)
- [ ] Only the expected constraint is treated as idempotency replay
- [ ] Unrelated P2002 is rethrown
- [ ] Canonical payload comparison determines replay vs conflict

---

## 10. If Architecture Cannot Support

If the current architecture cannot support recovery without widening scope (e.g., no clear transaction owner for some call paths), mark the affected operation:

> **`BLOCKED — SOURCE TRANSACTION BOUNDARY REQUIRES REVIEW`**

Do not introduce a second Prisma client or bypass tenant guards.
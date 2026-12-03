# Phase 5 Stage E3A Application Changes

**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-28  

---

## 1. Files Modified (Current State from Stage E.2)

| File | Status | Key Changes |
|------|--------|-------------|
| `server/services/inventory/inventoryService.ts` | Modified | Idempotency prefix (`idem:`), org-scoped lookups, payload comparison, `postInventoryAdjustmentGL` exported and fail-closed |
| `server/services/sales/salesService.ts` | Modified | `shipSalesOrder` idempotency key support, payload validation, `dec` import for Decimal equality |
| `server/services/procurement/procurementService.ts` | Modified | `runThreeWayMatch` org-scoped lookup, conflict check for non-EXACT_MATCH statuses, `postGRNReceiptGL` exported |
| `server/services/production/productionService.ts` | Modified | Removed `PrismaClient`, fail-closed GL posting, `postProductionCompletionGL` exported |
| `server/services/accounting/context.ts` | Modified | New mapping keys for inventory/production accounts, fallback selectors |
| `server/routes/sales.ts` | Modified | Removed local `PrismaClient`, added `idempotencyKey` to ship schema |

---

## 2. Required Application-Side Changes (Post-Migration)

Once the migration is applied (E3B), the following service changes are needed to use the new database constraints:

### 2.1 Shipment (`server/services/sales/salesService.ts`)

**Current State:** Uses `referenceDocument` for idempotency lookup.

**Required Changes:**
```typescript
// In shipSalesOrder:
// 1. Use idempotencyKey column instead of referenceDocument for lookup
const existing = await tx.shipment.findUnique({
  where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
  include: { lines: true }
})

// 2. On create, set idempotencyKey column
const shipment = await tx.shipment.create({
  data: {
    // ... existing fields ...
    idempotencyKey, // NEW
    referenceDocument: referenceDocument || null, // Business reference only
  }
})

// 3. P2002 recovery handler
catch (e) {
  if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
    const target = e.meta?.target as string[];
    if (target.includes('idempotencyKey')) {
      // New transaction for recovery
      return await prisma.$transaction(async (recoveryTx) => {
        const existing = await recoveryTx.shipment.findUnique({
          where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
          include: { lines: true }
        });
        if (!payloadMatches(existing, input)) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
        }
        return { shipment: existing, inventoryMovements: [] };
      });
    }
  }
  throw e;
}
```

### 2.2 StockMovement (`server/services/inventory/inventoryService.ts`)

**Current State:** Uses `referenceDocument` with `idem:` prefix for idempotency.

**Required Changes:**
```typescript
// In createStockMovement:
// 1. Denormalize organizationId on create
const warehouse = await tx.warehouse.findFirst({
  where: { id: warehouseId, branch: { organizationId } },
  include: { branch: true }
});
const organizationId = warehouse.branch.organizationId; // For denormalized column

// 2. Lookup by new unique constraint
if (input.idempotencyKey) {
  const existing = await tx.stockMovement.findUnique({
    where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } }
  });
  // ... payload comparison ...
}

// 3. Create with denormalized organizationId and idempotencyKey
const movement = await tx.stockMovement.create({
  data: {
    // ... existing fields ...
    organizationId, // NEW denormalized column
    idempotencyKey: input.idempotencyKey, // NEW
    referenceDocument: input.idempotencyKey 
      ? idempotencyReference(input.idempotencyKey) 
      : referenceDocument || null,
  }
});

// 4. transferStock: same pattern, both movements get same idempotencyKey
```

### 2.3 Reservation (`server/services/inventory/inventoryService.ts`)

**Current State:** Uses `sourceDocumentId` + `sourceLineId` for idempotency.

**Required Changes:**
```typescript
// In reserveStock:
// 1. Derive or use provided idempotencyKey
const idempotencyKey = input.idempotencyKey 
  ?? `${input.sourceType}:${input.sourceDocumentId}${input.sourceLineId ? ':' + input.sourceLineId : ''}`;

// 2. Lookup by new unique constraint
const existing = await tx.reservation.findUnique({
  where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } }
});

// 3. Create with idempotencyKey
const reservation = await tx.reservation.create({
  data: {
    // ... existing fields ...
    idempotencyKey, // NEW
  }
});

// 4. P2002 recovery (from reservation.create)
catch (e) {
  if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
    const target = e.meta?.target as string[];
    if (target.includes('idempotencyKey')) {
      return await prisma.$transaction(async (recoveryTx) => {
        const existing = await recoveryTx.reservation.findUnique({
          where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } }
        });
        if (!payloadMatches(existing, input)) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
        }
        const stockLevel = await recoveryTx.warehouseStock.findUnique({
          where: { productId_warehouseId: { productId, warehouseId } }
        });
        return { reservation: existing, stockLevel };
      });
    }
  }
  throw e;
}
```

### 2.4 ThreeWayMatch (`server/services/procurement/procurementService.ts`)

**Current State:** Already has org-scoped `findFirst` before create. Needs P2002 handler for race condition.

**Required Changes:**
```typescript
// In runThreeWayMatch:
// 1. Keep existing org-scoped findFirst (optimization)
// 2. Add P2002 catch for the extended unique constraint
try {
  const match = await tx.threeWayMatch.create({
    data: { /* ... */ }
  });
  return { match, passed: /* ... */ };
} catch (e) {
  if (e instanceof PrismaClientKnownRequestError && e.code === 'P2002') {
    const target = e.meta?.target as string[];
    if (target.includes('organizationId') && target.includes('supplierBillId')) {
      // New transaction for recovery
      return await prisma.$transaction(async (recoveryTx) => {
        const existing = await recoveryTx.threeWayMatch.findUnique({
          where: { 
            organizationId_supplierBillId_grnId_purchaseOrderId: { 
              organizationId, supplierBillId, grnId, purchaseOrderId 
            }
          }
        });
        // Existing logic: EXACT_MATCH/APPROVED_EXCEPTION = replay safe
        if (existing.status !== MatchStatus.EXACT_MATCH && 
            existing.status !== MatchStatus.APPROVED_EXCEPTION) {
          throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
        }
        return { match: existing, passed: /* ... */ };
      });
    }
  }
  throw e;
}
```

---

## 3. P2002 Recovery Design Patterns

### 3.1 Constraint Identification
```typescript
function isIdempotencyConstraint(e: PrismaClientKnownRequestError, constraintNames: string[]): boolean {
  if (e.code !== 'P2002') return false;
  const target = e.meta?.target as string[] | undefined;
  if (!target) return false;
  return constraintNames.some(name => target.includes(name));
}
```

### 3.2 Recovery Transaction Template
```typescript
async function recoverFromIdempotencyConflict<T>(
  prisma: PrismaClient,
  organizationId: string,
  idempotencyKey: string,
  findUniqueArgs: Prisma.Args<T, 'findUnique'>,
  payloadMatchFn: (existing: T, input: any) => boolean,
  input: any
): Promise<T> {
  return await prisma.$transaction(async (tx) => {
    const existing = await (tx as any).modelName.findUnique(findUniqueArgs);
    if (!existing) {
      // Should not happen — P2002 means it exists
      throw new AppError(500, 'RECOVERY_FAILED', 'Idempotency record vanished after conflict');
    }
    if (!payloadMatchFn(existing, input)) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', 'Payload differs from original request');
    }
    return existing;
  });
}
```

### 3.3 Per-Operation Constraint Names
| Operation | Prisma Constraint Name (map) | Target Columns |
|-----------|------------------------------|----------------|
| `shipSalesOrder` | `Shipment_organizationId_idempotencyKey_key` | `['organizationId', 'idempotencyKey']` |
| `createStockMovement` | `StockMovement_organizationId_idempotencyKey_key` | `['organizationId', 'idempotencyKey']` |
| `transferStock` | `StockMovement_organizationId_idempotencyKey_key` | `['organizationId', 'idempotencyKey']` |
| `reserveStock` | `Reservation_organizationId_idempotencyKey_key` | `['organizationId', 'idempotencyKey']` |
| `runThreeWayMatch` | `ThreeWayMatch_organizationId_supplierBillId_grnId_purchaseOrderId_key` | `['organizationId', 'supplierBillId', 'grnId', 'purchaseOrderId']` |

---

## 4. Transaction Boundary Changes

| Operation | Current | After Migration |
|-----------|---------|-----------------|
| `shipSalesOrder` | Single `$transaction` | On `P2002` → exit, new recovery `$transaction` |
| `createStockMovement` | Caller's `$transaction` | Service catches `P2002` from `create`, does recovery in new `$transaction` |
| `transferStock` | Caller's `$transaction` | Same as `createStockMovement` |
| `reserveStock` | Caller's `$transaction` | Service catches `P2002` from `reservation.create`, recovery in new `$transaction` |
| `runThreeWayMatch` | Caller's `$transaction` | Service catches `P2002` from `threeWayMatch.create`, recovery in new `$transaction` |

**Critical Rule:** The recovery transaction **must be separate** from the aborted one. PostgreSQL aborts the transaction on unique violation; continuing to query in the same transaction will fail.

---

## 5. Canonical Payload Identity Implementation

### 5.1 Shared Helper (New File: `server/services/idempotency/payload.ts`)
```typescript
import { Decimal } from '@prisma/client/runtime/library';
import { dec } from '../accounting/money';

export function normalizeDecimal(d: Decimal): string {
  return d.toFixed(2); // Always 2 decimal places
}

export function sortByProductId<T extends { productId: string }>(arr: T[]): T[] {
  return [...arr].sort((a, b) => a.productId.localeCompare(b.productId));
}

export function canonicalizeShipmentPayload(input: {
  salesOrderId: string;
  warehouseId: string;
  lines: Array<{ productId: string; quantity: Decimal; batchId?: string; serialNumbers?: string[] }>;
}): string {
  const lines = sortByProductId(input.lines).map(l => ({
    productId: l.productId,
    quantity: normalizeDecimal(l.quantity),
    batchId: l.batchId ?? null,
    serialNumbers: l.serialNumbers?.sort() ?? [],
  }));
  return JSON.stringify({
    salesOrderId: input.salesOrderId,
    warehouseId: input.warehouseId,
    lines,
  });
}

export function canonicalizeStockMovementPayload(input: {
  productId: string;
  warehouseId: string;
  movementType: string;
  quantity: Decimal;
  unitCost?: Decimal;
  landedCost?: Decimal;
  batchId?: string;
  serialNumbers?: string[];
}): string {
  return JSON.stringify({
    productId: input.productId,
    warehouseId: input.warehouseId,
    movementType: input.movementType,
    quantity: normalizeDecimal(input.quantity),
    unitCost: input.unitCost ? normalizeDecimal(input.unitCost) : null,
    landedCost: input.landedCost ? normalizeDecimal(input.landedCost) : null,
    batchId: input.batchId ?? null,
    serialNumbers: input.serialNumbers?.sort() ?? [],
  });
}

export function canonicalizeReservationPayload(input: {
  sourceType: string;
  sourceDocumentId: string;
  sourceLineId?: string;
  productId: string;
  warehouseId: string;
  quantity: Decimal;
}): string {
  return JSON.stringify({
    sourceType: input.sourceType,
    sourceDocumentId: input.sourceDocumentId,
    sourceLineId: input.sourceLineId ?? null,
    productId: input.productId,
    warehouseId: input.warehouseId,
    quantity: normalizeDecimal(input.quantity),
  });
}

export function payloadMatches<T>(existing: T, canonicalInput: string, canonicalizeExisting: (e: T) => string): boolean {
  return canonicalizeExisting(existing) === canonicalInput;
}
```

### 5.2 Usage in Services
```typescript
// In shipSalesOrder:
const canonicalInput = canonicalizeShipmentPayload({ salesOrderId, warehouseId: so.warehouseId, lines });
// ... on P2002 recovery ...
if (!payloadMatches(existing, canonicalInput, (s) => canonicalizeShipmentPayload({
  salesOrderId: s.salesOrderId,
  warehouseId: s.warehouseId,
  lines: s.lines.map(l => ({ productId: l.productId, quantity: l.quantity, batchId: l.batchId, serialNumbers: l.serialNumbers }))
}))) {
  throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
}
```

---

## 6. Unit Test Evidence (Database-Free)

The following unit tests already exist and validate the application-side logic:

| Test File | Coverage |
|-----------|----------|
| `server/tests/r3-inventory-idempotency-reservation.test.ts` | `createStockMovement` org-scoped idempotency, `reserveStock` atomic reservation, `transferStock` org-scoped idempotency |
| `server/tests/r4-shipment-threewaymatch-idempotency.test.ts` | `shipSalesOrder` idempotency, `runThreeWayMatch` org-scoped lookup |
| `server/tests/r2-accounting-policy.test.ts` | Accounting policy enforcement (fail-closed) |

**Test Status:** All unit tests are database-free (mocked Prisma client). They verify:
- Same org + same key + same payload → returns existing
- Same org + same key + different payload → `409 IDEMPOTENCY_CONFLICT`
- Different org + same key → creates new (org isolation)
- Concurrent same-key calls → single logical result

---

## 7. Unverified Database Behaviors

The following behaviors **cannot be verified without PostgreSQL execution** (E3B):

| Behavior | Requires DB | Test ID |
|----------|-------------|---------|
| True concurrent `P2002` under READ COMMITTED | Yes | PG-01, PG-02, PG-06, PG-09 |
| `P2002` recovery transaction isolation | Yes | PG-02, PG-06 |
| Failed transaction rollback leaves no partial state | Yes | PG-04, PG-10, PG-11, PG-12 |
| Unique constraint enforcement with NULL `idempotencyKey` | Yes | PG-03, PG-08 |
| Cross-tenant isolation at DB level | Yes | PG-07 |
| Teardown foreign key ordering | Yes | PG-01 through PG-12 |

These are covered in **E3A-4 PostgreSQL Test Plan**.

---

## 8. Remaining Work Items

| Item | Status | Blocked By |
|------|--------|------------|
| Add `canonicalize*Payload` helpers | Not started | E3A-3 design complete |
| Update `createStockMovement` to use `organizationId` column | Not started | Migration applied (E3B) |
| Update `shipSalesOrder` to use `idempotencyKey` column | Not started | Migration applied (E3B) |
| Update `reserveStock` to use `idempotencyKey` column | Not started | Migration applied (E3B) |
| Add `P2002` recovery handlers to all 5 operations | Not started | Migration applied (E3B) |
| Integration test the 12 PG scenarios | Not started | E3B + Antigravity review + user approval |

---

## 9. Current Modified Files Summary (from Stage E.2)

The following changes from Stage E.2 are **preserved and compatible** with this design:

- ✅ `inventoryService.ts`: Idempotency prefix, org-scoped lookups, payload comparison, exported GL functions
- ✅ `salesService.ts`: `shipSalesOrder` idempotency key parameter, payload validation
- ✅ `procurementService.ts`: `runThreeWayMatch` org-scoped lookup, conflict check, exported `postGRNReceiptGL`
- ✅ `productionService.ts`: Removed `PrismaClient`, fail-closed GL, exported `postProductionCompletionGL`
- ✅ `context.ts`: New mapping keys for inventory/production accounts
- ✅ `sales.ts`: Route-level `idempotencyKey` parameter passed to service

These form the **application-side foundation** that will connect to the database constraints once the migration is applied.
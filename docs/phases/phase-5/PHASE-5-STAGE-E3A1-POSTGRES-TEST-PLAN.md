# Phase 5 Stage E3A.1 PostgreSQL Test Plan

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  

---

## 1. Test File and Gating

**Target File:** `server/tests/phase5-idempotency-concurrency.integration.test.ts`  
**PG Test Gate:** `RUN_PG_CONCURRENCY === '1'` AND `DATABASE_URL` ends with `_test`  
**Status:** All 12 scenarios `PREPARED — NOT EXECUTED` during E3A.1  

---

## 2. Exact PowerShell Test Command

```powershell
$env:RUN_PG_CONCURRENCY = '1'; npx vitest run server/tests/phase5-idempotency-concurrency.integration.test.ts
```

**E3B Must Also Verify:**
- Actual database name and host through shared fail-closed guard (`integration.setup.ts` → `assertTestDatabaseUrl`)
- A `_test` suffix alone is insufficient

---

## 3. PG-01 through PG-12 Scenario Specifications

### PG-01: Shipment Sequential Replay
- **Title:** `PG-01 Shipment sequential replay returns one logical shipment and one stock issue`
- **Setup:** Tenant with stock (10 units), approved sales order (5 units)
- **Execution:** `shipSalesOrder` with idempotency key → replay same key
- **Assertions:**
  - `replay.shipment.id === first.shipment.id`
  - `shipment.count === 1`
  - `stockMovement.count (ISSUE) === 1`
  - `quantityOnHand === 5`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-02: Shipment Concurrent Replay (Deterministic Barrier Required)
- **Title:** `PG-02 Shipment concurrent replay creates exactly one shipment across independent transactions`
- **Setup:** Tenant with stock (10 units), approved sales order (3 units)
- **Execution:** Two independent `prismaA`/`prismaB` transactions synchronized at barrier before `shipSalesOrder` with same idempotency key
- **Barrier Design:**
  - In-process rendezvous barrier (e.g., `Barrier` class with `wait()` and `release()`)
  - Both workers call `barrier.wait()` immediately before contested insert
  - Bounded timeout (e.g., 5s) to avoid hung test
  - Failed worker calls `barrier.release()` so other worker doesn't hang
  - Verify distinct PostgreSQL backend connections via `pg_backend_pid()` in each transaction
- **Assertions:**
  - `a.shipment.id === b.shipment.id`
  - `a.inventoryMovements.length + b.inventoryMovements.length === 1`
  - `shipment.count === 1`
  - `stockMovement.count (ISSUE) === 1`
  - `quantityOnHand === 7`
- **Status:** `PREPARED — NOT EXECUTED` (barrier implementation required)

### PG-03: Shipment Payload Conflict
- **Title:** `PG-03 Shipment same key with a materially different payload returns 409 IDEMPOTENCY_CONFLICT`
- **Setup:** Tenant with stock, approved sales order
- **Execution:** First shipment with quantity 5 → replay with quantity 10, same key
- **Assertions:**
  - Replay throws `409 IDEMPOTENCY_CONFLICT`
  - `shipment.count === 1`
  - `stockMovement.count (ISSUE) === 1`
  - `quantityOnHand === 5`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-04: Shipment Failure Rollback and Retry
- **Title:** `PG-04 Failed shipment leaves no partial shipment, stock, AR or GL state and a retry succeeds once`
- **Setup:** Tenant with **no stock**, approved sales order (20 units)
- **Execution:** First attempt fails (insufficient stock) → seed stock (20) → retry same key
- **Assertions:**
  - First attempt throws, `shipment.count === 0`, `stockMovement.count === 0`, `journalEntry.count === 0`, `salesInvoice.count === 0`
  - Retry succeeds: `shipment.count === 1`, `stockMovement.count === 1`, `quantityOnHand === 0`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-05: Shipment Downstream Invoice Posting (Real Posting Path)
- **Title:** `PG-05 Shipment replay creates no duplicate AR invoice or journal entry`
- **Setup:** Tenant with stock, approved sales order, mandatory accounting accounts
- **Execution:** 
  1. `shipSalesOrder` with idempotency key
  2. Call **`salesService.postInvoiceFromShipment`** (or actual production orchestrator) to create AR invoice and journal
  3. Replay `shipSalesOrder` with same key
  4. Verify no second invoice/journal
- **Required Evidence:**
  - First shipment + posting creates expected AR invoice and journal through authoritative services
  - Replayed shipment does not post second invoice or second journal
  - Source shipment/invoice references correct, journal remains balanced
  - Any posting failure rolls back per transaction architecture
- **Note:** Current test directly creates `salesInvoice` — **must be updated to call real posting path**
- **Status:** `PREPARED — NOT EXECUTED` (real posting path implementation required)

### PG-06: ThreeWayMatch Concurrent Replay (Deterministic Barrier Required)
- **Title:** `PG-06 ThreeWayMatch concurrent replay creates one logical match with no duplicate AP or GL effect`
- **Setup:** Tenant with procurement chain (PO, GRN, Bill matching exactly)
- **Execution:** Two independent transactions synchronized at barrier before `runThreeWayMatch` with same three IDs
- **Barrier Design:** Same as PG-02 — in-process rendezvous, bounded timeout, distinct connections
- **Assertions:**
  - `a.match.id === b.match.id`
  - `match.status === EXACT_MATCH`
  - `threeWayMatch.count === 1`
  - `journalEntry.count (THREE_WAY_MATCH) <= 1`
- **Status:** `PREPARED — NOT EXECUTED` (barrier implementation required)

### PG-07: ThreeWayMatch Tenant Isolation
- **Title:** `PG-07 ThreeWayMatch cannot retrieve, reuse or expose another organization match`
- **Setup:** Two tenants (A and B), tenant A has procurement chain
- **Execution:** Tenant B attempts `runThreeWayMatch` with tenant A's document IDs
- **Assertions:**
  - Cross-tenant attempt throws/rejects
  - `threeWayMatch.count (tenant B) === 0`
  - Tenant A still matches exactly once
- **Status:** `PREPARED — NOT EXECUTED`

### PG-08: ThreeWayMatch Payload Conflict
- **Title:** `PG-08 ThreeWayMatch same identity with a different semantic outcome returns a controlled conflict`
- **Setup:** Tenant with PO/GRN at 250, Bill at 300 (price variance)
- **Execution:** First match → `PRICE_VARIANCE` → replay same IDs
- **Assertions:**
  - First match status is `PRICE_VARIANCE` or `BOTH_VARIANCE`
  - Replay throws `409 IDEMPOTENCY_CONFLICT`
  - `threeWayMatch.count === 1`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-09: Reservation Concurrency (Deterministic Barrier Required)
- **Title:** `PG-09 Concurrent reservations cannot oversell and reserved totals reconcile`
- **Setup:** Tenant with stock (10 units)
- **Execution:** Two independent transactions synchronized at barrier before `reserveStock` for 6 units each (total 12 > 10)
- **Barrier Design:** Same as PG-02 — in-process rendezvous at conditional update point
- **Assertions:**
  - Exactly 1 fulfilled, 1 rejected
  - `quantityReserved === 6`
  - `quantityOnHand === 10`
  - `reservation.count (ACTIVE) === 1`
  - Replay of winning reservation does not create second row or increment reserved
- **Status:** `PREPARED — NOT EXECUTED` (barrier implementation required)

### PG-10: Inventory Adjustment Rollback
- **Title:** `PG-10 Inventory adjustment rollback leaves no partial movement, inventory or journal`
- **Setup:** Tenant with **no accounts** (mandatory accounting), stock row with 0 on-hand
- **Execution:** `createStockMovement` with ADJUSTMENT +20
- **Assertions:**
  - Throws `ACCOUNT_MAPPING_REQUIRED`
  - `stockMovement.count === 0`
  - `journalEntry.count === 0`
  - `quantityOnHand === 0`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-11: GRN Rollback
- **Title:** `PG-11 GRN rollback leaves no partial receipt, stock, AP or GL effect`
- **Setup:** Tenant with **no accounts**, approved PO
- **Execution:** `createGRN` with matching items
- **Assertions:**
  - Throws `ACCOUNT_MAPPING_REQUIRED`
  - `goodsReceiptNote.count === 0`
  - `grnItem.count === 0`
  - `stockMovement.count === 0`
  - `warehouseStock.count === 0`
  - `journalEntry.count === 0`
- **Status:** `PREPARED — NOT EXECUTED`

### PG-12: Production Completion Rollback
- **Title:** `PG-12 Production completion rollback leaves no partial output, stock or journal`
- **Setup:** Tenant with WIP account but **no Finished Goods or Production Variance accounts**, BOM, released order with materials issued
- **Execution:** `completeProductionOrder`
- **Assertions:**
  - Throws `ACCOUNT_MAPPING_REQUIRED`
  - Order status not `COMPLETED`
  - `productionOutput.count === 0`
  - `stockMovement.count (RECEIPT for finished) === 0`
  - `journalEntry.count unchanged`
  - Finished goods stock 0 or null
- **Status:** `PREPARED — NOT EXECUTED`

---

## 4. Deterministic Barrier Implementation Specification

### 4.1 Barrier Class (to be added to test file or shared helper)

```typescript
class TestBarrier {
  private waiting = 0;
  private released = false;
  private readonly parties: number;
  private readonly timeout: number;
  private resolveFn: (() => void) | null = null;
  private rejectFn: ((err: Error) => void) | null = null;

  constructor(parties: number, timeoutMs = 5000) {
    this.parties = parties;
    this.timeout = timeoutMs;
  }

  async wait(): Promise<void> {
    if (this.released) return;
    
    this.waiting++;
    if (this.waiting === this.parties) {
      // All parties arrived - release immediately
      this.released = true;
      this.resolveFn?.();
      return;
    }

    // Wait for release or timeout
    await new Promise<void>((resolve, reject) => {
      this.resolveFn = resolve;
      this.rejectFn = reject;
      setTimeout(() => {
        if (!this.released) {
          this.released = true;
          reject(new Error(`Barrier timeout after ${this.timeout}ms`));
        }
      }, this.timeout);
    });
  }

  release(): void {
    this.released = true;
    this.resolveFn?.();
  }

  reset(): void {
    this.waiting = 0;
    this.released = false;
    this.resolveFn = null;
    this.rejectFn = null;
  }
}
```

### 4.2 Usage in PG-02 (Shipment Concurrent)

```typescript
it('PG-02 Shipment concurrent replay with deterministic barrier', async () => {
  const t = await createTenant('pg02');
  await seedStock(t, '10', 'PG02-RECEIPT');
  const salesOrderId = await createApprovedSalesOrder(t, new Decimal('3'));
  
  const input = { /* ... same idempotencyKey ... */ };
  const barrier = new TestBarrier(2, 5000);
  
  const [a, b] = await Promise.all([
    prismaA.$transaction(async (tx) => {
      await barrier.wait(); // Both wait here
      return salesService.shipSalesOrder(tx, input);
    }),
    prismaB.$transaction(async (tx) => {
      await barrier.wait(); // Both wait here
      return salesService.shipSalesOrder(tx, input);
    }),
  ]);
  
  // Assertions...
});
```

### 4.3 Usage in PG-06 (ThreeWayMatch Concurrent)

```typescript
it('PG-06 ThreeWayMatch concurrent replay with deterministic barrier', async () => {
  const t = await createTenant('pg06');
  const chain = await createProcurementChain(t, { /* ... */ });
  
  const input = { /* ... same three IDs ... */ };
  const barrier = new TestBarrier(2, 5000);
  
  const [a, b] = await Promise.all([
    prismaA.$transaction(async (tx) => {
      await barrier.wait();
      return procurementService.runThreeWayMatch(tx, input);
    }),
    prismaB.$transaction(async (tx) => {
      await barrier.wait();
      return procurementService.runThreeWayMatch(tx, input);
    }),
  ]);
  
  // Assertions...
});
```

### 4.4 Usage in PG-09 (Reservation Concurrent)

```typescript
it('PG-09 Concurrent reservations with deterministic barrier', async () => {
  const t = await createTenant('pg09');
  await seedStock(t, '10', 'PG09-RECEIPT');
  
  const input = { /* ... same product/warehouse, quantity 6 ... */ };
  const barrier = new TestBarrier(2, 5000);
  
  const [a, b] = await Promise.allSettled([
    prismaA.$transaction(async (tx) => {
      await barrier.wait();
      return inventoryService.reserveStock(tx, input);
    }),
    prismaB.$transaction(async (tx) => {
      await barrier.wait();
      return inventoryService.reserveStock(tx, input);
    }),
  ]);
  
  // Assertions...
});
```

---

## 5. Real Invoice Posting Path for PG-05

### 5.1 Current Implementation (To Be Replaced)
```typescript
// Current test directly creates invoice - REMOVE
await prismaA.salesInvoice.create({ /* ... */ });
```

### 5.2 Required Implementation
```typescript
// Call actual posting service
const journalsBefore = await prismaA.journalEntry.count({ where: { organizationId: t.orgId } });

// This should be the real production entry point
const postingResult = await prismaA.$transaction(async (tx) => {
  return salesService.postInvoiceFromShipment(tx, {
    organizationId: t.orgId,
    shipmentId: first.shipment.id,
    userId: t.userId,
    ipAddress: '127.0.0.1',
  });
});

// Then replay shipment
await prismaA.$transaction((tx) => salesService.shipSalesOrder(tx, input));

// Assertions
expect(await prismaA.salesInvoice.count({ where: { salesOrderId } })).toBe(1);
expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(journalsBefore);
```

**If `postInvoiceFromShipment` is not the actual orchestration path**, use the real current public application/service entry point and document the difference in this test plan.

---

## 6. Fixture Cleanup Scope

- Each test uses unique `runTag` (e.g., `p5e3a_<timestamp>_<random>`)
- Cleanup deletes only records where `organizationId` matches test organization
- Teardown order (per `TEARDOWN-CORRECTION.md`):
  1. Production outputs/material issues/operations/orders
  2. BOM lines/operations/BOMs
  3. ThreeWayMatch, SupplierBill, GRN items/notes, PO items/orders
  4. Requisition items/requisitions
  5. Shipment lines/shipments, sales allocations, invoice items/invoices, order items/orders
  6. Stock movements, reservations, cost layers, warehouse stock
  7. Domain events
  8. Suppliers, customers, products
  9. Warehouses
  10. Accounting profile, journal lines/entries
  11. **Accounting periods BEFORE fiscal years** (FK `onDelete: Restrict`)
  12. Accounts, users, branches, organization
- No fixture channels/broad deletions
- Errors propagate to fail test process

---

## 7. Verification Commands for E3B

```bash
# Migration verification
npx prisma validate
npx prisma migrate deploy

# Verify indexes exist
psql "$DATABASE_URL" -c "
  SELECT indexname, tablename 
  FROM pg_indexes 
  WHERE indexname LIKE '%idempotencyKey%' 
     OR indexname LIKE '%ThreeWayMatch_org%'
     OR indexname LIKE '%StockTransfer%';
"

# Run PG tests
$env:RUN_PG_CONCURRENCY = '1'; npx vitest run server/tests/phase5-idempotency-concurrency.integration.test.ts

# Run integration suite
npx vitest run server/tests/phase5-integration.test.ts

# Run unit tests
npx vitest run server/tests/r2-accounting-policy.test.ts server/tests/r3-inventory-idempotency-reservation.test.ts server/tests/r4-shipment-threewaymatch-idempotency.test.ts server/tests/db-safety.test.ts server/tests/canonical-payload.test.ts

# TypeScript verification
npx tsc --noEmit -p tsconfig.server.json
npx tsc --ignoreConfig --noEmit --strict --target ES2022 --module ES2022 --moduleResolution bundler --esModuleInterop --skipLibCheck --types node server/tests/phase5-idempotency-concurrency.integration.test.ts
```

---

## 8. Status Summary

| Test | Status | Blocker |
|------|--------|---------|
| PG-01 | PREPARED | Migration required |
| PG-02 | PREPARED | Barrier implementation required |
| PG-03 | PREPARED | Migration required |
| PG-04 | PREPARED | Migration required |
| PG-05 | PREPARED | Real posting path implementation required |
| PG-06 | PREPARED | Barrier implementation required |
| PG-07 | PREPARED | Migration required |
| PG-08 | PREPARED | Migration required |
| PG-09 | PREPARED | Barrier implementation required |
| PG-10 | PREPARED | Migration required |
| PG-11 | PREPARED | Migration required |
| PG-12 | PREPARED | Migration required |

**All tests remain explicitly `PREPARED — NOT EXECUTED` during E3A.1.**
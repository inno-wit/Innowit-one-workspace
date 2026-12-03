# Phase 5 Stage E3A PostgreSQL Test Plan

**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-28  

---

## 1. Test Execution Status

**ALL TESTS: `PREPARED — NOT EXECUTED`**

Per E3A authorization, no PostgreSQL integration tests may be executed during Stage E3A. Tests are designed and ready for E3B execution after:
1. Antigravity design review PASS
2. Separate user approval for migration + test database operation
3. Migration applied to `innowit_one_phase5_test`

---

## 2. Required Scenario Inventory (PG-01 through PG-12)

| ID | Scenario | Operation | Required Assertion |
|----|----------|-----------|-------------------|
| PG-01 | Shipment sequential replay | `shipSalesOrder` | Same org, key, payload returns one logical shipment; no second stock issue |
| PG-02 | Shipment concurrent replay | `shipSalesOrder` | Concurrent same-key requests across independent transactions create exactly one shipment and one stock issue |
| PG-03 | Shipment payload conflict | `shipSalesOrder` | Same key + materially different payload returns controlled `409 IDEMPOTENCY_CONFLICT` |
| PG-04 | Shipment failure and retry | `shipSalesOrder` | Failed attempt leaves no partial shipment/stock/AR/GL state; valid retry succeeds exactly once |
| PG-05 | Shipment downstream accounting | `shipSalesOrder` + AR | Replay creates no duplicate AR invoice or journal |
| PG-06 | ThreeWayMatch concurrent replay | `runThreeWayMatch` | Concurrent matching requests create one logical match and no duplicate AP/GL/inventory effects |
| PG-07 | ThreeWayMatch tenant isolation | `runThreeWayMatch` | Cross-organization attempt cannot retrieve, reuse or expose another organization's match |
| PG-08 | ThreeWayMatch payload conflict | `runThreeWayMatch` | Same idempotency identity with different semantic payload produces controlled conflict |
| PG-09 | Reservation concurrency | `reserveStock` | Concurrent reservations cannot oversell; reservation rows and reserved totals reconcile; no duplicate logical reservation where replay applies |
| PG-10 | Inventory adjustment rollback | `createStockMovement` (ADJUSTMENT) | Missing required COA mapping leaves no partial movement, inventory or journal |
| PG-11 | GRN rollback | `createGRN` | Missing required COA mapping leaves no partial GRN approval, receipt, stock or AP/GL effect |
| PG-12 | Production rollback | `completeProductionOrder` | Missing required COA mapping leaves no partial production completion, output, stock or journal |

---

## 3. Test File Structure

### New Test File: `server/tests/phase5-idempotency-concurrency.integration.test.ts`

```typescript
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { PrismaClient, StockMovementType, ReservationSource, OrderStatus, MatchStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { assertTestDatabaseUrl } from './integration.setup';
import * as inventoryService from '../services/inventory/inventoryService';
import * as salesService from '../services/sales/salesService';
import * as procurementService from '../services/procurement/procurementService';
import * as productionService from '../services/production/productionService';

const testDbUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);

const prisma = new PrismaClient({
  datasources: { db: { url: testDbUrl } },
});

describe('Phase 5 Idempotency & Concurrency — Real PostgreSQL Scenarios', () => {
  // ... test implementations ...
});
```

### Fixture Design

Each test uses **unique test-owned identifiers** with run tag:
```typescript
const runTag = `p5e3a_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
// orgId, branchId, userId, wh1Id, wh2Id, productIds, customerId, supplierId all tagged with runTag
```

**Organization Isolation:** Each test creates its own organization (or uses a shared test org with unique runTag). Cross-tenant tests (PG-07) explicitly create two organizations.

---

## 4. Independent Transaction Strategy

### Concurrency Tests (PG-02, PG-06, PG-09)
```typescript
// Use separate Prisma clients/connections for true concurrency
const prisma1 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
const prisma2 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

await prisma1.$connect();
await prisma2.$connect();

// Launch competing operations concurrently
const [result1, result2] = await Promise.all([
  prisma1.$transaction(tx => operation(tx, input1)),
  prisma2.$transaction(tx => operation(tx, input2)),
]);

// Verify final database state after BOTH transactions settle
const finalState = await prisma.$transaction(tx => verifyState(tx));
```

**Key Requirement:** Operations must use **independent transactions/connections** and have a controlled opportunity to reach the contested path (unique constraint check). No accidental serialization before the race.

### Sequential Replay Tests (PG-01, PG-03, PG-04, PG-05, PG-08, PG-10, PG-11, PG-12)
```typescript
// Single connection, sequential transactions
const result1 = await prisma.$transaction(tx => operation(tx, input));
const result2 = await prisma.$transaction(tx => operation(tx, input)); // Same input for replay
// Verify result2 returns existing, no duplicate effects
```

### Failure & Rollback Tests (PG-04, PG-10, PG-11, PG-12)
```typescript
// First attempt: force failure (e.g., missing COA mapping)
await expect(
  prisma.$transaction(tx => operationWithMissingAccount(tx, input))
).rejects.toThrow('ACCOUNT_MAPPING_REQUIRED');

// Verify database state: no partial records
const state = await prisma.$transaction(tx => verifyCleanState(tx));
expect(state.shipments).toHaveLength(0);
expect(state.stockMovements).toHaveLength(0);
expect(state.journalEntries).toHaveLength(0);

// Retry with correct setup: should succeed exactly once
const result = await prisma.$transaction(tx => operationWithCorrectAccount(tx, input));
expect(result).toBeDefined();
```

---

## 5. Per-Scenario Test Specifications

### PG-01: Shipment Sequential Replay
```typescript
it('PG-01: Shipment sequential replay returns existing, no duplicate stock issue', async () => {
  const idempotencyKey = `ship-replay-${runTag}`;
  
  // First shipment
  const r1 = await prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
    organizationId: orgId,
    salesOrderId: soId,
    lines: [{ productId: prodId, quantity: new Decimal('5') }],
    shippedBy: userId,
    idempotencyKey,
  }));
  
  // Replay with same key
  const r2 = await prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
    organizationId: orgId,
    salesOrderId: soId,
    lines: [{ productId: prodId, quantity: new Decimal('5') }],
    shippedBy: userId,
    idempotencyKey,
  }));
  
  // Assertions
  expect(r2.shipment.id).toBe(r1.shipment.id);
  expect(r2.inventoryMovements).toHaveLength(0);
  
  // Verify stock only decremented once
  const stock = await prisma.warehouseStock.findUnique({ where: { productId_warehouseId: { productId: prodId, warehouseId: whId } } });
  expect(Number(stock!.quantityOnHand)).toBe(initialQty - 5);
});
```

### PG-02: Shipment Concurrent Replay
```typescript
it('PG-02: Shipment concurrent replay creates exactly one shipment', async () => {
  const prisma1 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  const prisma2 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  await prisma1.$connect(); await prisma2.$connect();
  
  const idempotencyKey = `ship-concurrent-${runTag}`;
  const input = { organizationId: orgId, salesOrderId: soId, lines: [{ productId: prodId, quantity: new Decimal('3') }], shippedBy: userId, idempotencyKey };
  
  const [r1, r2] = await Promise.all([
    prisma1.$transaction(tx => salesService.shipSalesOrder(tx, input)),
    prisma2.$transaction(tx => salesService.shipSalesOrder(tx, input)),
  ]);
  
  // Both should return the SAME shipment
  expect(r1.shipment.id).toBe(r2.shipment.id);
  expect(r1.inventoryMovements.length + r2.inventoryMovements.length).toBe(1); // Only one stock issue
  
  // Verify stock decremented exactly once
  const stock = await prisma.warehouseStock.findUnique({ where: { productId_warehouseId: { productId: prodId, warehouseId: whId } } });
  expect(Number(stock!.quantityOnHand)).toBe(initialQty - 3);
  
  await prisma1.$disconnect(); await prisma2.$disconnect();
});
```

### PG-03: Shipment Payload Conflict
```typescript
it('PG-03: Shipment same key different payload returns 409', async () => {
  const idempotencyKey = `ship-conflict-${runTag}`;
  
  // First shipment
  await prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
    organizationId: orgId, salesOrderId: soId, lines: [{ productId: prodId, quantity: new Decimal('5') }], shippedBy: userId, idempotencyKey,
  }));
  
  // Replay with different quantity
  await expect(
    prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
      organizationId: orgId, salesOrderId: soId, lines: [{ productId: prodId, quantity: new Decimal('10') }], shippedBy: userId, idempotencyKey,
    }))
  ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', statusCode: 409 });
});
```

### PG-04: Shipment Failure and Retry
```typescript
it('PG-04: Failed shipment leaves no partial state; retry succeeds', async () => {
  const idempotencyKey = `ship-fail-retry-${runTag}`;
  
  // Force failure: missing AR account mapping
  // (Don't create the AR Control account in test setup)
  await expect(
    prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
      organizationId: orgId, salesOrderId: soId, lines: [{ productId: prodId, quantity: new Decimal('5') }], shippedBy: userId, idempotencyKey,
    }))
  ).rejects.toThrow('ACCOUNT_MAPPING_REQUIRED');
  
  // Verify no partial state
  const shipmentCount = await prisma.shipment.count({ where: { organizationId } });
  const movementCount = await prisma.stockMovement.count({ where: { productId: prodId } });
  const journalCount = await prisma.journalEntry.count({ where: { organizationId } });
  expect(shipmentCount).toBe(0);
  expect(movementCount).toBe(0);
  expect(journalCount).toBe(0);
  
  // Now create required accounts and retry
  await setupARAccounts(orgId);
  
  const result = await prisma.$transaction(tx => salesService.shipSalesOrder(tx, {
    organizationId: orgId, salesOrderId: soId, lines: [{ productId: prodId, quantity: new Decimal('5') }], shippedBy: userId, idempotencyKey,
  }));
  
  expect(result.shipment).toBeDefined();
  expect(result.inventoryMovements).toHaveLength(1);
});
```

### PG-05: Shipment Downstream Accounting
```typescript
it('PG-05: Shipment replay creates no duplicate AR invoice or journal', async () => {
  const idempotencyKey = `ship-ar-${runTag}`;
  
  // Ship
  const r1 = await prisma.$transaction(tx => salesService.shipSalesOrder(tx, { ... }));
  
  // Create invoice from shipment
  const invoice = await prisma.salesInvoice.create({ ... });
  
  // Post AR invoice
  await prisma.$transaction(tx => salesService.postInvoiceFromShipment(tx, { organizationId: orgId, invoiceId: invoice.id, userId }));
  
  // Replay shipment (should not re-post AR)
  const r2 = await prisma.$transaction(tx => salesService.shipSalesOrder(tx, { ... same input ... }));
  
  // Verify no duplicate journal entries for the same sourceKey
  const journals = await prisma.journalEntry.findMany({ where: { sourceKey: `ar:invoice:${invoice.id}` } });
  expect(journals).toHaveLength(1);
});
```

### PG-06: ThreeWayMatch Concurrent Replay
```typescript
it('PG-06: ThreeWayMatch concurrent replay creates one match', async () => {
  const prisma1 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  const prisma2 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  await prisma1.$connect(); await prisma2.$connect();
  
  // Setup: bill, PO, GRN already created
  const input = { organizationId: orgId, supplierBillId: billId, purchaseOrderId: poId, grnId: grnId, performedById: userId };
  
  const [r1, r2] = await Promise.all([
    prisma1.$transaction(tx => procurementService.runThreeWayMatch(tx, input)),
    prisma2.$transaction(tx => procurementService.runThreeWayMatch(tx, input)),
  ]);
  
  expect(r1.match.id).toBe(r2.match.id);
  expect(r1.match.status).toBe(MatchStatus.EXACT_MATCH);
  
  // Verify no duplicate AP/GL effects
  const journals = await prisma.journalEntry.findMany({ where: { sourceModule: 'THREE_WAY_MATCH', sourceId: r1.match.id } });
  expect(journals).toHaveLength(1);
  
  await prisma1.$disconnect(); await prisma2.$disconnect();
});
```

### PG-07: ThreeWayMatch Tenant Isolation
```typescript
it('PG-07: Cross-org ThreeWayMatch cannot access another org match', async () => {
  // Create org1 match
  const match1 = await prisma.$transaction(tx => procurementService.runThreeWayMatch(tx, {
    organizationId: org1Id, supplierBillId: bill1Id, purchaseOrderId: po1Id, grnId: grn1Id, performedById: userId,
  }));
  
  // Attempt to replay with org2 using same three IDs
  await expect(
    prisma.$transaction(tx => procurementService.runThreeWayMatch(tx, {
      organizationId: org2Id, supplierBillId: bill1Id, purchaseOrderId: po1Id, grnId: grn1Id, performedById: userId2,
    }))
  ).rejects.toThrow('NOT_FOUND'); // bill/po/grn don't belong to org2
  
  // Or if they somehow exist in both orgs (impossible with FK), should get own match
});
```

### PG-08: ThreeWayMatch Payload Conflict
```typescript
it('PG-08: ThreeWayMatch same IDs different outcome returns 409', async () => {
  // First match with variance
  const bill = await createBillWithVariance(orgId, poId, grnId);
  const r1 = await prisma.$transaction(tx => procurementService.runThreeWayMatch(tx, { ... }));
  expect(r1.match.status).toBe(MatchStatus.PRICE_VARIANCE);
  
  // Retry with same IDs but expecting EXACT_MATCH (different semantic payload)
  await expect(
    prisma.$transaction(tx => procurementService.runThreeWayMatch(tx, { ... }))
  ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
});
```

### PG-09: Reservation Concurrency
```typescript
it('PG-09: Concurrent reservations cannot oversell', async () => {
  const prisma1 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  const prisma2 = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
  await prisma1.$connect(); await prisma2.$connect();
  
  // Stock: 10 available
  // Two concurrent reservations for 6 each
  const [r1, r2] = await Promise.all([
    prisma1.$transaction(tx => inventoryService.reserveStock(tx, { organizationId: orgId, sourceType: 'SALES_ORDER', sourceDocumentId: 'so-1', productId: prodId, warehouseId: whId, quantity: new Decimal('6'), idempotencyKey: 'res-1' })),
    prisma2.$transaction(tx => inventoryService.reserveStock(tx, { organizationId: orgId, sourceType: 'SALES_ORDER', sourceDocumentId: 'so-2', productId: prodId, warehouseId: whId, quantity: new Decimal('6'), idempotencyKey: 'res-2' })),
  ]);
  
  // One succeeds, one fails with INSUFFICIENT_STOCK
  const success = r1.reservation ? r1 : r2;
  const failure = r1.reservation ? r2 : r1;
  
  expect(success.reservation).toBeDefined();
  await expect(Promise.resolve(failure)).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  
  // Verify reserved total = 6 (not 12)
  const stock = await prisma.warehouseStock.findUnique({ where: { productId_warehouseId: { productId: prodId, warehouseId: whId } } });
  expect(Number(stock!.quantityReserved)).toBe(6);
  
  await prisma1.$disconnect(); await prisma2.$disconnect();
});
```

### PG-10: Inventory Adjustment Rollback
```typescript
it('PG-10: Missing COA mapping on adjustment leaves no partial state', async () => {
  // Don't create inventoryAdjustmentGainAccountId / inventoryAdjustmentLossAccountId
  await expect(
    prisma.$transaction(tx => inventoryService.createStockMovement(tx, {
      organizationId: orgId, productId: prodId, warehouseId: whId, movementType: StockMovementType.ADJUSTMENT, quantity: new Decimal('20'), referenceDocument: 'ADJ-1', idempotencyKey: 'adj-1',
    }))
  ).rejects.toThrow('ACCOUNT_MAPPING_REQUIRED');
  
  // Verify no partial stock movement or journal
  const movements = await prisma.stockMovement.findMany({ where: { productId: prodId, referenceDocument: { startsWith: 'idem:' } } });
  expect(movements).toHaveLength(0);
  const journals = await prisma.journalEntry.findMany({ where: { organizationId, sourceModule: 'INVENTORY' } });
  expect(journals).toHaveLength(0);
});
```

### PG-11: GRN Rollback
```typescript
it('PG-11: Missing COA mapping on GRN leaves no partial receipt/AP/GL', async () => {
  // Don't create inventoryAssetAccountId or apControlAccountId
  await expect(
    prisma.$transaction(tx => procurementService.createGRN(tx, { ... GRN input ... }))
  ).rejects.toThrow('ACCOUNT_MAPPING_REQUIRED');
  
  // Verify no GRN, no stock movement, no journal
  const grns = await prisma.goodsReceiptNote.findMany({ where: { organizationId } });
  expect(grns).toHaveLength(0);
  const movements = await prisma.stockMovement.findMany({ where: { productId: prodId } });
  expect(movements).toHaveLength(0);
  const journals = await prisma.journalEntry.findMany({ where: { organizationId } });
  expect(journals).toHaveLength(0);
});
```

### PG-12: Production Rollback
```typescript
it('PG-12: Missing COA mapping on production completion leaves no partial output/stock/journal', async () => {
  // Create production order, issue materials, report output
  // Don't create wipAccountId, finishedGoodsAccountId, productionVarianceGain/Loss accounts
  await expect(
    prisma.$transaction(tx => productionService.completeProductionOrder(tx, { organizationId: orgId, productionOrderId: poId, completedBy: userId }))
  ).rejects.toThrow('ACCOUNT_MAPPING_REQUIRED');
  
  // Verify production order not completed, no output stock movement, no journal
  const order = await prisma.productionOrder.findUnique({ where: { id: poId } });
  expect(order!.status).not.toBe('COMPLETED');
  const movements = await prisma.stockMovement.findMany({ where: { productId: finishedProdId } });
  expect(movements).toHaveLength(0);
  const journals = await prisma.journalEntry.findMany({ where: { organizationId, sourceModule: 'PRODUCTION' } });
  expect(journals).toHaveLength(0);
});
```

---

## 6. Cleanup / Teardown Dependency Order

Based on the foreign key dependency graph from `phase5-integration.test.ts` and schema:

### Correct Deletion Order (Parent tables last):
```typescript
// 1. Leaf tables (no dependents)
await prisma.productionOutput.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
await prisma.productionMaterialIssue.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
await prisma.productionOperation.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
await prisma.productionOrder.deleteMany({ where: { organizationId: orgId } });

await prisma.bOMLine.deleteMany({ where: { bom: { organizationId: orgId } } });
await prisma.bOMOperation.deleteMany({ where: { bom: { organizationId: orgId } } });
await prisma.bOM.deleteMany({ where: { organizationId: orgId } });

await prisma.threeWayMatch.deleteMany({ where: { organizationId: orgId } });
await prisma.supplierBill.deleteMany({ where: { organizationId: orgId } });
await prisma.gRNItem.deleteMany({ where: { grn: { organizationId: orgId } } });
await prisma.goodsReceiptNote.deleteMany({ where: { organizationId: orgId } });
await prisma.supplierQuoteItem.deleteMany({ where: { quote: { rfq: { organizationId: orgId } } } });
await prisma.supplierQuote.deleteMany({ where: { rfq: { organizationId: orgId } } });
await prisma.rFQItem.deleteMany({ where: { rfq: { organizationId: orgId } } });
await prisma.rFQ.deleteMany({ where: { organizationId: orgId } });
await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrder: { organizationId: orgId } } });
await prisma.purchaseOrder.deleteMany({ where: { organizationId: orgId } });
await prisma.requisitionItem.deleteMany({ where: { requisition: { organizationId: orgId } } });
await prisma.purchaseRequisition.deleteMany({ where: { organizationId: orgId } });

await prisma.shipmentLine.deleteMany({ where: { shipment: { organizationId: orgId } } });
await prisma.shipment.deleteMany({ where: { organizationId: orgId } });
await prisma.salesOrderAllocation.deleteMany({ where: { organizationId: orgId } });
await prisma.salesOrderItem.deleteMany({ where: { salesOrder: { organizationId: orgId } } });
await prisma.salesOrder.deleteMany({ where: { organizationId: orgId } });

await prisma.stockMovement.deleteMany({ where: { product: { organizationId: orgId } } });
await prisma.reservation.deleteMany({ where: { organizationId: orgId } });
await prisma.productCostLayer.deleteMany({ where: { organizationId: orgId } });
await prisma.warehouseStock.deleteMany({ where: { product: { organizationId: orgId } } });
await prisma.domainEventLog.deleteMany({ where: { organizationId: orgId } });

await prisma.supplier.deleteMany({ where: { organizationId: orgId } });
await prisma.customer.deleteMany({ where: { organizationId: orgId } });
await prisma.product.deleteMany({ where: { organizationId: orgId } });
await prisma.warehouse.deleteMany({ where: { branchId } });

// 2. Accounting (FiscalYear before AccountingPeriod - FIXED from E.2 defect)
await prisma.organizationAccountingProfile.deleteMany({ where: { organizationId: orgId } });
await prisma.journalLine.deleteMany({ where: { journalEntry: { organizationId: orgId } } });
await prisma.journalEntry.deleteMany({ where: { organizationId: orgId } });
await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } }); // BEFORE fiscalYear
await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
await prisma.account.deleteMany({ where: { organizationId: orgId } });

// 3. Core org hierarchy
await prisma.user.deleteMany({ where: { organizationId: orgId } });
await prisma.branch.deleteMany({ where: { organizationId: orgId } });
await prisma.organization.delete({ where: { id: orgId } });
```

**Key Fix:** `accountingPeriod` deleted BEFORE `fiscalYear` (was reversed in Stage E.2).

---

## 7. Test Status Tracking

| Scenario | Test File | Status | Fixture Design | Independent TX | Invariant Asserted |
|----------|-----------|--------|----------------|----------------|-------------------|
| PG-01 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | One shipment, one stock issue |
| PG-02 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Dual PrismaClient | One shipment, one stock issue |
| PG-03 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | 409 conflict |
| PG-04 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | No partial state, retry succeeds |
| PG-05 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | No duplicate AR/GL |
| PG-06 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Dual PrismaClient | One match, no duplicate AP/GL |
| PG-07 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Two orgs | Sequential | Cross-org rejected |
| PG-08 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | 409 conflict |
| PG-09 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Dual PrismaClient | No oversell, reserved total correct |
| PG-10 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | No partial movement/GL |
| PG-11 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | No partial GRN/AP/GL |
| PG-12 | `phase5-idempotency-concurrency.integration.test.ts` | `PREPARED — NOT EXECUTED` | Unique org/runTag | Sequential | No partial production/GL |

---

## 8. Execution Prerequisites (E3B)

Before running these tests:
1. Migration `20261128_phase5_idempotency` applied to `innowit_one_phase5_test`
2. Application changes from E3A-3 deployed (P2002 recovery handlers)
3. Test database `innowit_one_phase5_test` exists and is accessible
4. `DATABASE_URL` environment variable points to `innowit_one_phase5_test`
5. All preflight queries from Migration Proposal pass

---

## 9. Success Criteria

All 12 scenarios **PASS** with:
- ✅ Correct final database state verified
- ✅ No duplicate business effects
- ✅ Proper error codes (`409 IDEMPOTENCY_CONFLICT`, `400 INSUFFICIENT_STOCK`, `ACCOUNT_MAPPING_REQUIRED`)
- ✅ Teardown exits cleanly (no FK constraint violations)
- ✅ TypeScript baseline intact (no new diagnostics)
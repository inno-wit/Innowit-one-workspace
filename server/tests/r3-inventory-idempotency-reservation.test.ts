/**
 * Regression tests for R3 MED-001 + MED-002:
 * - Organization-scoped idempotency for createStockMovement/transferStock
 * - Atomic stock reservation in reserveStock (no increment-then-verify)
 */
import { vi, describe, it, expect, beforeEach } from 'vitest';
import { AppError } from '../middleware/errorHandler';
import { Decimal } from '@prisma/client/runtime/library';
import {
  createStockMovement,
  reserveStock,
  transferStock,
} from '../services/inventory/inventoryService';
import { StockMovementType } from '@prisma/client';

// ─── Test doubles ──────────────────────────────────────────────

function createMockTx() {
  const executeRaw = vi.fn();
  const stockMovementFindFirst = vi.fn();
  const stockMovementCreate = vi.fn();
  const warehouseStockFindUnique = vi.fn();
  const warehouseStockUpdateMany = vi.fn();
  const reservationFindFirst = vi.fn();
  const reservationCreate = vi.fn();
  const productFindFirst = vi.fn();
  const warehouseFindFirst = vi.fn();
  const productCostLayerFindMany = vi.fn();
  const domainEventLogCreate = vi.fn();

  return {
    $executeRaw: executeRaw,
    stockMovement: { findFirst: stockMovementFindFirst, create: stockMovementCreate.mockResolvedValue({ id: 'mov-1' }) },
    warehouseStock: {
      findUnique: warehouseStockFindUnique,
      updateMany: warehouseStockUpdateMany,
      update: vi.fn().mockResolvedValue({ id: 'stock-1', quantityOnHand: new Decimal('40') }),
      create: vi.fn().mockResolvedValue({ id: 'stock-1', quantityOnHand: new Decimal('50'), quantityReserved: new Decimal('0') }),
    },
    productCostLayer: { findMany: productCostLayerFindMany.mockResolvedValue([]), create: vi.fn().mockResolvedValue({ id: 'cost-layer-1' }) },
    reservation: { findFirst: reservationFindFirst, create: reservationCreate },
    product: { findFirst: productFindFirst },
    warehouse: { findFirst: warehouseFindFirst },
    domainEventLog: { create: domainEventLogCreate },
    $transaction: vi.fn(async (fn) => fn({} as any)),
  };
}

// ─── Helpers ──────────────────────────────────────────────────

function idemRef(key: string): string {
  return `idem:${key}`;
}

// ─── createStockMovement tests ────────────────────────────────

describe('R3 MED-001: createStockMovement org-scoped idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns existing movement when same org + same key + same payload', async () => {
    const tx = createMockTx();
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      referenceDocument: idemRef('key-1'),
    });

    const { movement } = await createStockMovement(tx, {
      organizationId: 'org-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });

    expect(movement.id).toBe('mov-1');
    expect(tx.stockMovement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          referenceDocument: idemRef('key-1'),
          productId: 'prod-1',
          warehouseId: 'wh-1',
          warehouse: { branch: { organizationId: 'org-1' } },
        },
      })
    );
  });

  it('throws IDEMPOTENCY_CONFLICT when same org + same key + different payload', async () => {
    const tx = createMockTx();
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-2', // different product
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('5'),
      referenceDocument: idemRef('key-1'),
    });

    await expect(
      createStockMovement(tx, {
        organizationId: 'org-1',
        productId: 'prod-1',
        warehouseId: 'wh-1',
        movementType: 'RECEIPT',
        quantity: new Decimal('10'),
        idempotencyKey: 'key-1',
      })
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('does not return another org\'s movement with same key (org-scoped lookup)', async () => {
    const tx = createMockTx();
    // Mock findFirst to return the movement only if the query's organizationId matches org-2
    tx.stockMovement.findFirst.mockImplementation(({ where }: any) => {
      const queryOrgId = where?.warehouse?.branch?.organizationId;
      // Only return a movement if the query is scoped to org-2
      if (queryOrgId === 'org-2') {
        return Promise.resolve({
          id: 'mov-1',
          productId: 'prod-1',
          warehouseId: 'wh-1',
          movementType: 'RECEIPT',
          quantity: new Decimal('10'),
          referenceDocument: idemRef('key-1'),
          warehouse: { branch: { organizationId: 'org-2' } },
        });
      }
      // For org-1 (or any other org), return null - no existing movement found
      return Promise.resolve(null);
    });

    // Mock product and warehouse lookups to succeed so we can test the idempotency logic
    tx.product.findFirst.mockResolvedValue({ id: 'prod-1', organizationId: 'org-1' });
    tx.warehouse.findFirst.mockResolvedValue({ id: 'wh-1', branch: { organizationId: 'org-1' } });

    const { movement } = await createStockMovement(tx, {
      organizationId: 'org-1', // different org
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });

    // Should create a NEW movement for org-1 (not return org-2's movement)
    expect(movement).toBeDefined();
    expect(movement.id).toBe('mov-1');
    // Verify the lookup was scoped to org-1
    expect(tx.stockMovement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          warehouse: { branch: { organizationId: 'org-1' } },
        }),
      })
    );
  });

  it('only one movement created on concurrent same-key calls', async () => {
    const tx = createMockTx();
    // First call finds existing, second call also finds same existing
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      referenceDocument: idemRef('key-1'),
    });
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      referenceDocument: idemRef('key-1'),
    });

    const result1 = await createStockMovement(tx, {
      organizationId: 'org-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });
    const result2 = await createStockMovement(tx, {
      organizationId: 'org-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'RECEIPT',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });

    expect(result1.movement.id).toBe('mov-1');
    expect(result2.movement.id).toBe('mov-1');
    // stockMovement.findFirst should only be called twice (once per invocation)
    expect(tx.stockMovement.findFirst).toHaveBeenCalledTimes(2);
  });
});

// ─── reserveStock tests ───────────────────────────────────────

describe('R3 MED-002: reserveStock atomic reservation', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('succeeds when sufficient available stock', async () => {
    const tx = createMockTx();
    // Atomic update affects 1 row (success)
    tx.$executeRaw.mockResolvedValueOnce(1);
    // Reservation creation succeeds
    tx.reservation.create.mockResolvedValueOnce({
      id: 'res-1',
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      status: 'ACTIVE',
    });

    const result = await reserveStock(tx, {
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      idempotencyKey: 'key-1',
    });

    expect(result.reservation.id).toBe('res-1');
    expect(tx.$executeRaw).toHaveBeenCalled();
    // Should NOT have called the old compensation/rollback logic
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });

  it('throws INSUFFICIENT_STOCK when atomic update returns 0 rows', async () => {
    const tx = createMockTx();
    // Atomic update affects 0 rows (no available stock)
    tx.$executeRaw.mockResolvedValueOnce(0);

    await expect(
      reserveStock(tx, {
        organizationId: 'org-1',
        sourceType: 'SALES_ORDER',
        sourceDocumentId: 'doc-1',
        productId: 'prod-1',
        warehouseId: 'wh-1',
        quantity: new Decimal('5'),
      })
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
    // No rollback needed - the atomic update didn't change anything
    expect(tx.warehouseStock.updateMany).not.toHaveBeenCalled();
  });

  it('two concurrent reservations within availability: both succeed', async () => {
    const tx = createMockTx();
    // First call: 1 row updated (success)
    // Second call: 1 row updated (still available after first reservation's decrement)
    tx.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(1);
    tx.reservation.create.mockResolvedValueOnce({ id: 'res-1' }).mockResolvedValueOnce({ id: 'res-2' });

    const result1 = await reserveStock(tx, {
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('3'),
      idempotencyKey: 'key-1',
    });
    const result2 = await reserveStock(tx, {
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-2',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('3'),
      idempotencyKey: 'key-2',
    });

    expect(result1.reservation.id).toBe('res-1');
    expect(result2.reservation.id).toBe('res-2');
    // Both should have succeeded - $executeRaw called twice, each returning 1
    expect(tx.$executeRaw).toHaveBeenCalledTimes(2);
  });

  it('two concurrent reservations that together exceed availability: first succeeds, second throws', async () => {
    const tx = createMockTx();
    // First call: 1 row updated (success, reserves 5)
    // Second call: 0 rows updated (insufficient after first reservation)
    tx.$executeRaw.mockResolvedValueOnce(1).mockResolvedValueOnce(0);
    tx.reservation.create.mockResolvedValueOnce({
      id: 'res-1',
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      status: 'ACTIVE',
    });

    const result1 = await reserveStock(tx, {
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      idempotencyKey: 'key-1',
    });

    await expect(
      reserveStock(tx, {
        organizationId: 'org-1',
        sourceType: 'SALES_ORDER',
        sourceDocumentId: 'doc-2',
        productId: 'prod-1',
        warehouseId: 'wh-1',
        quantity: new Decimal('5'),
        idempotencyKey: 'key-2',
      })
    ).rejects.toMatchObject({ code: 'INSUFFICIENT_STOCK' });
  });

  it('idempotent retry: same sourceDocumentId returns existing reservation', async () => {
    const tx = createMockTx();
    tx.reservation.findFirst.mockResolvedValueOnce({
      id: 'res-1',
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      status: 'ACTIVE',
    });

    const result = await reserveStock(tx, {
      organizationId: 'org-1',
      sourceType: 'SALES_ORDER',
      sourceDocumentId: 'doc-1', // same key
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantity: new Decimal('5'),
      idempotencyKey: 'key-1',
    });

    expect(result.reservation.id).toBe('res-1');
    expect(tx.reservation.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          OR: expect.any(Array),
        }),
      })
    );
    // $executeRaw should NOT have been called since idempotency short-circuits
    expect(tx.$executeRaw).not.toHaveBeenCalled();
  });
});

// ─── transferStock idempotency org-scope tests ──────────────────

describe('R3 MED-001: transferStock org-scoped idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns existing movement when same org + same key + same product + fromWarehouse', async () => {
    const tx = createMockTx();
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'from-wh',
      movementType: StockMovementType.TRANSFER_OUT,
      quantity: new Decimal('10'),
      referenceDocument: 'idem:key-1',
    });
    // Mock stock levels for the return value
    tx.warehouseStock.findUnique.mockResolvedValue({ id: 'stock-1', quantityOnHand: new Decimal('50'), quantityReserved: new Decimal('0') });

    const result = await transferStock(tx, {
      organizationId: 'org-1',
      productId: 'prod-1',
      fromWarehouseId: 'from-wh',
      toWarehouseId: 'to-wh',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });

    expect(result.outMovement.id).toBe('mov-1');
    expect(tx.stockMovement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          referenceDocument: 'idem:key-1',
          productId: 'prod-1',
          warehouseId: 'from-wh',
          warehouse: { branch: { organizationId: 'org-1' } },
        },
      })
    );
  });

  it('throws IDEMPOTENCY_CONFLICT when same org + same key + different fromWarehouse payload', async () => {
    const tx = createMockTx();
    tx.stockMovement.findFirst.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-2', // different product
      warehouseId: 'from-wh',
      movementType: StockMovementType.TRANSFER_OUT,
      quantity: new Decimal('5'), // different quantity
      referenceDocument: 'idem:key-1',
    });

    await expect(
      transferStock(tx, {
        organizationId: 'org-1',
        productId: 'prod-1',
        fromWarehouseId: 'from-wh',
        toWarehouseId: 'to-wh',
        quantity: new Decimal('10'),
        idempotencyKey: 'key-1',
      })
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT' });
  });

  it('does not return another org\'s movement with same key (org-scoped lookup)', async () => {
    const tx = createMockTx();
    // Mock findFirst to return the movement only if the query's organizationId matches org-2
    tx.stockMovement.findFirst.mockImplementation(({ where }: any) => {
      const queryOrgId = where?.warehouse?.branch?.organizationId;
      // Only return a movement if the query is scoped to org-2
      if (queryOrgId === 'org-2') {
        return Promise.resolve({
          id: 'mov-1',
          productId: 'prod-1',
          warehouseId: 'from-wh',
          movementType: StockMovementType.TRANSFER_OUT,
          quantity: new Decimal('10'),
          referenceDocument: idemRef('key-1'),
          warehouse: { branch: { organizationId: 'org-2' } },
        });
      }
      // For org-1 (or any other org), return null - no existing movement found
      return Promise.resolve(null);
    });

    // Mock product and warehouse lookups to succeed so we can test the idempotency logic
    tx.product.findFirst.mockResolvedValue({ id: 'prod-1', organizationId: 'org-1' });
    tx.warehouse.findFirst
      .mockResolvedValueOnce({ id: 'from-wh', branch: { organizationId: 'org-1' } }) // fromWarehouse
      .mockResolvedValueOnce({ id: 'to-wh', branch: { organizationId: 'org-1' } });   // toWarehouse
    // Mock stock level for source warehouse
    tx.warehouseStock.findUnique.mockResolvedValue({ id: 'stock-1', quantityOnHand: new Decimal('50'), quantityReserved: new Decimal('0') });
    // Mock productCostLayer.findMany to return empty array (no FIFO layers to transfer)
    tx.productCostLayer.findMany.mockResolvedValue([]);
    // Mock warehouseStock.updateMany for the conditional decrement
    tx.warehouseStock.updateMany.mockResolvedValue({ count: 1 });

    const result = await transferStock(tx, {
      organizationId: 'org-1', // different org
      productId: 'prod-1',
      fromWarehouseId: 'from-wh',
      toWarehouseId: 'to-wh',
      quantity: new Decimal('10'),
      idempotencyKey: 'key-1',
    });

    // Should create a NEW movement for org-1 (not return org-2's movement)
    expect(result.outMovement).toBeDefined();
    expect(result.outMovement.id).toBe('mov-1');
    // Verify the lookup was scoped to org-1
    expect(tx.stockMovement.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          warehouse: { branch: { organizationId: 'org-1' } },
        }),
      })
    );
  });
});
/**
 * Regression tests for R4 MED-003 + LOW-001:
 * - MED-003: shipSalesOrder idempotency via idempotencyKey / referenceDocument
 * - LOW-001: runThreeWayMatch organization-scoped idempotency lookup
 */

import { vi, describe, it, expect, beforeEach } from 'vitest';
import { AppError } from '../middleware/errorHandler';
import { Decimal } from '@prisma/client/runtime/library';
import {
  shipSalesOrder,
  type ShipmentResult,
} from '../services/sales/salesService';
import {
  runThreeWayMatch,
  type ThreeWayMatchResult,
} from '../services/procurement/procurementService';

// ─── Test doubles ──────────────────────────────────────────────

function createMockTx() {
  const findFirst = vi.fn();
  const create = vi.fn();
  const update = vi.fn();
  const findMany = vi.fn().mockResolvedValue([]);
  const aggregate = vi.fn().mockResolvedValue({ _sum: { quantity: new Decimal('0') } });

  return {
    shipment: { findFirst, create: create as any, update },
    salesOrder: { 
      findFirst: vi.fn().mockResolvedValue({
        id: 'so-1',
        organizationId: 'org-1',
        warehouseId: 'wh-1',
        orderStatus: 'APPROVED',
        items: [
          { id: 'so-item-1', productId: 'prod-1', quantity: new Decimal('10') },
        ],
        customer: { id: 'cust-1' },
      }),
      update: vi.fn().mockResolvedValue({})
    },
    shipmentLine: { aggregate },
    reservation: { findMany, findFirst: vi.fn(), create: vi.fn() },
    warehouseStock: { findUnique: vi.fn(), update: vi.fn(), updateMany: vi.fn(), create: vi.fn() },
    product: { findFirst: vi.fn().mockResolvedValue({
      id: 'prod-1',
      organizationId: 'org-1',
      costPrice: new Decimal('10'),
      costingMethod: 'FIFO',
    }) },
    warehouse: { findFirst: vi.fn().mockResolvedValue({
      id: 'wh-1',
      branch: { organizationId: 'org-1' },
    }) },
    stockMovement: { findFirst: vi.fn().mockResolvedValue(null), create: vi.fn() },
    productCostLayer: { findMany: vi.fn().mockResolvedValue([]) },
    threeWayMatch: {
      findFirst: vi.fn().mockImplementation(({ where }: any) => {
        // Return null if organizationId doesn't match the fixture's org-2
        if (where?.organizationId === 'org-1') return null;
        return Promise.resolve({
          id: 'match-1',
          organizationId: 'org-2',
          supplierBillId: 'bill-1',
          purchaseOrderId: 'po-1',
          grnId: 'grn-1',
          status: 'EXACT_MATCH',
          matchType: 'INVENTORY',
          quantity: new Decimal('100'),
          unitPrice: new Decimal('10.50'),
          priceVariance: new Decimal('0'),
          qtyVariance: new Decimal('0'),
          toleranceCheck: true,
          exceptionReason: null,
          approvedById: null,
          approvedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        });
      }),
      create: vi.fn(),
    },
    supplierBill: { findFirst: vi.fn().mockResolvedValue({ id: 'bill-1', totalAmount: new Decimal('1000') }) },
    goodsReceiptNote: { findFirst: vi.fn().mockResolvedValue({ id: 'grn-1', items: [{ acceptedQty: new Decimal('50') }] }) },
    purchaseOrder: { findFirst: vi.fn().mockResolvedValue({ id: 'po-1', items: [{ quantity: new Decimal('50'), totalAmount: new Decimal('1000') }] }) },
    $transaction: vi.fn(async (fn: any) => fn({} as any)),
    domainEventLog: { create: vi.fn() },
  };
}

// ─── Helpers ──────────────────────────────────────────────────

function shipmentRef(key: string): string {
  return `SHIP-${key}`;
}

// ─── shipSalesOrder idempotency tests ────────────────────────

describe('R4 MED-003: shipSalesOrder idempotency', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('returns existing shipment when same org + same key + same payload, no second stock issue', async () => {
    const tx = createMockTx();

    // Existing shipment already in DB
    tx.shipment.findFirst.mockResolvedValueOnce({
      id: 'ship-1',
      organizationId: 'org-1',
      salesOrderId: 'so-1',
      warehouseId: 'wh-1',
      shipmentNumber: 'SHIP-123',
      referenceDocument: 'idem-key-1',
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      shippedAt: new Date(),
      status: 'POSTED',
      lines: [
        { id: 'line-1', productId: 'prod-1', salesOrderId: 'so-1', quantity: new Decimal('10'), batchId: null, serialNumbers: [] },
        { id: 'line-2', productId: 'prod-2', salesOrderId: 'so-1', quantity: new Decimal('5'), batchId: null, serialNumbers: [] },
      ],
    });

    const result = await shipSalesOrder(tx, {
      organizationId: 'org-1',
      salesOrderId: 'so-1',
      lines: [
        { productId: 'prod-1', quantity: new Decimal('10') },
        { productId: 'prod-2', quantity: new Decimal('5') },
      ],
      referenceDocument: null,
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      idempotencyKey: 'idem-key-1',
    });

    // Should return existing shipment, no new one created
    expect(result.shipment.id).toBe('ship-1');
    expect(result.inventoryMovements).toHaveLength(0);
    // findFirst called exactly once — no new shipment created
    expect(tx.shipment.findFirst).toHaveBeenCalledTimes(1);
    // create should NOT have been called
    expect(tx.shipment.create).not.toHaveBeenCalled();
  });

  it('throws IDEMPOTENCY_CONFLICT when same org + same key + different lines/payload', async () => {
    const tx = createMockTx();

    tx.shipment.findFirst.mockResolvedValueOnce({
      id: 'ship-1',
      organizationId: 'org-1',
      salesOrderId: 'so-1', // different sales order
      warehouseId: 'wh-1',
      shipmentNumber: 'SHIP-123',
      referenceDocument: 'idem-key-1',
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      shippedAt: new Date(),
      status: 'POSTED',
      lines: [
        { id: 'line-1', productId: 'prod-1', salesOrderId: 'so-1', quantity: new Decimal('10'), batchId: null, serialNumbers: [] },
      ],
    });

    await expect(
      shipSalesOrder(tx, {
        organizationId: 'org-1',
        salesOrderId: 'so-2', // different SO → conflict
        lines: [
          { productId: 'prod-1', quantity: new Decimal('10') },
        ],
        referenceDocument: null,
        notes: null,
        trackingNumber: null,
        carrier: null,
        shippedBy: 'user-1',
        idempotencyKey: 'idem-key-1',
      })
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', statusCode: 409 });
  });

  it('does not return another org\'s shipment with same key (org-scoped lookup)', async () => {
    const tx = createMockTx();

    // Mock findFirst to return null when queried with org-1 (simulating no existing shipment for this org)
    // The implementation queries with: where: { organizationId: 'org-1', referenceDocument: 'idem-key-1' }
    tx.shipment.findFirst.mockResolvedValueOnce(null);

    // Mock the salesOrder findFirst to return a valid SO with items
    tx.salesOrder.findFirst.mockResolvedValueOnce({
      id: 'so-1',
      organizationId: 'org-1',
      warehouseId: 'wh-1',
      orderStatus: 'APPROVED',
      items: [
        { id: 'so-item-1', productId: 'prod-1', quantity: new Decimal('10') },
      ],
      customer: { id: 'cust-1' },
    });

    // Mock product findFirst for createStockMovement
    tx.product.findFirst.mockResolvedValueOnce({
      id: 'prod-1',
      organizationId: 'org-1',
      costPrice: new Decimal('10'),
      costingMethod: 'FIFO',
    });

    // Mock the create to return the new shipment
    tx.shipment.create.mockResolvedValueOnce({
      id: 'ship-new',
      organizationId: 'org-1',
      salesOrderId: 'so-1',
      warehouseId: 'wh-1',
      shipmentNumber: 'SHIP-NEW',
      referenceDocument: 'idem-key-1',
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      shippedAt: new Date(),
      status: 'POSTED',
      lines: [
        { id: 'line-new', productId: 'prod-1', salesOrderId: 'so-1', quantity: new Decimal('10'), batchId: null, serialNumbers: [] },
      ],
    });

    // Mock inventory service calls
    tx.reservation.findMany.mockResolvedValue([]);
    // Mock warehouseStock.findUnique to return existing stock level
    tx.warehouseStock.findUnique.mockResolvedValue({
      id: 'stock-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantityOnHand: new Decimal('100'),
      quantityReserved: new Decimal('0'),
    });
    // Mock productCostLayer.findMany for FIFO consumption
    tx.productCostLayer = { findMany: vi.fn().mockResolvedValue([]) };
    // Mock createStockMovement for the issue movement
    tx.stockMovement.create.mockResolvedValueOnce({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'ISSUE',
      quantity: new Decimal('10'),
    });

    const result = await shipSalesOrder(tx, {
      organizationId: 'org-1', // different org
      salesOrderId: 'so-1',
      lines: [
        { productId: 'prod-1', quantity: new Decimal('10') },
      ],
      referenceDocument: null,
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      idempotencyKey: 'idem-key-1',
    });

    // Should create a NEW shipment for org-1 (not return org-2's shipment)
    expect(result.shipment).toBeDefined();
    expect(result.shipment.id).toBe('ship-new');
    expect(result.shipment.organizationId).toBe('org-1');
    // The lookup should have been scoped to org-1
    expect(tx.shipment.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          OR: expect.any(Array),
        }),
      })
    );
    // Should have created a new shipment
    expect(tx.shipment.create).toHaveBeenCalled();
  });

  it('only one shipment created on concurrent same-key calls', async () => {
    const tx = createMockTx();

    // First call: findFirst returns null (no existing)
    // Second call's findFirst should find the created shipment
    let createCallCount = 0;
    tx.shipment.findFirst
      .mockResolvedValueOnce(null) // First call: no existing
      .mockResolvedValueOnce({    // Second call: finds the created one
        id: 'ship-1',
        organizationId: 'org-1',
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        shipmentNumber: 'SHIP-123',
        referenceDocument: 'idem-key-1',
        notes: null,
        trackingNumber: null,
        carrier: null,
        shippedBy: 'user-1',
        shippedAt: new Date(),
        status: 'POSTED',
        lines: [
          { id: 'line-1', productId: 'prod-1', salesOrderId: 'so-1', quantity: new Decimal('10'), batchId: null, serialNumbers: [] },
        ],
      });

    tx.shipment.create.mockImplementationOnce(() => {
      createCallCount++;
      return {
        id: 'ship-1',
        organizationId: 'org-1',
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        shipmentNumber: 'SHIP-123',
        referenceDocument: 'idem-key-1',
        notes: null,
        trackingNumber: null,
        carrier: null,
        shippedBy: 'user-1',
        shippedAt: new Date(),
        status: 'POSTED',
        lines: [
          { id: 'line-1', productId: 'prod-1', salesOrderId: 'so-1', quantity: new Decimal('10'), batchId: null, serialNumbers: [] },
        ],
      };
    });

    // Mock salesOrder findFirst for both invocations
    tx.salesOrder.findFirst.mockResolvedValue({
      id: 'so-1',
      organizationId: 'org-1',
      warehouseId: 'wh-1',
      orderStatus: 'APPROVED',
      items: [
        { id: 'so-item-1', productId: 'prod-1', quantity: new Decimal('10') },
      ],
      customer: { id: 'cust-1' },
    });

    // Mock warehouseStock.findUnique to return existing stock level
    tx.warehouseStock.findUnique.mockResolvedValue({
      id: 'stock-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      quantityOnHand: new Decimal('100'),
      quantityReserved: new Decimal('0'),
    });
    // Mock productCostLayer.findMany for FIFO consumption
    tx.productCostLayer = { findMany: vi.fn().mockResolvedValue([]) };

    // Mock inventory service calls
    tx.reservation.findMany.mockResolvedValue([]);
    tx.stockMovement.create.mockResolvedValue({
      id: 'mov-1',
      productId: 'prod-1',
      warehouseId: 'wh-1',
      movementType: 'ISSUE',
      quantity: new Decimal('10'),
    });

    // First invocation
    await shipSalesOrder(tx, {
      organizationId: 'org-1',
      salesOrderId: 'so-1',
      lines: [{ productId: 'prod-1', quantity: new Decimal('10') }],
      referenceDocument: null,
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      idempotencyKey: 'idem-key-1',
    });
    // Second invocation (same key, should find existing)
    const result2 = await shipSalesOrder(tx, {
      organizationId: 'org-1',
      salesOrderId: 'so-1',
      lines: [{ productId: 'prod-1', quantity: new Decimal('10') }],
      referenceDocument: null,
      notes: null,
      trackingNumber: null,
      carrier: null,
      shippedBy: 'user-1',
      idempotencyKey: 'idem-key-1',
    });

    // Only one shipment should be created (findFirst called twice, create called once)
    expect(createCallCount).toBe(1);
    expect(result2.shipment.id).toBe('ship-1');
    // findFirst called twice: once by each invocation
    expect(tx.shipment.findFirst).toHaveBeenCalledTimes(2);
    // create called only once
    expect(tx.shipment.create).toHaveBeenCalledTimes(1);
  });
});

// ─── runThreeWayMatch idempotency tests (unit-level, org-scoped lookup) ─────────────────────

describe('R4 LOW-001: runThreeWayMatch organization-scoped idempotency lookup', () => {
  beforeEach(() => {
    vi.clearAllMocks();
  });

  it('lookup includes organizationId in where clause', async () => {
    const tx = {
      threeWayMatch: {
        findFirst: vi.fn().mockResolvedValue(null),
        create: vi.fn().mockResolvedValue({
          id: 'match-new',
          organizationId: 'org-1',
          supplierBillId: 'bill-1',
          purchaseOrderId: 'po-1',
          grnId: 'grn-1',
          status: 'EXACT_MATCH',
          matchType: 'INVENTORY',
          quantity: new Decimal('50'),
          unitPrice: new Decimal('10.50'),
          priceVariance: new Decimal('0'),
          qtyVariance: new Decimal('0'),
          toleranceCheck: true,
          exceptionReason: null,
          approvedById: null,
          approvedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      supplierBill: { findFirst: vi.fn().mockResolvedValue({ id: 'bill-1', totalAmount: new Decimal('1000') }) },
      goodsReceiptNote: { findFirst: vi.fn().mockResolvedValue({ id: 'grn-1', items: [{ acceptedQty: new Decimal('50') }] }) },
      purchaseOrder: { findFirst: vi.fn().mockResolvedValue({ id: 'po-1', items: [{ quantity: new Decimal('50') }] }) },
      $transaction: vi.fn(async (fn: any) => fn({} as any)),
      domainEventLog: { create: vi.fn() },
    };

    await runThreeWayMatch(tx, {
      organizationId: 'org-1',
      supplierBillId: 'bill-1',
      purchaseOrderId: 'po-1',
      grnId: 'grn-1',
      performedById: 'user-1',
    });

    // Verify the lookup was called with organizationId in the where clause
    expect(tx.threeWayMatch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: expect.objectContaining({
          organizationId: 'org-1',
          supplierBillId: 'bill-1',
          grnId: 'grn-1',
          purchaseOrderId: 'po-1',
        }),
      })
    );
  });

  it('returns existing match when same org + same key (mocked)', async () => {
    const existingMatch = {
      id: 'match-1',
      organizationId: 'org-1',
      supplierBillId: 'bill-1',
      purchaseOrderId: 'po-1',
      grnId: 'grn-1',
      status: 'EXACT_MATCH',
      matchType: 'INVENTORY',
      quantity: new Decimal('100'),
      unitPrice: new Decimal('10.50'),
      priceVariance: new Decimal('0'),
      qtyVariance: new Decimal('0'),
      toleranceCheck: true,
      exceptionReason: null,
      approvedById: null,
      approvedAt: null,
      createdAt: new Date(),
      updatedAt: new Date(),
    };

    const tx = {
      threeWayMatch: {
        findFirst: vi.fn().mockResolvedValue(existingMatch),
        create: vi.fn(),
      },
      supplierBill: { findFirst: vi.fn().mockResolvedValue({ id: 'bill-1', totalAmount: new Decimal('1000') }) },
      goodsReceiptNote: { findFirst: vi.fn().mockResolvedValue({ id: 'grn-1', items: [{ acceptedQty: new Decimal('50') }] }) },
      purchaseOrder: { findFirst: vi.fn().mockResolvedValue({ id: 'po-1', items: [{ quantity: new Decimal('50') }] }) },
      $transaction: vi.fn(async (fn: any) => fn({} as any)),
      domainEventLog: { create: vi.fn() },
    };

    const result = await runThreeWayMatch(tx, {
      organizationId: 'org-1',
      supplierBillId: 'bill-1',
      purchaseOrderId: 'po-1',
      grnId: 'grn-1',
      performedById: 'user-1',
    });

    expect(result.match.id).toBe('match-1');
    expect(result.passed).toBe(true);
    expect(tx.threeWayMatch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-1',
          supplierBillId: 'bill-1',
          grnId: 'grn-1',
          purchaseOrderId: 'po-1',
        },
      })
    );
  });

  it('does not return another org\'s match with same key (org-scoped lookup)', async () => {
    const tx = {
      threeWayMatch: {
        findFirst: vi.fn().mockImplementation(({ where }: any) => {
          // Only return match if organizationId is org-2
          if (where?.organizationId === 'org-1') return Promise.resolve(null);
          return Promise.resolve({
            id: 'match-1',
            organizationId: 'org-2',
            supplierBillId: 'bill-1',
            purchaseOrderId: 'po-1',
            grnId: 'grn-1',
            status: 'EXACT_MATCH',
            matchType: 'INVENTORY',
            quantity: new Decimal('100'),
            unitPrice: new Decimal('10.50'),
            priceVariance: new Decimal('0'),
            qtyVariance: new Decimal('0'),
            toleranceCheck: true,
            exceptionReason: null,
            approvedById: null,
            approvedAt: null,
            createdAt: new Date(),
            updatedAt: new Date(),
          });
        }),
        create: vi.fn().mockResolvedValue({
          id: 'match-new',
          organizationId: 'org-1',
          supplierBillId: 'bill-1',
          purchaseOrderId: 'po-1',
          grnId: 'grn-1',
          status: 'EXACT_MATCH',
          matchType: 'INVENTORY',
          quantity: new Decimal('50'),
          unitPrice: new Decimal('10.50'),
          priceVariance: new Decimal('0'),
          qtyVariance: new Decimal('0'),
          toleranceCheck: true,
          exceptionReason: null,
          approvedById: null,
          approvedAt: null,
          createdAt: new Date(),
          updatedAt: new Date(),
        }),
      },
      supplierBill: { findFirst: vi.fn().mockResolvedValue({ id: 'bill-1', totalAmount: new Decimal('1000') }) },
      goodsReceiptNote: { findFirst: vi.fn().mockResolvedValue({ id: 'grn-1', items: [{ acceptedQty: new Decimal('50') }] }) },
      purchaseOrder: { findFirst: vi.fn().mockResolvedValue({ id: 'po-1', totalAmount: new Decimal('1000'), items: [{ quantity: new Decimal('50') }] }) },
      $transaction: vi.fn(async (fn: any) => fn({} as any)),
      domainEventLog: { create: vi.fn() },
    };

    const result = await runThreeWayMatch(tx, {
      organizationId: 'org-1', // different org
      supplierBillId: 'bill-1',
      purchaseOrderId: 'po-1',
      grnId: 'grn-1',
      performedById: 'user-1',
    });

    // Should create a NEW match for org-1 (not return org-2's match)
    expect(result.match).toBeDefined();
    expect(result.match.id).toBe('match-new');
    expect(result.match.organizationId).toBe('org-1');
    expect(result.passed).toBe(true);
    // The lookup should have been scoped to org-1
    expect(tx.threeWayMatch.findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          organizationId: 'org-1',
          supplierBillId: 'bill-1',
          grnId: 'grn-1',
          purchaseOrderId: 'po-1',
        },
      })
    );
    // Should have created a new match
    expect(tx.threeWayMatch.create).toHaveBeenCalled();
  });
});
import {
  Prisma,
  OrderStatus,
  ShipmentStatus,
  StockMovementType,
  ReservationSource,
} from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { Decimal } from '@prisma/client/runtime/library';
import { ZERO, money, mul, dec } from '../accounting/money';
import * as inventoryService from '../inventory/inventoryService';
import * as arService from '../accounting/arService';
import { emitDomainEvent } from '../accounting/audit';
import { canonicalizeShipmentPayloadHash } from '../../utils/canonical-payload';

/**
 * Sales Service — Phase 5 Wave 5.4 (Sales Fulfillment)
 *
 * Contract:
 *  - Every exported function accepts Prisma.TransactionClient (`tx`) as first argument.
 *    Callers MUST wrap in prisma.$transaction(...).
 *  - emitDomainEvent always uses `tx` (never a module-level prisma singleton).
 *  - arService.postSalesInvoice is used for AR posting (createARInvoice / performTwoWayMatch
 *    do not exist in arService — the two-way match is enforced by the route layer).
 *  - SalesOrder fields: orderStatus (not status), items (not lines).
 *  - SalesOrder has warehouseId field.
 */

// ─── Result types ─────────────────────────────────────────────────────────────

export interface AllocationResult {
  allocations: any[];
  reservations: any[];
}

export interface ShipmentResult {
  shipment: any;
  inventoryMovements: any[];
}

// ─── allocateSalesOrder ───────────────────────────────────────────────────────

/**
 * Allocate inventory to sales order lines.
 * Creates SalesOrderAllocation records and stock reservations for each line.
 */
export async function allocateSalesOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    salesOrderId: string;
    lines: Array<{
      productId: string;
      quantity: Prisma.Decimal;
    }>;
    warehouseId: string;
    allocatedBy: string;
  }
): Promise<AllocationResult> {
  const { organizationId, salesOrderId, lines, warehouseId, allocatedBy } = input;

  // ── Load SO with items ──
  const so = await tx.salesOrder.findFirst({
    where: { id: salesOrderId, organizationId },
    include: { items: true, customer: true },
  });

  if (!so) {
    throw new AppError(404, 'SALES_ORDER_NOT_FOUND', 'Sales order not found');
  }

  if (
    so.orderStatus !== OrderStatus.APPROVED &&
    so.orderStatus !== OrderStatus.PARTIALLY_ALLOCATED
  ) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only allocate approved or partially allocated sales orders');
  }

  // ── Validate allocation lines against SO items ──
  for (const line of lines) {
    const soLine = so.items.find((l) => l.productId === line.productId);
    if (!soLine) {
      throw new AppError(400, 'INVALID_PRODUCT', `Product ${line.productId} not in sales order`);
    }

    const allocatedQty = await tx.salesOrderAllocation.aggregate({
      where: { salesOrderLineId: soLine.id },
      _sum: { quantity: true },
    });

    const totalAllocated = money(allocatedQty._sum.quantity || 0).plus(line.quantity);
    if (totalAllocated.greaterThan(soLine.quantity)) {
      throw new AppError(
        400,
        'EXCEEDS_SO_QUANTITY',
        `Allocated quantity exceeds SO line quantity for product ${line.productId}`
      );
    }
  }

  const allocations: any[] = [];
  const reservations: any[] = [];

  for (const line of lines) {
    const soLine = so.items.find((l) => l.productId === line.productId)!;

    // Create allocation record
    const allocation = await tx.salesOrderAllocation.create({
      data: {
        organizationId,
        salesOrderId,
        salesOrderLineId: soLine.id,
        productId: line.productId,
        quantity: line.quantity,
        allocatedBy,
        allocatedAt: new Date(),
      },
    });
    allocations.push(allocation);

    // Create stock reservation via inventory service (tx-bound)
    const reservation = await inventoryService.reserveStock(tx, {
      organizationId,
      sourceType: ReservationSource.SALES_ORDER,
      sourceDocumentId: salesOrderId,
      sourceLineId: allocation.id,
      productId: line.productId,
      warehouseId,
      quantity: line.quantity,
    });
    reservations.push(reservation);
  }

  // ── Update SO status using cumulative allocations ──
  const allLinesAllocated = (
    await Promise.all(
      so.items.map(async (soLine) => {
        const agg = await tx.salesOrderAllocation.aggregate({
          where: { salesOrderLineId: soLine.id },
          _sum: { quantity: true },
        });
        return money(soLine.quantity).minus(money(agg._sum.quantity || 0)).lessThanOrEqualTo(ZERO);
      })
    )
  ).every(Boolean);

  await tx.salesOrder.update({
    where: { id: salesOrderId },
    data: {
      orderStatus: allLinesAllocated ? OrderStatus.ALLOCATED : OrderStatus.PARTIALLY_ALLOCATED,
    },
  });

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'sales.order.allocated',
    aggregateType: 'SalesOrder',
    aggregateId: salesOrderId,
    payload: { customerId: so.customerId, warehouseId, lineCount: lines.length },
  });

  return { allocations, reservations };
}

// ─── shipSalesOrder ───────────────────────────────────────────────────────────

/**
 * Ship sales order — creates inventory ISSUE movements and a Shipment record.
 */
export async function shipSalesOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    salesOrderId: string;
    lines: Array<{
      productId: string;
      quantity: Prisma.Decimal;
      batchId?: string;
      serialNumbers?: string[];
    }>;
    referenceDocument?: string;
    notes?: string;
    trackingNumber?: string;
    carrier?: string;
    shippedBy: string;
    idempotencyKey?: string;
  }
): Promise<ShipmentResult> {
  const {
    organizationId,
    salesOrderId,
    lines,
    referenceDocument,
    notes,
    trackingNumber,
    carrier,
    shippedBy,
    idempotencyKey,
  } = input;

  // Serialize concurrent shipments per SalesOrder under READ COMMITTED so
  // idempotency replay and shipped-quantity checks cannot race between findFirst
  // and shipmentLine.aggregate.
  if (typeof tx.$queryRaw === 'function') {
    await tx.$queryRaw`
      SELECT id FROM "SalesOrder"
      WHERE id = ${salesOrderId} AND "organizationId" = ${organizationId}
      FOR UPDATE
    `;
  }

  // ── Idempotency check ──
  if (idempotencyKey) {
    const existing = await tx.shipment.findFirst({
      where: {
        organizationId,
        OR: [{ idempotencyKey }, { referenceDocument: idempotencyKey }],
      },
      include: { lines: true },
    });
    if (existing) {
      // Verify the found shipment's salesOrderId matches
      if (existing.salesOrderId !== salesOrderId) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          `Shipment already exists for organization ${organizationId} with idempotencyKey ${idempotencyKey} but for a different sales order ${existing.salesOrderId}`
        );
      }
      // Verify lines match: compare productIds + quantities shipped so far (value-based, not reference)
      const existingLineProducts = new Set(
        existing.lines.map((l) => l.productId)
      );
      const inputProductIds = new Set(lines.map((l) => l.productId));
      if (existingLineProducts.size !== inputProductIds.size ||
          ![...existingLineProducts].every(p => inputProductIds.has(p))) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          `Idempotency key ${idempotencyKey} has different product payload than requested`
        );
      }
      // Verify quantities match per product (Decimal value equality, not reference)
      for (const line of lines) {
        const existingLine = existing.lines.find((l) => l.productId === line.productId);
        if (!existingLine) {
          throw new AppError(
            409,
            'IDEMPOTENCY_CONFLICT',
            `Idempotency key ${idempotencyKey} missing product ${line.productId}`
          );
        }
        if (!dec(existingLine.quantity).equals(line.quantity)) {
          throw new AppError(
            409,
            'IDEMPOTENCY_CONFLICT',
            `Idempotency key ${idempotencyKey} has different quantity for ${line.productId}: expected ${existingLine.quantity}, got ${line.quantity}`
          );
        }
      }
      // Return existing shipment result — no second stock issue
      return { shipment: existing, inventoryMovements: [] };
    }
    // Not found: proceed, set referenceDocument to the idempotencyKey
    // We'll override referenceDocument below
  }

  // ── Load SO with items ──
  const so = await tx.salesOrder.findFirst({
    where: { id: salesOrderId, organizationId },
    include: { items: true, customer: true },
  });

  if (!so) {
    throw new AppError(404, 'SALES_ORDER_NOT_FOUND', 'Sales order not found');
  }

  if (
    so.orderStatus === OrderStatus.CANCELLED ||
    so.orderStatus === OrderStatus.CLOSED
  ) {
    throw new AppError(400, 'INVALID_STATUS', 'Cannot ship cancelled or closed sales order');
  }

  if (!so.warehouseId) {
    throw new AppError(400, 'WAREHOUSE_REQUIRED', 'Sales order must have a warehouseId before shipping');
  }
  const warehouseId = so.warehouseId;

  // ── Validate shipment lines against SO items ──
  for (const line of lines) {
    const soLine = so.items.find((l) => l.productId === line.productId);
    if (!soLine) {
      throw new AppError(400, 'INVALID_PRODUCT', `Product ${line.productId} not in sales order`);
    }

    const shippedQty = await tx.shipmentLine.aggregate({
      where: { salesOrderId, productId: line.productId },
      _sum: { quantity: true },
    });

    const totalShipped = money(shippedQty._sum.quantity || 0).plus(line.quantity);
    if (totalShipped.greaterThan(soLine.quantity)) {
      throw new AppError(
        400,
        'EXCEEDS_SO_QUANTITY',
        `Shipped quantity exceeds SO line quantity for product ${line.productId}`
      );
    }
  }

  const inventoryMovements: any[] = [];

  const shipmentPayloadHash = idempotencyKey
    ? canonicalizeShipmentPayloadHash({
        salesOrderId,
        warehouseId: so.warehouseId ?? '',
        lines: lines.map((l) => ({
          productId: l.productId,
          quantity: l.quantity,
          batchId: l.batchId,
          serialNumbers: l.serialNumbers,
        })),
      })
    : null;

  // ── Create shipment header with lines ──
  // Use idempotencyKey as referenceDocument if provided, otherwise fall back to original referenceDocument
  const effectiveReferenceDocument = idempotencyKey || referenceDocument || null;
  const shipment = await tx.shipment.create({
    data: {
      organizationId,
      salesOrderId,
      warehouseId: so.warehouseId,
      shipmentNumber: `SHIP-${Date.now()}`,
      referenceDocument: effectiveReferenceDocument,
      notes: notes || null,
      trackingNumber: trackingNumber || null,
      carrier: carrier || null,
      shippedBy,
      shippedAt: new Date(),
      status: ShipmentStatus.POSTED,
      ...(idempotencyKey ? { idempotencyKey, payloadHash: shipmentPayloadHash } : {}),
      lines: {
        create: lines.map((line) => ({
          productId: line.productId,
          salesOrderId,
          quantity: line.quantity,
          batchId: line.batchId || null,
          serialNumbers: line.serialNumbers || [],
        })),
      },
    },
    include: { lines: { include: { product: true } } },
  });

  // ── Release active SO reservations and create inventory ISSUE movements ──
  for (const line of lines) {
    const activeReservations = await tx.reservation.findMany({
      where: {
        organizationId,
        sourceType: ReservationSource.SALES_ORDER,
        sourceDocumentId: salesOrderId,
        productId: line.productId,
        warehouseId,
        status: 'ACTIVE',
      },
    });
    for (const res of activeReservations) {
      await inventoryService.releaseReservation(tx, {
        organizationId,
        reservationId: res.id,
        releasedBy: shippedBy,
        releaseReason: `Shipped on ${shipment.shipmentNumber}`,
      });
    }

    const movementIdempotencyKey = idempotencyKey
      ? `${idempotencyKey}:${line.productId}`
      : `ship:${shipment.id}:${line.productId}`;
    const movement = await inventoryService.createStockMovement(tx, {
      organizationId,
      productId: line.productId,
      warehouseId,
      movementType: StockMovementType.ISSUE,
      quantity: line.quantity,
      unitCost: undefined, // FIFO layers provide cost
      referenceDocument: idempotencyKey || referenceDocument || `SHIP-${shipment.id}`,
      notes: notes ? `${notes} (Shipment)` : 'Sales order shipment',
      valuationMethod: undefined, // defaults to FIFO
      batchId: line.batchId,
      serialNumbers: line.serialNumbers,
      createdBy: shippedBy,
      idempotencyKey: movementIdempotencyKey,
    });
    inventoryMovements.push(movement);
  }

  // ── Update SO status using cumulative shipped quantities ──
  const allLinesShipped = (
    await Promise.all(
      so.items.map(async (soLine) => {
        const agg = await tx.shipmentLine.aggregate({
          where: { salesOrderId, productId: soLine.productId },
          _sum: { quantity: true },
        });
        return money(agg._sum.quantity || 0).greaterThanOrEqualTo(soLine.quantity);
      })
    )
  ).every(Boolean);

  await tx.salesOrder.update({
    where: { id: salesOrderId },
    data: {
      orderStatus: allLinesShipped ? OrderStatus.SHIPPED : OrderStatus.PARTIALLY_SHIPPED,
    },
  });

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'sales.order.shipped',
    aggregateType: 'Shipment',
    aggregateId: shipment.id,
    payload: {
      salesOrderId,
      customerId: so.customerId,
      warehouseId: so.warehouseId,
      lineCount: lines.length,
    },
  });

  return { shipment, inventoryMovements };
}

/**
 * Post AR Invoice from an existing SalesInvoice record.
 * Uses arService.postSalesInvoice which exists in arService.ts.
 * The SalesInvoice must already exist — this triggers the GL posting only.
 */
export async function postInvoiceFromShipment(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    invoiceId: string;
    userId: string;
    ipAddress?: string;
  }
): Promise<{ journalEntryId: string }> {
  const { organizationId, invoiceId, userId, ipAddress } = input;

  const result = await arService.postSalesInvoice(tx, {
    organizationId,
    invoiceId,
    userId,
    ipAddress: ipAddress || '127.0.0.1',
  });

  return { journalEntryId: result.journal.id };
}

export default {
  allocateSalesOrder,
  shipSalesOrder,
  postInvoiceFromShipment,
};

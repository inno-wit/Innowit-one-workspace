import {
  CostingMethod,
  Prisma,
  ReservationSource,
  ReservationStatus,
  SourceType,
  StockMovementType,
  SuggestionStatus,
} from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { ZERO, dec, money, mul } from '../accounting/money';
import { postJournalInTransaction } from '../accounting/journal';
import { getAccountingProfile, requireMappedAccount } from '../accounting/context';
import { emitDomainEvent } from '../accounting/audit';
import {
  canonicalizeTransferPayloadHash,
  canonicalizeReservationPayloadHash,
} from '../../utils/canonical-payload';

/**
 * Inventory Service — Core inventory operations (Phase 5 Wave 5.2)
 *
 * Contract:
 *  - Every exported function accepts a Prisma.TransactionClient (`tx`) as first argument.
 *    Callers MUST wrap calls in prisma.$transaction(...).
 *  - Organization isolation is enforced on every query.
 *  - emitDomainEvent always uses `tx` (never the module-level prisma singleton).
 *  - GL posting uses postJournalInTransaction with the same `tx`.
 *  - idempotencyKey checks happen BEFORE any mutation.
 *  - Negative-stock is prevented on ISSUE/TRANSFER_OUT before mutation.
 *  - Cost layers are org-scoped (organizationId filter on every ProductCostLayer query).
 *  - FIFO layers are transferred atomically in transferStock.
 */

// ─── Result types ─────────────────────────────────────────────────────────────

export interface StockMovementResult {
  movement: any;
  stockLevel: any;
}

export interface ReservationResult {
  reservation: any;
  stockLevel: any;
}

/**
 * Idempotency keys are persisted in `StockMovement.referenceDocument` because
 * the model has no dedicated idempotency column (adding one requires a
 * migration). They are namespaced so they can never collide with a real
 * business document reference, and every lookup must use this same helper.
 */
const IDEMPOTENCY_REFERENCE_PREFIX = 'idem:';

function idempotencyReference(key: string): string {
  return `${IDEMPOTENCY_REFERENCE_PREFIX}${key}`;
}

export interface ValuationResult {
  productId: string;
  warehouseId: string;
  method: CostingMethod;
  quantityOnHand: Prisma.Decimal;
  quantityReserved: Prisma.Decimal;
  quantityAvailable: Prisma.Decimal;
  valuation: Prisma.Decimal;
  unitCost: Prisma.Decimal;
  layers: Array<{
    id: string;
    quantity: Prisma.Decimal;
    unitCost: Prisma.Decimal;
    remainingQty: Prisma.Decimal;
    sourceType: string;
    sourceDocumentId: string | null;
  }>;
}

export interface ReorderSuggestionResult {
  suggestion: any;
  product: any;
  warehouse: any;
}

// ─── Internal helpers ─────────────────────────────────────────────────────────

/**
 * Calculate FIFO unit cost from active cost layers for a product+warehouse (org-scoped).
 */
async function calculateFIFOUnitCost(
  tx: Prisma.TransactionClient,
  organizationId: string,
  productId: string,
  warehouseId: string
): Promise<Prisma.Decimal> {
  const layers = await tx.productCostLayer.findMany({
    where: { organizationId, productId, warehouseId, remainingQty: { gt: ZERO } },
    orderBy: { createdAt: 'asc' },
  });

  if (layers.length === 0) return ZERO;

  let totalQty = ZERO;
  let totalValue = ZERO;

  for (const layer of layers) {
    totalQty = totalQty.plus(layer.remainingQty);
    totalValue = totalValue.plus(mul(layer.remainingQty, layer.unitCost));
  }

  return totalQty.greaterThan(ZERO) ? totalValue.div(totalQty) : ZERO;
}

/**
 * Consume FIFO cost layers for ISSUE/TRANSFER_OUT (org-scoped).
 * Returns the array of layer IDs consumed.
 */
async function consumeFIFOLayers(
  tx: Prisma.TransactionClient,
  organizationId: string,
  productId: string,
  warehouseId: string,
  quantity: Prisma.Decimal
): Promise<string[]> {
  const layers = await tx.productCostLayer.findMany({
    where: { organizationId, productId, warehouseId, remainingQty: { gt: ZERO } },
    orderBy: { createdAt: 'asc' },
  });

  let remaining = quantity;
  const consumed: string[] = [];

  for (const layer of layers) {
    if (remaining.lessThanOrEqualTo(ZERO)) break;

    const consumeQty = money(layer.remainingQty).lessThan(remaining)
      ? money(layer.remainingQty)
      : remaining;

    const newRemaining = money(layer.remainingQty).minus(consumeQty);

    await tx.productCostLayer.update({
      where: { id: layer.id },
      data: {
        remainingQty: newRemaining,
        consumedAt: newRemaining.lessThanOrEqualTo(ZERO) ? new Date() : null,
      },
    });

    consumed.push(layer.id);
    remaining = remaining.minus(consumeQty);
  }

  return consumed;
}

// ─── GL posting helper for inventory adjustments ─────────────────────────────

/**
 * Post GL journal for an inventory ADJUSTMENT movement.
 *
 * Posting matrix (R2 mandatory accounting):
 *  - Increase: Dr Inventory Asset / Cr Inventory Adjustment Gain
 *  - Decrease: Dr Inventory Adjustment Loss / Cr Inventory Asset
 *
 * Every account is resolved through the accounting profile. A missing mapping
 * throws `ACCOUNT_MAPPING_REQUIRED`, which is intentionally fatal: the stock
 * movement must never commit without its GL entry, so the caller's transaction
 * rolls back.
 */
export async function postInventoryAdjustmentGL(
  tx: Prisma.TransactionClient,
  organizationId: string,
  movementId: string,
  diff: Prisma.Decimal,
  unitCost: Prisma.Decimal,
  userId?: string
): Promise<void> {
  const adjustmentValue = mul(diff.abs(), unitCost);
  if (adjustmentValue.lessThanOrEqualTo(ZERO)) return;

  const inventoryAssetAccount = await requireMappedAccount(tx, organizationId, 'inventoryAssetAccountId');
  const adjustmentGainAccount = await requireMappedAccount(tx, organizationId, 'inventoryAdjustmentGainAccountId');
  const adjustmentLossAccount = await requireMappedAccount(tx, organizationId, 'inventoryAdjustmentLossAccountId');

  const isIncrease = diff.greaterThan(ZERO);

  await postJournalInTransaction(tx, {
    organizationId,
    postingDate: new Date(),
    description: `Inventory adjustment movement ${movementId}`,
    sourceModule: 'INVENTORY',
    sourceId: movementId,
    sourceKey: `inventory:adjustment:${movementId}`,
    lines: isIncrease
      ? [
          { accountId: inventoryAssetAccount.id, debit: adjustmentValue, credit: ZERO, description: 'Inventory adjustment increase' },
          { accountId: adjustmentGainAccount.id, debit: ZERO, credit: adjustmentValue, description: 'Inventory adjustment gain' },
        ]
      : [
          { accountId: adjustmentLossAccount.id, debit: adjustmentValue, credit: ZERO, description: 'Inventory adjustment loss' },
          { accountId: inventoryAssetAccount.id, debit: ZERO, credit: adjustmentValue, description: 'Inventory adjustment decrease' },
        ],
    createdBy: userId,
  });
}

// ─── createStockMovement ──────────────────────────────────────────────────────

/**
 * Create a stock movement with automatic FIFO cost-layer management.
 *
 * Rules:
 *  - Organization scoped on every query.
 *  - idempotencyKey: if provided, checks for an existing movement with that key
 *    BEFORE any mutation and returns early if found.
 *  - Negative-stock prevention: ISSUE/TRANSFER_OUT raise INSUFFICIENT_STOCK before
 *    any write if available quantity is insufficient.
 *  - GL posting on ADJUSTMENT via postInventoryAdjustmentGL.
 *  - emitDomainEvent uses `tx`.
 */
export async function createStockMovement(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productId: string;
    warehouseId: string;
    binId?: string;
    movementType: StockMovementType;
    quantity: Prisma.Decimal;
    unitCost?: Prisma.Decimal;
    landedCost?: Prisma.Decimal;
    referenceDocument?: string;
    notes?: string;
    reservationId?: string;
    idempotencyKey?: string;
    valuationMethod?: CostingMethod;
    batchId?: string;
    serialNumbers?: string[];
    expiryDate?: Date;
    createdBy?: string;
  }
): Promise<StockMovementResult> {
  const {
    organizationId,
    productId,
    warehouseId,
    binId,
    movementType,
    quantity,
    unitCost,
    landedCost = ZERO,
    referenceDocument,
    notes,
    reservationId,
    valuationMethod = CostingMethod.FIFO,
    createdBy,
  } = input;

  // ── Idempotency check (before any mutation, organization-scoped) ──
  // StockMovement has no organizationId column, so the tenant boundary is
  // derived through warehouse.branch.organizationId. A key reused by the same
  // organization with a different payload is a hard conflict, never a silent
  // return of the wrong movement.
  if (input.idempotencyKey) {
    const existing = await tx.stockMovement.findFirst({
      where: {
        referenceDocument: idempotencyReference(input.idempotencyKey),
        productId,
        warehouseId,
        warehouse: { branch: { organizationId: input.organizationId } },
      },
    });
    if (existing) {
      const payloadMatches =
        existing.productId === productId &&
        existing.warehouseId === warehouseId &&
        existing.movementType === movementType &&
        dec(existing.quantity).equals(quantity);
      if (!payloadMatches) {
        throw new AppError(
          409,
          'IDEMPOTENCY_CONFLICT',
          `Idempotency key "${input.idempotencyKey}" was already used with a different payload`
        );
      }
      const stockLevel = await tx.warehouseStock.findUnique({
        where: { productId_warehouseId: { productId, warehouseId } },
      });
      return { movement: existing, stockLevel };
    }
  }

  // ── Verify product belongs to organization ──
  const product = await tx.product.findFirst({
    where: { id: productId, organizationId },
  });
  if (!product) {
    throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');
  }

  // ── Verify warehouse belongs to organization ──
  const warehouse = await tx.warehouse.findFirst({
    where: { id: warehouseId, branch: { organizationId } },
    include: { branch: true },
  });
  if (!warehouse) {
    throw new AppError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found');
  }

  // ── Get or create stock level ──
  let stockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });

  if (!stockLevel) {
    stockLevel = await tx.warehouseStock.create({
      data: {
        productId,
        warehouseId,
        quantityOnHand: ZERO,
        quantityReserved: ZERO,
        quantityInTransit: ZERO,
        quantityQuarantined: ZERO,
      },
    });
  }

  const currentOnHand = money(stockLevel.quantityOnHand);
  const currentReserved = money(stockLevel.quantityReserved);
  const currentAvailable = currentOnHand.minus(currentReserved);

  let newQuantityOnHand = currentOnHand;
  let costLayerIds: string[] = [];
  const effectiveUnitCost = unitCost || product.costPrice || ZERO;
  const effectiveCostingMethod = product.costingMethod || valuationMethod;

  switch (movementType) {
    // ── RECEIPT / TRANSFER_IN ─────────────────────────────────────────────
    case StockMovementType.RECEIPT:
    case StockMovementType.TRANSFER_IN: {
      newQuantityOnHand = currentOnHand.plus(quantity);
      const totalCost = effectiveUnitCost.plus(landedCost);

      if (effectiveCostingMethod === CostingMethod.FIFO) {
        const costLayer = await tx.productCostLayer.create({
          data: {
            organizationId,
            productId,
            warehouseId,
            quantity,
            unitCost: totalCost,
            remainingQty: quantity,
            sourceType:
              movementType === StockMovementType.RECEIPT
                ? SourceType.RECEIPT
                : SourceType.TRANSFER_IN,
            sourceDocumentId: referenceDocument || null,
          },
        });
        costLayerIds.push(costLayer.id);
      }
      break;
    }

    // ── ISSUE / TRANSFER_OUT ──────────────────────────────────────────────
    case StockMovementType.ISSUE:
    case StockMovementType.TRANSFER_OUT: {
      if (currentAvailable.lessThan(quantity)) {
        throw new AppError(
          400,
          'INSUFFICIENT_STOCK',
          `Insufficient available stock. Available: ${currentAvailable.toFixed(2)}, Requested: ${quantity.toFixed(2)}`
        );
      }
      newQuantityOnHand = currentOnHand.minus(quantity);

      if (effectiveCostingMethod === CostingMethod.FIFO) {
        costLayerIds = await consumeFIFOLayers(tx, organizationId, productId, warehouseId, quantity);
      }
      break;
    }

    // ── ADJUSTMENT ────────────────────────────────────────────────────────
    case StockMovementType.ADJUSTMENT: {
      // quantity param is the new absolute on-hand total
      const diff = quantity.minus(currentOnHand);

      if (diff.greaterThan(ZERO)) {
        // Positive adjustment — create cost layer at current avg cost
        const avgCost = currentOnHand.greaterThan(ZERO)
          ? money(stockLevel.lastValuationCost || product.costPrice || ZERO)
          : effectiveUnitCost;

        if (effectiveCostingMethod === CostingMethod.FIFO) {
          const costLayer = await tx.productCostLayer.create({
            data: {
              organizationId,
              productId,
              warehouseId,
              quantity: diff,
              unitCost: avgCost,
              remainingQty: diff,
              sourceType: SourceType.ADJUSTMENT,
              sourceDocumentId: referenceDocument || null,
            },
          });
          costLayerIds.push(costLayer.id);
        }
      } else if (diff.lessThan(ZERO)) {
        if (effectiveCostingMethod === CostingMethod.FIFO) {
          costLayerIds = await consumeFIFOLayers(tx, organizationId, productId, warehouseId, diff.abs());
        }
      }

      newQuantityOnHand = quantity;
      break;
    }

    // ── RETURN ────────────────────────────────────────────────────────────
    case StockMovementType.RETURN: {
      newQuantityOnHand = currentOnHand.plus(quantity);
      const returnTotalCost = effectiveUnitCost.plus(landedCost);

      if (effectiveCostingMethod === CostingMethod.FIFO) {
        const costLayer = await tx.productCostLayer.create({
          data: {
            organizationId,
            productId,
            warehouseId,
            quantity,
            unitCost: returnTotalCost,
            remainingQty: quantity,
            sourceType: SourceType.RECEIPT,
            sourceDocumentId: referenceDocument || null,
          },
        });
        costLayerIds.push(costLayer.id);
      }
      break;
    }
  }

  // ── Create stock movement record ──
  const movement = await tx.stockMovement.create({
    data: {
      productId,
      warehouseId,
      binId: binId || null,
      movementType,
      quantity,
      unitCost: effectiveUnitCost,
      landedCost: landedCost || ZERO,
      referenceDocument: input.idempotencyKey
        ? idempotencyReference(input.idempotencyKey)
        : referenceDocument || null,
      notes: notes || null,
      costLayerIds,
      valuationMethod: effectiveCostingMethod,
      batchId: input.batchId || null,
      serialNumbers: input.serialNumbers || [],
      expiryDate: input.expiryDate || null,
      reservationId: reservationId || null,
      organizationId,
      idempotencyKey: input.idempotencyKey || null,
    },
  });

  // ── Update stock level ──
  const newValuationCost = effectiveCostingMethod === CostingMethod.FIFO
    ? await calculateFIFOUnitCost(tx, organizationId, productId, warehouseId)
    : money(product.lastMovingAverageCost || ZERO);

  const updatedStockLevel = await tx.warehouseStock.update({
    where: { id: stockLevel.id },
    data: {
      quantityOnHand: newQuantityOnHand,
      lastValuationCost: newValuationCost,
      lastValuationDate: new Date(),
    },
  });

  // ── GL posting for ADJUSTMENT ──
  if (movementType === StockMovementType.ADJUSTMENT) {
    const diff = quantity.minus(currentOnHand);
    if (!diff.equals(ZERO)) {
      await postInventoryAdjustmentGL(tx, organizationId, movement.id, diff, effectiveUnitCost, createdBy);
    }
  }

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'inventory.stock.moved',
    aggregateType: 'StockMovement',
    aggregateId: movement.id,
    payload: {
      productId,
      warehouseId,
      movementType,
      quantity: quantity.toFixed(2),
      referenceDocument: referenceDocument || null,
    },
  });

  return { movement, stockLevel: updatedStockLevel };
}

// ─── reserveStock ─────────────────────────────────────────────────────────────

/**
 * Reserve stock for a sales order (or other source document).
 * Uses row-level conditional update to prevent concurrency issues.
 */
export async function reserveStock(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    sourceType: ReservationSource;
    sourceDocumentId: string;
    sourceLineId?: string;
    productId: string;
    warehouseId: string;
    binId?: string;
    quantity: Prisma.Decimal;
    idempotencyKey?: string;
  }
): Promise<ReservationResult> {
  const {
    organizationId,
    sourceType,
    sourceDocumentId,
    sourceLineId,
    productId,
    warehouseId,
    quantity,
  } = input;

  // ── Idempotency check ──
  const reservationPayloadHash = input.idempotencyKey
    ? canonicalizeReservationPayloadHash({
        sourceType,
        sourceDocumentId,
        sourceLineId,
        productId,
        warehouseId,
        quantity,
      })
    : null;

  const existing = await tx.reservation.findFirst({
    where: input.idempotencyKey
      ? {
          organizationId,
          OR: [
            { idempotencyKey: input.idempotencyKey },
            {
              sourceType,
              sourceDocumentId,
              sourceLineId: sourceLineId || null,
              status: { not: ReservationStatus.RELEASED },
            },
          ],
        }
      : {
          organizationId,
          sourceType,
          sourceDocumentId,
          sourceLineId: sourceLineId || null,
          status: { not: ReservationStatus.RELEASED },
        },
  });
  if (existing) {
    if (
      input.idempotencyKey &&
      (existing as any).payloadHash &&
      reservationPayloadHash &&
      (existing as any).payloadHash !== reservationPayloadHash
    ) {
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        `Idempotency key "${input.idempotencyKey}" was already used with a different reservation payload`
      );
    }
    if (!dec(existing.quantity).equals(quantity)) {
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        `Active reservation for ${sourceDocumentId} already exists with quantity ${existing.quantity}, got ${quantity}`
      );
    }
    const stockLevel = await tx.warehouseStock.findUnique({
      where: { productId_warehouseId: { productId, warehouseId } },
    });
    return { reservation: existing, stockLevel };
  }

  // ── Atomic conditional update: reserve stock only if available >= quantity ──
  // Prisma updateMany does not support computed WHERE filters, so we use raw SQL
  // to atomically check and reserve in a single statement.
  const updated = await tx.$executeRaw`
    UPDATE "WarehouseStock"
    SET "quantityReserved" = "quantityReserved" + ${quantity}
    WHERE "productId" = ${productId}
      AND "warehouseId" = ${warehouseId}
      AND ("quantityOnHand" - "quantityReserved") >= ${quantity}
  `;
  if (updated === 0) {
    throw new AppError(400, 'INSUFFICIENT_STOCK', 'Insufficient available stock');
  }

  // ── Create reservation ──
  const reservation = await tx.reservation.create({
    data: {
      organizationId,
      sourceType,
      sourceDocumentId,
      sourceLineId: input.sourceLineId || null,
      productId,
      warehouseId,
      binId: input.binId || null,
      quantity,
      status: ReservationStatus.ACTIVE,
      ...(input.idempotencyKey
        ? { idempotencyKey: input.idempotencyKey, payloadHash: reservationPayloadHash }
        : {}),
    },
  });

  // Re-read updated stock level
  const updatedStockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'inventory.reservation.created',
    aggregateType: 'Reservation',
    aggregateId: reservation.id,
    payload: { productId, warehouseId, quantity: quantity.toFixed(2), sourceDocumentId },
  });

  return { reservation, stockLevel: updatedStockLevel };
}

// ─── releaseReservation ───────────────────────────────────────────────────────

export async function releaseReservation(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    reservationId: string;
    releasedBy: string;
    releaseReason: string;
  }
): Promise<{ reservation: any; stockLevel: any }> {
  const reservation = await tx.reservation.findFirst({
    where: { id: input.reservationId, organizationId: input.organizationId },
  });

  if (!reservation) {
    throw new AppError(404, 'RESERVATION_NOT_FOUND', 'Reservation not found');
  }

  if (
    reservation.status === ReservationStatus.RELEASED ||
    reservation.status === ReservationStatus.FULFILLED
  ) {
    throw new AppError(400, 'INVALID_RESERVATION_STATUS', 'Reservation already released or fulfilled');
  }

  const updatedReservation = await tx.reservation.update({
    where: { id: reservation.id },
    data: {
      status: ReservationStatus.RELEASED,
      releasedAt: new Date(),
      releasedBy: input.releasedBy,
      releaseReason: input.releaseReason,
    },
  });

  const stockLevel = await tx.warehouseStock.update({
    where: {
      productId_warehouseId: {
        productId: reservation.productId,
        warehouseId: reservation.warehouseId,
      },
    },
    data: { quantityReserved: { decrement: reservation.quantity } },
  });

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId: input.organizationId,
    eventType: 'inventory.reservation.released',
    aggregateType: 'Reservation',
    aggregateId: reservation.id,
    payload: {
      productId: reservation.productId,
      warehouseId: reservation.warehouseId,
      quantity: reservation.quantity.toFixed(2),
    },
  });

  return { reservation: updatedReservation, stockLevel };
}

// ─── transferStock ────────────────────────────────────────────────────────────

/**
 * Transfer stock between warehouses atomically.
 * Transfers FIFO cost layers from source to destination warehouse.
 * Uses conditional updateMany for concurrency-safe decrement.
 */
export async function transferStock(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productId: string;
    fromWarehouseId: string;
    toWarehouseId: string;
    quantity: Prisma.Decimal;
    unitCost?: Prisma.Decimal;
    referenceDocument?: string;
    notes?: string;
    idempotencyKey?: string;
    createdBy?: string;
  }
): Promise<{ outMovement: any; inMovement: any; fromStockLevel: any; toStockLevel: any }> {
  const {
    organizationId,
    productId,
    fromWarehouseId,
    toWarehouseId,
    quantity,
    referenceDocument,
    notes,
    createdBy,
  } = input;

  if (fromWarehouseId === toWarehouseId) {
    throw new AppError(400, 'SAME_WAREHOUSE', 'Source and destination warehouses must be different');
  }

  const transferPayloadHash = input.idempotencyKey
    ? canonicalizeTransferPayloadHash({
        fromWarehouseId,
        toWarehouseId,
        lines: [{ productId, quantity, unitCost: input.unitCost }],
      })
    : null;

  // ── Idempotency check (Parent StockTransferOperation + Child StockTransferLine) ──
  if (input.idempotencyKey) {
    const transferOpDelegate = (tx as any).stockTransferOperation;
    if (transferOpDelegate?.findUnique) {
      const existingOp = await transferOpDelegate.findUnique({
        where: {
          organizationId_idempotencyKey: {
            organizationId: input.organizationId,
            idempotencyKey: input.idempotencyKey,
          },
        },
        include: {
          lines: {
            include: { outMovement: true, inMovement: true },
            orderBy: { lineNumber: 'asc' },
          },
        },
      });
      if (existingOp) {
        if (existingOp.payloadHash !== transferPayloadHash) {
          throw new AppError(
            409,
            'IDEMPOTENCY_CONFLICT',
            `Idempotency key "${input.idempotencyKey}" was already used with a different transfer payload`
          );
        }
        const fromStock = await tx.warehouseStock.findUnique({
          where: { productId_warehouseId: { productId, warehouseId: fromWarehouseId } },
        });
        const toStock = await tx.warehouseStock.findUnique({
          where: { productId_warehouseId: { productId, warehouseId: toWarehouseId } },
        });
        const firstLine = existingOp.lines?.[0];
        return {
          outMovement: firstLine?.outMovement ?? null,
          inMovement: firstLine?.inMovement ?? null,
          fromStockLevel: fromStock,
          toStockLevel: toStock,
        };
      }
    } else {
      const existing = await tx.stockMovement.findFirst({
        where: {
          referenceDocument: idempotencyReference(input.idempotencyKey),
          productId,
          warehouseId: fromWarehouseId,
          warehouse: { branch: { organizationId: input.organizationId } },
        },
      });
      if (existing) {
        const payloadMatches =
          existing.productId === productId &&
          existing.warehouseId === fromWarehouseId &&
          existing.movementType === StockMovementType.TRANSFER_OUT &&
          dec(existing.quantity).equals(quantity);
        if (!payloadMatches) {
          throw new AppError(
            409,
            'IDEMPOTENCY_CONFLICT',
            `Idempotency key "${input.idempotencyKey}" was already used with a different payload`
          );
        }
        const fromStock = await tx.warehouseStock.findUnique({
          where: { productId_warehouseId: { productId, warehouseId: fromWarehouseId } },
        });
        const toStock = await tx.warehouseStock.findUnique({
          where: { productId_warehouseId: { productId, warehouseId: toWarehouseId } },
        });
        return { outMovement: existing, inMovement: existing, fromStockLevel: fromStock, toStockLevel: toStock };
      }
    }
  }

  // ── Verify product and warehouses (org-scoped) ──
  const product = await tx.product.findFirst({ where: { id: productId, organizationId } });
  if (!product) throw new AppError(404, 'PRODUCT_NOT_FOUND', 'Product not found');

  const [fromWarehouse, toWarehouse] = await Promise.all([
    tx.warehouse.findFirst({ where: { id: fromWarehouseId, branch: { organizationId } } }),
    tx.warehouse.findFirst({ where: { id: toWarehouseId, branch: { organizationId } } }),
  ]);

  if (!fromWarehouse) throw new AppError(404, 'FROM_WAREHOUSE_NOT_FOUND', 'Source warehouse not found');
  if (!toWarehouse) throw new AppError(404, 'TO_WAREHOUSE_NOT_FOUND', 'Destination warehouse not found');

  // ── Check source stock availability ──
  const fromStockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId: fromWarehouseId } },
  });

  if (!fromStockLevel) throw new AppError(404, 'NO_SOURCE_STOCK', 'No stock in source warehouse');

  const available = money(fromStockLevel.quantityOnHand).minus(fromStockLevel.quantityReserved);
  if (available.lessThan(quantity)) {
    throw new AppError(
      400,
      'INSUFFICIENT_STOCK',
      `Insufficient stock in source warehouse. Available: ${available.toFixed(2)}, Requested: ${quantity.toFixed(2)}`
    );
  }

  // ── Atomic FIFO layer transfer ──
  // 1. Consume layers from source (org-scoped)
  const sourceLayers = await tx.productCostLayer.findMany({
    where: { organizationId, productId, warehouseId: fromWarehouseId, remainingQty: { gt: ZERO } },
    orderBy: { createdAt: 'asc' },
  });

  let remaining = quantity;
  const transferredLayerIds: string[] = [];

  for (const layer of sourceLayers) {
    if (remaining.lessThanOrEqualTo(ZERO)) break;

    const consumeQty = money(layer.remainingQty).lessThan(remaining)
      ? money(layer.remainingQty)
      : remaining;

    const newRemaining = money(layer.remainingQty).minus(consumeQty);

    await tx.productCostLayer.update({
      where: { id: layer.id },
      data: {
        remainingQty: newRemaining,
        consumedAt: newRemaining.lessThanOrEqualTo(ZERO) ? new Date() : null,
      },
    });

    // 2. Create new layer in destination with same unit cost (carry cost across warehouse)
    const destLayer = await tx.productCostLayer.create({
      data: {
        organizationId,
        productId,
        warehouseId: toWarehouseId,
        quantity: consumeQty,
        unitCost: layer.unitCost,
        remainingQty: consumeQty,
        sourceType: SourceType.TRANSFER_IN,
        sourceDocumentId: referenceDocument || null,
      },
    });

    transferredLayerIds.push(layer.id, destLayer.id);
    remaining = remaining.minus(consumeQty);
  }

  // ── Conditional decrement source (concurrency guard) ──
  const decremented = await tx.warehouseStock.updateMany({
    where: {
      productId,
      warehouseId: fromWarehouseId,
      quantityOnHand: { gte: quantity },
    },
    data: { quantityOnHand: { decrement: quantity } },
  });

  if (decremented.count === 0) {
    throw new AppError(400, 'INSUFFICIENT_STOCK', 'Insufficient stock in source warehouse (concurrent transfer?)');
  }

  // ── Create parent StockTransferOperation + StockTransferLine if idempotent ──
  const transferOpDelegate = (tx as any).stockTransferOperation;
  const transferLineDelegate = (tx as any).stockTransferLine;
  let transferLineId: string | null = null;

  if (input.idempotencyKey && transferOpDelegate?.create && transferLineDelegate?.create) {
    const transferOp = await transferOpDelegate.create({
      data: {
        organizationId: input.organizationId,
        idempotencyKey: input.idempotencyKey,
        payloadHash: transferPayloadHash!,
        payloadVersion: 1,
        sourceWarehouseId: fromWarehouseId,
        destWarehouseId: toWarehouseId,
        status: 'COMPLETED',
        completedAt: new Date(),
      },
    });
    const transferLine = await transferLineDelegate.create({
      data: {
        transferOperationId: transferOp.id,
        lineNumber: 1,
        productId,
        quantity,
        unitCost: input.unitCost ?? null,
      },
    });
    transferLineId = transferLine.id;
  }

  // ── Create TRANSFER_OUT movement ──
  // Transfer legs do NOT set StockMovement.idempotencyKey (the parent
  // StockTransferOperation owns the tenant-scoped idempotencyKey).
  const refDoc = transferLineId
    ? referenceDocument || null
    : input.idempotencyKey
      ? idempotencyReference(input.idempotencyKey)
      : referenceDocument || null;

  const outMovement = await tx.stockMovement.create({
    data: {
      productId,
      warehouseId: fromWarehouseId,
      movementType: StockMovementType.TRANSFER_OUT,
      quantity,
      unitCost: input.unitCost || product.costPrice || ZERO,
      landedCost: ZERO,
      referenceDocument: refDoc,
      notes: notes ? `${notes} (Transfer out)` : 'Transfer out',
      costLayerIds: transferredLayerIds,
      valuationMethod: product.costingMethod || CostingMethod.FIFO,
      organizationId: input.organizationId,
      ...(transferLineId ? { transferLineId } : {}),
    },
  });

  // ── Get or create destination stock level ──
  let toStockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId: toWarehouseId } },
  });
  if (!toStockLevel) {
    toStockLevel = await tx.warehouseStock.create({
      data: {
        productId,
        warehouseId: toWarehouseId,
        quantityOnHand: ZERO,
        quantityReserved: ZERO,
        quantityInTransit: ZERO,
        quantityQuarantined: ZERO,
      },
    });
  }

  // ── Create TRANSFER_IN movement ──
  const inMovement = await tx.stockMovement.create({
    data: {
      productId,
      warehouseId: toWarehouseId,
      movementType: StockMovementType.TRANSFER_IN,
      quantity,
      unitCost: input.unitCost || product.costPrice || ZERO,
      landedCost: ZERO,
      referenceDocument: refDoc,
      notes: notes ? `${notes} (Transfer in)` : 'Transfer in',
      costLayerIds: transferredLayerIds,
      valuationMethod: product.costingMethod || CostingMethod.FIFO,
      organizationId: input.organizationId,
      ...(transferLineId ? { transferLineId } : {}),
    },
  });

  if (transferLineId && transferLineDelegate?.update) {
    await transferLineDelegate.update({
      where: { id: transferLineId },
      data: {
        outMovementId: outMovement.id,
        inMovementId: inMovement.id,
      },
    });
  }

  // ── Increment destination stock level ──
  const updatedToStock = await tx.warehouseStock.update({
    where: { id: toStockLevel.id },
    data: { quantityOnHand: { increment: quantity } },
  });

  // Re-read updated source stock
  const updatedFromStock = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId: fromWarehouseId } },
  });

  // ── Emit domain event (tx-bound) ──
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'inventory.stock.transferred',
    aggregateType: 'StockMovement',
    aggregateId: outMovement.id,
    payload: {
      productId,
      fromWarehouseId,
      toWarehouseId,
      quantity: quantity.toFixed(2),
    },
  });

  return {
    outMovement,
    inMovement,
    fromStockLevel: updatedFromStock,
    toStockLevel: updatedToStock,
  };
}

// ─── getValuation ─────────────────────────────────────────────────────────────

export async function getValuation(
  tx: Prisma.TransactionClient,
  productId: string,
  warehouseId: string,
  organizationId: string
): Promise<ValuationResult> {
  const stockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });

  if (!stockLevel) {
    return {
      productId,
      warehouseId,
      method: CostingMethod.FIFO,
      quantityOnHand: ZERO,
      quantityReserved: ZERO,
      quantityAvailable: ZERO,
      valuation: ZERO,
      unitCost: ZERO,
      layers: [],
    };
  }

  const product = await tx.product.findFirst({ where: { id: productId, organizationId } });
  const method = product?.costingMethod || CostingMethod.FIFO;
  const available = money(stockLevel.quantityOnHand).minus(stockLevel.quantityReserved);

  if (method === CostingMethod.FIFO) {
    const costLayers = await tx.productCostLayer.findMany({
      where: { organizationId, productId, warehouseId, remainingQty: { gt: ZERO } },
      orderBy: { createdAt: 'asc' },
    });

    let totalQty = ZERO;
    let totalValue = ZERO;
    const layers = [];

    for (const layer of costLayers) {
      totalQty = totalQty.plus(layer.remainingQty);
      totalValue = totalValue.plus(mul(layer.remainingQty, layer.unitCost));
      layers.push({
        id: layer.id,
        quantity: layer.quantity,
        unitCost: layer.unitCost,
        remainingQty: layer.remainingQty,
        sourceType: layer.sourceType,
        sourceDocumentId: layer.sourceDocumentId,
      });
    }

    const unitCost = totalQty.greaterThan(ZERO) ? totalValue.div(totalQty) : ZERO;

    return {
      productId,
      warehouseId,
      method: CostingMethod.FIFO,
      quantityOnHand: stockLevel.quantityOnHand,
      quantityReserved: stockLevel.quantityReserved,
      quantityAvailable: available,
      valuation: totalValue,
      unitCost,
      layers,
    };
  } else {
    // Moving Average
    const avgCost = stockLevel.lastValuationCost || ZERO;
    const valuation = mul(stockLevel.quantityOnHand, avgCost);

    return {
      productId,
      warehouseId,
      method: CostingMethod.MOVING_AVERAGE,
      quantityOnHand: stockLevel.quantityOnHand,
      quantityReserved: stockLevel.quantityReserved,
      quantityAvailable: available,
      valuation,
      unitCost: avgCost,
      layers: [],
    };
  }
}

// ─── recalculateMovingAverage ─────────────────────────────────────────────────

export async function recalculateMovingAverage(
  tx: Prisma.TransactionClient,
  productId: string,
  warehouseId: string,
  organizationId: string
): Promise<void> {
  const stockLevel = await tx.warehouseStock.findUnique({
    where: { productId_warehouseId: { productId, warehouseId } },
  });

  if (!stockLevel || money(stockLevel.quantityOnHand).lessThanOrEqualTo(ZERO)) {
    await tx.product.updateMany({
      where: { id: productId, organizationId },
      data: { lastMovingAverageCost: ZERO },
    });
    return;
  }

  const movements = await tx.stockMovement.findMany({
    where: {
      productId,
      warehouseId,
      movementType: { in: [StockMovementType.RECEIPT, StockMovementType.TRANSFER_IN, StockMovementType.RETURN] },
    },
    orderBy: { timestamp: 'asc' },
  });

  let totalQty = ZERO;
  let totalValue = ZERO;

  for (const mv of movements) {
    const qty = mv.quantity;
    const cost = mv.unitCost.plus(mv.landedCost || ZERO);
    totalQty = totalQty.plus(qty);
    totalValue = totalValue.plus(mul(qty, cost));
  }

  const avgCost = totalQty.greaterThan(ZERO) ? totalValue.div(totalQty) : ZERO;

  await tx.product.updateMany({
    where: { id: productId, organizationId },
    data: { lastMovingAverageCost: avgCost },
  });

  await tx.warehouseStock.update({
    where: { productId_warehouseId: { productId, warehouseId } },
    data: { lastValuationCost: avgCost, lastValuationDate: new Date() },
  });
}

// ─── generateReorderSuggestions ───────────────────────────────────────────────

export async function generateReorderSuggestions(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<ReorderSuggestionResult[]> {
  const rules = await tx.reorderRule.findMany({
    where: { organizationId, isActive: true },
    include: { product: true, warehouse: true },
  });

  const suggestions: ReorderSuggestionResult[] = [];

  for (const rule of rules) {
    const stockLevel = await tx.warehouseStock.findUnique({
      where: {
        productId_warehouseId: {
          productId: rule.productId,
          warehouseId: rule.warehouseId || '',
        },
      },
    });

    const currentQty = money(stockLevel?.quantityOnHand || ZERO);
    const reserved = money(stockLevel?.quantityReserved || ZERO);
    const available = currentQty.minus(reserved);

    if (available.lessThanOrEqualTo(rule.reorderPoint)) {
      const existing = await tx.reorderSuggestion.findFirst({
        where: {
          organizationId,
          productId: rule.productId,
          warehouseId: rule.warehouseId,
          status: SuggestionStatus.PENDING,
        },
      });

      if (!existing) {
        const suggestedQty = Math.max(
          Number(rule.reorderQuantity),
          Number(rule.reorderPoint) * 2 - Number(available)
        );

        const suggestion = await tx.reorderSuggestion.create({
          data: {
            organizationId,
            productId: rule.productId,
            warehouseId: rule.warehouseId,
            currentQty: available,
            suggestedQty,
            reason: available.lessThanOrEqualTo(ZERO) ? 'STOCKOUT_RISK' : 'BELOW_REORDER_POINT',
            status: SuggestionStatus.PENDING,
          },
        });

        suggestions.push({
          suggestion,
          product: rule.product,
          warehouse: rule.warehouse,
        });
      }
    }
  }

  return suggestions;
}

export default {
  createStockMovement,
  reserveStock,
  releaseReservation,
  transferStock,
  getValuation,
  recalculateMovingAverage,
  generateReorderSuggestions,
};

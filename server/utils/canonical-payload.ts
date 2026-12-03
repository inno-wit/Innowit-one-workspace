import { createHash } from 'crypto';
import { Decimal } from '@prisma/client/runtime/library';
import { StockMovementType, ReservationSource } from '@prisma/client';

// ============================================================================
// Core Serialization (Immutable, Deterministic)
// ============================================================================

function stableStringify(obj: any): string {
  if (Array.isArray(obj)) {
    return '[' + obj.map(stableStringify).join(',') + ']';
  }
  if (obj !== null && typeof obj === 'object') {
    return '{' + Object.keys(obj)
      .sort()
      .map(k => JSON.stringify(k) + ':' + stableStringify(obj[k]))
      .join(',') + '}';
  }
  return JSON.stringify(obj);
}

function normalizeDecimal(d: Decimal | number | string): string {
  const dec = d instanceof Decimal ? d : new Decimal(d);
  return dec.toFixed(2);
}

function normalizeSerialNumbers(serials: string[] | undefined): string[] {
  if (!serials || serials.length === 0) return [];
  return [...serials].sort();
}

function normalizeArray<T>(arr: T[] | undefined, keyFn: (item: T) => string): T[] {
  if (!arr || arr.length === 0) return [];
  return [...arr].sort((a, b) => keyFn(a).localeCompare(keyFn(b)));
}

function omitNullish(obj: any): any {
  if (Array.isArray(obj)) {
    return obj.map(omitNullish);
  }
  if (obj !== null && typeof obj === 'object') {
    const result: Record<string, any> = {};
    for (const [k, v] of Object.entries(obj)) {
      if (v !== undefined && v !== null) {
        result[k] = omitNullish(v);
      }
    }
    return result;
  }
  return obj;
}

function hashPayload(canonical: string): string {
  return createHash('sha256').update(canonical).digest('hex');
}

const PAYLOAD_VERSION = '1.0';

// ============================================================================
// Shipment (shipSalesOrder)
// ============================================================================

export interface ShipmentCanonicalInput {
  salesOrderId: string;
  warehouseId: string;
  lines: Array<{
    productId: string;
    quantity: Decimal | number | string;
    batchId?: string;
    serialNumbers?: string[];
  }>;
}

export function canonicalizeShipmentPayload(input: ShipmentCanonicalInput): string {
  const normalized = {
    salesOrderId: input.salesOrderId,
    warehouseId: input.warehouseId,
    lines: normalizeArray(
      input.lines,
      l => `${l.productId}|${l.batchId ?? ''}|${normalizeDecimal(l.quantity)}|${normalizeSerialNumbers(l.serialNumbers).join(',')}`
    ).map(l => ({
      productId: l.productId,
      quantity: normalizeDecimal(l.quantity),
      batchId: l.batchId,
      serialNumbers: normalizeSerialNumbers(l.serialNumbers),
    })),
  };
  return stableStringify({ ...omitNullish(normalized), _schemaVersion: PAYLOAD_VERSION });
}

export function canonicalizeShipmentPayloadHash(input: ShipmentCanonicalInput): string {
  return hashPayload(canonicalizeShipmentPayload(input));
}

export function canonicalizeShipmentPayloadMatches(existingHash: string, input: ShipmentCanonicalInput): boolean {
  return existingHash === canonicalizeShipmentPayloadHash(input);
}

// ============================================================================
// StockMovement (createStockMovement)
// ============================================================================

export interface StockMovementCanonicalInput {
  productId: string;
  warehouseId: string;
  movementType: StockMovementType;
  quantity: Decimal | number | string;
  unitCost?: Decimal | number | string;
  landedCost?: Decimal | number | string;
  batchId?: string;
  serialNumbers?: string[];
}

export function canonicalizeStockMovementPayload(input: StockMovementCanonicalInput): string {
  const base = {
    productId: input.productId,
    warehouseId: input.warehouseId,
    movementType: input.movementType,
    quantity: normalizeDecimal(input.quantity),
    batchId: input.batchId,
    serialNumbers: normalizeSerialNumbers(input.serialNumbers),
  };
  
  const isInboundCosted =
    input.movementType === StockMovementType.RECEIPT ||
    input.movementType === StockMovementType.TRANSFER_IN ||
    input.movementType === StockMovementType.RETURN;

  if (isInboundCosted) {
    Object.assign(base, {
      unitCost: normalizeDecimal(input.unitCost ?? 0),
      landedCost: normalizeDecimal(input.landedCost ?? 0),
    });
  }
  
  return stableStringify({ ...omitNullish(base), _schemaVersion: PAYLOAD_VERSION });
}

export function canonicalizeStockMovementPayloadHash(input: StockMovementCanonicalInput): string {
  return hashPayload(canonicalizeStockMovementPayload(input));
}

export function canonicalizeStockMovementPayloadMatches(existingHash: string, input: StockMovementCanonicalInput): boolean {
  return existingHash === canonicalizeStockMovementPayloadHash(input);
}

// ============================================================================
// Transfer Operation (transferStock)
// ============================================================================

export interface TransferCanonicalInput {
  fromWarehouseId: string;
  toWarehouseId: string;
  lines: Array<{
    productId: string;
    quantity: Decimal | number | string;
    batchId?: string;
    serialNumbers?: string[];
    unitCost?: Decimal | number | string;
    landedCost?: Decimal | number | string;
  }>;
}

export function canonicalizeTransferPayload(input: TransferCanonicalInput): string {
  const normalized = {
    fromWarehouseId: input.fromWarehouseId,
    toWarehouseId: input.toWarehouseId,
    lines: normalizeArray(
      input.lines,
      l => `${l.productId}|${l.batchId ?? ''}|${normalizeDecimal(l.quantity)}|${normalizeSerialNumbers(l.serialNumbers).join(',')}`
    ).map(l => ({
      productId: l.productId,
      quantity: normalizeDecimal(l.quantity),
      batchId: l.batchId,
      serialNumbers: normalizeSerialNumbers(l.serialNumbers),
      unitCost: l.unitCost !== undefined ? normalizeDecimal(l.unitCost) : undefined,
      landedCost: l.landedCost !== undefined ? normalizeDecimal(l.landedCost) : undefined,
    })),
  };
  return stableStringify({ ...omitNullish(normalized), _schemaVersion: PAYLOAD_VERSION });
}

export function canonicalizeTransferPayloadHash(input: TransferCanonicalInput): string {
  return hashPayload(canonicalizeTransferPayload(input));
}

export function canonicalizeTransferPayloadMatches(existingHash: string, input: TransferCanonicalInput): boolean {
  return existingHash === canonicalizeTransferPayloadHash(input);
}

// ============================================================================
// Reservation (reserveStock)
// ============================================================================

export interface ReservationCanonicalInput {
  sourceType: ReservationSource;
  sourceDocumentId: string;
  sourceLineId?: string;
  productId: string;
  warehouseId: string;
  quantity: Decimal | number | string;
}

export function canonicalizeReservationPayload(input: ReservationCanonicalInput): string {
  const normalized = {
    sourceType: input.sourceType,
    sourceDocumentId: input.sourceDocumentId,
    sourceLineId: input.sourceLineId,
    productId: input.productId,
    warehouseId: input.warehouseId,
    quantity: normalizeDecimal(input.quantity),
  };
  return stableStringify({ ...omitNullish(normalized), _schemaVersion: PAYLOAD_VERSION });
}

export function canonicalizeReservationPayloadHash(input: ReservationCanonicalInput): string {
  return hashPayload(canonicalizeReservationPayload(input));
}

export function canonicalizeReservationPayloadMatches(existingHash: string, input: ReservationCanonicalInput): boolean {
  return existingHash === canonicalizeReservationPayloadHash(input);
}

// ============================================================================
// ThreeWayMatch (runThreeWayMatch)
// ============================================================================

export interface ThreeWayMatchCanonicalInput {
  supplierBillId: string;
  grnId?: string;
  purchaseOrderId?: string;
}

export function canonicalizeThreeWayMatchKey(input: ThreeWayMatchCanonicalInput): string {
  return `${input.supplierBillId}|${input.grnId ?? ''}|${input.purchaseOrderId ?? ''}`;
}
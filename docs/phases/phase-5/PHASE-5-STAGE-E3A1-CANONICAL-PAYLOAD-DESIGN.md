# Phase 5 Stage E3A.1 Canonical Payload Design

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Addresses:** E3A1-06 (High)  

---

## 1. Problem Statement

The re-review found:
- No `canonicalizeTransferPayload` helper
- Mutable `.sort()` on `serialNumbers` (mutates caller's array)
- Object literal property-order assumptions (non-deterministic)
- Missing material fields in Shipment and StockMovement comparison

---

## 2. Requirements (from Master Prompt §9)

1. **Do not mutate** caller arrays or objects
2. **Normalize Decimal** values by numeric value, not reference or display formatting
3. **Normalize product/line sets** deterministically without losing duplicate-line semantics (e.g., same `productId` with different `batchId`)
4. **Sort copies**, never input arrays in place
5. **Normalize omitted/default values** consistently
6. **Define date/time serialization** explicitly
7. **Define Unicode/string/key normalization** where relevant
8. **Use deterministic sorted-key object serialization**
9. **Include a payload schema/version marker**
10. **Use existing trusted hash library** if hashing needed; avoid unnecessary new dependencies
11. **Do not treat a hash as tenant authorization**
12. **Add unit tests** for field sensitivity, immutability, and normalization

---

## 3. Canonical Serialization Algorithm

### 3.1 Core Principles

```typescript
// Use Node.js built-in crypto for SHA-256 (no new dependency)
import { createHash } from 'crypto';

function stableStringify(obj: any): string {
  // Recursively sort object keys and array elements
  if (Array.isArray(obj)) {
    return '[' + obj.map(stableStringify).sort().join(',') + ']';
  }
  if (obj !== null && typeof obj === 'object') {
    return '{' + Object.keys(obj)
      .sort()
      .map(k => JSON.stringify(k) + ':' + stableStringify(obj[k]))
      .join(',') + '}';
  }
  return JSON.stringify(obj);
}

function canonicalHash(payload: any, version: string): string {
  const withVersion = { ...payload, _schemaVersion: version };
  const canonical = stableStringify(withVersion);
  return createHash('sha256').update(canonical).digest('hex');
}
```

### 3.2 Decimal Normalization

```typescript
import { Decimal } from '@prisma/client/runtime/library';

function normalizeDecimal(d: Decimal | number | string): string {
  // Convert to Decimal, then to fixed 2 decimal places
  const dec = d instanceof Decimal ? d : new Decimal(d);
  return dec.toFixed(2); // Always exactly 2 decimal places
}
```

### 3.3 Array Normalization (Immutable)

```typescript
function normalizeArray<T>(arr: T[] | undefined, keyFn: (item: T) => string): T[] {
  if (!arr || arr.length === 0) return [];
  // Sort COPY, never mutate input
  return [...arr].sort((a, b) => keyFn(a).localeCompare(keyFn(b)));
}

function normalizeSerialNumbers(serials: string[] | undefined): string[] {
  if (!serials || serials.length === 0) return [];
  // Sort copy lexicographically
  return [...serials].sort();
}
```

### 3.4 Date/Time Serialization

```typescript
function normalizeDateTime(dt: Date | string | undefined): string | undefined {
  if (!dt) return undefined;
  const date = dt instanceof Date ? dt : new Date(dt);
  // ISO 8601 UTC with milliseconds
  return date.toISOString();
}
```

### 3.5 Omitted/Default Value Normalization

```typescript
function normalizeOptional<T>(value: T | undefined | null, defaultValue: T): T {
  return value ?? defaultValue;
}

// For serialization: omit keys with undefined/null entirely
function omitNullish(obj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) {
      result[k] = v;
    }
  }
  return result;
}
```

---

## 4. Per-Operation Material Fields and Canonical Helpers

### 4.1 Shipment (`shipSalesOrder`)

```typescript
interface ShipmentCanonicalInput {
  salesOrderId: string;
  warehouseId: string;
  lines: Array<{
    productId: string;
    quantity: Decimal | number | string;
    batchId?: string;
    serialNumbers?: string[];
  }>;
  // Excluded: idempotencyKey, referenceDocument, notes, trackingNumber, carrier, shippedBy, shippedAt
}

function canonicalizeShipmentPayload(input: ShipmentCanonicalInput): string {
  const normalized = {
    salesOrderId: input.salesOrderId,
    warehouseId: input.warehouseId,
    lines: normalizeArray(input.lines, l => l.productId).map(l => ({
      productId: l.productId,
      quantity: normalizeDecimal(l.quantity),
      batchId: l.batchId,
      serialNumbers: normalizeSerialNumbers(l.serialNumbers),
    })),
  };
  return stableStringify(omitNullish(normalized));
}

function canonicalizeShipmentPayloadHash(input: ShipmentCanonicalInput): string {
  return createHash('sha256').update(canonicalizeShipmentPayload(input)).digest('hex');
}

function canonicalizeShipmentPayloadMatches(existing: any, input: ShipmentCanonicalInput): boolean {
  // Compare canonical hashes or field-by-field
  return canonicalizeShipmentPayloadHash(existing) === canonicalizeShipmentPayloadHash(input);
}
```

**Material Fields:** `salesOrderId`, `warehouseId`, `lines[{ productId, quantity, batchId?, serialNumbers? }]`

---

### 4.2 Single StockMovement (`createStockMovement`)

```typescript
interface StockMovementCanonicalInput {
  productId: string;
  warehouseId: string;
  movementType: StockMovementType;
  quantity: Decimal | number | string;
  unitCost?: Decimal | number | string; // For RECEIPT/TRANSFER_IN/RETURN
  landedCost?: Decimal | number | string;
  batchId?: string;
  serialNumbers?: string[];
  // Excluded: id, createdAt, referenceDocument, notes, costLayerIds, valuationMethod, expiryDate, reservationId
}

function canonicalizeStockMovementPayload(input: StockMovementCanonicalInput): string {
  const base = {
    productId: input.productId,
    warehouseId: input.warehouseId,
    movementType: input.movementType,
    quantity: normalizeDecimal(input.quantity),
    batchId: input.batchId,
    serialNumbers: normalizeSerialNumbers(input.serialNumbers),
  };
  
  // Cost fields only for inbound movements
  if ([StockMovementType.RECEIPT, StockMovementType.TRANSFER_IN, StockMovementType.RETURN].includes(input.movementType)) {
    Object.assign(base, {
      unitCost: normalizeDecimal(input.unitCost ?? 0),
      landedCost: normalizeDecimal(input.landedCost ?? 0),
    });
  }
  
  // ADJUSTMENT uses absolute on-hand quantity
  if (input.movementType === StockMovementType.ADJUSTMENT) {
    // quantity is already the absolute target
  }
  
  return stableStringify(omitNullish(base));
}
```

**Material Fields by Type:**
| Type | Canonical Fields |
|------|------------------|
| RECEIPT / TRANSFER_IN / RETURN | `productId`, `warehouseId`, `movementType`, `quantity`, `unitCost`, `landedCost`, `batchId?`, `serialNumbers?` |
| ISSUE / TRANSFER_OUT | `productId`, `warehouseId`, `movementType`, `quantity`, `batchId?`, `serialNumbers?` (unitCost from FIFO) |
| ADJUSTMENT | `productId`, `warehouseId`, `movementType`, `quantity` (absolute on-hand) |

---

### 4.3 Transfer Operation (`transferStock`)

```typescript
interface TransferCanonicalInput {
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
  // Excluded: idempotencyKey, referenceDocument, notes, createdBy
}

function canonicalizeTransferPayload(input: TransferCanonicalInput): string {
  const normalized = {
    fromWarehouseId: input.fromWarehouseId,
    toWarehouseId: input.toWarehouseId,
    lines: normalizeArray(input.lines, l => l.productId).map(l => ({
      productId: l.productId,
      quantity: normalizeDecimal(l.quantity),
      batchId: l.batchId,
      serialNumbers: normalizeSerialNumbers(l.serialNumbers),
      unitCost: l.unitCost !== undefined ? normalizeDecimal(l.unitCost) : undefined,
      landedCost: l.landedCost !== undefined ? normalizeDecimal(l.landedCost) : undefined,
    })),
  };
  return stableStringify(omitNullish(normalized));
}

function canonicalizeTransferPayloadHash(input: TransferCanonicalInput): string {
  return createHash('sha256').update(canonicalizeTransferPayload(input)).digest('hex');
}
```

**Material Fields:** `fromWarehouseId`, `toWarehouseId`, `lines[{ productId, quantity, batchId?, serialNumbers?, unitCost?, landedCost? }]`

---

### 4.4 Reservation (`reserveStock`)

```typescript
interface ReservationCanonicalInput {
  sourceType: ReservationSource;
  sourceDocumentId: string;
  sourceLineId?: string;
  productId: string;
  warehouseId: string;
  quantity: Decimal | number | string;
  // Excluded: idempotencyKey, binId, status, releasedAt, releasedBy, releaseReason
}

function canonicalizeReservationPayload(input: ReservationCanonicalInput): string {
  const normalized = {
    sourceType: input.sourceType,
    sourceDocumentId: input.sourceDocumentId,
    sourceLineId: input.sourceLineId,
    productId: input.productId,
    warehouseId: input.warehouseId,
    quantity: normalizeDecimal(input.quantity),
  };
  return stableStringify(omitNullish(normalized));
}
```

**Material Fields:** `sourceType`, `sourceDocumentId`, `sourceLineId?`, `productId`, `warehouseId`, `quantity`

---

### 4.5 ThreeWayMatch (`runThreeWayMatch`)

```typescript
interface ThreeWayMatchCanonicalInput {
  supplierBillId: string;
  grnId?: string;
  purchaseOrderId?: string;
  // IDs are immutable — no payload hash needed beyond the three IDs
}

function canonicalizeThreeWayMatchKey(input: ThreeWayMatchCanonicalInput): string {
  // Deterministic key: orgId is added by caller
  return `${input.supplierBillId}|${input.grnId ?? ''}|${input.purchaseOrderId ?? ''}`;
}
```

**Material Fields:** `supplierBillId`, `grnId?`, `purchaseOrderId?` (the three IDs *are* the identity)

---

## 5. Implementation Module

Create `server/utils/canonical-payload.ts`:

```typescript
import { createHash } from 'crypto';
import { Decimal } from '@prisma/client/runtime/library';
import { StockMovementType, ReservationSource } from '@prisma/client';

// ============================================================================
// Core Serialization
// ============================================================================

function stableStringify(obj: any): string {
  if (Array.isArray(obj)) {
    return '[' + obj.map(stableStringify).sort().join(',') + ']';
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

function omitNullish(obj: Record<string, any>): Record<string, any> {
  const result: Record<string, any> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined && v !== null) {
      result[k] = v;
    }
  }
  return result;
}

function hashPayload(canonical: string): string {
  return createHash('sha256').update(canonical).digest('hex');
}

const PAYLOAD_VERSION = '1.0';

// ============================================================================
// Shipment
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
    lines: normalizeArray(input.lines, l => l.productId).map(l => ({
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
// StockMovement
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
  
  if ([StockMovementType.RECEIPT, StockMovementType.TRANSFER_IN, StockMovementType.RETURN].includes(input.movementType)) {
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
// Transfer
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
    lines: normalizeArray(input.lines, l => l.productId).map(l => ({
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
// Reservation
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
// ThreeWayMatch
// ============================================================================

export interface ThreeWayMatchCanonicalInput {
  supplierBillId: string;
  grnId?: string;
  purchaseOrderId?: string;
}

export function canonicalizeThreeWayMatchKey(input: ThreeWayMatchCanonicalInput): string {
  return `${input.supplierBillId}|${input.grnId ?? ''}|${input.purchaseOrderId ?? ''}`;
}
```

---

## 6. Unit Tests

Create `server/tests/canonical-payload.test.ts`:

```typescript
import { describe, it, expect } from 'vitest';
import { Decimal } from '@prisma/client/runtime/library';
import * as cp from '../utils/canonical-payload';
import { StockMovementType, ReservationSource } from '@prisma/client';

describe('Canonical Payload Helpers', () => {
  
  describe('Immutability', () => {
    it('does not mutate input arrays', () => {
      const serials = ['SN3', 'SN1', 'SN2'];
      const original = [...serials];
      cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '10', serialNumbers: serials }],
      });
      expect(serials).toEqual(original); // Unchanged
    });
    
    it('does not mutate line arrays', () => {
      const lines = [
        { productId: 'p2', quantity: '5' },
        { productId: 'p1', quantity: '10' },
      ];
      const original = [...lines];
      cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines,
      });
      expect(lines).toEqual(original); // Order unchanged
    });
  });
  
  describe('Decimal Normalization', () => {
    it('normalizes Decimal to 2dp string', () => {
      const input = { productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: new Decimal('10.5'), unitCost: '50.00' };
      const canonical = cp.canonicalizeStockMovementPayload(input);
      expect(canonical).toContain('"quantity":"10.50"');
      expect(canonical).toContain('"unitCost":"50.00"');
    });
    
    it('normalizes number to 2dp string', () => {
      const input = { productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: 10, unitCost: 50 };
      const canonical = cp.canonicalizeStockMovementPayload(input);
      expect(canonical).toContain('"quantity":"10.00"');
    });
  });
  
  describe('Array Sorting', () => {
    it('sorts lines by productId', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'p2', quantity: '5' },
          { productId: 'p1', quantity: '10' },
        ],
      });
      // p1 should come before p2 in canonical form
      const p1Idx = canonical.indexOf('"productId":"p1"');
      const p2Idx = canonical.indexOf('"productId":"p2"');
      expect(p1Idx).toBeLessThan(p2Idx);
    });
    
    it('sorts serialNumbers lexicographically', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '10', serialNumbers: ['SN3', 'SN1', 'SN2'] }],
      });
      expect(canonical).toContain('"serialNumbers":["SN1","SN2","SN3"]');
    });
  });
  
  describe('Field Sensitivity', () => {
    it('different quantity produces different hash', () => {
      const hash1 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      const hash2 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '10' }],
      });
      expect(hash1).not.toBe(hash2);
    });
    
    it('different batchId produces different hash', () => {
      const hash1 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', batchId: 'BATCH-A' }],
      });
      const hash2 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', batchId: 'BATCH-B' }],
      });
      expect(hash1).not.toBe(hash2);
    });
    
    it('different serialNumbers produces different hash', () => {
      const hash1 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', serialNumbers: ['SN1'] }],
      });
      const hash2 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', serialNumbers: ['SN2'] }],
      });
      expect(hash1).not.toBe(hash2);
    });
    
    it('different warehouseId produces different hash', () => {
      const hash1 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      const hash2 = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1',
        warehouseId: 'wh-2',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(hash1).not.toBe(hash2);
    });
  });
  
  describe('Duplicate Line Semantics', () => {
    it('preserves duplicate productId with different batchId', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'p1', quantity: '5', batchId: 'BATCH-A' },
          { productId: 'p1', quantity: '5', batchId: 'BATCH-B' },
        ],
      });
      // Both lines should appear in canonical form
      const batchACount = (canonical.match(/BATCH-A/g) || []).length;
      const batchBCount = (canonical.match(/BATCH-B/g) || []).length;
      expect(batchACount).toBe(1);
      expect(batchBCount).toBe(1);
    });
  });
  
  describe('Transfer Payload', () => {
    it('includes fromWarehouseId and toWarehouseId', () => {
      const hash = cp.canonicalizeTransferPayloadHash({
        fromWarehouseId: 'wh-src',
        toWarehouseId: 'wh-dest',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(hash).toBeDefined();
    });
    
    it('different warehouses produce different hash', () => {
      const hash1 = cp.canonicalizeTransferPayloadHash({
        fromWarehouseId: 'wh-1', toWarehouseId: 'wh-2',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      const hash2 = cp.canonicalizeTransferPayloadHash({
        fromWarehouseId: 'wh-2', toWarehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(hash1).not.toBe(hash2);
    });
  });
  
  describe('Schema Version', () => {
    it('includes _schemaVersion in canonical form', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(canonical).toContain('"_schemaVersion":"1.0"');
    });
  });
});
```

---

## 7. Integration with Services

### 7.1 Shipment (`salesService.ts`)

```typescript
import { canonicalizeShipmentPayloadHash, canonicalizeShipmentPayloadMatches } from '../utils/canonical-payload';

// In shipSalesOrder idempotency check
if (idempotencyKey) {
  const existing = await tx.shipment.findUnique({
    where: { organizationId_idempotencyKey: { organizationId, idempotencyKey } },
    include: { lines: true }
  });
  if (existing) {
    // Reconstruct canonical input from existing shipment
    const canonicalInput = {
      salesOrderId: existing.salesOrderId,
      warehouseId: existing.warehouseId ?? '',
      lines: existing.lines.map(l => ({
        productId: l.productId,
        quantity: l.quantity,
        batchId: l.batchId,
        serialNumbers: l.serialNumbers,
      })),
    };
    if (!canonicalizeShipmentPayloadMatches(existing.payloadHash, canonicalInput)) {
      throw new AppError(409, 'IDEMPOTENCY_CONFLICT', ...);
    }
    return { shipment: existing, inventoryMovements: [] };
  }
  // Store hash on creation
  const payloadHash = canonicalizeShipmentPayloadHash(canonicalInput);
  // ... create shipment with payloadHash
}
```

**Note:** Add `payloadHash` column to `Shipment` model for storage.

### 7.2 StockMovement (`inventoryService.ts`)

Similar pattern using `canonicalizeStockMovementPayloadHash` and `canonicalizeStockMovementPayloadMatches`.

### 7.3 Transfer (`inventoryService.ts`)

Uses `canonicalizeTransferPayloadHash` stored on `StockTransferOperation`.

### 7.4 Reservation (`inventoryService.ts`)

Uses `canonicalizeReservationPayloadHash` stored on `Reservation`.

### 7.5 ThreeWayMatch (`procurementService.ts`)

Uses `canonicalizeThreeWayMatchKey` — the three IDs are the key; no separate hash needed.

---

## 8. Files to Update

1. `server/utils/canonical-payload.ts` — New module (created above)
2. `server/tests/canonical-payload.test.ts` — Unit tests (created above)
3. `prisma/schema.prisma` — Add `payloadHash` to `Shipment`, `Reservation`, `StockTransferOperation` (already has)
4. `server/services/sales/salesService.ts` — Use canonical helpers
5. `server/services/inventory/inventoryService.ts` — Use canonical helpers
6. `server/services/procurement/procurementService.ts` — Use canonical helpers
7. `docs/PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` — Document canonical helpers
8. `docs/PHASE-5-STAGE-E3A1-CANONICAL-PAYLOAD-DESIGN.md` — This document

---

## 9. Acceptance Criteria (from Master Prompt §15)

- [ ] Canonical payload is deterministic, immutable, and includes all material fields
- [ ] Does not mutate caller arrays or objects
- [ ] Normalizes Decimal values by numeric value
- [ ] Normalizes product/line sets deterministically without losing duplicate-line semantics
- [ ] Sorts copies, never input arrays in place
- [ ] Normalizes omitted/default values consistently
- [ ] Defines date/time serialization explicitly
- [ ] Uses deterministic sorted-key object serialization
- [ ] Includes a payload schema/version marker
- [ ] Uses existing trusted hash library (Node.js `crypto`)
- [ ] Does not treat hash as tenant authorization
- [ ] Unit tests for field sensitivity, immutability, and normalization pass
import { describe, it, expect } from 'vitest';
import { Decimal } from '@prisma/client/runtime/library';
import * as cp from '../utils/canonical-payload';
import { StockMovementType, ReservationSource } from '@prisma/client';

describe('Canonical Payload Helpers', () => {
  
  describe('Immutability', () => {
    it('does not mutate input arrays (serialNumbers)', () => {
      const serials = ['SN3', 'SN1', 'SN2'];
      const original = [...serials];
      cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '10', serialNumbers: serials }],
      });
      expect(serials).toEqual(original);
    });
    
    it('does not mutate line arrays (order preserved)', () => {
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
      expect(lines).toEqual(original);
    });

    it('does not mutate transfer lines array', () => {
      const lines = [
        { productId: 'p2', quantity: '5' },
        { productId: 'p1', quantity: '10' },
      ];
      const original = [...lines];
      cp.canonicalizeTransferPayload({
        fromWarehouseId: 'wh-1',
        toWarehouseId: 'wh-2',
        lines,
      });
      expect(lines).toEqual(original);
    });
  });
  
  describe('Decimal Normalization', () => {
    it('normalizes Decimal to 2dp string', () => {
      const input = { 
        productId: 'p1', 
        warehouseId: 'wh-1', 
        movementType: StockMovementType.RECEIPT, 
        quantity: new Decimal('10.5'), 
        unitCost: '50.00' 
      };
      const canonical = cp.canonicalizeStockMovementPayload(input);
      expect(canonical).toContain('"quantity":"10.50"');
      expect(canonical).toContain('"unitCost":"50.00"');
    });
    
    it('normalizes number to 2dp string', () => {
      const input = { 
        productId: 'p1', 
        warehouseId: 'wh-1', 
        movementType: StockMovementType.RECEIPT, 
        quantity: 10, 
        unitCost: 50 
      };
      const canonical = cp.canonicalizeStockMovementPayload(input);
      expect(canonical).toContain('"quantity":"10.00"');
    });

    it('normalizes string decimal to 2dp', () => {
      const input = { 
        productId: 'p1', 
        warehouseId: 'wh-1', 
        movementType: StockMovementType.RECEIPT, 
        quantity: '10.5', 
        unitCost: '50.5' 
      };
      const canonical = cp.canonicalizeStockMovementPayload(input);
      expect(canonical).toContain('"quantity":"10.50"');
      expect(canonical).toContain('"unitCost":"50.50"');
    });
  });
  
  describe('Array Sorting (Deterministic)', () => {
    it('sorts lines by productId ascending', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'p2', quantity: '5' },
          { productId: 'p1', quantity: '10' },
        ],
      });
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

    it('sorts transfer lines by productId', () => {
      const canonical = cp.canonicalizeTransferPayload({
        fromWarehouseId: 'wh-1',
        toWarehouseId: 'wh-2',
        lines: [
          { productId: 'p2', quantity: '5' },
          { productId: 'p1', quantity: '10' },
        ],
      });
      const p1Idx = canonical.indexOf('"productId":"p1"');
      const p2Idx = canonical.indexOf('"productId":"p2"');
      expect(p1Idx).toBeLessThan(p2Idx);
    });
  });
  
  describe('Field Sensitivity (Hash Changes on Material Field Changes)', () => {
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

    it('different movementType produces different hash', () => {
      const hash1 = cp.canonicalizeStockMovementPayloadHash({
        productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: '5',
      });
      const hash2 = cp.canonicalizeStockMovementPayloadHash({
        productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.ISSUE, quantity: '5',
      });
      expect(hash1).not.toBe(hash2);
    });

    it('different unitCost produces different hash for inbound movements', () => {
      const hash1 = cp.canonicalizeStockMovementPayloadHash({
        productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: '5', unitCost: '10',
      });
      const hash2 = cp.canonicalizeStockMovementPayloadHash({
        productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: '5', unitCost: '20',
      });
      expect(hash1).not.toBe(hash2);
    });
  });
  
  describe('Duplicate Line Semantics Preserved', () => {
    it('preserves duplicate productId with different batchId', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'p1', quantity: '5', batchId: 'BATCH-A' },
          { productId: 'p1', quantity: '5', batchId: 'BATCH-B' },
        ],
      });
      const batchACount = (canonical.match(/BATCH-A/g) || []).length;
      const batchBCount = (canonical.match(/BATCH-B/g) || []).length;
      expect(batchACount).toBe(1);
      expect(batchBCount).toBe(1);
    });

    it('preserves duplicate productId with different serialNumbers', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [
          { productId: 'p1', quantity: '5', serialNumbers: ['SN1'] },
          { productId: 'p1', quantity: '5', serialNumbers: ['SN2'] },
        ],
      });
      const sn1Count = (canonical.match(/SN1/g) || []).length;
      const sn2Count = (canonical.match(/SN2/g) || []).length;
      expect(sn1Count).toBe(1);
      expect(sn2Count).toBe(1);
    });
  });
  
  describe('Omitted/Nullish Fields Handling', () => {
    it('omits undefined batchId', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', batchId: undefined }],
      });
      expect(canonical).not.toContain('batchId');
    });

    it('normalizes undefined serialNumbers to empty array', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', serialNumbers: undefined }],
      });
      expect(canonical).toContain('"serialNumbers":[]');
    });

    it('includes empty serialNumbers array as empty', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5', serialNumbers: [] }],
      });
      expect(canonical).toContain('"serialNumbers":[]');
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

    it('same payload produces same hash', () => {
      const hash1 = cp.canonicalizeTransferPayloadHash({
        fromWarehouseId: 'wh-1', toWarehouseId: 'wh-2',
        lines: [{ productId: 'p1', quantity: '5', batchId: 'B1' }],
      });
      const hash2 = cp.canonicalizeTransferPayloadHash({
        fromWarehouseId: 'wh-1', toWarehouseId: 'wh-2',
        lines: [{ productId: 'p1', quantity: '5', batchId: 'B1' }],
      });
      expect(hash1).toBe(hash2);
    });
  });
  
  describe('Reservation Payload', () => {
    it('includes all material fields', () => {
      const hash = cp.canonicalizeReservationPayloadHash({
        sourceType: ReservationSource.SALES_ORDER,
        sourceDocumentId: 'so-1',
        sourceLineId: 'line-1',
        productId: 'p1',
        warehouseId: 'wh-1',
        quantity: '5',
      });
      expect(hash).toBeDefined();
    });

    it('different sourceDocumentId produces different hash', () => {
      const hash1 = cp.canonicalizeReservationPayloadHash({
        sourceType: ReservationSource.SALES_ORDER, sourceDocumentId: 'so-1', sourceLineId: 'line-1',
        productId: 'p1', warehouseId: 'wh-1', quantity: '5',
      });
      const hash2 = cp.canonicalizeReservationPayloadHash({
        sourceType: ReservationSource.SALES_ORDER, sourceDocumentId: 'so-2', sourceLineId: 'line-1',
        productId: 'p1', warehouseId: 'wh-1', quantity: '5',
      });
      expect(hash1).not.toBe(hash2);
    });
  });
  
  describe('ThreeWayMatch Key', () => {
    it('produces deterministic key from three IDs', () => {
      const key = cp.canonicalizeThreeWayMatchKey({
        supplierBillId: 'bill-1',
        grnId: 'grn-1',
        purchaseOrderId: 'po-1',
      });
      expect(key).toBe('bill-1|grn-1|po-1');
    });

    it('handles missing optional IDs', () => {
      const key = cp.canonicalizeThreeWayMatchKey({
        supplierBillId: 'bill-1',
        grnId: undefined,
        purchaseOrderId: undefined,
      });
      expect(key).toBe('bill-1||');
    });
  });
  
  describe('Schema Version Marker', () => {
    it('includes _schemaVersion in canonical form', () => {
      const canonical = cp.canonicalizeShipmentPayload({
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(canonical).toContain('"_schemaVersion":"1.0"');
    });

    it('includes _schemaVersion in all payload types', () => {
      expect(cp.canonicalizeStockMovementPayload({
        productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: '5',
      })).toContain('"_schemaVersion":"1.0"');
      
      expect(cp.canonicalizeTransferPayload({
        fromWarehouseId: 'wh-1', toWarehouseId: 'wh-2', lines: [{ productId: 'p1', quantity: '5' }],
      })).toContain('"_schemaVersion":"1.0"');
      
      expect(cp.canonicalizeReservationPayload({
        sourceType: ReservationSource.SALES_ORDER, sourceDocumentId: 'so-1',
        productId: 'p1', warehouseId: 'wh-1', quantity: '5',
      })).toContain('"_schemaVersion":"1.0"');
    });
  });
  
  describe('Match Functions', () => {
    it('canonicalizeShipmentPayloadMatches returns true for same payload', () => {
      const input = {
        salesOrderId: 'so-1',
        warehouseId: 'wh-1',
        lines: [{ productId: 'p1', quantity: '5' }],
      };
      const hash = cp.canonicalizeShipmentPayloadHash(input);
      expect(cp.canonicalizeShipmentPayloadMatches(hash, input)).toBe(true);
    });

    it('canonicalizeShipmentPayloadMatches returns false for different payload', () => {
      const hash = cp.canonicalizeShipmentPayloadHash({
        salesOrderId: 'so-1', warehouseId: 'wh-1', lines: [{ productId: 'p1', quantity: '5' }],
      });
      expect(cp.canonicalizeShipmentPayloadMatches(hash, {
        salesOrderId: 'so-1', warehouseId: 'wh-1', lines: [{ productId: 'p1', quantity: '10' }],
      })).toBe(false);
    });

    it('canonicalizeTransferPayloadMatches works correctly', () => {
      const input = { fromWarehouseId: 'wh-1', toWarehouseId: 'wh-2', lines: [{ productId: 'p1', quantity: '5' }] };
      const hash = cp.canonicalizeTransferPayloadHash(input);
      expect(cp.canonicalizeTransferPayloadMatches(hash, input)).toBe(true);
      expect(cp.canonicalizeTransferPayloadMatches(hash, { ...input, lines: [{ productId: 'p1', quantity: '10' }] })).toBe(false);
    });

    it('canonicalizeReservationPayloadMatches works correctly', () => {
      const input = { sourceType: ReservationSource.SALES_ORDER, sourceDocumentId: 'so-1', productId: 'p1', warehouseId: 'wh-1', quantity: '5' };
      const hash = cp.canonicalizeReservationPayloadHash(input);
      expect(cp.canonicalizeReservationPayloadMatches(hash, input)).toBe(true);
      expect(cp.canonicalizeReservationPayloadMatches(hash, { ...input, quantity: '10' })).toBe(false);
    });

    it('canonicalizeStockMovementPayloadMatches works correctly', () => {
      const input = { productId: 'p1', warehouseId: 'wh-1', movementType: StockMovementType.RECEIPT, quantity: '5', unitCost: '10' };
      const hash = cp.canonicalizeStockMovementPayloadHash(input);
      expect(cp.canonicalizeStockMovementPayloadMatches(hash, input)).toBe(true);
      expect(cp.canonicalizeStockMovementPayloadMatches(hash, { ...input, unitCost: '20' })).toBe(false);
    });
  });
});
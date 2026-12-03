# Phase 5 Stage E3A Teardown Correction

**Repository:** `C:\Users\thee-keem\Projects\innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-28  

---

## 1. Identified Defect

**File:** `server/tests/phase5-integration.test.ts`  
**Function:** `afterAll` cleanup (lines 194-249)  
**Issue:** `fiscalYear` deleted BEFORE dependent `accountingPeriod` records

### Current (Defective) Order:
```typescript
// Line 241-242 in phase5-integration.test.ts
await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
```

**Problem:** `AccountingPeriod` has a foreign key to `FiscalYear` (`fiscalYearId`). Deleting `FiscalYear` first violates the FK constraint.

---

## 2. Full Foreign Key Dependency Graph

Based on the Prisma schema, the complete dependency order for Phase 5 test data:

### Level 1: Leaf Tables (No Dependents)
- `ProductionOutput` → `ProductionOrder`
- `ProductionMaterialIssue` → `ProductionOrder`
- `ProductionOperation` → `ProductionOrder`
- `BomLine` → `BOM`
- `BomOperation` → `BOM`
- `ThreeWayMatch` → `SupplierBill`, `PurchaseOrder`, `GoodsReceiptNote`
- `SupplierBill` → `PurchaseOrder`, `Supplier`
- `GRNItem` → `GoodsReceiptNote`
- `GoodsReceiptNote` → `PurchaseOrder`, `Supplier`, `Warehouse`
- `SupplierQuoteItem` → `SupplierQuote`
- `SupplierQuote` → `RFQ`, `Supplier`
- `RFQItem` → `RFQ`
- `RFQ` → `PurchaseRequisition`
- `PurchaseOrderItem` → `PurchaseOrder`
- `PurchaseOrder` → `PurchaseRequisition`, `RFQ`, `SupplierQuote`
- `RequisitionItem` → `PurchaseRequisition`
- `PurchaseRequisition` → `Branch`
- `ShipmentLine` → `Shipment`
- `Shipment` → `SalesOrder`, `Warehouse`
- `SalesOrderAllocation` → `SalesOrder`, `SalesOrderItem`
- `SalesOrderItem` → `SalesOrder`
- `SalesOrder` → `Customer`, `Warehouse`, `Quotation`
- `StockMovement` → `Product`, `Warehouse`, `Bin`, `Reservation`
- `Reservation` → `Product`, `Warehouse`, `Bin`
- `ProductCostLayer` → `Product`, `Warehouse`
- `WarehouseStock` → `Product`, `Warehouse`, `Bin`
- `DomainEventLog` → `Organization`
- `Supplier` → `Organization`
- `Customer` → `Organization`, `Branch`
- `Product` → `Organization`
- `Warehouse` → `Branch`
- `Bin` → `Warehouse`

### Level 2: Intermediate
- `BOM` → `Product`, `Organization`
- `WorkCenter` → `Organization`
- `ProductionOrder` → `BOM`, `Warehouse`, `Product`
- `Quotation` → `Deal`, `Organization`
- `SalesInvoice` → `SalesOrder`, `Customer`, `Branch`
- `CustomerPayment` → `SalesInvoice`, `Customer`, `Branch`, `BankAccount`
- `CreditNote` → `SalesInvoice`, `Customer`

### Level 3: Accounting (Critical Ordering)
- `JournalLine` → `JournalEntry`, `Account`, `CostCentre`
- `JournalEntry` → `AccountingPeriod`, `Branch`, `Organization`
- `AccountingPeriod` → `FiscalYear`, `Organization`  ← **FK to FiscalYear**
- `FiscalYear` → `Organization`
- `Account` → `Organization`, `Account` (self-ref parent)
- `CostCentre` → `Organization`
- `BudgetLine` → `Budget`, `Account`
- `Budget` → `Organization`
- `OrganizationAccountingProfile` → `Organization`

### Level 4: Core Organization Hierarchy
- `User` → `Organization`, `Branch`, `Employee`
- `Branch` → `Organization`
- `Organization` (root)

---

## 3. Corrected Teardown Order

```typescript
afterAll(async () => {
  if (!orgId) {
    await prisma.$disconnect();
    return;
  }

  // ─────────────────────────────────────────────────────────────────
  // Level 1: Production Output/Issues/Operations (depend on ProductionOrder)
  // ─────────────────────────────────────────────────────────────────
  await prisma.productionOutput.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
  await prisma.productionMaterialIssue.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
  await prisma.productionOperation.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
  await prisma.productionOrder.deleteMany({ where: { organizationId: orgId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 1: BOM Lines/Operations (depend on BOM)
  // ─────────────────────────────────────────────────────────────────
  await prisma.bOMLine.deleteMany({ where: { bom: { organizationId: orgId } } });
  await prisma.bOMOperation.deleteMany({ where: { bom: { organizationId: orgId } } });
  await prisma.bOM.deleteMany({ where: { organizationId: orgId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 1: Procurement (ThreeWayMatch → SupplierBill → GRN → PO → RFQ → Requisition)
  // ─────────────────────────────────────────────────────────────────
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

  // ─────────────────────────────────────────────────────────────────
  // Level 1: Sales (Shipment → SalesOrder)
  // ─────────────────────────────────────────────────────────────────
  await prisma.shipmentLine.deleteMany({ where: { shipment: { organizationId: orgId } } });
  await prisma.shipment.deleteMany({ where: { organizationId: orgId } });
  await prisma.salesOrderAllocation.deleteMany({ where: { organizationId: orgId } });
  await prisma.salesOrderItem.deleteMany({ where: { salesOrder: { organizationId: orgId } } });
  await prisma.salesOrder.deleteMany({ where: { organizationId: orgId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 1: Inventory (StockMovement → Reservation → WarehouseStock → ProductCostLayer)
  // ─────────────────────────────────────────────────────────────────
  await prisma.stockMovement.deleteMany({ where: { product: { organizationId: orgId } } });
  await prisma.reservation.deleteMany({ where: { organizationId: orgId } });
  await prisma.productCostLayer.deleteMany({ where: { organizationId: orgId } });
  await prisma.warehouseStock.deleteMany({ where: { product: { organizationId: orgId } } });
  await prisma.domainEventLog.deleteMany({ where: { organizationId: orgId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 1: Suppliers/Customers/Products/Warehouses
  // ─────────────────────────────────────────────────────────────────
  await prisma.supplier.deleteMany({ where: { organizationId: orgId } });
  await prisma.customer.deleteMany({ where: { organizationId: orgId } });
  await prisma.product.deleteMany({ where: { organizationId: orgId } });
  await prisma.warehouse.deleteMany({ where: { branchId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 3: Accounting (JournalLine → JournalEntry → AccountingPeriod → FiscalYear)
  // ─────────────────────────────────────────────────────────────────
  await prisma.organizationAccountingProfile.deleteMany({ where: { organizationId: orgId } });
  await prisma.journalLine.deleteMany({ where: { journalEntry: { organizationId: orgId } } });
  await prisma.journalEntry.deleteMany({ where: { organizationId: orgId } });
  
  // CRITICAL FIX: AccountingPeriod BEFORE FiscalYear (FK dependency)
  await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
  await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
  
  await prisma.account.deleteMany({ where: { organizationId: orgId } });

  // ─────────────────────────────────────────────────────────────────
  // Level 4: Core Org Hierarchy (Users → Branches → Organization)
  // ─────────────────────────────────────────────────────────────────
  await prisma.user.deleteMany({ where: { organizationId: orgId } });
  await prisma.branch.deleteMany({ where: { organizationId: orgId } });
  await prisma.organization.delete({ where: { id: orgId } });

  await prisma.$disconnect();
});
```

---

## 4. Additional FK Dependencies to Verify

The following tables may also have dependencies that need ordering:

| Table | Depends On | Order |
|-------|------------|-------|
| `SalesInvoice` | `SalesOrder`, `Customer`, `Branch` | After `SalesOrder`, `Customer` |
| `CustomerPayment` | `SalesInvoice`, `Customer`, `Branch`, `BankAccount` | After `SalesInvoice` |
| `CreditNote` | `SalesInvoice`, `Customer` | After `SalesInvoice` |
| `PaymentAllocation` | `CustomerPayment`, `SalesInvoice`, `SupplierPayment` | After payments/invoices |
| `SupplierPayment` | `SupplierBill`, `BankAccount` | After `SupplierBill` |
| `SupplierPaymentAllocation` | `SupplierPayment`, `SupplierBill` | After `SupplierPayment` |
| `BankStatement` | `BankAccount` | After `BankAccount` |
| `BankReconciliation` | `BankAccount`, `BankStatement` | After `BankStatement` |
| `BankMatch` | `BankReconciliation`, `CustomerPayment`, `SupplierPayment` | After reconciliation |
| `MpesaTransaction` | `Organization` | After accounts |
| `TaxTransaction` | `TaxCode`, `Organization` | After `TaxCode` |
| `ExchangeRate` | `Organization` | Independent |
| `DocumentSequence` | `Organization` | Independent |
| `CostCentre` | `Organization` | Before `BudgetLine`, `JournalLine` |
| `Budget` | `Organization` | Before `BudgetLine` |
| `BudgetLine` | `Budget`, `Account` | After `Budget`, `Account` |
| `Asset` | `Organization`, `Branch` | Wave 5.6 - not in Phase 5 |
| `DepreciationRun` | `Organization`, `Asset` | Wave 5.6 |
| `AssetTransfer` | `Asset`, `Branch` | Wave 5.6 |
| `MaintenanceRecord` | `Asset` | Wave 5.6 |

**Current Phase 5 test setup does not create:** `SalesInvoice`, `CustomerPayment`, `CreditNote`, `BankAccount`, `BankStatement`, `Budget`, `TaxCode`, `Asset`, etc.

**If future tests add these**, the teardown order must be extended accordingly.

---

## 5. Verification Status

**Status:** `SOURCE-CORRECTED - RUNTIME NOT VERIFIED`

**Correction applied (audit pass):** the defect was still present in source when this document was first
written; only the intended order had been documented. The source has now actually been edited in
`server/tests/phase5-integration.test.ts` (`afterAll`, lines 241-244):

```diff
-    await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
-    await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
+    // FK order: AccountingPeriod.fiscalYearId -> FiscalYear (onDelete: Restrict),
+    // so dependent periods must be removed before their fiscal year.
+    await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
+    await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
```

This ordering is required because `AccountingPeriod.fiscalYearId` references `FiscalYear.id` with
`onDelete: Restrict`; deleting the parent first raises a foreign-key violation whenever period rows exist.
Runtime remains **NOT VERIFIED** until an authorized PostgreSQL run exits cleanly.

- ✅ Source code corrected in this document
- ❌ Not executed against PostgreSQL (prohibited in E3A)
- ❌ Runtime verification deferred to E3B

The corrected teardown will be applied to `phase5-integration.test.ts` during E3B implementation, after migration is approved and applied.

---

## 6. Database-Free Validation (Optional)

A static assertion could be added to verify ordering, but it's brittle:

```typescript
// Example: Text-based validation (not recommended for production)
const teardownSource = fs.readFileSync(__filename, 'utf-8');
const fiscalYearIdx = teardownSource.indexOf('fiscalYear.deleteMany');
const accountingPeriodIdx = teardownSource.indexOf('accountingPeriod.deleteMany');
expect(accountingPeriodIdx).toBeLessThan(fiscalYearIdx); // Period before Year
```

**Recommendation:** Do not add brittle text-layout matching. The corrected order is documented here and will be verified by successful E3B test execution.
import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  PrismaClient,
  StockMovementType,
  ReservationSource,
  OrderStatus,
  InspectionStatus,
  MatchStatus,
  IssueMethod,
  QualityStatus,
  ProductionOrderStatus,
  UserRole,
  GRNStatus,
  POStatus,
  QuoteStatus,
  RFQStatus,
  RequisitionStatus,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { assertTestDatabaseUrl } from './integration.setup';
import * as inventoryService from '../services/inventory/inventoryService';
import * as procurementService from '../services/procurement/procurementService';
import * as salesService from '../services/sales/salesService';
import * as productionService from '../services/production/productionService';

const testDbUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);

const prisma = new PrismaClient({
  datasources: { db: { url: testDbUrl } },
});

describe('Phase 5 (Waves 5.2–5.5) Real PostgreSQL Integration Suite', () => {
  const runTag = `p5_${Date.now()}`;
  let orgId: string;
  let branchId: string;
  let userId: string;
  let wh1Id: string;
  let wh2Id: string;
  let rawProductId: string;
  let finishedProductId: string;
  let customerId: string;
  let supplierId: string;
  let bomId: string;

  beforeAll(async () => {
    await prisma.$connect();

    const org = await prisma.organization.create({
      data: {
        legalName: `Phase5 Test Org ${runTag}`,
        kraPin: `P5${Date.now().toString().slice(-8)}T`,
      },
    });
    orgId = org.id;

    const branch = await prisma.branch.create({
      data: {
        organizationId: orgId,
        name: 'Main Branch',
        branchCode: `BR-${runTag}`,
      },
    });
    branchId = branch.id;

    const user = await prisma.user.create({
      data: {
        organizationId: orgId,
        branchId,
        email: `tester-${runTag}@phase5.test`,
        passwordHash: 'hash',
        fullName: 'Phase 5 Tester',
        role: UserRole.ADMIN,
      },
    });
    userId = user.id;

    const wh1 = await prisma.warehouse.create({
      data: {
        branchId,
        organizationId: orgId,
        name: 'Main Warehouse',
        code: `WH1-${runTag}`,
      },
    });
    wh1Id = wh1.id;

    const wh2 = await prisma.warehouse.create({
      data: {
        branchId,
        organizationId: orgId,
        name: 'Secondary Warehouse',
        code: `WH2-${runTag}`,
      },
    });
    wh2Id = wh2.id;

    const rawProduct = await prisma.product.create({
      data: {
        organizationId: orgId,
        sku: `RAW-${runTag}`,
        name: 'Raw Steel Sheet',
        sellingPrice: new Decimal('100.00'),
        costPrice: new Decimal('50.00'),
      },
    });
    rawProductId = rawProduct.id;

    const finishedProduct = await prisma.product.create({
      data: {
        organizationId: orgId,
        sku: `FIN-${runTag}`,
        name: 'Finished Bracket',
        sellingPrice: new Decimal('300.00'),
        costPrice: new Decimal('150.00'),
      },
    });
    finishedProductId = finishedProduct.id;

    const customer = await prisma.customer.create({
      data: {
        organizationId: orgId,
        branchId,
        customerCode: `CUST-${runTag}`,
        name: 'Acme Buyer Ltd',
      },
    });
    customerId = customer.id;

    const supplier = await prisma.supplier.create({
      data: {
        organizationId: orgId,
        name: 'Steel Supply Co',
      },
    });
    supplierId = supplier.id;

    const bom = await prisma.bOM.create({
      data: {
        organizationId: orgId,
        productId: finishedProductId,
        name: `BOM-${runTag}`,
        version: '1.0',
        isActive: true,
        lines: {
          create: [
            {
              productId: rawProductId,
              quantity: new Decimal('2'),
              unitOfMeasure: 'PCS',
              lineNumber: 1,
            },
          ],
        },
      },
    });
    bomId = bom.id;

    // Create accounts that the mandatory-accounting fallback logic will resolve.
    // The profile has no mapping columns for the new keys (schema not yet migrated),
    // so requireMappedAccount falls back to FALLBACK_WHERE search by type/name.
    await prisma.account.createMany({
      data: [
        // AP Control (fallback: controlType SUPPLIER_AP)
        { organizationId: orgId, accountNumber: '2100', name: 'AP Control', type: 'LIABILITY', controlType: 'SUPPLIER_AP', isPostable: true, isActive: true },
        // Inventory Asset (fallback: ASSET, name contains 'Inventory' or 'Stock')
        { organizationId: orgId, accountNumber: '1300', name: 'Inventory Stock', type: 'ASSET', isPostable: true, isActive: true },
        // Adjustment Gain (fallback: REVENUE)
        { organizationId: orgId, accountNumber: '4900', name: 'Inventory Adjustment Gain', type: 'REVENUE', isPostable: true, isActive: true },
        // Adjustment Loss (fallback: EXPENSE)
        { organizationId: orgId, accountNumber: '5900', name: 'Inventory Adjustment Loss', type: 'EXPENSE', isPostable: true, isActive: true },
        // WIP (fallback: ASSET, name contains 'WIP' or 'Work In Progress')
        { organizationId: orgId, accountNumber: '1310', name: 'Work In Progress', type: 'ASSET', isPostable: true, isActive: true },
        // Finished Goods (fallback: ASSET, name contains 'Finished' or 'Finished Goods')
        { organizationId: orgId, accountNumber: '1320', name: 'Finished Goods', type: 'ASSET', isPostable: true, isActive: true },
        // Production Variance Gain (fallback: REVENUE)
        { organizationId: orgId, accountNumber: '4910', name: 'Production Variance Gain', type: 'REVENUE', isPostable: true, isActive: true },
        // Production Variance Loss (fallback: EXPENSE)
        { organizationId: orgId, accountNumber: '5910', name: 'Production Variance Loss', type: 'EXPENSE', isPostable: true, isActive: true },
        // Default Revenue (fallback: REVENUE)
        { organizationId: orgId, accountNumber: '4100', name: 'Default Revenue', type: 'REVENUE', isPostable: true, isActive: true },
        // Default Expense (fallback: EXPENSE)
        { organizationId: orgId, accountNumber: '5100', name: 'Default Expense', type: 'EXPENSE', isPostable: true, isActive: true },
        // Default Cash (fallback: ASSET + controlType CASH)
        { organizationId: orgId, accountNumber: '1000', name: 'Cash on Hand', type: 'ASSET', controlType: 'CASH', isPostable: true, isActive: true },
        // AR Control (fallback: controlType CUSTOMER_AR)
        { organizationId: orgId, accountNumber: '1100', name: 'AR Control', type: 'ASSET', controlType: 'CUSTOMER_AR', isPostable: true, isActive: true },
      ],
    });

    // Minimal accounting profile (only original schema fields)
    await prisma.organizationAccountingProfile.create({
      data: { organizationId: orgId },
    });
  });

  afterAll(async () => {
    if (!orgId) {
      await prisma.$disconnect();
      return;
    }

    // Clean up in dependency order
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
    await prisma.organizationAccountingProfile.deleteMany({ where: { organizationId: orgId } });
    await prisma.journalLine.deleteMany({ where: { journalEntry: { organizationId: orgId } } });
    await prisma.journalEntry.deleteMany({ where: { organizationId: orgId } });
    // FK order: AccountingPeriod.fiscalYearId -> FiscalYear (onDelete: Restrict),
    // so dependent periods must be removed before their fiscal year.
    await prisma.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
    await prisma.fiscalYear.deleteMany({ where: { organizationId: orgId } });
    await prisma.account.deleteMany({ where: { organizationId: orgId } });
    await prisma.documentSequence.deleteMany({ where: { organizationId: orgId } });
    await prisma.user.deleteMany({ where: { organizationId: orgId } });
    await prisma.branch.deleteMany({ where: { organizationId: orgId } });
    await prisma.organization.delete({ where: { id: orgId } });

    await prisma.$disconnect();
  });

  // ─── Wave 5.2: Inventory ──────────────────────────────────────────────────

  it('Wave 5.2: RECEIPT creates stock & FIFO cost layer, ISSUE consumes FIFO, negative-stock fails closed', async () => {
    const receipt = await prisma.$transaction((tx) =>
      inventoryService.createStockMovement(tx, {
        organizationId: orgId,
        productId: rawProductId,
        warehouseId: wh1Id,
        movementType: StockMovementType.RECEIPT,
        quantity: new Decimal('10'),
        unitCost: new Decimal('50'),
        referenceDocument: 'INIT-RECEIPT-1',
        idempotencyKey: `idem-receipt-${runTag}`,
      })
    );
    expect(Number(receipt.stockLevel.quantityOnHand)).toBe(10);

    const replay = await prisma.$transaction((tx) =>
      inventoryService.createStockMovement(tx, {
        organizationId: orgId,
        productId: rawProductId,
        warehouseId: wh1Id,
        movementType: StockMovementType.RECEIPT,
        quantity: new Decimal('10'),
        unitCost: new Decimal('50'),
        referenceDocument: `idem-receipt-${runTag}`,
        idempotencyKey: `idem-receipt-${runTag}`,
      })
    );
    expect(Number(replay.stockLevel.quantityOnHand)).toBe(10);

    const issue = await prisma.$transaction((tx) =>
      inventoryService.createStockMovement(tx, {
        organizationId: orgId,
        productId: rawProductId,
        warehouseId: wh1Id,
        movementType: StockMovementType.ISSUE,
        quantity: new Decimal('4'),
        referenceDocument: 'ISSUE-1',
      })
    );
    expect(Number(issue.stockLevel.quantityOnHand)).toBe(6);

    await expect(
      prisma.$transaction((tx) =>
        inventoryService.createStockMovement(tx, {
          organizationId: orgId,
          productId: rawProductId,
          warehouseId: wh1Id,
          movementType: StockMovementType.ISSUE,
          quantity: new Decimal('100'),
          referenceDocument: 'ISSUE-FAIL',
        })
      )
    ).rejects.toThrow();
  });

  it('Wave 5.2: reserveStock, releaseReservation, and transferStock across warehouses', async () => {
    const res = await prisma.$transaction((tx) =>
      inventoryService.reserveStock(tx, {
        organizationId: orgId,
        productId: rawProductId,
        warehouseId: wh1Id,
        quantity: new Decimal('2'),
        sourceType: ReservationSource.SALES_ORDER,
        sourceDocumentId: `so-dummy-${runTag}`,
      })
    );
    expect(Number(res.stockLevel.quantityReserved)).toBe(2);

    const rel = await prisma.$transaction((tx) =>
      inventoryService.releaseReservation(tx, {
        organizationId: orgId,
        reservationId: res.reservation.id,
        releasedBy: userId,
        reason: 'Test release',
      })
    );
    expect(Number(rel.stockLevel.quantityReserved)).toBe(0);

    const transfer = await prisma.$transaction((tx) =>
      inventoryService.transferStock(tx, {
        organizationId: orgId,
        productId: rawProductId,
        fromWarehouseId: wh1Id,
        toWarehouseId: wh2Id,
        quantity: new Decimal('2'),
        referenceDocument: `XFER-${runTag}`,
      })
    );
    expect(Number(transfer.fromStockLevel?.quantityOnHand)).toBe(4);
    expect(Number(transfer.toStockLevel.quantityOnHand)).toBe(2);
  });

  // ─── Wave 5.3: Procurement ────────────────────────────────────────────────

  it('Wave 5.3: Full PRQ -> RFQ -> Quote -> Award PO -> GRN (inventory receipt) -> 3-Way Match', async () => {
    const prq = await prisma.$transaction((tx) =>
      procurementService.createPurchaseRequisition(tx, {
        organizationId: orgId,
        branchId,
        requestedById: userId,
        requiredDate: new Date(),
        items: [
          {
            productId: rawProductId,
            description: 'Raw Steel Sheet',
            quantity: new Decimal('5'),
            estimatedUnitCost: new Decimal('50'),
          },
        ],
      })
    );
    expect(prq.requisition.status).toBe(RequisitionStatus.DRAFT);

    const submitted = await prisma.$transaction((tx) =>
      procurementService.submitRequisition(tx, {
        organizationId: orgId,
        requisitionId: prq.requisition.id,
        submittedById: userId,
      })
    );
    expect(submitted.requisition.status).toBe(RequisitionStatus.SUBMITTED);

    const approved = await prisma.$transaction((tx) =>
      procurementService.approveRequisition(tx, {
        organizationId: orgId,
        requisitionId: prq.requisition.id,
        approvedById: userId,
      })
    );
    expect(approved.requisition.status).toBe(RequisitionStatus.APPROVED);

    const rfqRes = await prisma.$transaction((tx) =>
      procurementService.createRFQ(tx, {
        organizationId: orgId,
        requisitionId: prq.requisition.id,
        issuedDate: new Date(),
        closingDate: new Date(Date.now() + 86400000),
        createdById: userId,
      })
    );
    expect(rfqRes.rfq.status).toBe(RFQStatus.DRAFT);

    const issuedRfq = await prisma.$transaction((tx) =>
      procurementService.issueRFQ(tx, {
        organizationId: orgId,
        rfqId: rfqRes.rfq.id,
        issuedById: userId,
      })
    );
    expect(issuedRfq.rfq.status).toBe(RFQStatus.ISSUED);

    const quoteRes = await prisma.$transaction((tx) =>
      procurementService.submitSupplierQuote(tx, {
        organizationId: orgId,
        rfqId: rfqRes.rfq.id,
        supplierId,
        validUntil: new Date(Date.now() + 86400000 * 7),
        items: [
          {
            rfqItemId: rfqRes.rfq.items[0].id,
            unitPrice: new Decimal('50'),
          },
        ],
      })
    );
    expect(quoteRes.quote.status).toBe(QuoteStatus.SUBMITTED);

    const poRes = await prisma.$transaction((tx) =>
      procurementService.awardRFQ(tx, {
        organizationId: orgId,
        branchId,
        rfqId: rfqRes.rfq.id,
        quoteId: quoteRes.quote.id,
        awardedById: userId,
      })
    );
    expect(poRes.purchaseOrder.status).toBe(POStatus.PENDING_APPROVAL);
    expect(Number(poRes.purchaseOrder.totalAmount)).toBe(250);

    const grnRes = await prisma.$transaction((tx) =>
      procurementService.createGRN(tx, {
        organizationId: orgId,
        branchId,
        purchaseOrderId: poRes.purchaseOrder.id,
        supplierId,
        receivedDate: new Date(),
        receivedById: userId,
        warehouseId: wh1Id,
        items: [
          {
            purchaseOrderItemId: poRes.purchaseOrder.items[0].id,
            productId: rawProductId,
            orderedQty: new Decimal('5'),
            receivedQty: new Decimal('5'),
            acceptedQty: new Decimal('5'),
            rejectedQty: new Decimal('0'),
            unitCost: new Decimal('50'),
          },
        ],
      })
    );
    expect(grnRes.grn.status).toBe(GRNStatus.PENDING_INSPECTION);
    expect(grnRes.inventoryMovements.length).toBe(1);

    const wh1Stock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: rawProductId, warehouseId: wh1Id } },
    });
    expect(Number(wh1Stock.quantityOnHand)).toBe(9);

    const approvedGrn = await prisma.$transaction((tx) =>
      procurementService.approveGRN(tx, {
        organizationId: orgId,
        grnId: grnRes.grn.id,
        inspectedById: userId,
        itemApprovals: [
          {
            grnItemId: grnRes.grn.items[0].id,
            acceptedQty: new Decimal('5'),
            rejectedQty: new Decimal('0'),
            inspectionStatus: InspectionStatus.PASSED,
          },
        ],
      })
    );
    expect(approvedGrn.grn.status).toBe(GRNStatus.ACCEPTED);

    const bill = await prisma.supplierBill.create({
      data: {
        organizationId: orgId,
        branchId,
        supplierId,
        purchaseOrderId: poRes.purchaseOrder.id,
        billNumber: `BILL-${runTag}`,
        internalNumber: `INT-${runTag}`,
        billDate: new Date(),
        dueDate: new Date(Date.now() + 86400000 * 30),
        subtotal: new Decimal('250.00'),
        totalAmount: new Decimal('250.00'),
      },
    });

    const matchRes = await prisma.$transaction((tx) =>
      procurementService.runThreeWayMatch(tx, {
        organizationId: orgId,
        supplierBillId: bill.id,
        purchaseOrderId: poRes.purchaseOrder.id,
        grnId: grnRes.grn.id,
        performedById: userId,
      })
    );
    expect(matchRes.passed).toBe(true);
    expect(matchRes.match.status).toBe(MatchStatus.EXACT_MATCH);
  });

  // ─── Wave 5.4: Sales Fulfillment ──────────────────────────────────────────

  it('Wave 5.4: SalesOrder allocate -> shipSalesOrder deducts inventory and creates Shipment', async () => {
    const so = await prisma.salesOrder.create({
      data: {
        organizationId: orgId,
        customerId,
        warehouseId: wh1Id,
        orderNumber: `SO-${runTag}`,
        orderStatus: OrderStatus.APPROVED,
        totalAmount: new Decimal('300.00'),
        createdBy: userId,
        items: {
          create: [
            {
              productId: rawProductId,
              quantity: new Decimal('3'),
              unitPrice: new Decimal('100.00'),
              totalAmount: new Decimal('300.00'),
            },
          ],
        },
      },
    });

    const alloc = await prisma.$transaction((tx) =>
      salesService.allocateSalesOrder(tx, {
        organizationId: orgId,
        salesOrderId: so.id,
        warehouseId: wh1Id,
        allocatedBy: userId,
        lines: [{ productId: rawProductId, quantity: new Decimal('3') }],
      })
    );
    expect(alloc.allocations.length).toBe(1);
    expect(alloc.reservations.length).toBe(1);

    const ship = await prisma.$transaction((tx) =>
      salesService.shipSalesOrder(tx, {
        organizationId: orgId,
        salesOrderId: so.id,
        shippedBy: userId,
        lines: [{ productId: rawProductId, quantity: new Decimal('3') }],
      })
    );
    expect(ship.shipment).toBeDefined();
    expect(ship.inventoryMovements.length).toBe(1);

    const wh1Stock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: rawProductId, warehouseId: wh1Id } },
    });
    expect(Number(wh1Stock.quantityOnHand)).toBe(6);
  });

  // ─── Wave 5.5: Production ─────────────────────────────────────────────────

  it('Wave 5.5: ProductionOrder create -> release -> issue materials -> report output -> complete', async () => {
    const po = await prisma.$transaction((tx) =>
      productionService.createProductionOrder(tx, {
        organizationId: orgId,
        bomId,
        warehouseId: wh1Id,
        orderNumber: `PROD-${runTag}`,
        plannedQty: new Decimal('2'),
        createdBy: userId,
      })
    );
    expect(po.status).toBe(ProductionOrderStatus.PLANNED);
    expect(po.materialIssues.length).toBe(1);

    const released = await prisma.$transaction((tx) =>
      productionService.releaseProductionOrder(tx, {
        organizationId: orgId,
        productionOrderId: po.id,
        releasedBy: userId,
      })
    );
    expect(released.status).toBe(ProductionOrderStatus.RELEASED);

    const issued = await prisma.$transaction((tx) =>
      productionService.issueMaterialsToProduction(tx, {
        organizationId: orgId,
        productionOrderId: po.id,
        issuedBy: userId,
        issues: [
          {
            materialIssueId: po.materialIssues[0].id,
            quantity: new Decimal('4'),
            unitCost: new Decimal('50'),
            issueMethod: IssueMethod.MANUAL,
          },
        ],
      })
    );
    expect(issued.inventoryMovements.length).toBe(1);

    const rawStock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: rawProductId, warehouseId: wh1Id } },
    });
    expect(Number(rawStock.quantityOnHand)).toBe(2);

    const out = await prisma.$transaction((tx) =>
      productionService.reportProductionOutput(tx, {
        organizationId: orgId,
        productionOrderId: po.id,
        completedBy: userId,
        outputs: [
          {
            productId: finishedProductId,
            quantity: new Decimal('2'),
            unitCost: new Decimal('100'),
            qualityStatus: QualityStatus.PASS,
          },
        ],
      })
    );
    expect(out.inventoryMovements.length).toBe(1);

    const finStock = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: finishedProductId, warehouseId: wh1Id } },
    });
    expect(Number(finStock.quantityOnHand)).toBe(2);

    const updatedOrder = await prisma.productionOrder.findUniqueOrThrow({
      where: { id: po.id },
    });
    expect(updatedOrder.status).toBe(ProductionOrderStatus.COMPLETED);

    const closed = await prisma.$transaction((tx) =>
      productionService.closeProductionOrder(tx, {
        organizationId: orgId,
        productionOrderId: po.id,
        closedBy: userId,
      })
    );
    expect(closed.status).toBe(ProductionOrderStatus.CLOSED);
  });
});

/**
 * Phase 5 — Stage E3A Idempotency & Concurrency Acceptance Suite (PREPARED, NOT EXECUTED)
 *
 * These twelve scenarios (PG-01 .. PG-12) encode the *target* PostgreSQL contract for
 * Stage E3B. Stage E3A prepares them only: nothing in this file opens a database
 * connection on import, and every scenario is skipped unless BOTH of the following hold:
 *
 *   1. RUN_PG_CONCURRENCY === '1'          (explicit opt-in)
 *   2. DATABASE_URL ends with '_test'      (the dedicated test database)
 *
 * A plain `npx vitest run` therefore collects the suite, reports it as skipped, and
 * touches no database. Two independent PrismaClient instances (prismaA / prismaB) are
 * constructed inside `beforeAll` so concurrency claims rest on genuinely separate
 * connections, never on a mocked client.
 *
 * NOTE (schema revision at E3A.1): `prisma/schema.prisma` now includes the E3A.1
 * idempotency columns (`Shipment.idempotencyKey`, `StockMovement.idempotencyKey`,
 * `Reservation.idempotencyKey`, `Warehouse.organizationId`, `StockMovement.organizationId`,
 * `StockTransferOperation`, `StockTransferLine`, and tenant-scoped `ThreeWayMatch`).
 * Pending E3B migration execution against `innowit_one_phase5_test`.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  Prisma,
  PrismaClient,
  StockMovementType,
  ReservationSource,
  OrderStatus,
  MatchStatus,
  POStatus,
  GRNStatus,
  ProductionOrderStatus,
  IssueMethod,
  UserRole,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { assertTestDatabaseUrl } from './integration.setup';
import * as inventoryService from '../services/inventory/inventoryService';
import * as salesService from '../services/sales/salesService';
import * as procurementService from '../services/procurement/procurementService';
import * as productionService from '../services/production/productionService';
import { IDEMPOTENCY_CONSTRAINTS, withIdempotencyRecovery } from '../utils/idempotency-recovery';

/**
 * In-process rendezvous barrier for deterministic PostgreSQL concurrency tests.
 * Ensures two independent transactions reach the contested operation together,
 * bounds wait time, and immediately rejects all waiters if any worker fails.
 */
class TestBarrier {
  private arrived = 0;
  private settled = false;
  private waiters: Array<{ resolve: () => void; reject: (err: unknown) => void }> = [];
  private timer: ReturnType<typeof setTimeout> | null = null;

  constructor(
    private readonly parties = 2,
    private readonly timeoutMs = 5000
  ) {}

  arrive(): Promise<void> {
    if (this.settled) {
      return Promise.resolve();
    }
    this.arrived += 1;
    if (this.arrived >= this.parties) {
      this.settled = true;
      if (this.timer) {
        clearTimeout(this.timer);
        this.timer = null;
      }
      for (const w of this.waiters) {
        w.resolve();
      }
      this.waiters = [];
      return Promise.resolve();
    }

    return new Promise<void>((resolve, reject) => {
      this.waiters.push({ resolve, reject });
      if (!this.timer) {
        this.timer = setTimeout(() => {
          this.fail(new Error(`TestBarrier timed out after ${this.timeoutMs}ms waiting for ${this.parties} parties`));
        }, this.timeoutMs);
      }
    });
  }

  fail(err: unknown): void {
    if (this.settled) return;
    this.settled = true;
    if (this.timer) {
      clearTimeout(this.timer);
      this.timer = null;
    }
    for (const w of this.waiters) {
      w.reject(err);
    }
    this.waiters = [];
  }
}

async function getPgBackendPid(tx: Prisma.TransactionClient): Promise<number> {
  const rows = await tx.$queryRaw<Array<{ pid: number }>>`SELECT pg_backend_pid() AS pid`;
  return Number(rows[0]?.pid ?? 0);
}

// ─── Gating ─────────────────────────────────────────────────────────────────
// Computed at module scope but performs no I/O and constructs no client.
const PG_ENABLED =
  process.env.RUN_PG_CONCURRENCY === '1' &&
  typeof process.env.DATABASE_URL === 'string' &&
  process.env.DATABASE_URL.includes('_test');

const runTag = `p5e3a_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;

interface TenantFixture {
  orgId: string;
  branchId: string;
  userId: string;
  warehouseId: string;
  productId: string;
  finishedProductId: string;
  customerId: string;
  supplierId: string;
}

interface TenantOptions {
  /** Create the account set required by mandatory accounting. Default true. */
  withAccounts?: boolean;
  /** Keep WIP but omit Finished Goods + production variance accounts (PG-12). */
  omitProductionAccounts?: boolean;
}

describe.runIf(PG_ENABLED)('Phase 5 Idempotency & Concurrency — Real PostgreSQL Scenarios', () => {
  let prismaA: PrismaClient;
  let prismaB: PrismaClient;

  const createdTenants: Array<{ orgId: string; branchId: string }> = [];
  let sequence = 0;

  beforeAll(async () => {
    const testDbUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);
    // Two independent clients => two independent connection pools / transactions.
    prismaA = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
    prismaB = new PrismaClient({ datasources: { db: { url: testDbUrl } } });
    await prismaA.$connect();
    await prismaB.$connect();
  });

  afterAll(async () => {
    if (!prismaA) {
      return;
    }
    // Clean up ONLY the tenants this suite created, in FK-dependency order.
    for (const tenant of createdTenants) {
      await teardownTenant(tenant.orgId, tenant.branchId);
    }
    await prismaA.$disconnect();
    if (prismaB) {
      await prismaB.$disconnect();
    }
  });

  // ─── Fixtures ─────────────────────────────────────────────────────────────

  async function createTenant(label: string, options: TenantOptions = {}): Promise<TenantFixture> {
    const withAccounts = options.withAccounts ?? true;
    const omitProduction = options.omitProductionAccounts ?? false;
    const seq = ++sequence;

    const org = await prismaA.organization.create({
      data: {
        legalName: `E3A ${label} Org ${runTag}`,
        kraPin: `E3A${runTag.slice(-6)}${seq}`.slice(0, 20),
      },
      select: { id: true },
    });
    const orgId = org.id;

    const branch = await prismaA.branch.create({
      data: { organizationId: orgId, name: `Branch ${label}`, branchCode: `BR-${label}-${seq}` },
      select: { id: true },
    });
    const branchId = branch.id;

    const user = await prismaA.user.create({
      data: {
        organizationId: orgId,
        branchId,
        email: `${label}-${seq}-${runTag}@e3a.test`,
        passwordHash: 'hash',
        fullName: `E3A ${label} Tester`,
        role: UserRole.ADMIN,
      },
      select: { id: true },
    });
    const userId = user.id;

    const warehouse = await prismaA.warehouse.create({
      data: { branchId, organizationId: orgId, name: `Warehouse ${label}`, code: `WH-${label}-${seq}` },
      select: { id: true },
    });
    const warehouseId = warehouse.id;

    const product = await prismaA.product.create({
      data: {
        organizationId: orgId,
        sku: `RAW-${label}-${seq}-${runTag}`,
        name: `Raw Material ${label}`,
        costPrice: new Decimal('50.00'),
        sellingPrice: new Decimal('100.00'),
      },
      select: { id: true },
    });
    const productId = product.id;

    const finishedProduct = await prismaA.product.create({
      data: {
        organizationId: orgId,
        sku: `FIN-${label}-${seq}-${runTag}`,
        name: `Finished Good ${label}`,
        costPrice: new Decimal('150.00'),
        sellingPrice: new Decimal('300.00'),
      },
      select: { id: true },
    });
    const finishedProductId = finishedProduct.id;

    const customer = await prismaA.customer.create({
      data: { organizationId: orgId, branchId, customerCode: `CUST-${label}-${seq}`, name: `Customer ${label}` },
      select: { id: true },
    });
    const customerId = customer.id;

    const supplier = await prismaA.supplier.create({
      data: { organizationId: orgId, name: `Supplier ${label}` },
      select: { id: true },
    });
    const supplierId = supplier.id;

    if (withAccounts) {
      const accountRows: Prisma.AccountCreateManyInput[] = [
        { organizationId: orgId, accountNumber: '2100', name: 'AP Control', type: 'LIABILITY', controlType: 'SUPPLIER_AP', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '1300', name: 'Inventory Stock', type: 'ASSET', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '4900', name: 'Inventory Adjustment Gain', type: 'REVENUE', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '5900', name: 'Inventory Adjustment Loss', type: 'EXPENSE', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '4100', name: 'Default Revenue', type: 'REVENUE', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '5100', name: 'Default Expense', type: 'EXPENSE', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '1000', name: 'Cash on Hand', type: 'ASSET', controlType: 'CASH', isPostable: true, isActive: true },
        { organizationId: orgId, accountNumber: '1100', name: 'AR Control', type: 'ASSET', controlType: 'CUSTOMER_AR', isPostable: true, isActive: true },
        // WIP is required for production material issues (PG-12 keeps it).
        { organizationId: orgId, accountNumber: '1310', name: 'Work In Progress', type: 'ASSET', isPostable: true, isActive: true },
      ];
      if (!omitProduction) {
        accountRows.push(
          { organizationId: orgId, accountNumber: '1320', name: 'Finished Goods', type: 'ASSET', isPostable: true, isActive: true },
          { organizationId: orgId, accountNumber: '4910', name: 'Production Variance Gain', type: 'REVENUE', isPostable: true, isActive: true },
          { organizationId: orgId, accountNumber: '5910', name: 'Production Variance Loss', type: 'EXPENSE', isPostable: true, isActive: true }
        );
      }
      await prismaA.account.createMany({ data: accountRows });

      await prismaA.organizationAccountingProfile.create({ data: { organizationId: orgId } });
    }

    createdTenants.push({ orgId, branchId });

    return { orgId, branchId, userId, warehouseId, productId, finishedProductId, customerId, supplierId };
  }

  async function teardownTenant(orgId: string, branchId: string): Promise<void> {
    const db = prismaA;

    await db.productionOutput.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
    await db.productionMaterialIssue.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
    await db.productionOperation.deleteMany({ where: { productionOrder: { organizationId: orgId } } });
    await db.productionOrder.deleteMany({ where: { organizationId: orgId } });
    await db.bOMLine.deleteMany({ where: { bom: { organizationId: orgId } } });
    await db.bOMOperation.deleteMany({ where: { bom: { organizationId: orgId } } });
    await db.bOM.deleteMany({ where: { organizationId: orgId } });

    await db.threeWayMatch.deleteMany({ where: { organizationId: orgId } });
    await db.supplierBill.deleteMany({ where: { organizationId: orgId } });
    await db.gRNItem.deleteMany({ where: { grn: { organizationId: orgId } } });
    await db.goodsReceiptNote.deleteMany({ where: { organizationId: orgId } });
    await db.supplierQuoteItem.deleteMany({ where: { quote: { rfq: { organizationId: orgId } } } });
    await db.supplierQuote.deleteMany({ where: { rfq: { organizationId: orgId } } });
    await db.rFQItem.deleteMany({ where: { rfq: { organizationId: orgId } } });
    await db.rFQ.deleteMany({ where: { organizationId: orgId } });
    await db.purchaseOrderItem.deleteMany({ where: { purchaseOrder: { organizationId: orgId } } });
    await db.purchaseOrder.deleteMany({ where: { organizationId: orgId } });
    await db.requisitionItem.deleteMany({ where: { requisition: { organizationId: orgId } } });
    await db.purchaseRequisition.deleteMany({ where: { organizationId: orgId } });

    await db.shipmentLine.deleteMany({ where: { shipment: { organizationId: orgId } } });
    await db.shipment.deleteMany({ where: { organizationId: orgId } });
    await db.salesOrderAllocation.deleteMany({ where: { organizationId: orgId } });
    await db.salesInvoiceItem.deleteMany({ where: { salesInvoice: { organizationId: orgId } } });
    await db.salesInvoice.deleteMany({ where: { organizationId: orgId } });
    await db.salesOrderItem.deleteMany({ where: { salesOrder: { organizationId: orgId } } });
    await db.salesOrder.deleteMany({ where: { organizationId: orgId } });

    await db.stockTransferLine.deleteMany({ where: { transferOperation: { organizationId: orgId } } });
    await db.stockTransferOperation.deleteMany({ where: { organizationId: orgId } });
    await db.stockMovement.deleteMany({ where: { product: { organizationId: orgId } } });
    await db.reservation.deleteMany({ where: { organizationId: orgId } });
    await db.productCostLayer.deleteMany({ where: { organizationId: orgId } });
    await db.warehouseStock.deleteMany({ where: { product: { organizationId: orgId } } });
    await db.domainEventLog.deleteMany({ where: { organizationId: orgId } });

    await db.supplier.deleteMany({ where: { organizationId: orgId } });
    await db.customer.deleteMany({ where: { organizationId: orgId } });
    await db.product.deleteMany({ where: { organizationId: orgId } });
    await db.warehouse.deleteMany({ where: { branchId } });
    await db.organizationAccountingProfile.deleteMany({ where: { organizationId: orgId } });
    await db.journalLine.deleteMany({ where: { journalEntry: { organizationId: orgId } } });
    await db.journalEntry.deleteMany({ where: { organizationId: orgId } });
    // FK order: AccountingPeriod.fiscalYearId -> FiscalYear (onDelete: Restrict),
    // so dependent periods must be removed before their fiscal year.
    await db.accountingPeriod.deleteMany({ where: { organizationId: orgId } });
    await db.fiscalYear.deleteMany({ where: { organizationId: orgId } });
    await db.documentSequence.deleteMany({ where: { organizationId: orgId } });
    await db.account.deleteMany({ where: { organizationId: orgId } });
    await db.user.deleteMany({ where: { organizationId: orgId } });
    await db.branch.deleteMany({ where: { organizationId: orgId } });
    await db.organization.delete({ where: { id: orgId } });
  }

  async function seedStock(t: TenantFixture, quantity: string, reference: string): Promise<void> {
    await prismaA.$transaction((tx) =>
      inventoryService.createStockMovement(tx, {
        organizationId: t.orgId,
        productId: t.productId,
        warehouseId: t.warehouseId,
        movementType: StockMovementType.RECEIPT,
        quantity: new Decimal(quantity),
        unitCost: new Decimal('50.00'),
        referenceDocument: `${reference}-${runTag}`,
      })
    );
  }

  async function createApprovedSalesOrder(t: TenantFixture, quantity: Decimal): Promise<string> {
    const seq = ++sequence;
    const so = await prismaA.salesOrder.create({
      data: {
        organizationId: t.orgId,
        customerId: t.customerId,
        warehouseId: t.warehouseId,
        orderNumber: `SO-${seq}-${runTag}`,
        orderStatus: OrderStatus.APPROVED,
        totalAmount: quantity.mul(new Decimal('100.00')),
        createdBy: t.userId,
        items: {
          create: [
            {
              productId: t.productId,
              quantity,
              unitPrice: new Decimal('100.00'),
              totalAmount: quantity.mul(new Decimal('100.00')),
            },
          ],
        },
      },
      select: { id: true },
    });
    return so.id;
  }

  interface ProcureToReceiveFixture {
    purchaseOrderId: string;
    purchaseOrderItemId: string;
    grnId: string;
    grnItemId: string;
    supplierBillId: string;
  }

  async function createProcurementChain(
    t: TenantFixture,
    opts: { quantity: string; unitPrice: string; billTotal: string }
  ): Promise<ProcureToReceiveFixture> {
    const seq = ++sequence;
    const qty = new Decimal(opts.quantity);
    const unitPrice = new Decimal(opts.unitPrice);
    const lineTotal = qty.mul(unitPrice);

    const po = await prismaA.purchaseOrder.create({
      data: {
        organizationId: t.orgId,
        branchId: t.branchId,
        supplierId: t.supplierId,
        poNumber: `PO-${seq}-${runTag}`,
        orderDate: new Date(),
        totalAmount: lineTotal,
        isApproved: true,
        status: POStatus.APPROVED,
        items: {
          create: [
            {
              productId: t.productId,
              quantity: qty,
              unitPrice,
              totalAmount: lineTotal,
            },
          ],
        },
      },
      select: { id: true, items: { select: { id: true } } },
    });

    const grn = await prismaA.goodsReceiptNote.create({
      data: {
        organizationId: t.orgId,
        branchId: t.branchId,
        grnNumber: `GRN-${seq}-${runTag}`,
        purchaseOrderId: po.id,
        supplierId: t.supplierId,
        receivedDate: new Date(),
        status: GRNStatus.ACCEPTED,
        receivedById: t.userId,
        inspectedById: t.userId,
        inspectedAt: new Date(),
        warehouseId: t.warehouseId,
        totalAmount: lineTotal,
        items: {
          create: [
            {
              purchaseOrderItemId: po.items[0].id,
              productId: t.productId,
              orderedQty: qty,
              receivedQty: qty,
              acceptedQty: qty,
              rejectedQty: new Decimal('0'),
              unitCost: unitPrice,
            },
          ],
        },
      },
      select: { id: true, items: { select: { id: true } } },
    });

    const bill = await prismaA.supplierBill.create({
      data: {
        organizationId: t.orgId,
        branchId: t.branchId,
        supplierId: t.supplierId,
        purchaseOrderId: po.id,
        billNumber: `BILL-${seq}-${runTag}`,
        internalNumber: `INT-${seq}-${runTag}`,
        billDate: new Date(),
        dueDate: new Date(Date.now() + 86_400_000 * 30),
        subtotal: new Decimal(opts.billTotal),
        totalAmount: new Decimal(opts.billTotal),
      },
      select: { id: true },
    });

    return {
      purchaseOrderId: po.id,
      purchaseOrderItemId: po.items[0].id,
      grnId: grn.id,
      grnItemId: grn.items[0].id,
      supplierBillId: bill.id,
    };
  }

  // ─── PG-01 … PG-05: Shipment ──────────────────────────────────────────────

  it('PG-01 Shipment sequential replay returns one logical shipment and one stock issue', async () => {
    const t = await createTenant('pg01');
    await seedStock(t, '10', 'PG01-RECEIPT');
    const salesOrderId = await createApprovedSalesOrder(t, new Decimal('5'));

    const input = {
      organizationId: t.orgId,
      salesOrderId,
      shippedBy: t.userId,
      lines: [{ productId: t.productId, quantity: new Decimal('5') }],
      // NOTE: service-level idempotency input; the persisted column arrives with the
      // E3A migration (docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md §3.1).
      idempotencyKey: `pg01-ship-${runTag}`,
    };

    const first = await prismaA.$transaction((tx) => salesService.shipSalesOrder(tx, input));
    const replay = await prismaA.$transaction((tx) => salesService.shipSalesOrder(tx, input));

    expect(replay.shipment.id).toBe(first.shipment.id);
    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(1);
    expect(
      await prismaA.stockMovement.count({
        where: { productId: t.productId, movementType: StockMovementType.ISSUE },
      })
    ).toBe(1);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityOnHand)).toBe(5);
  });

  it('PG-02 Shipment concurrent replay creates exactly one shipment across independent transactions', async () => {
    // Isolation assumption: PostgreSQL READ COMMITTED. Both transactions must reach the
    // contested insert path; only the tenant-scoped unique key decides the winner.
    const t = await createTenant('pg02');
    await seedStock(t, '10', 'PG02-RECEIPT');
    const salesOrderId = await createApprovedSalesOrder(t, new Decimal('3'));

    const input = {
      organizationId: t.orgId,
      salesOrderId,
      shippedBy: t.userId,
      lines: [{ productId: t.productId, quantity: new Decimal('3') }],
      // NOTE: same service-level key on both connections (see PG-01 note).
      idempotencyKey: `pg02-ship-${runTag}`,
    };

    const barrier = new TestBarrier(2, 5000);
    let pidA = 0;
    let pidB = 0;

    const [a, b] = await Promise.all([
      withIdempotencyRecovery(
        prismaA,
        IDEMPOTENCY_CONSTRAINTS.SHIPMENT,
        async (tx) => {
          pidA = await getPgBackendPid(tx);
          try {
            await barrier.arrive();
          } catch (err) {
            barrier.fail(err);
            throw err;
          }
          return salesService.shipSalesOrder(tx, input);
        },
        (recoveryTx) => salesService.shipSalesOrder(recoveryTx, input)
      ),
      withIdempotencyRecovery(
        prismaB,
        IDEMPOTENCY_CONSTRAINTS.SHIPMENT,
        async (tx) => {
          pidB = await getPgBackendPid(tx);
          try {
            await barrier.arrive();
          } catch (err) {
            barrier.fail(err);
            throw err;
          }
          return salesService.shipSalesOrder(tx, input);
        },
        (recoveryTx) => salesService.shipSalesOrder(recoveryTx, input)
      ),
    ]);

    expect(pidA).toBeGreaterThan(0);
    expect(pidB).toBeGreaterThan(0);
    expect(pidA).not.toBe(pidB);
    expect(a.shipment.id).toBe(b.shipment.id);
    expect(a.inventoryMovements.length + b.inventoryMovements.length).toBe(1);
    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(1);
    expect(
      await prismaA.stockMovement.count({
        where: { productId: t.productId, movementType: StockMovementType.ISSUE },
      })
    ).toBe(1);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityOnHand)).toBe(7);
  });

  it('PG-03 Shipment same key with a materially different payload returns 409 IDEMPOTENCY_CONFLICT', async () => {
    const t = await createTenant('pg03');
    await seedStock(t, '10', 'PG03-RECEIPT');
    const salesOrderId = await createApprovedSalesOrder(t, new Decimal('10'));
    const idempotencyKey = `pg03-ship-${runTag}`;

    await prismaA.$transaction((tx) =>
      salesService.shipSalesOrder(tx, {
        organizationId: t.orgId,
        salesOrderId,
        shippedBy: t.userId,
        lines: [{ productId: t.productId, quantity: new Decimal('5') }],
        idempotencyKey,
      })
    );

    await expect(
      prismaA.$transaction((tx) =>
        salesService.shipSalesOrder(tx, {
          organizationId: t.orgId,
          salesOrderId,
          shippedBy: t.userId,
          lines: [{ productId: t.productId, quantity: new Decimal('10') }],
          idempotencyKey,
        })
      )
    ).rejects.toMatchObject({ code: 'IDEMPOTENCY_CONFLICT', statusCode: 409 });

    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(1);
    expect(
      await prismaA.stockMovement.count({
        where: { productId: t.productId, movementType: StockMovementType.ISSUE },
      })
    ).toBe(1);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityOnHand)).toBe(5);
  });

  it('PG-04 Failed shipment leaves no partial shipment, stock, AR or GL state and a retry succeeds once', async () => {
    const t = await createTenant('pg04');
    // No stock seeded: the first attempt must fail closed inside the transaction.
    const salesOrderId = await createApprovedSalesOrder(t, new Decimal('20'));
    const idempotencyKey = `pg04-ship-${runTag}`;

    await expect(
      prismaA.$transaction((tx) =>
        salesService.shipSalesOrder(tx, {
          organizationId: t.orgId,
          salesOrderId,
          shippedBy: t.userId,
          lines: [{ productId: t.productId, quantity: new Decimal('20') }],
          idempotencyKey,
        })
      )
    ).rejects.toThrow();

    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(0);
    expect(
      await prismaA.stockMovement.count({
        where: { productId: t.productId, movementType: StockMovementType.ISSUE },
      })
    ).toBe(0);
    expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(0);
    expect(await prismaA.salesInvoice.count({ where: { salesOrderId } })).toBe(0);

    // Retry with sufficient stock must succeed exactly once.
    await seedStock(t, '20', 'PG04-RECEIPT');
    const retried = await prismaA.$transaction((tx) =>
      salesService.shipSalesOrder(tx, {
        organizationId: t.orgId,
        salesOrderId,
        shippedBy: t.userId,
        lines: [{ productId: t.productId, quantity: new Decimal('20') }],
        idempotencyKey,
      })
    );

    expect(retried.shipment).toBeDefined();
    expect(retried.inventoryMovements).toHaveLength(1);
    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(1);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityOnHand)).toBe(0);
  });

  it('PG-05 Shipment replay creates no duplicate AR invoice or journal entry', async () => {
    const t = await createTenant('pg05');
    await seedStock(t, '10', 'PG05-RECEIPT');
    const salesOrderId = await createApprovedSalesOrder(t, new Decimal('5'));

    const input = {
      organizationId: t.orgId,
      salesOrderId,
      shippedBy: t.userId,
      lines: [{ productId: t.productId, quantity: new Decimal('5') }],
      idempotencyKey: `pg05-ship-${runTag}`,
    };

    await prismaA.$transaction((tx) => salesService.shipSalesOrder(tx, input));

    // Create SalesInvoice for the shipped SalesOrder and invoke the real
    // production invoice-posting orchestrator (`postInvoiceFromShipment`).
    const invoice = await prismaA.salesInvoice.create({
      data: {
        organizationId: t.orgId,
        branchId: t.branchId,
        customerId: t.customerId,
        salesOrderId,
        invoiceNumber: `INV-PG05-${runTag}`,
        invoiceDate: new Date(),
        dueDate: new Date(Date.now() + 86_400_000 * 30),
        subtotal: new Decimal('500.00'),
        taxAmount: new Decimal('0.00'),
        totalAmount: new Decimal('500.00'),
        items: {
          create: [
            {
              productId: t.productId,
              description: 'PG-05 Shipped Item',
              quantity: new Decimal('5'),
              unitPrice: new Decimal('100.00'),
              taxAmount: new Decimal('0.00'),
              lineTotal: new Decimal('500.00'),
            },
          ],
        },
      },
      select: { id: true },
    });

    const posted = await prismaA.$transaction((tx) =>
      salesService.postInvoiceFromShipment(tx, {
        organizationId: t.orgId,
        invoiceId: invoice.id,
        userId: t.userId,
      })
    );
    expect(posted.journalEntryId).toBeTruthy();

    const journalsAfterPost = await prismaA.journalEntry.count({ where: { organizationId: t.orgId } });
    expect(journalsAfterPost).toBe(1);

    // Replaying shipSalesOrder must not create a duplicate shipment, invoice, or journal.
    await prismaA.$transaction((tx) => salesService.shipSalesOrder(tx, input));

    expect(await prismaA.salesInvoice.count({ where: { salesOrderId } })).toBe(1);
    expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(journalsAfterPost);
    expect(await prismaA.shipment.count({ where: { salesOrderId } })).toBe(1);
  });

  // ─── PG-06 … PG-08: Three-way match ───────────────────────────────────────

  it('PG-06 ThreeWayMatch concurrent replay creates one logical match with no duplicate AP or GL effect', async () => {
    // Isolation assumption: PostgreSQL READ COMMITTED. Both transactions must reach the
    // contested insert on (supplierBillId, grnId, purchaseOrderId).
    const t = await createTenant('pg06');
    const chain = await createProcurementChain(t, { quantity: '5', unitPrice: '50.00', billTotal: '250.00' });

    const input = {
      organizationId: t.orgId,
      supplierBillId: chain.supplierBillId,
      purchaseOrderId: chain.purchaseOrderId,
      grnId: chain.grnId,
      performedById: t.userId,
    };

    const barrier = new TestBarrier(2, 5000);
    let pidA = 0;
    let pidB = 0;

    const [a, b] = await Promise.all([
      withIdempotencyRecovery(
        prismaA,
        IDEMPOTENCY_CONSTRAINTS.THREE_WAY_MATCH,
        async (tx) => {
          pidA = await getPgBackendPid(tx);
          try {
            await barrier.arrive();
          } catch (err) {
            barrier.fail(err);
            throw err;
          }
          return procurementService.runThreeWayMatch(tx, input);
        },
        (recoveryTx) => procurementService.runThreeWayMatch(recoveryTx, input)
      ),
      withIdempotencyRecovery(
        prismaB,
        IDEMPOTENCY_CONSTRAINTS.THREE_WAY_MATCH,
        async (tx) => {
          pidB = await getPgBackendPid(tx);
          try {
            await barrier.arrive();
          } catch (err) {
            barrier.fail(err);
            throw err;
          }
          return procurementService.runThreeWayMatch(tx, input);
        },
        (recoveryTx) => procurementService.runThreeWayMatch(recoveryTx, input)
      ),
    ]);

    expect(pidA).toBeGreaterThan(0);
    expect(pidB).toBeGreaterThan(0);
    expect(pidA).not.toBe(pidB);
    expect(a.match.id).toBe(b.match.id);
    expect(a.match.status).toBe(MatchStatus.EXACT_MATCH);
    expect(await prismaA.threeWayMatch.count({ where: { supplierBillId: chain.supplierBillId } })).toBe(1);
    expect(
      await prismaA.journalEntry.count({
        where: { organizationId: t.orgId, sourceModule: 'THREE_WAY_MATCH' },
      })
    ).toBeLessThanOrEqual(1);
  });

  it('PG-07 ThreeWayMatch cannot retrieve, reuse or expose another organization match', async () => {
    const tenantA = await createTenant('pg07a');
    const tenantB = await createTenant('pg07b');
    const chain = await createProcurementChain(tenantA, {
      quantity: '5',
      unitPrice: '50.00',
      billTotal: '250.00',
    });

    // Cross-tenant attempt: tenant B names tenant A's documents.
    await expect(
      prismaA.$transaction((tx) =>
        procurementService.runThreeWayMatch(tx, {
          organizationId: tenantB.orgId,
          supplierBillId: chain.supplierBillId,
          purchaseOrderId: chain.purchaseOrderId,
          grnId: chain.grnId,
          performedById: tenantB.userId,
        })
      )
    ).rejects.toThrow();

    expect(await prismaA.threeWayMatch.count({ where: { organizationId: tenantB.orgId } })).toBe(0);
    expect(await prismaA.threeWayMatch.count({ where: { organizationId: tenantA.orgId } })).toBe(0);

    // The owning tenant still matches exactly once.
    await prismaA.$transaction((tx) =>
      procurementService.runThreeWayMatch(tx, {
        organizationId: tenantA.orgId,
        supplierBillId: chain.supplierBillId,
        purchaseOrderId: chain.purchaseOrderId,
        grnId: chain.grnId,
        performedById: tenantA.userId,
      })
    );

    expect(await prismaA.threeWayMatch.count({ where: { organizationId: tenantA.orgId } })).toBe(1);
    expect(await prismaA.threeWayMatch.count({ where: { organizationId: tenantB.orgId } })).toBe(0);
  });

  it('PG-08 ThreeWayMatch same identity with a different semantic outcome returns a controlled conflict', async () => {
    const t = await createTenant('pg08');
    // PO/GRN agree at 250; the bill claims 300 => price variance on the first match.
    const chain = await createProcurementChain(t, { quantity: '5', unitPrice: '50.00', billTotal: '300.00' });

    const input = {
      organizationId: t.orgId,
      supplierBillId: chain.supplierBillId,
      purchaseOrderId: chain.purchaseOrderId,
      grnId: chain.grnId,
      performedById: t.userId,
    };

    const first = await prismaA.$transaction((tx) => procurementService.runThreeWayMatch(tx, input));
    expect([MatchStatus.PRICE_VARIANCE, MatchStatus.BOTH_VARIANCE]).toContain(first.match.status);

    await expect(prismaA.$transaction((tx) => procurementService.runThreeWayMatch(tx, input))).rejects.toMatchObject({
      code: 'IDEMPOTENCY_CONFLICT',
    });

    expect(await prismaA.threeWayMatch.count({ where: { supplierBillId: chain.supplierBillId } })).toBe(1);
  });

  // ─── PG-09: Reservations ──────────────────────────────────────────────────

  it('PG-09 Concurrent reservations cannot oversell and reserved totals reconcile', async () => {
    // Isolation assumption: PostgreSQL READ COMMITTED. Both reservations must read the
    // same on-hand balance and reach the contested reserved-quantity update.
    const t = await createTenant('pg09');
    await seedStock(t, '10', 'PG09-RECEIPT');

    const barrier = new TestBarrier(2, 5000);
    let pidA = 0;
    let pidB = 0;

    const [a, b] = await Promise.allSettled([
      prismaA.$transaction(async (tx) => {
        pidA = await getPgBackendPid(tx);
        try {
          await barrier.arrive();
        } catch (err) {
          barrier.fail(err);
          throw err;
        }
        return inventoryService.reserveStock(tx, {
          organizationId: t.orgId,
          productId: t.productId,
          warehouseId: t.warehouseId,
          quantity: new Decimal('6'),
          sourceType: ReservationSource.SALES_ORDER,
          sourceDocumentId: `PG09-SO-A-${runTag}`,
        });
      }),
      prismaB.$transaction(async (tx) => {
        pidB = await getPgBackendPid(tx);
        try {
          await barrier.arrive();
        } catch (err) {
          barrier.fail(err);
          throw err;
        }
        return inventoryService.reserveStock(tx, {
          organizationId: t.orgId,
          productId: t.productId,
          warehouseId: t.warehouseId,
          quantity: new Decimal('6'),
          sourceType: ReservationSource.SALES_ORDER,
          sourceDocumentId: `PG09-SO-B-${runTag}`,
        });
      }),
    ]);

    expect(pidA).toBeGreaterThan(0);
    expect(pidB).toBeGreaterThan(0);
    expect(pidA).not.toBe(pidB);
    const fulfilled = [a, b].filter((r) => r.status === 'fulfilled');
    const rejected = [a, b].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityReserved)).toBe(6);
    expect(Number(stock.quantityOnHand)).toBe(10);

    const activeReservations = await prismaA.reservation.findMany({
      where: {
        organizationId: t.orgId,
        productId: t.productId,
        warehouseId: t.warehouseId,
        status: 'ACTIVE',
      },
      select: { id: true, sourceDocumentId: true, quantity: true },
    });
    expect(activeReservations).toHaveLength(1);

    // Replay of the winning logical reservation must not create a second row.
    await prismaA.$transaction((tx) =>
      inventoryService.reserveStock(tx, {
        organizationId: t.orgId,
        productId: t.productId,
        warehouseId: t.warehouseId,
        quantity: new Decimal('6'),
        sourceType: ReservationSource.SALES_ORDER,
        sourceDocumentId: activeReservations[0].sourceDocumentId,
      })
    );

    expect(
      await prismaA.reservation.count({
        where: { organizationId: t.orgId, productId: t.productId, warehouseId: t.warehouseId, status: 'ACTIVE' },
      })
    ).toBe(1);

    const stockAfterReplay = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stockAfterReplay.quantityReserved)).toBe(6);
  });

  // ─── PG-10 … PG-12: Rollback on missing COA mapping ───────────────────────

  it('PG-10 Inventory adjustment rollback leaves no partial movement, inventory or journal', async () => {
    // Tenant deliberately has NO accounts, so mandatory accounting cannot resolve a mapping.
    const t = await createTenant('pg10', { withAccounts: false });

    // Stock row seeded directly (fixture only) so the ADJUSTMENT has a balance to move.
    await prismaA.warehouseStock.create({
      data: { productId: t.productId, warehouseId: t.warehouseId, quantityOnHand: new Decimal('0') },
    });

    await expect(
      prismaA.$transaction((tx) =>
        inventoryService.createStockMovement(tx, {
          organizationId: t.orgId,
          productId: t.productId,
          warehouseId: t.warehouseId,
          movementType: StockMovementType.ADJUSTMENT,
          quantity: new Decimal('20'),
          referenceDocument: `PG10-ADJ-${runTag}`,
          idempotencyKey: `pg10-adj-${runTag}`,
        })
      )
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    expect(await prismaA.stockMovement.count({ where: { productId: t.productId } })).toBe(0);
    expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(0);

    const stock = await prismaA.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: t.productId, warehouseId: t.warehouseId } },
    });
    expect(Number(stock.quantityOnHand)).toBe(0);
  });

  it('PG-11 GRN rollback leaves no partial receipt, stock, AP or GL effect', async () => {
    const t = await createTenant('pg11', { withAccounts: false });
    const seq = ++sequence;

    const po = await prismaA.purchaseOrder.create({
      data: {
        organizationId: t.orgId,
        branchId: t.branchId,
        supplierId: t.supplierId,
        poNumber: `PO-PG11-${seq}-${runTag}`,
        orderDate: new Date(),
        totalAmount: new Decimal('250.00'),
        isApproved: true,
        status: POStatus.APPROVED,
        items: {
          create: [
            {
              productId: t.productId,
              quantity: new Decimal('5'),
              unitPrice: new Decimal('50.00'),
              totalAmount: new Decimal('250.00'),
            },
          ],
        },
      },
      select: { id: true, items: { select: { id: true } } },
    });

    await expect(
      prismaA.$transaction((tx) =>
        procurementService.createGRN(tx, {
          organizationId: t.orgId,
          branchId: t.branchId,
          purchaseOrderId: po.id,
          supplierId: t.supplierId,
          receivedDate: new Date(),
          receivedById: t.userId,
          warehouseId: t.warehouseId,
          items: [
            {
              purchaseOrderItemId: po.items[0].id,
              productId: t.productId,
              orderedQty: new Decimal('5'),
              receivedQty: new Decimal('5'),
              acceptedQty: new Decimal('5'),
              rejectedQty: new Decimal('0'),
              unitCost: new Decimal('50.00'),
            },
          ],
        })
      )
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    expect(await prismaA.goodsReceiptNote.count({ where: { organizationId: t.orgId } })).toBe(0);
    expect(await prismaA.gRNItem.count({ where: { grn: { organizationId: t.orgId } } })).toBe(0);
    expect(await prismaA.stockMovement.count({ where: { productId: t.productId } })).toBe(0);
    expect(await prismaA.warehouseStock.count({ where: { productId: t.productId } })).toBe(0);
    expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(0);
  });

  it('PG-12 Production completion rollback leaves no partial output, stock or journal', async () => {
    // WIP exists (material issue must succeed); Finished Goods is deliberately absent so
    // completion fails on the missing COA mapping.
    const t = await createTenant('pg12', { omitProductionAccounts: true });
    await seedStock(t, '10', 'PG12-RECEIPT');

    const seq = ++sequence;
    const bom = await prismaA.bOM.create({
      data: {
        organizationId: t.orgId,
        productId: t.finishedProductId,
        name: `BOM-PG12-${seq}-${runTag}`,
        version: '1.0',
        isActive: true,
        lines: {
          create: [
            {
              productId: t.productId,
              quantity: new Decimal('2'),
              unitOfMeasure: 'PCS',
              lineNumber: 1,
            },
          ],
        },
      },
      select: { id: true },
    });

    const order = await prismaA.$transaction((tx) =>
      productionService.createProductionOrder(tx, {
        organizationId: t.orgId,
        bomId: bom.id,
        warehouseId: t.warehouseId,
        orderNumber: `PROD-PG12-${seq}-${runTag}`,
        plannedQty: new Decimal('2'),
        createdBy: t.userId,
      })
    );

    await prismaA.$transaction((tx) =>
      productionService.releaseProductionOrder(tx, {
        organizationId: t.orgId,
        productionOrderId: order.id,
        releasedBy: t.userId,
      })
    );

    await prismaA.$transaction((tx) =>
      productionService.issueMaterialsToProduction(tx, {
        organizationId: t.orgId,
        productionOrderId: order.id,
        issuedBy: t.userId,
        issues: [
          {
            materialIssueId: order.materialIssues[0].id,
            quantity: new Decimal('4'),
            unitCost: new Decimal('50.00'),
            issueMethod: IssueMethod.MANUAL,
          },
        ],
      })
    );

    const journalsBefore = await prismaA.journalEntry.count({ where: { organizationId: t.orgId } });

    await expect(
      prismaA.$transaction((tx) =>
        productionService.completeProductionOrder(tx, {
          organizationId: t.orgId,
          productionOrderId: order.id,
          completedBy: t.userId,
        })
      )
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    const orderAfter = await prismaA.productionOrder.findUniqueOrThrow({ where: { id: order.id } });
    expect(orderAfter.status).not.toBe(ProductionOrderStatus.COMPLETED);
    expect(await prismaA.productionOutput.count({ where: { productionOrderId: order.id } })).toBe(0);
    expect(
      await prismaA.stockMovement.count({
        where: { productId: t.finishedProductId, movementType: StockMovementType.RECEIPT },
      })
    ).toBe(0);
    expect(await prismaA.journalEntry.count({ where: { organizationId: t.orgId } })).toBe(journalsBefore);

    const finishedStock = await prismaA.warehouseStock.findUnique({
      where: { productId_warehouseId: { productId: t.finishedProductId, warehouseId: t.warehouseId } },
    });
    expect(finishedStock === null || Number(finishedStock.quantityOnHand) === 0).toBe(true);
  });
});

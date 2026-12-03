/**
 * Sales Fulfillment, Sales Returns, HR Attendance & HR Leave — HTTP Route Integration Suite
 *
 * Exercises actual Express routes with supertest, JWT auth, RBAC, Zod validation,
 * tenant isolation, and regression cases for defects remediated in the Phase 5 audit.
 *
 * Uses ONLY innowit_one_phase5_test with fail-closed P5-AUD-001 guard.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { PrismaClient, StockMovementType, UserRole } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { assertTestDatabaseUrl } from './integration.setup';
import { generateAccessToken } from '../utils/auth';
import { errorHandler, notFoundHandler } from '../middleware/errorHandler';
import salesRoutes from '../routes/sales';
import salesReturnsRoutes from '../routes/salesReturns';
import attendanceRoutes from '../routes/attendance';
import leaveRoutes from '../routes/leave';
import * as inventoryService from '../services/inventory/inventoryService';

const testDbUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);
const prisma = new PrismaClient({ datasources: { db: { url: testDbUrl } } });

describe('Sales & HR HTTP Route Integration & Regression Suite', () => {
  const runTag = `sh_http_${Date.now()}_${Math.random().toString(36).slice(2, 7)}`;
  let app: express.Express;

  let orgAId: string;
  let orgBId: string;
  let branchAId: string;
  let branchBId: string;
  let warehouseAId: string;
  let warehouseBId: string;
  let productAId: string;
  let productBId: string;
  let customerAId: string;
  let customerBId: string;
  let adminAId: string;
  let hrNoProfileId: string;
  let empUserId: string;
  let employeeId: string;

  let adminAToken: string;
  let hrNoProfileToken: string;
  let empAToken: string;
  let adminBToken: string;

  beforeAll(async () => {
    await prisma.$connect();

    app = express();
    app.use(express.json());
    app.use('/api/sales', salesRoutes);
    app.use('/api/sales-returns', salesReturnsRoutes);
    app.use('/api/attendance', attendanceRoutes);
    app.use('/api/leave', leaveRoutes);
    app.use(notFoundHandler);
    app.use(errorHandler);

    const orgA = await prisma.organization.create({
      data: { legalName: `RouteAudit OrgA ${runTag}`, kraPin: `RA${Date.now().toString().slice(-8)}A` },
    });
    const orgB = await prisma.organization.create({
      data: { legalName: `RouteAudit OrgB ${runTag}`, kraPin: `RB${Date.now().toString().slice(-8)}B` },
    });
    orgAId = orgA.id;
    orgBId = orgB.id;

    const branchA = await prisma.branch.create({
      data: { organizationId: orgAId, name: 'HQ A', branchCode: `BA-${runTag}`, isHq: true },
    });
    const branchB = await prisma.branch.create({
      data: { organizationId: orgBId, name: 'HQ B', branchCode: `BB-${runTag}`, isHq: true },
    });
    branchAId = branchA.id;
    branchBId = branchB.id;

    const whA = await prisma.warehouse.create({
      data: { organizationId: orgAId, branchId: branchAId, name: 'WH A', code: `WHA-${runTag}` },
    });
    const whB = await prisma.warehouse.create({
      data: { organizationId: orgBId, branchId: branchBId, name: 'WH B', code: `WHB-${runTag}` },
    });
    warehouseAId = whA.id;
    warehouseBId = whB.id;

    const prodA = await prisma.product.create({
      data: {
        organizationId: orgAId,
        sku: `SKUA-${runTag}`,
        name: 'Audit Widget A',
        sellingPrice: new Decimal('100.00'),
        costPrice: new Decimal('60.00'),
        costingMethod: 'FIFO',
      },
    });
    const prodB = await prisma.product.create({
      data: {
        organizationId: orgBId,
        sku: `SKUB-${runTag}`,
        name: 'Audit Widget B',
        sellingPrice: new Decimal('100.00'),
        costPrice: new Decimal('50.00'),
        costingMethod: 'FIFO',
      },
    });
    productAId = prodA.id;
    productBId = prodB.id;

    const custA = await prisma.customer.create({
      data: { organizationId: orgAId, branchId: branchAId, customerCode: `CA-${runTag}`, name: 'Customer A' },
    });
    const custB = await prisma.customer.create({
      data: { organizationId: orgBId, branchId: branchBId, customerCode: `CB-${runTag}`, name: 'Customer B' },
    });
    customerAId = custA.id;
    customerBId = custB.id;

    await prisma.$transaction((tx) =>
      inventoryService.createStockMovement(tx, {
        organizationId: orgAId,
        productId: productAId,
        warehouseId: warehouseAId,
        movementType: StockMovementType.RECEIPT,
        quantity: new Decimal('100'),
        unitCost: new Decimal('60.00'),
        referenceDocument: `INIT-${runTag}`,
        idempotencyKey: `init-http-${runTag}`,
      })
    );

    const adminA = await prisma.user.create({
      data: {
        organizationId: orgAId,
        branchId: branchAId,
        email: `admin-a-${runTag}@test.local`,
        passwordHash: 'hash',
        fullName: 'Admin A',
        role: UserRole.ADMIN,
      },
    });
    adminAId = adminA.id;

    const hrNoProfile = await prisma.user.create({
      data: {
        organizationId: orgAId,
        branchId: branchAId,
        email: `hr-noprofile-${runTag}@test.local`,
        passwordHash: 'hash',
        fullName: 'HR Manager',
        role: UserRole.HR_MANAGER,
      },
    });
    hrNoProfileId = hrNoProfile.id;

    const empUser = await prisma.user.create({
      data: {
        organizationId: orgAId,
        branchId: branchAId,
        email: `emp-a-${runTag}@test.local`,
        passwordHash: 'hash',
        fullName: 'Employee A',
        role: UserRole.EMPLOYEE,
      },
    });
    empUserId = empUser.id;

    const adminB = await prisma.user.create({
      data: {
        organizationId: orgBId,
        branchId: branchBId,
        email: `admin-b-${runTag}@test.local`,
        passwordHash: 'hash',
        fullName: 'Admin B',
        role: UserRole.ADMIN,
      },
    });

    const deptA = await prisma.department.create({
      data: { organizationId: orgAId, name: `Dept A ${runTag}` },
    });

    const emp = await prisma.employee.create({
      data: {
        organizationId: orgAId,
        userId: empUserId,
        departmentId: deptA.id,
        employeeCode: `EMP-${runTag}`,
        basicSalary: new Decimal('50000'),
        hireDate: new Date('2025-01-01T00:00:00.000Z'),
      },
    });
    employeeId = emp.id;

    adminAToken = generateAccessToken({
      userId: adminA.id,
      organizationId: orgAId,
      branchId: branchAId,
      role: UserRole.ADMIN,
      email: adminA.email,
      fullName: adminA.fullName,
    });
    hrNoProfileToken = generateAccessToken({
      userId: hrNoProfile.id,
      organizationId: orgAId,
      branchId: branchAId,
      role: UserRole.HR_MANAGER,
      email: hrNoProfile.email,
      fullName: hrNoProfile.fullName,
    });
    empAToken = generateAccessToken({
      userId: empUser.id,
      organizationId: orgAId,
      branchId: branchAId,
      role: UserRole.EMPLOYEE,
      email: empUser.email,
      fullName: empUser.fullName,
    });
    adminBToken = generateAccessToken({
      userId: adminB.id,
      organizationId: orgBId,
      branchId: branchBId,
      role: UserRole.ADMIN,
      email: adminB.email,
      fullName: adminB.fullName,
    });
  });

  afterAll(async () => {
    if (!orgAId) {
      await prisma.$disconnect();
      return;
    }
    const orgIds = [orgAId, orgBId];
    await prisma.leaveBalanceAdjustment.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveBalance.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveType.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.attendanceRecord.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.salesReturnLine.deleteMany({ where: { return: { organizationId: { in: orgIds } } } });
    await prisma.salesReturn.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.creditNote.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.salesInvoiceItem.deleteMany({ where: { salesInvoice: { organizationId: { in: orgIds } } } });
    await prisma.salesInvoice.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.shipmentLine.deleteMany({ where: { shipment: { organizationId: { in: orgIds } } } });
    await prisma.shipment.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.salesOrderAllocation.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.salesOrderItem.deleteMany({ where: { salesOrder: { organizationId: { in: orgIds } } } });
    await prisma.salesOrder.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.stockMovement.deleteMany({ where: { product: { organizationId: { in: orgIds } } } });
    await prisma.warehouseStock.deleteMany({ where: { product: { organizationId: { in: orgIds } } } });
    await prisma.productCostLayer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.reservation.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.customer.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.product.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.warehouse.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.domainEventLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.branch.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });
    await prisma.$disconnect();
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 1. Sales Fulfillment HTTP Routes
  // ═══════════════════════════════════════════════════════════════════════════

  let salesOrderId: string;

  it('SF-HTTP-01: Blocks unauthenticated and cross-tenant sales order creation', async () => {
    const unauth = await request(app).get('/api/sales/orders');
    expect(unauth.status).toBe(401);

    const crossCust = await request(app)
      .post('/api/sales/orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId: customerBId,
        warehouseId: warehouseAId,
        items: [{ productId: productAId, quantity: 5, unitPrice: 100 }],
      });
    expect(crossCust.status).toBe(404);

    const crossWh = await request(app)
      .post('/api/sales/orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId: customerAId,
        warehouseId: warehouseBId,
        items: [{ productId: productAId, quantity: 5, unitPrice: 100 }],
      });
    expect(crossWh.status).toBe(404);

    const crossProd = await request(app)
      .post('/api/sales/orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId: customerAId,
        warehouseId: warehouseAId,
        items: [{ productId: productBId, quantity: 5, unitPrice: 100 }],
      });
    expect(crossProd.status).toBe(400);
  });

  it('SF-HTTP-02: Partial allocation & partial shipment transition SO to ALLOCATED and SHIPPED', async () => {
    const createRes = await request(app)
      .post('/api/sales/orders')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        customerId: customerAId,
        warehouseId: warehouseAId,
        items: [{ productId: productAId, quantity: 10, unitPrice: 100, taxRate: 16 }],
      });
    expect(createRes.status).toBe(201);
    salesOrderId = createRes.body.data.id;

    // Update DRAFT items recalculates totalAmount
    const putRes = await request(app)
      .put(`/api/sales/orders/${salesOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        items: [{ productId: productAId, quantity: 10, unitPrice: 100, taxRate: 16 }],
      });
    expect(putRes.status).toBe(200);
    expect(Number(putRes.body.data.totalAmount)).toBe(1160);

    const appRes = await request(app)
      .post(`/api/sales/orders/${salesOrderId}/approve`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(appRes.status).toBe(200);

    // Partial allocation 1 (4 of 10)
    const alloc1 = await request(app)
      .post(`/api/sales/orders/${salesOrderId}/allocate`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ warehouseId: warehouseAId, lines: [{ productId: productAId, quantity: 4 }] });
    expect(alloc1.status).toBe(201);

    let soCheck = await request(app)
      .get(`/api/sales/orders/${salesOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(soCheck.body.data.orderStatus).toBe('PARTIALLY_ALLOCATED');

    // Partial allocation 2 (remaining 6 of 10) — previously failed!
    const alloc2 = await request(app)
      .post(`/api/sales/orders/${salesOrderId}/allocate`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ warehouseId: warehouseAId, lines: [{ productId: productAId, quantity: 6 }] });
    expect(alloc2.status).toBe(201);

    soCheck = await request(app)
      .get(`/api/sales/orders/${salesOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(soCheck.body.data.orderStatus).toBe('ALLOCATED');

    // Partial shipment 1 (4 of 10)
    const ship1 = await request(app)
      .post(`/api/sales/orders/${salesOrderId}/ship`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ lines: [{ productId: productAId, quantity: 4 }], idempotencyKey: `ship1-${runTag}` });
    expect(ship1.status).toBe(201);

    soCheck = await request(app)
      .get(`/api/sales/orders/${salesOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(soCheck.body.data.orderStatus).toBe('PARTIALLY_SHIPPED');

    // Partial shipment 2 (remaining 6 of 10) — previously stayed PARTIALLY_SHIPPED!
    const ship2 = await request(app)
      .post(`/api/sales/orders/${salesOrderId}/ship`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ lines: [{ productId: productAId, quantity: 6 }], idempotencyKey: `ship2-${runTag}` });
    expect(ship2.status).toBe(201);

    soCheck = await request(app)
      .get(`/api/sales/orders/${salesOrderId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(soCheck.body.data.orderStatus).toBe('SHIPPED');
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 2. Sales Returns HTTP Routes
  // ═══════════════════════════════════════════════════════════════════════════

  it('SR-HTTP-01: Enforces RBAC, eligible quantities, duplicate productId lines, lifecycle & idempotency', async () => {
    // Employee role blocked
    const forbidden = await request(app)
      .get('/api/sales-returns')
      .set('Authorization', `Bearer ${empAToken}`);
    expect(forbidden.status).toBe(403);

    // Exceeds eligible SO quantity (10 shipped, requesting 11) -> 400
    const overQty = await request(app)
      .post('/api/sales-returns')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        salesOrderId,
        customerId: customerAId,
        warehouseId: warehouseAId,
        reason: 'Too many',
        lines: [
          {
            productId: productAId,
            quantity: 11,
            unitPrice: 100,
            condition: 'ACCEPTABLE',
            disposition: 'RESTOCK',
          },
        ],
      });
    expect(overQty.status).toBe(400);
    expect(overQty.body.error?.code || overQty.body.code).toBe('EXCEEDS_ELIGIBLE_QUANTITY');

    // Create with 2 lines sharing the same productId (2 + 2 = 4 <= 10)
    const createRet = await request(app)
      .post('/api/sales-returns')
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        salesOrderId,
        customerId: customerAId,
        warehouseId: warehouseAId,
        reason: 'Mixed return',
        lines: [
          { productId: productAId, quantity: 2, unitPrice: 100, condition: 'ACCEPTABLE', disposition: 'RESTOCK' },
          { productId: productAId, quantity: 2, unitPrice: 100, condition: 'DAMAGED', disposition: 'QUARANTINE' },
        ],
      });
    expect(createRet.status).toBe(201);
    const returnId = createRet.body.data.id;

    // Cross-tenant read blocked
    const crossGet = await request(app)
      .get(`/api/sales-returns/${returnId}`)
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(crossGet.status).toBe(404);

    // Cannot PATCH directly from DRAFT to APPROVED
    const patchBypass = await request(app)
      .patch(`/api/sales-returns/${returnId}`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({ status: 'APPROVED' });
    expect(patchBypass.status).toBe(400);

    // Cannot inspect DRAFT directly
    const detail = await request(app)
      .get(`/api/sales-returns/${returnId}`)
      .set('Authorization', `Bearer ${adminAToken}`);
    const [line1, line2] = detail.body.data.lines;

    const inspectDraft = await request(app)
      .post(`/api/sales-returns/${returnId}/inspect`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        inspectedBy: adminAId,
        lines: [
          { id: line1.id, condition: 'ACCEPTABLE', disposition: 'RESTOCK', restockQuantity: 2, quarantineQuantity: 0, scrapQuantity: 0 },
          { id: line2.id, condition: 'DAMAGED', disposition: 'QUARANTINE', restockQuantity: 0, quarantineQuantity: 1, scrapQuantity: 1 },
        ],
      });
    expect(inspectDraft.status).toBe(400);

    // Submit -> Inspect -> Approve
    const subRes = await request(app)
      .post(`/api/sales-returns/${returnId}/submit`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(subRes.status).toBe(200);

    const inspRes = await request(app)
      .post(`/api/sales-returns/${returnId}/inspect`)
      .set('Authorization', `Bearer ${adminAToken}`)
      .send({
        inspectedBy: adminAId,
        lines: [
          { id: line1.id, condition: 'ACCEPTABLE', disposition: 'RESTOCK', restockQuantity: 2, quarantineQuantity: 0, scrapQuantity: 0 },
          { id: line2.id, condition: 'DAMAGED', disposition: 'QUARANTINE', restockQuantity: 0, quarantineQuantity: 1, scrapQuantity: 1 },
        ],
      });
    expect(inspRes.status).toBe(200);

    const stockBefore = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: productAId, warehouseId: warehouseAId } },
    });
    expect(Number(stockBefore.quantityOnHand)).toBe(90);

    const appRes1 = await request(app)
      .post(`/api/sales-returns/${returnId}/approve`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(appRes1.status).toBe(200);
    expect(appRes1.body.meta.inventoryMovements).toHaveLength(1);

    // Verify stock: +2 restock on hand (92), +1 quarantined, scrap did NOT wipe out stock!
    const stockAfter = await prisma.warehouseStock.findUniqueOrThrow({
      where: { productId_warehouseId: { productId: productAId, warehouseId: warehouseAId } },
    });
    expect(Number(stockAfter.quantityOnHand)).toBe(92);
    expect(Number(stockAfter.quantityQuarantined)).toBe(1);

    // Verify movement unitCost is costPrice (60.00), not selling price (100.00)
    const movement = await prisma.stockMovement.findUniqueOrThrow({
      where: { id: appRes1.body.meta.inventoryMovements[0] },
    });
    expect(Number(movement.unitCost)).toBe(60);

    // Idempotent approve replay
    const appRes2 = await request(app)
      .post(`/api/sales-returns/${returnId}/approve`)
      .set('Authorization', `Bearer ${adminAToken}`);
    expect(appRes2.status).toBe(200);
    expect(appRes2.body.meta.inventoryMovements).toHaveLength(1);
  });

  // ═══════════════════════════════════════════════════════════════════════════
  // 3. HR Attendance & Leave HTTP Routes
  // ═══════════════════════════════════════════════════════════════════════════

  it('HR-HTTP-01: Attendance YYYY-MM-DD filters, HR without employee profile, null correction, and tenant isolation', async () => {
    const clockInRes = await request(app)
      .post('/api/attendance/clock-in')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ at: '2026-12-01T06:05:00.000Z' });
    expect(clockInRes.status).toBe(201);
    const recId = clockInRes.body.data.id;

    // YYYY-MM-DD query params (sent by AttendanceView) must work
    const listRes = await request(app)
      .get('/api/attendance?startDate=2026-12-01&endDate=2026-12-01')
      .set('Authorization', `Bearer ${empAToken}`);
    expect(listRes.status).toBe(200);
    expect(listRes.body.data).toHaveLength(1);

    const sumRes = await request(app)
      .get('/api/attendance/summary?startDate=2026-12-01&endDate=2026-12-01')
      .set('Authorization', `Bearer ${empAToken}`);
    expect(sumRes.status).toBe(200);
    expect(sumRes.body.data.totalRecords).toBe(1);

    // HR_MANAGER without Employee profile can view record
    const hrView = await request(app)
      .get(`/api/attendance/${recId}`)
      .set('Authorization', `Bearer ${hrNoProfileToken}`);
    expect(hrView.status).toBe(200);

    // Employee cannot create manual attendance
    const empManual = await request(app)
      .post('/api/attendance/manual')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ employeeId, date: '2026-12-02', status: 'PRESENT' });
    expect(empManual.status).toBe(403);

    // Correction preserves explicit null for clockOut
    await request(app)
      .post('/api/attendance/clock-out')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ at: '2026-12-01T14:00:00.000Z' });

    const corrRes = await request(app)
      .patch(`/api/attendance/${recId}/correct`)
      .set('Authorization', `Bearer ${hrNoProfileToken}`)
      .send({ clockOut: null, workedMinutes: null, correctionReason: 'Clear wrong clock-out' });
    expect(corrRes.status).toBe(200);
    expect(corrRes.body.data.clockOut).toBeNull();

    // Cross-tenant blocked
    const crossGet = await request(app)
      .get(`/api/attendance/${recId}`)
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(crossGet.status).toBe(404);
  });

  it('HR-HTTP-02: Leave /api/leave/* routes, YYYY-MM-DD dates, and HR without employee profile', async () => {
    const typeRes = await request(app)
      .post('/api/leave/leave-types')
      .set('Authorization', `Bearer ${hrNoProfileToken}`)
      .send({ code: `AL-${runTag.slice(-6)}`, name: 'Annual Leave', annualEntitlementDays: 21 });
    expect(typeRes.status).toBe(201);
    const leaveTypeId = typeRes.body.data.id;

    // Submit using YYYY-MM-DD dates (as sent by LeaveView)
    const reqRes = await request(app)
      .post('/api/leave/leave-requests')
      .set('Authorization', `Bearer ${empAToken}`)
      .send({ leaveTypeId, startDate: '2026-12-07', endDate: '2026-12-09', reason: 'Rest' });
    expect(reqRes.status).toBe(201);
    const reqId = reqRes.body.data.id;

    // HR_MANAGER without Employee profile can view and cancel
    const getRes = await request(app)
      .get(`/api/leave/leave-requests/${reqId}`)
      .set('Authorization', `Bearer ${hrNoProfileToken}`);
    expect(getRes.status).toBe(200);

    const appRes = await request(app)
      .post(`/api/leave/leave-requests/${reqId}/approve`)
      .set('Authorization', `Bearer ${hrNoProfileToken}`)
      .send({ decisionNotes: 'Approved' });
    expect(appRes.status).toBe(200);
    expect(appRes.body.data.status).toBe('APPROVED');

    // Year filter on adjustments works
    const adj2026 = await request(app)
      .get('/api/leave/leave-adjustments?year=2026')
      .set('Authorization', `Bearer ${hrNoProfileToken}`);
    expect(adj2026.status).toBe(200);
    expect(adj2026.body.data.length).toBeGreaterThanOrEqual(1);

    const adj2025 = await request(app)
      .get('/api/leave/leave-adjustments?year=2025')
      .set('Authorization', `Bearer ${hrNoProfileToken}`);
    expect(adj2025.status).toBe(200);
    expect(adj2025.body.data).toHaveLength(0);

    // HR_MANAGER without Employee profile can cancel approved leave
    const cancelRes = await request(app)
      .post(`/api/leave/leave-requests/${reqId}/cancel`)
      .set('Authorization', `Bearer ${hrNoProfileToken}`)
      .send({ decisionNotes: 'Cancelled by HR' });
    expect(cancelRes.status).toBe(200);
    expect(cancelRes.body.data.status).toBe('CANCELLED');

    // Cross-tenant blocked
    const crossGet = await request(app)
      .get(`/api/leave/leave-requests/${reqId}`)
      .set('Authorization', `Bearer ${adminBToken}`);
    expect(crossGet.status).toBe(404);
  });
});

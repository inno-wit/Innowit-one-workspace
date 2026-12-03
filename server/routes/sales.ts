import { Router, Response } from 'express';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { validateBody, validateQuery, validateParams } from '../middleware/validation';
import { authenticateToken, authorize, AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';
import { Decimal } from '@prisma/client/runtime/library';
import * as salesService from '../services/sales/salesService';
import * as arService from '../services/accounting/arService';
import { prisma } from '../prisma';
import { IDEMPOTENCY_CONSTRAINTS, withIdempotencyRecovery } from '../utils/idempotency-recovery';

const router = Router();

// ── Authentication required on all routes ──
router.use(authenticateToken);

// ── Zod schemas ───────────────────────────────────────────────────────────────

const createSalesOrderSchema = z.object({
  customerId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  items: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().positive(),
    unitPrice: z.number().nonnegative(),
    taxRate: z.number().nonnegative().default(0),
    description: z.string().optional(),
  })).min(1),
  expectedDate: z.string().optional(),
  notes: z.string().optional(),
});

const updateSalesOrderSchema = createSalesOrderSchema.partial();

const allocateSalesOrderSchema = z.object({
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().positive(),
  })).min(1),
  warehouseId: z.string().uuid(),
});

const shipSalesOrderSchema = z.object({
  lines: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().positive(),
    batchId: z.string().optional(),
    serialNumbers: z.array(z.string()).optional(),
  })).min(1),
  referenceDocument: z.string().optional(),
  notes: z.string().optional(),
  trackingNumber: z.string().optional(),
  carrier: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

const postInvoiceSchema = z.object({
  invoiceId: z.string().uuid(),
  ipAddress: z.string().optional(),
});

const salesOrderQuerySchema = z.object({
  page: z.coerce.number().positive().default(1),
  limit: z.coerce.number().positive().max(100).default(20),
  status: z.enum(['DRAFT', 'APPROVED', 'PARTIALLY_ALLOCATED', 'ALLOCATED', 'PARTIALLY_SHIPPED', 'SHIPPED', 'INVOICED', 'CLOSED', 'CANCELLED']).optional(),
  customerId: z.string().uuid().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
});

const shipmentQuerySchema = z.object({
  page: z.coerce.number().positive().default(1),
  limit: z.coerce.number().positive().max(100).default(20),
  salesOrderId: z.string().uuid().optional(),
  status: z.enum(['DRAFT', 'POSTED', 'CANCELLED']).optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
});

// ── Routes ────────────────────────────────────────────────────────────────────

/**
 * GET /api/sales/orders - List sales orders
 */
router.get(
  '/orders',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER'),
  validateQuery(salesOrderQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { page = 1, limit = 20, status, customerId, fromDate, toDate } = req.query as any;

    const where: any = { organizationId };
    if (status) where.orderStatus = status;
    if (customerId) where.customerId = customerId;
    if (fromDate) where.createdAt = { ...where.createdAt, gte: new Date(fromDate) };
    if (toDate) where.createdAt = { ...where.createdAt, lte: new Date(toDate) };

    const [orders, total] = await Promise.all([
      prisma.salesOrder.findMany({
        where,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        orderBy: { createdAt: 'desc' },
        include: { customer: true, items: { include: { product: true } } },
      }),
      prisma.salesOrder.count({ where }),
    ]);

    res.json({
      success: true,
      data: orders,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
    });
  })
);

/**
 * GET /api/sales/orders/:id - Get sales order by ID
 */
router.get(
  '/orders/:id',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER', 'FINANCE_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const order = await prisma.salesOrder.findFirst({
      where: { id: req.params.id, organizationId },
      include: {
        customer: true,
        items: { include: { product: true } },
        allocations: true,
        shipments: { include: { lines: true } },
        invoice: { select: { id: true, invoiceNumber: true, status: true, totalAmount: true } },
      },
    });

    if (!order) throw new AppError(404, 'SALES_ORDER_NOT_FOUND', 'Sales order not found');

    res.json({ success: true, data: order });
  })
);

/**
 * POST /api/sales/orders - Create sales order
 */
router.post(
  '/orders',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP'),
  validateBody(createSalesOrderSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { customerId, warehouseId, items, expectedDate, notes } = req.body;

    // Validate tenant ownership of customer, warehouse, and products
    const [customer, warehouse] = await Promise.all([
      prisma.customer.findFirst({ where: { id: customerId, organizationId }, select: { id: true } }),
      prisma.warehouse.findFirst({ where: { id: warehouseId, branch: { organizationId } }, select: { id: true } }),
    ]);
    if (!customer) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found in this organization');
    if (!warehouse) throw new AppError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found in this organization');

    const uniqueProductIds = Array.from(new Set(items.map((i: any) => i.productId))) as string[];
    const products = await prisma.product.findMany({
      where: { id: { in: uniqueProductIds }, organizationId },
      select: { id: true },
    });
    if (products.length !== uniqueProductIds.length) {
      throw new AppError(400, 'INVALID_PRODUCT', 'One or more products not found in this organization');
    }

    const computedItems = items.map((item: any) => {
      const qty = new Decimal(item.quantity);
      const price = new Decimal(item.unitPrice);
      const taxRate = new Decimal(item.taxRate ?? 16);
      const subtotal = qty.mul(price);
      const tax = subtotal.mul(taxRate).div(100);
      const lineTotal = subtotal.plus(tax);
      return {
        productId: item.productId,
        quantity: qty,
        unitPrice: price,
        taxRate,
        totalAmount: lineTotal,
        description: item.description || null,
      };
    });

    const totalAmount = computedItems.reduce(
      (sum: Decimal, item: any) => sum.plus(item.totalAmount),
      new Decimal(0)
    );

    const order = await prisma.salesOrder.create({
      data: {
        organizationId,
        customerId,
        warehouseId,
        orderNumber: `SO-${Date.now()}`,
        totalAmount,
        createdBy: userId,
        expectedDate: expectedDate ? new Date(expectedDate) : null,
        notes: notes || null,
        items: {
          create: computedItems,
        },
      },
      include: { customer: true, items: { include: { product: true } } },
    });

    res.status(201).json({ success: true, data: order });
  })
);

/**
 * PUT /api/sales/orders/:id - Update sales order (DRAFT only)
 */
router.put(
  '/orders/:id',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(updateSalesOrderSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const order = await prisma.salesOrder.findFirst({
      where: { id: req.params.id, organizationId },
    });

    if (!order) throw new AppError(404, 'SALES_ORDER_NOT_FOUND', 'Sales order not found');

    if (order.orderStatus !== 'DRAFT') {
      throw new AppError(400, 'INVALID_STATUS', 'Can only update draft sales orders');
    }

    const updateData: any = {};
    if (req.body.customerId) {
      const customer = await prisma.customer.findFirst({
        where: { id: req.body.customerId, organizationId },
        select: { id: true },
      });
      if (!customer) throw new AppError(404, 'CUSTOMER_NOT_FOUND', 'Customer not found in this organization');
      updateData.customerId = req.body.customerId;
    }
    if (req.body.warehouseId) {
      const warehouse = await prisma.warehouse.findFirst({
        where: { id: req.body.warehouseId, branch: { organizationId } },
        select: { id: true },
      });
      if (!warehouse) throw new AppError(404, 'WAREHOUSE_NOT_FOUND', 'Warehouse not found in this organization');
      updateData.warehouseId = req.body.warehouseId;
    }
    if (req.body.expectedDate !== undefined) updateData.expectedDate = req.body.expectedDate ? new Date(req.body.expectedDate) : null;
    if (req.body.notes !== undefined) updateData.notes = req.body.notes;

    if (req.body.items) {
      const uniqueProductIds = Array.from(new Set(req.body.items.map((i: any) => i.productId))) as string[];
      const products = await prisma.product.findMany({
        where: { id: { in: uniqueProductIds }, organizationId },
        select: { id: true },
      });
      if (products.length !== uniqueProductIds.length) {
        throw new AppError(400, 'INVALID_PRODUCT', 'One or more products not found in this organization');
      }

      const computedItems = req.body.items.map((item: any) => {
        const qty = new Decimal(item.quantity);
        const price = new Decimal(item.unitPrice);
        const taxRate = new Decimal(item.taxRate ?? 0);
        const subtotal = qty.mul(price);
        const tax = subtotal.mul(taxRate).div(100);
        const lineTotal = subtotal.plus(tax);
        return {
          productId: item.productId,
          quantity: qty,
          unitPrice: price,
          taxRate,
          totalAmount: lineTotal,
          description: item.description || null,
        };
      });

      updateData.totalAmount = computedItems.reduce(
        (sum: Decimal, item: any) => sum.plus(item.totalAmount),
        new Decimal(0)
      );
      updateData.items = { create: computedItems };
    }

    const updated = await prisma.$transaction(async (tx) => {
      if (req.body.items) {
        await tx.salesOrderItem.deleteMany({ where: { salesOrderId: req.params.id } });
      }
      return tx.salesOrder.update({
        where: { id: req.params.id },
        data: updateData,
        include: { customer: true, items: { include: { product: true } } },
      });
    });

    res.json({ success: true, data: updated });
  })
);

/**
 * POST /api/sales/orders/:id/approve - Approve sales order
 * Actor identity derived from JWT — approvedBy is NOT taken from request body.
 */
router.post(
  '/orders/:id/approve',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;

    const order = await prisma.salesOrder.findFirst({
      where: { id: req.params.id, organizationId },
    });

    if (!order) throw new AppError(404, 'SALES_ORDER_NOT_FOUND', 'Sales order not found');

    if (order.orderStatus !== 'DRAFT') {
      throw new AppError(400, 'INVALID_STATUS', 'Can only approve draft sales orders');
    }

    const updated = await prisma.salesOrder.update({
      where: { id: req.params.id },
      data: { orderStatus: 'APPROVED', approvedBy: userId, approvedAt: new Date() },
      include: { customer: true, items: { include: { product: true } } },
    });

    res.json({ success: true, data: updated });
  })
);

/**
 * POST /api/sales/orders/:id/allocate - Allocate inventory to sales order
 * Wrapped in prisma.$transaction. Actor from JWT.
 */
router.post(
  '/orders/:id/allocate',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(allocateSalesOrderSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { lines, warehouseId } = req.body;

    const result = await prisma.$transaction(async (tx) => {
      return salesService.allocateSalesOrder(tx, {
        organizationId,
        salesOrderId: req.params.id,
        lines: lines.map((line: any) => ({
          productId: line.productId,
          quantity: new Decimal(line.quantity),
        })),
        warehouseId,
        allocatedBy: userId,
      });
    });

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * POST /api/sales/orders/:id/ship - Ship sales order
 * Wrapped in prisma.$transaction. Actor from JWT.
 */
router.post(
  '/orders/:id/ship',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(shipSalesOrderSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { lines, referenceDocument, notes, trackingNumber, carrier, idempotencyKey } = req.body;

    const shipInput = {
      organizationId,
      salesOrderId: req.params.id,
      lines: lines.map((line: any) => ({
        productId: line.productId,
        quantity: new Decimal(line.quantity),
        batchId: line.batchId,
        serialNumbers: line.serialNumbers,
      })),
      referenceDocument,
      notes,
      trackingNumber,
      carrier,
      shippedBy: userId,
      idempotencyKey,
    };

    const result = await withIdempotencyRecovery(
      prisma,
      idempotencyKey ? IDEMPOTENCY_CONSTRAINTS.SHIPMENT : null,
      (tx) => salesService.shipSalesOrder(tx, shipInput),
      (recoveryTx) => salesService.shipSalesOrder(recoveryTx, shipInput)
    );

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * POST /api/sales/orders/:id/post-invoice - Post AR GL for an existing SalesInvoice
 * Uses arService.postSalesInvoice. Actor from JWT.
 */
router.post(
  '/orders/:id/post-invoice',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'SALES_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(postInvoiceSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { invoiceId, ipAddress } = req.body;

    const result = await prisma.$transaction(async (tx) => {
      return salesService.postInvoiceFromShipment(tx, {
        organizationId,
        invoiceId,
        userId,
        ipAddress: ipAddress || req.ip || '127.0.0.1',
      });
    });

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * GET /api/sales/shipments - List shipments
 */
router.get(
  '/shipments',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'INVENTORY_MANAGER', 'FINANCE_MANAGER'),
  validateQuery(shipmentQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { page = 1, limit = 20, salesOrderId, status, fromDate, toDate } = req.query as any;

    const where: any = { organizationId };
    if (salesOrderId) where.salesOrderId = salesOrderId;
    if (status) where.status = status;
    if (fromDate) where.createdAt = { ...where.createdAt, gte: new Date(fromDate) };
    if (toDate) where.createdAt = { ...where.createdAt, lte: new Date(toDate) };

    const [shipments, total] = await Promise.all([
      prisma.shipment.findMany({
        where,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        orderBy: { createdAt: 'desc' },
        include: {
          salesOrder: { include: { customer: true } },
          lines: { include: { product: true } },
        },
      }),
      prisma.shipment.count({ where }),
    ]);

    res.json({
      success: true,
      data: shipments,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
    });
  })
);

/**
 * GET /api/sales/shipments/:id - Get shipment by ID
 */
router.get(
  '/shipments/:id',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'INVENTORY_MANAGER', 'FINANCE_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const shipment = await prisma.shipment.findFirst({
      where: { id: req.params.id, organizationId },
      include: {
        salesOrder: { include: { customer: true } },
        lines: { include: { product: true } },
      },
    });

    if (!shipment) throw new AppError(404, 'SHIPMENT_NOT_FOUND', 'Shipment not found');

    res.json({ success: true, data: shipment });
  })
);

export default router;

import { Router, Response } from 'express';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { validateBody, validateQuery, validateParams } from '../middleware/validation';
import { authenticateToken, authorize, AuthenticatedRequest } from '../middleware/auth';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import * as inventoryService from '../services/inventory/inventoryService';
import { recordAudit, emitDomainEvent } from '../services/accounting/audit';
import { dec, ZERO } from '../services/accounting/money';

const router = Router();

// All routes require authentication
router.use(authenticateToken);

// Zod schemas

const createSalesReturnSchema = z.object({
  salesOrderId: z.string().uuid().optional(),
  salesInvoiceId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().optional(),
  customerId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  reason: z.string().min(1).max(500),
  lines: z.array(z.object({
    salesOrderLineId: z.string().uuid().optional(),
    salesInvoiceLineId: z.string().uuid().optional(),
    productId: z.string().uuid(),
    quantity: z.number().positive(),
    unitPrice: z.number().nonnegative(),
    taxRate: z.number().nonnegative().default(16.00),
    condition: z.enum(['ACCEPTABLE', 'DAMAGED', 'EXPIRED', 'WRONG_ITEM', 'MISSING_COMPONENTS']),
    disposition: z.enum(['RESTOCK', 'QUARANTINE', 'SCRAP', 'RETURN_TO_SUPPLIER']),
    batchId: z.string().optional(),
    serialNumbers: z.array(z.string()).optional(),
    notes: z.string().optional(),
  })).min(1),
  notes: z.string().optional(),
});

const updateSalesReturnSchema = z.object({
  status: z.enum(['DRAFT', 'PENDING_INSPECTION', 'INSPECTED', 'APPROVED', 'REJECTED', 'RESTOCKED', 'QUARANTINED', 'CANCELLED']).optional(),
  receivedAt: z.string().datetime().optional().nullable(),
  inspectedAt: z.string().datetime().optional().nullable(),
  inspectedBy: z.string().optional().nullable(),
  notes: z.string().optional().nullable(),
});

const inspectSalesReturnSchema = z.object({
  lines: z.array(z.object({
    id: z.string().uuid(),
    condition: z.enum(['ACCEPTABLE', 'DAMAGED', 'EXPIRED', 'WRONG_ITEM', 'MISSING_COMPONENTS']),
    disposition: z.enum(['RESTOCK', 'QUARANTINE', 'SCRAP', 'RETURN_TO_SUPPLIER']),
    restockQuantity: z.number().nonnegative().default(0),
    quarantineQuantity: z.number().nonnegative().default(0),
    scrapQuantity: z.number().nonnegative().default(0),
    notes: z.string().optional(),
  })).min(1),
  inspectedBy: z.string().uuid(),
});

const linkCreditNoteSchema = z.object({
  creditNoteId: z.string().uuid(),
});

const returnQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(200).default(50),
  status: z.enum(['DRAFT', 'PENDING_INSPECTION', 'INSPECTED', 'APPROVED', 'REJECTED', 'RESTOCKED', 'QUARANTINED', 'CANCELLED']).optional(),
  customerId: z.string().uuid().optional(),
  salesOrderId: z.string().uuid().optional(),
  salesInvoiceId: z.string().uuid().optional(),
  shipmentId: z.string().uuid().optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
  search: z.string().optional(),
});

const returnParamsSchema = z.object({
  id: z.string().uuid(),
});

// Helper: generate return number (must be called inside transaction)
async function generateReturnNumber(tx: Prisma.TransactionClient, organizationId: string, attempt = 0): Promise<string> {
  const today = new Date();
  const prefix = `RET-${today.getFullYear()}-`;
  const lastReturn = await tx.salesReturn.findFirst({
    where: {
      organizationId,
      returnNumber: { startsWith: prefix },
    },
    orderBy: { returnNumber: 'desc' },
    select: { returnNumber: true },
  });

  let sequence = 1 + attempt;
  if (lastReturn) {
    const lastSeq = parseInt(lastReturn.returnNumber.replace(prefix, ''), 10);
    if (!isNaN(lastSeq)) sequence = lastSeq + 1 + attempt;
  }

  return `${prefix}${sequence.toString().padStart(4, '0')}`;
}

// Helper: calculate totals from lines
function calculateTotals(lines: any[]): { totalAmount: Prisma.Decimal; taxAmount: Prisma.Decimal } {
  let total = ZERO;
  let tax = ZERO;
  for (const line of lines) {
    const lineTotal = dec(line.unitPrice).times(line.quantity);
    total = total.plus(lineTotal);
    const lineTax = lineTotal.times(dec(line.taxRate).div(100));
    tax = tax.plus(lineTax);
  }
  return { totalAmount: total, taxAmount: tax };
}

// POST /api/sales-returns — Create sales return
router.post(
  '/',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER'),
  validateBody(createSalesReturnSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;
    const data = req.body;

    // Validate that at least one reference document is provided
    if (!data.salesOrderId && !data.salesInvoiceId && !data.shipmentId) {
      throw new AppError(400, 'MISSING_REFERENCE', 'At least one of salesOrderId, salesInvoiceId, or shipmentId must be provided');
    }

    // Validate references exist and belong to the same customer
    if (data.salesOrderId) {
      const so = await prisma.salesOrder.findFirst({
        where: { id: data.salesOrderId, organizationId },
        select: { id: true, customerId: true, warehouseId: true },
      });
      if (!so) throw new AppError(404, 'NOT_FOUND', 'Sales order not found');
      if (so.customerId !== data.customerId) {
        throw new AppError(400, 'CUSTOMER_MISMATCH', 'Sales order customer does not match return customer');
      }
    }

    if (data.salesInvoiceId) {
      const si = await prisma.salesInvoice.findFirst({
        where: { id: data.salesInvoiceId, organizationId },
        select: { id: true, customerId: true },
      });
      if (!si) throw new AppError(404, 'NOT_FOUND', 'Sales invoice not found');
      if (si.customerId !== data.customerId) {
        throw new AppError(400, 'CUSTOMER_MISMATCH', 'Sales invoice customer does not match return customer');
      }
    }

    if (data.shipmentId) {
      const sh = await prisma.shipment.findFirst({
        where: { id: data.shipmentId, organizationId },
        include: { salesOrder: { select: { customerId: true } } },
      });
      if (!sh) throw new AppError(404, 'NOT_FOUND', 'Shipment not found');
      if (sh.salesOrder.customerId !== data.customerId) {
        throw new AppError(400, 'CUSTOMER_MISMATCH', 'Shipment customer does not match return customer');
      }
    }

    // Validate customer belongs to organization
    const customer = await prisma.customer.findFirst({
      where: { id: data.customerId, organizationId },
      select: { id: true },
    });
    if (!customer) throw new AppError(404, 'NOT_FOUND', 'Customer not found in this organization');

    // Validate warehouse belongs to organization
    const warehouse = await prisma.warehouse.findFirst({
      where: { id: data.warehouseId, branch: { organizationId } },
    });
    if (!warehouse) throw new AppError(404, 'NOT_FOUND', 'Warehouse not found in this organization');

    // Validate products exist and belong to organization (deduplicated)
    const uniqueProductIds = Array.from(new Set(data.lines.map((l: any) => l.productId))) as string[];
    const products = await prisma.product.findMany({
      where: { id: { in: uniqueProductIds }, organizationId },
      select: { id: true },
    });
    if (products.length !== uniqueProductIds.length) {
      throw new AppError(400, 'INVALID_PRODUCT', 'One or more products not found in this organization');
    }

    // Validate line references if provided
    if (data.salesOrderId) {
      const soLineIds = Array.from(new Set(
        data.lines.filter((l: any) => l.salesOrderLineId).map((l: any) => l.salesOrderLineId)
      )) as string[];
      if (soLineIds.length > 0) {
        const soLines = await prisma.salesOrderItem.findMany({
          where: { id: { in: soLineIds }, salesOrderId: data.salesOrderId },
          select: { id: true },
        });
        if (soLines.length !== soLineIds.length) {
          throw new AppError(400, 'INVALID_ORDER_LINE', 'One or more sales order lines do not belong to the referenced order');
        }
      }
    }

    if (data.salesInvoiceId) {
      const siLineIds = Array.from(new Set(
        data.lines.filter((l: any) => l.salesInvoiceLineId).map((l: any) => l.salesInvoiceLineId)
      )) as string[];
      if (siLineIds.length > 0) {
        const siLines = await prisma.salesInvoiceItem.findMany({
          where: { id: { in: siLineIds }, salesInvoiceId: data.salesInvoiceId },
          select: { id: true },
        });
        if (siLines.length !== siLineIds.length) {
          throw new AppError(400, 'INVALID_INVOICE_LINE', 'One or more sales invoice lines do not belong to the referenced invoice');
        }
      }
    }

    // Validate return quantities do not exceed eligible original sales quantities
    const requestedByProduct = new Map<string, Prisma.Decimal>();
    for (const line of data.lines) {
      const prev = requestedByProduct.get(line.productId) ?? ZERO;
      requestedByProduct.set(line.productId, prev.plus(dec(line.quantity)));
    }

    for (const [productId, reqQty] of requestedByProduct.entries()) {
      let eligibleTotal: Prisma.Decimal | null = null;
      let alreadyReturned = ZERO;

      if (data.salesInvoiceId) {
        const siItems = await prisma.salesInvoiceItem.findMany({
          where: { salesInvoiceId: data.salesInvoiceId, productId },
          select: { quantity: true },
        });
        if (siItems.length === 0) {
          throw new AppError(400, 'INVALID_PRODUCT', `Product ${productId} is not on the referenced sales invoice`);
        }
        eligibleTotal = siItems.reduce((sum, item) => sum.plus(item.quantity), ZERO);
        const prevReturns = await prisma.salesReturnLine.aggregate({
          where: {
            productId,
            return: {
              organizationId,
              salesInvoiceId: data.salesInvoiceId,
              status: { notIn: ['CANCELLED', 'REJECTED'] },
            },
          },
          _sum: { quantity: true },
        });
        alreadyReturned = dec(prevReturns._sum.quantity ?? 0);
      } else if (data.shipmentId) {
        const shLines = await prisma.shipmentLine.findMany({
          where: { shipmentId: data.shipmentId, productId },
          select: { quantity: true },
        });
        if (shLines.length === 0) {
          throw new AppError(400, 'INVALID_PRODUCT', `Product ${productId} is not on the referenced shipment`);
        }
        eligibleTotal = shLines.reduce((sum, item) => sum.plus(item.quantity), ZERO);
        const prevReturns = await prisma.salesReturnLine.aggregate({
          where: {
            productId,
            return: {
              organizationId,
              shipmentId: data.shipmentId,
              status: { notIn: ['CANCELLED', 'REJECTED'] },
            },
          },
          _sum: { quantity: true },
        });
        alreadyReturned = dec(prevReturns._sum.quantity ?? 0);
      } else if (data.salesOrderId) {
        const soItems = await prisma.salesOrderItem.findMany({
          where: { salesOrderId: data.salesOrderId, productId },
          select: { quantity: true },
        });
        if (soItems.length === 0) {
          throw new AppError(400, 'INVALID_PRODUCT', `Product ${productId} is not on the referenced sales order`);
        }
        eligibleTotal = soItems.reduce((sum, item) => sum.plus(item.quantity), ZERO);
        const prevReturns = await prisma.salesReturnLine.aggregate({
          where: {
            productId,
            return: {
              organizationId,
              salesOrderId: data.salesOrderId,
              status: { notIn: ['CANCELLED', 'REJECTED'] },
            },
          },
          _sum: { quantity: true },
        });
        alreadyReturned = dec(prevReturns._sum.quantity ?? 0);
      }

      if (eligibleTotal !== null) {
        const remainingEligible = eligibleTotal.minus(alreadyReturned);
        if (reqQty.greaterThan(remainingEligible)) {
          throw new AppError(
            400,
            'EXCEEDS_ELIGIBLE_QUANTITY',
            `Return quantity (${reqQty.toString()}) exceeds eligible remaining quantity (${remainingEligible.toString()}) for product ${productId}`
          );
        }
      }
    }

    const { totalAmount, taxAmount } = calculateTotals(data.lines);

    let salesReturn: any;
    const maxAttempts = 3;
    for (let attempt = 0; attempt < maxAttempts; attempt++) {
      try {
        salesReturn = await prisma.$transaction(async (tx) => {
          const returnNumber = await generateReturnNumber(tx, organizationId, attempt);
          const created = await tx.salesReturn.create({
            data: {
              organizationId,
              returnNumber,
              salesOrderId: data.salesOrderId ?? null,
              salesInvoiceId: data.salesInvoiceId ?? null,
              shipmentId: data.shipmentId ?? null,
              customerId: data.customerId,
              warehouseId: data.warehouseId,
              reason: data.reason,
              status: 'DRAFT',
              totalAmount,
              taxAmount,
              notes: data.notes ?? null,
              createdBy: userId,
            },
          });

          await tx.salesReturnLine.createMany({
            data: data.lines.map((line: any) => ({
              returnId: created.id,
              salesOrderLineId: line.salesOrderLineId ?? null,
              salesInvoiceLineId: line.salesInvoiceLineId ?? null,
              productId: line.productId,
              quantity: line.quantity,
              unitPrice: line.unitPrice,
              taxRate: line.taxRate,
              condition: line.condition,
              disposition: line.disposition,
              batchId: line.batchId ?? null,
              serialNumbers: line.serialNumbers ?? [],
              notes: line.notes ?? null,
            })),
          });

          await recordAudit(tx, {
            organizationId,
            userId,
            action: 'CREATE',
            entityType: 'SalesReturn',
            entityId: created.id,
            changes: { returnNumber, totalAmount: totalAmount.toString(), lineCount: data.lines.length },
          });

          await emitDomainEvent(tx, {
            organizationId,
            eventType: 'sales_return.created',
            aggregateType: 'SalesReturn',
            aggregateId: created.id,
            payload: { returnNumber, returnId: created.id },
          });

          return created;
        });
        break;
      } catch (err: any) {
        const isUniqueCollision =
          err instanceof Prisma.PrismaClientKnownRequestError && err.code === 'P2002';
        if (!isUniqueCollision || attempt === maxAttempts - 1) throw err;
      }
    }

    res.status(201).json({ data: salesReturn, message: `Sales return ${salesReturn.returnNumber} created` });
  })
);

// GET /api/sales-returns — List sales returns
router.get(
  '/',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER', 'FINANCE_MANAGER', 'ACCOUNTANT', 'EXECUTIVE'),
  validateQuery(returnQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const organizationId = req.user!.organizationId;
    const { page, limit, status, customerId, salesOrderId, salesInvoiceId, shipmentId, fromDate, toDate, search } = req.query as any;

    const where: Prisma.SalesReturnWhereInput = { organizationId };

    if (status) where.status = status;
    if (customerId) where.customerId = customerId;
    if (salesOrderId) where.salesOrderId = salesOrderId;
    if (salesInvoiceId) where.salesInvoiceId = salesInvoiceId;
    if (shipmentId) where.shipmentId = shipmentId;
    if (fromDate || toDate) {
      where.createdAt = {};
      if (fromDate) where.createdAt.gte = new Date(fromDate);
      if (toDate) where.createdAt.lte = new Date(toDate);
    }
    if (search) {
      where.OR = [
        { returnNumber: { contains: search, mode: 'insensitive' } },
        { reason: { contains: search, mode: 'insensitive' } },
        { customer: { name: { contains: search, mode: 'insensitive' } } },
      ];
    }

    const [returns, total] = await Promise.all([
      prisma.salesReturn.findMany({
        where,
        orderBy: { createdAt: 'desc' },
        skip: (page - 1) * limit,
        take: limit,
        include: {
          customer: { select: { id: true, name: true, customerCode: true } },
          warehouse: { select: { id: true, name: true, code: true } },
          salesOrder: { select: { id: true, orderNumber: true } },
          salesInvoice: { select: { id: true, invoiceNumber: true } },
          shipment: { select: { id: true, shipmentNumber: true } },
          creditNote: { select: { id: true, creditNoteNumber: true, status: true } },
          _count: { select: { lines: true } },
        },
      }),
      prisma.salesReturn.count({ where }),
    ]);

    res.json({
      data: returns,
      pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
    });
  })
);

// GET /api/sales-returns/:id — Get sales return by ID
router.get(
  '/:id',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER', 'FINANCE_MANAGER', 'ACCOUNTANT', 'EXECUTIVE'),
  validateParams(returnParamsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;

    const salesReturn = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
      include: {
        customer: { select: { id: true, name: true, customerCode: true, email: true, phone: true } },
        warehouse: { select: { id: true, name: true, code: true } },
        salesOrder: { select: { id: true, orderNumber: true } },
        salesInvoice: { select: { id: true, invoiceNumber: true } },
        shipment: { select: { id: true, shipmentNumber: true } },
        creditNote: { select: { id: true, creditNoteNumber: true, status: true, totalAmount: true, taxAmount: true } },
        lines: {
          include: {
            product: { select: { id: true, sku: true, name: true, isBatchTracked: true, isSerialTracked: true } },
          },
        },
      },
    });

    if (!salesReturn) {
      throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    }

    res.json({ data: salesReturn });
  })
);

// PATCH /api/sales-returns/:id — Update sales return (status, notes, dates)
router.patch(
  '/:id',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER'),
  validateParams(returnParamsSchema),
  validateBody(updateSalesReturnSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;
    const data = req.body;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
    });

    if (!existing) {
      throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    }

    // Disallow workflow status bypass via PATCH; only REJECTED is permitted from PENDING_INSPECTION or INSPECTED
    if (data.status && data.status !== existing.status) {
      const canReject =
        data.status === 'REJECTED' &&
        (existing.status === 'PENDING_INSPECTION' || existing.status === 'INSPECTED');
      if (!canReject) {
        throw new AppError(
          400,
          'INVALID_STATUS_TRANSITION',
          `Cannot change status from ${existing.status} to ${data.status} via PATCH; use dedicated lifecycle endpoints`
        );
      }
    }

    const updated = await prisma.$transaction(async (tx) => {
      const ret = await tx.salesReturn.update({
        where: { id },
        data: {
          ...data,
          receivedAt: data.receivedAt ? new Date(data.receivedAt) : undefined,
          inspectedAt: data.inspectedAt ? new Date(data.inspectedAt) : undefined,
          updatedAt: new Date(),
        },
      });

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'UPDATE',
        entityType: 'SalesReturn',
        entityId: id,
        changes: data,
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.updated',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: { changes: data },
      });

      return ret;
    });

    res.json({ data: updated, message: 'Sales return updated' });
  })
);

// POST /api/sales-returns/:id/submit — Submit for inspection
router.post(
  '/:id/submit',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'SALES_REP', 'INVENTORY_MANAGER'),
  validateParams(returnParamsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
      include: { lines: true },
    });

    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    if (existing.status !== 'DRAFT') throw new AppError(400, 'INVALID_STATUS', 'Only draft returns can be submitted for inspection');

    const updated = await prisma.$transaction(async (tx) => {
      const ret = await tx.salesReturn.update({
        where: { id },
        data: { status: 'PENDING_INSPECTION', updatedAt: new Date() },
      });

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'SUBMIT',
        entityType: 'SalesReturn',
        entityId: id,
        changes: { previousStatus: 'DRAFT', newStatus: 'PENDING_INSPECTION' },
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.submitted',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: { previousStatus: 'DRAFT', newStatus: 'PENDING_INSPECTION' },
      });

      return ret;
    });

    res.json({ data: updated, message: 'Sales return submitted for inspection' });
  })
);

// POST /api/sales-returns/:id/inspect — Record inspection results
router.post(
  '/:id/inspect',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'INVENTORY_MANAGER', 'FINANCE_MANAGER'),
  validateParams(returnParamsSchema),
  validateBody(inspectSalesReturnSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;
    const { lines, inspectedBy } = req.body;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
      include: { lines: true },
    });

    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    if (existing.status !== 'PENDING_INSPECTION' && existing.status !== 'INSPECTED') {
      throw new AppError(400, 'INVALID_STATUS', `Cannot inspect a return in ${existing.status} status`);
    }

    // Validate all lines belong to this return
    const returnLineIds = existing.lines.map((l) => l.id);
    const inputLineIds = lines.map((l: any) => l.id);
    if (!inputLineIds.every((lid: string) => returnLineIds.includes(lid))) {
      throw new AppError(400, 'INVALID_LINES', 'One or more line IDs do not belong to this return');
    }

    const updated = await prisma.$transaction(async (tx) => {
      // Update return status
      const ret = await tx.salesReturn.update({
        where: { id },
        data: {
          status: 'INSPECTED',
          inspectedAt: new Date(),
          inspectedBy,
          updatedAt: new Date(),
        },
      });

      // Update each line with inspection results
      for (const line of lines) {
        await tx.salesReturnLine.update({
          where: { id: line.id },
          data: {
            condition: line.condition,
            disposition: line.disposition,
            restockQuantity: line.restockQuantity,
            quarantineQuantity: line.quarantineQuantity,
            scrapQuantity: line.scrapQuantity,
            notes: line.notes ?? null,
          },
        });
      }

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'INSPECT',
        entityType: 'SalesReturn',
        entityId: id,
        changes: { inspectedBy, lineCount: lines.length },
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.inspected',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: { inspectedBy, lineCount: lines.length },
      });

      return ret;
    });

    res.json({ data: updated, message: 'Inspection recorded' });
  })
);

// POST /api/sales-returns/:id/approve — Approve return and create inventory movements
router.post(
  '/:id/approve',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER', 'FINANCE_MANAGER'),
  validateParams(returnParamsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
      include: {
        lines: { include: { product: true } },
        warehouse: true,
      },
    });

    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    if (existing.status === 'APPROVED') {
      const existingMovements = await prisma.stockMovement.findMany({
        where: {
          organizationId,
          referenceDocument: {
            in: existing.lines.map((l) => `idem:return-restock-${existing.id}-${l.id}`),
          },
        },
        select: { id: true },
      });
      res.json({
        data: existing,
        meta: { inventoryMovements: existingMovements.map((m) => m.id) },
        message: 'Sales return already approved (idempotent replay)',
      });
      return;
    }
    if (existing.status !== 'INSPECTED') throw new AppError(400, 'INVALID_STATUS', 'Return must be inspected before approval');
    if (existing.lines.length === 0) throw new AppError(400, 'NO_LINES', 'Cannot approve return with no lines');

    // Validate that each line has disposition quantities that sum to line quantity
    for (const line of existing.lines) {
      const total = dec(line.restockQuantity).plus(line.quarantineQuantity).plus(line.scrapQuantity);
      if (!total.equals(line.quantity)) {
        throw new AppError(400, 'QUANTITY_MISMATCH', `Line ${line.id}: disposition quantities (${total.toString()}) must equal return quantity (${line.quantity.toString()})`);
      }
    }

    const result = await prisma.$transaction(async (tx) => {
      const inventoryMovements: any[] = [];
      let totalQuarantined = ZERO;
      let totalScrapped = ZERO;

      // Create RETURN stock movements for restocked items using product costPrice
      for (const line of existing.lines) {
        const unitCost = dec(line.product.costPrice ?? 0);

        if (line.restockQuantity.greaterThan(0)) {
          const movement = await inventoryService.createStockMovement(tx, {
            organizationId,
            productId: line.productId,
            warehouseId: existing.warehouseId,
            movementType: 'RETURN',
            quantity: line.restockQuantity,
            unitCost,
            referenceDocument: `SalesReturn:${existing.returnNumber}`,
            notes: `Restock from return ${existing.returnNumber}, line ${line.id}`,
            createdBy: userId,
            idempotencyKey: `return-restock-${existing.id}-${line.id}`,
          });
          inventoryMovements.push(movement.movement);
        }

        // Quarantine items: increment quantityQuarantined without inflating sellable quantityOnHand
        if (line.quarantineQuantity.greaterThan(0)) {
          totalQuarantined = totalQuarantined.plus(line.quarantineQuantity);
          await tx.warehouseStock.upsert({
            where: {
              productId_warehouseId: {
                productId: line.productId,
                warehouseId: existing.warehouseId,
              },
            },
            create: {
              productId: line.productId,
              warehouseId: existing.warehouseId,
              quantityOnHand: ZERO,
              quantityReserved: ZERO,
              quantityInTransit: ZERO,
              quantityQuarantined: line.quarantineQuantity,
            },
            update: {
              quantityQuarantined: { increment: line.quarantineQuantity },
            },
          });
        }

        // Scrap items: tracked in audit/domain event without corrupting warehouse quantityOnHand
        if (line.scrapQuantity.greaterThan(0)) {
          totalScrapped = totalScrapped.plus(line.scrapQuantity);
        }
      }

      // Update return status
      const updated = await tx.salesReturn.update({
        where: { id },
        data: {
          status: 'APPROVED',
          receivedAt: existing.receivedAt ?? new Date(),
          updatedAt: new Date(),
        },
      });

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'APPROVE',
        entityType: 'SalesReturn',
        entityId: id,
        changes: {
          movementCount: inventoryMovements.length,
          quarantinedQuantity: totalQuarantined.toString(),
          scrappedQuantity: totalScrapped.toString(),
        },
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.approved',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: {
          movementCount: inventoryMovements.length,
          quarantinedQuantity: totalQuarantined.toString(),
          scrappedQuantity: totalScrapped.toString(),
        },
      });

      return { return: updated, inventoryMovements };
    });

    res.json({
      data: result.return,
      meta: { inventoryMovements: result.inventoryMovements.map((m) => m.id) },
      message: 'Sales return approved and inventory movements created',
    });
  })
);

// POST /api/sales-returns/:id/link-credit-note — Link existing credit note
router.post(
  '/:id/link-credit-note',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'ACCOUNTANT'),
  validateParams(returnParamsSchema),
  validateBody(linkCreditNoteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;
    const { creditNoteId } = req.body;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
      include: { creditNote: true },
    });

    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    if (existing.creditNoteId === creditNoteId) {
      res.json({
        data: existing,
        message: `Credit note ${existing.creditNote?.creditNoteNumber ?? creditNoteId} already linked (idempotent replay)`,
      });
      return;
    }
    if (existing.creditNoteId) throw new AppError(409, 'ALREADY_LINKED', 'Return already linked to a different credit note');

    const creditNote = await prisma.creditNote.findFirst({
      where: { id: creditNoteId, organizationId },
      include: { salesInvoice: { select: { customerId: true } } },
    });

    if (!creditNote) throw new AppError(404, 'NOT_FOUND', 'Credit note not found');
    if (creditNote.salesInvoice.customerId !== existing.customerId) {
      throw new AppError(400, 'CUSTOMER_MISMATCH', 'Credit note customer does not match return customer');
    }

    const updated = await prisma.$transaction(async (tx) => {
      const ret = await tx.salesReturn.update({
        where: { id },
        data: { creditNoteId, updatedAt: new Date() },
      });

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'LINK_CREDIT_NOTE',
        entityType: 'SalesReturn',
        entityId: id,
        changes: { creditNoteId, creditNoteNumber: creditNote.creditNoteNumber },
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.credit_note_linked',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: { creditNoteId, creditNoteNumber: creditNote.creditNoteNumber },
      });

      return ret;
    });

    res.json({ data: updated, message: `Credit note ${creditNote.creditNoteNumber} linked to return` });
  })
);

// POST /api/sales-returns/:id/cancel — Cancel return
router.post(
  '/:id/cancel',
  authorize('SUPER_ADMIN', 'ADMIN', 'SALES_MANAGER'),
  validateParams(returnParamsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { id } = req.params;
    const organizationId = req.user!.organizationId;
    const userId = req.user!.userId;

    const existing = await prisma.salesReturn.findFirst({
      where: { id, organizationId },
    });

    if (!existing) throw new AppError(404, 'NOT_FOUND', 'Sales return not found');
    if (existing.status === 'CANCELLED') throw new AppError(400, 'ALREADY_CANCELLED', 'Return already cancelled');
    if (
      existing.status === 'APPROVED' ||
      existing.status === 'RESTOCKED' ||
      existing.status === 'QUARANTINED' ||
      existing.status === 'REJECTED'
    ) {
      throw new AppError(400, 'CANNOT_CANCEL', `Cannot cancel a return in ${existing.status} status`);
    }

    const updated = await prisma.$transaction(async (tx) => {
      const ret = await tx.salesReturn.update({
        where: { id },
        data: { status: 'CANCELLED', updatedAt: new Date() },
      });

      await recordAudit(tx, {
        organizationId,
        userId,
        action: 'CANCEL',
        entityType: 'SalesReturn',
        entityId: id,
        changes: { previousStatus: existing.status },
      });

      await emitDomainEvent(tx, {
        organizationId,
        eventType: 'sales_return.cancelled',
        aggregateType: 'SalesReturn',
        aggregateId: id,
        payload: { previousStatus: existing.status },
      });

      return ret;
    });

    res.json({ data: updated, message: 'Sales return cancelled' });
  })
);

export default router;
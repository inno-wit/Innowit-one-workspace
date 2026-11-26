import { Router, Response } from 'express';
import { prisma } from '../prisma';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { validateBody, validateQuery, validateParams } from '../middleware/validation';
import { z } from 'zod';
import { authenticateToken, AuthenticatedRequest, authorize } from '../middleware/auth';
import { Decimal } from '@prisma/client/runtime/library';
import * as productionService from '../services/production/productionService';

const router = Router();

// Zod schemas
const createProductionOrderSchema = z.object({
  bomId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  orderNumber: z.string().min(1).max(50),
  plannedQty: z.number().positive(),
  priority: z.number().int().nonnegative().optional(),
  startDate: z.string().optional(),
  dueDate: z.string().optional(),
  notes: z.string().optional(),
});

const issueMaterialsSchema = z.object({
  issues: z.array(z.object({
    materialIssueId: z.string().uuid(),
    quantity: z.number().positive(),
    unitCost: z.number().nonnegative().optional(),
    issueMethod: z.enum(['MANUAL', 'BACKFLUSH', 'PREFLUSH']),
    batchId: z.string().optional(),
    serialNumbers: z.array(z.string()).optional(),
    expiryDate: z.string().optional(),
  })).min(1),
});

const reportOutputSchema = z.object({
  outputs: z.array(z.object({
    productId: z.string().uuid(),
    quantity: z.number().positive(),
    unitCost: z.number().nonnegative(),
    qualityStatus: z.enum(['PASS', 'FAIL', 'REWORK']),
    batchId: z.string().optional(),
    serialNumbers: z.array(z.string()).optional(),
    expiryDate: z.string().optional(),
  })).min(1),
});

const updateOperationStatusSchema = z.object({
  operations: z.array(z.object({
    operationId: z.string().uuid(),
    status: z.enum(['PENDING', 'IN_PROGRESS', 'COMPLETED', 'SKIPPED']),
    actualStartTime: z.string().optional(),
    actualEndTime: z.string().optional(),
    completedQty: z.number().nonnegative().optional(),
    scrapQty: z.number().nonnegative().optional(),
    assignedTo: z.string().uuid().optional(),
  })).min(1),
});

const productionOrderQuerySchema = z.object({
  page: z.coerce.number().positive().default(1),
  limit: z.coerce.number().positive().max(100).default(20),
  status: z.enum(['PLANNED', 'RELEASED', 'IN_PROGRESS', 'COMPLETED', 'CLOSED', 'CANCELLED']).optional(),
  productId: z.string().uuid().optional(),
  fromDate: z.string().optional(),
  toDate: z.string().optional(),
});

/**
 * GET /api/production/orders - List production orders
 */
router.get(
  '/orders',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'),
  validateQuery(productionOrderQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { page = 1, limit = 20, status, productId, fromDate, toDate } = req.query as any;

    const where: any = { organizationId };
    if (status) where.status = status;
    if (productId) where.productId = productId;
    if (fromDate) where.createdAt = { ...where.createdAt, gte: new Date(fromDate as string) };
    if (toDate) where.createdAt = { ...where.createdAt, lte: new Date(toDate as string) };

    const [orders, total] = await Promise.all([
      prisma.productionOrder.findMany({
        where,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        orderBy: { createdAt: 'desc' },
        include: {
          bom: { include: { product: true } },
          product: true,
          warehouse: true,
          materialIssues: { include: { product: true } },
          outputs: { include: { product: true } },
          operations: { include: { workCenter: true, bomOperation: true } },
        },
      }),
      prisma.productionOrder.count({ where }),
    ]);

    res.json({
      success: true,
      data: orders,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
    });
  })
);

/**
 * GET /api/production/orders/:id - Get production order by ID
 */
router.get(
  '/orders/:id',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const order = await prisma.productionOrder.findFirst({
      where: { id: req.params.id, organizationId },
      include: {
        bom: { include: { product: true, lines: { include: { product: true } }, operations: { include: { workCenter: true } } } },
        product: true,
        warehouse: true,
        materialIssues: { include: { product: true, warehouse: true } },
        outputs: { include: { product: true, warehouse: true } },
        operations: { include: { workCenter: true, bomOperation: true } },
      },
    });

    if (!order) throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');

    res.json({ success: true, data: order });
  })
);

/**
 * POST /api/production/orders - Create production order from BOM
 */
router.post(
  '/orders',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateBody(createProductionOrderSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const input = {
      ...req.body,
      organizationId,
      plannedQty: new Decimal(req.body.plannedQty),
      startDate: req.body.startDate ? new Date(req.body.startDate) : undefined,
      dueDate: req.body.dueDate ? new Date(req.body.dueDate) : undefined,
      createdBy: userId,
    };

    const result = await prisma.$transaction(async (tx) => {
      return productionService.createProductionOrder(tx, input);
    });

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/release - Release production order
 */
router.post(
  '/orders/:id/release',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;

    const result = await prisma.$transaction(async (tx) => {
      return productionService.releaseProductionOrder(tx, {
        organizationId,
        productionOrderId: req.params.id,
        releasedBy: userId,
      });
    });

    res.json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/issue-materials - Issue materials to production
 */
router.post(
  '/orders/:id/issue-materials',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(issueMaterialsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { issues } = req.body;

    const input = {
      organizationId,
      productionOrderId: req.params.id,
      issues: issues.map((issue: any) => ({
        ...issue,
        quantity: new Decimal(issue.quantity),
        unitCost: issue.unitCost ? new Decimal(issue.unitCost) : undefined,
      })),
      issuedBy: userId,
    };

    const result = await prisma.$transaction(async (tx) => {
      return productionService.issueMaterialsToProduction(tx, input);
    });

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/report-output - Report production output
 */
router.post(
  '/orders/:id/report-output',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(reportOutputSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const { outputs } = req.body;

    const input = {
      organizationId,
      productionOrderId: req.params.id,
      outputs: outputs.map((output: any) => ({
        ...output,
        quantity: new Decimal(output.quantity),
        unitCost: new Decimal(output.unitCost),
        expiryDate: output.expiryDate ? new Date(output.expiryDate) : undefined,
      })),
      completedBy: userId,
    };

    const result = await prisma.$transaction(async (tx) => {
      return productionService.reportProductionOutput(tx, input);
    });

    res.status(201).json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/update-operations - Update operation status
 */
router.post(
  '/orders/:id/update-operations',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(updateOperationStatusSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { operations } = req.body;

    const input = {
      organizationId,
      productionOrderId: req.params.id,
      operations: operations.map((op: any) => ({
        ...op,
        completedQty: op.completedQty ? new Decimal(op.completedQty) : undefined,
        scrapQty: op.scrapQty ? new Decimal(op.scrapQty) : undefined,
        actualStartTime: op.actualStartTime ? new Date(op.actualStartTime) : undefined,
        actualEndTime: op.actualEndTime ? new Date(op.actualEndTime) : undefined,
      })),
    };

    const result = await prisma.$transaction(async (tx) => {
      return productionService.updateOperationStatus(tx, input);
    });

    res.json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/complete - Complete production order
 */
router.post(
  '/orders/:id/complete',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;

    const result = await prisma.$transaction(async (tx) => {
      return productionService.completeProductionOrder(tx, {
        organizationId,
        productionOrderId: req.params.id,
        completedBy: userId,
      });
    });

    res.json({ success: true, data: result });
  })
);

/**
 * POST /api/production/orders/:id/close - Close production order
 */
router.post(
  '/orders/:id/close',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;

    const result = await prisma.$transaction(async (tx) => {
      return productionService.closeProductionOrder(tx, {
        organizationId,
        productionOrderId: req.params.id,
        closedBy: userId,
      });
    });

    res.json({ success: true, data: result });
  })
);

/**
 * GET /api/production/boms - List BOMs
 */
router.get(
  '/boms',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'),
  validateQuery(z.object({
    page: z.coerce.number().positive().default(1),
    limit: z.coerce.number().positive().max(100).default(20),
    productId: z.string().uuid().optional(),
    isActive: z.coerce.boolean().optional(),
  })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { page = 1, limit = 20, productId, isActive } = req.query as any;

    const where: any = { organizationId };
    if (productId) where.productId = productId;
    if (isActive !== undefined) where.isActive = isActive;

    const [boms, total] = await Promise.all([
      prisma.bOM.findMany({
        where,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        orderBy: { createdAt: 'desc' },
        include: { product: true, lines: { include: { product: true } }, operations: { include: { workCenter: true } } },
      }),
      prisma.bOM.count({ where }),
    ]);

    res.json({
      success: true,
      data: boms,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
    });
  })
);

/**
 * GET /api/production/boms/:id - Get BOM by ID
 */
router.get(
  '/boms/:id',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const bom = await prisma.bOM.findFirst({
      where: { id: req.params.id, organizationId },
      include: { product: true, lines: { include: { product: true } }, operations: { include: { workCenter: true } } },
    });

    if (!bom) throw new AppError(404, 'BOM_NOT_FOUND', 'Bill of Materials not found');

    res.json({ success: true, data: bom });
  })
);

/**
 * POST /api/production/boms - Create BOM
 */
router.post(
  '/boms',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateBody(z.object({
    productId: z.string().uuid(),
    version: z.string().optional(),
    name: z.string().min(1).max(255),
    description: z.string().optional(),
    isActive: z.boolean().optional(),
    effectiveFrom: z.string().optional(),
    effectiveTo: z.string().optional(),
    lines: z.array(z.object({
      productId: z.string().uuid(),
      quantity: z.number().positive(),
      unitOfMeasure: z.string().optional(),
      scrapRate: z.number().nonnegative().optional(),
      lineNumber: z.number().int().positive(),
      isPhantom: z.boolean().optional(),
      notes: z.string().optional(),
    })).min(1),
    operations: z.array(z.object({
      operationNumber: z.number().int().positive(),
      name: z.string().min(1).max(255),
      description: z.string().optional(),
      workCenterId: z.string().uuid().optional(),
      setupTimeMinutes: z.number().nonnegative().optional(),
      runTimeMinutes: z.number().nonnegative().optional(),
      quantityPerCycle: z.number().int().positive().optional(),
      isOutsourced: z.boolean().optional(),
    })).optional(),
  })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { lines, operations, ...bomData } = req.body;

    const bom = await prisma.bOM.create({
      data: {
        ...bomData,
        organizationId,
        effectiveFrom: bomData.effectiveFrom ? new Date(bomData.effectiveFrom) : new Date(),
        effectiveTo: bomData.effectiveTo ? new Date(bomData.effectiveTo) : null,
        lines: {
          create: lines.map((line: any, index: number) => ({
            ...line,
            quantity: new Decimal(line.quantity),
            scrapRate: new Decimal(line.scrapRate || 0),
            lineNumber: line.lineNumber || index + 1,
          })),
        },
        operations: {
          create: operations?.map((op: any) => ({
            ...op,
            setupTimeMinutes: new Decimal(op.setupTimeMinutes || 0),
            runTimeMinutes: new Decimal(op.runTimeMinutes || 0),
          })) || [],
        },
      },
      include: { product: true, lines: { include: { product: true } }, operations: { include: { workCenter: true } } },
    });

    res.status(201).json({ success: true, data: bom });
  })
);

/**
 * GET /api/production/work-centers - List work centers
 */
router.get(
  '/work-centers',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'),
  validateQuery(z.object({
    page: z.coerce.number().positive().default(1),
    limit: z.coerce.number().positive().max(100).default(20),
    isActive: z.coerce.boolean().optional(),
  })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const { page = 1, limit = 20, isActive } = req.query as any;

    const where: any = { organizationId };
    if (isActive !== undefined) where.isActive = isActive;

    const [workCenters, total] = await Promise.all([
      prisma.workCenter.findMany({
        where,
        skip: (Number(page) - 1) * Number(limit),
        take: Number(limit),
        orderBy: { createdAt: 'desc' },
        include: { operations: true },
      }),
      prisma.workCenter.count({ where }),
    ]);

    res.json({
      success: true,
      data: workCenters,
      pagination: { page: Number(page), limit: Number(limit), total, pages: Math.ceil(total / Number(limit)) },
    });
  })
);

/**
 * POST /api/production/work-centers - Create work center
 */
router.post(
  '/work-centers',
  authenticateToken,
  authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'),
  validateBody(z.object({
    code: z.string().min(1).max(50),
    name: z.string().min(1).max(255),
    description: z.string().optional(),
    capacityPerDay: z.number().nonnegative().optional(),
    costPerHour: z.number().nonnegative(),
    isActive: z.boolean().optional(),
  })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const input = {
      ...req.body,
      organizationId,
      capacityPerDay: new Decimal(req.body.capacityPerDay || 480),
      costPerHour: new Decimal(req.body.costPerHour),
    };

    const workCenter = await prisma.workCenter.create({ data: input });
    res.status(201).json({ success: true, data: workCenter });
  })
);

export default router;

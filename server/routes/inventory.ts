import { Router, Response } from 'express';
import { z } from 'zod';
import { Prisma, ReservationSource, StockMovementType } from '@prisma/client';
import { prisma } from '../prisma';
import { authenticateToken, AuthenticatedRequest, authorize, UserRole } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validation';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import * as inventoryService from '../services/inventory/inventoryService';
import { IDEMPOTENCY_CONSTRAINTS, withIdempotencyRecovery } from '../utils/idempotency-recovery';

const router = Router();

const createStockMovementSchema = z.object({
  productId: z.string().uuid('Invalid product ID'),
  warehouseId: z.string().uuid('Invalid warehouse ID'),
  movementType: z.enum(['RECEIPT', 'ISSUE', 'TRANSFER', 'ADJUSTMENT', 'RETURN']),
  quantity: z.number().positive('Quantity must be positive'),
  unitCost: z.number().nonnegative('Unit cost must be non-negative'),
  referenceDocument: z.string().optional(),
  notes: z.string().optional(),
  idempotencyKey: z.string().optional(),
});

const movementParamsSchema = z.object({
  id: z.string().uuid('Invalid movement ID'),
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  productId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  movementType: z.enum(['RECEIPT', 'ISSUE', 'TRANSFER', 'ADJUSTMENT', 'RETURN']).optional(),
  fromDate: z.string().datetime().optional(),
  toDate: z.string().datetime().optional(),
});

// GET /api/inventory/movements
router.get('/movements', authenticateToken, validateQuery(listQuerySchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { page, limit, productId, warehouseId, movementType, fromDate, toDate } = req.query as any;
  const skip = (page - 1) * limit;

  const where: any = {
    product: { organizationId: req.user!.organizationId },
  };

  // Non-admin users can only see movements in their branch's warehouses
  const crossBranchRoles: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'];
  if (!crossBranchRoles.includes(req.user!.role)) {
    where.warehouse = { branchId: req.user!.branchId };
  } else if (warehouseId) {
    where.warehouseId = warehouseId;
  }

  if (productId) where.productId = productId;
  if (movementType) where.movementType = movementType;
  if (fromDate || toDate) {
    where.timestamp = {};
    if (fromDate) where.timestamp.gte = new Date(fromDate);
    if (toDate) where.timestamp.lte = new Date(toDate);
  }

  const [movements, total] = await Promise.all([
    prisma.stockMovement.findMany({
      where,
      skip,
      take: limit,
      orderBy: { timestamp: 'desc' },
      include: {
        product: { select: { id: true, sku: true, name: true } },
        warehouse: { 
          select: { id: true, name: true, code: true, branch: { select: { id: true, name: true } } } 
        },
      },
    }),
    prisma.stockMovement.count({ where }),
  ]);

  res.json({
    data: movements,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}));

// GET /api/inventory/movements/:id
router.get('/movements/:id', authenticateToken, validateParams(movementParamsSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;

  const movement = await prisma.stockMovement.findUnique({
    where: { id },
    include: {
      product: { select: { id: true, sku: true, name: true, organizationId: true } },
      warehouse: { 
        select: { id: true, name: true, code: true, branch: { select: { id: true, name: true, organizationId: true } } } 
      },
    },
  });

  if (!movement) {
    throw new AppError(404, 'NOT_FOUND', 'Stock movement not found');
  }

  if (movement.product.organizationId !== req.user!.organizationId) {
    throw new AppError(403, 'FORBIDDEN', 'Access denied');
  }

  const crossBranchRoles: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'];
  if (!crossBranchRoles.includes(req.user!.role) && movement.warehouse.branch.organizationId !== req.user!.organizationId) {
    throw new AppError(403, 'FORBIDDEN', 'Access denied');
  }

  res.json({ data: movement });
}));

// POST /api/inventory/movements (Create stock movement via inventoryService)
router.post('/movements', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'), validateBody(createStockMovementSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const data = req.body;
  if (data.movementType === 'TRANSFER') {
    throw new AppError(400, 'INVALID_TYPE', 'Use transfer endpoint for transfers');
  }

  // Check branch access for warehouse
  const warehouse = await prisma.warehouse.findUnique({
    where: { id: data.warehouseId },
    include: { branch: true },
  });
  if (!warehouse || warehouse.branch.organizationId !== req.user!.organizationId) {
    throw new AppError(404, 'NOT_FOUND', 'Warehouse not found');
  }
  const crossBranchRoles: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'];
  if (!crossBranchRoles.includes(req.user!.role) && warehouse.branchId !== req.user!.branchId) {
    throw new AppError(403, 'FORBIDDEN', 'Access denied to this warehouse');
  }

  const movementInput = {
    organizationId: req.user!.organizationId,
    productId: data.productId,
    warehouseId: data.warehouseId,
    movementType: data.movementType as StockMovementType,
    quantity: new Prisma.Decimal(data.quantity),
    unitCost: data.unitCost !== undefined ? new Prisma.Decimal(data.unitCost) : undefined,
    referenceDocument: data.referenceDocument,
    notes: data.notes,
    idempotencyKey: data.idempotencyKey,
    createdBy: req.user!.userId,
  };

  const result = await withIdempotencyRecovery(
    prisma,
    data.idempotencyKey ? IDEMPOTENCY_CONSTRAINTS.STOCK_MOVEMENT : null,
    (tx) => inventoryService.createStockMovement(tx, movementInput),
    (recoveryTx) => inventoryService.createStockMovement(recoveryTx, movementInput)
  );

  res.status(201).json({ data: result.movement, stockLevel: result.stockLevel });
}));

// POST /api/inventory/transfer (Transfer stock between warehouses via inventoryService)
router.post('/transfer', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER'), validateBody(z.object({
  productId: z.string().uuid(),
  fromWarehouseId: z.string().uuid(),
  toWarehouseId: z.string().uuid(),
  quantity: z.number().positive(),
  unitCost: z.number().nonnegative().optional(),
  referenceDocument: z.string().optional(),
  notes: z.string().optional(),
  idempotencyKey: z.string().optional(),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { productId, fromWarehouseId, toWarehouseId, quantity, unitCost, referenceDocument, notes, idempotencyKey } = req.body;

  const transferInput = {
    organizationId: req.user!.organizationId,
    productId,
    fromWarehouseId,
    toWarehouseId,
    quantity: new Prisma.Decimal(quantity),
    unitCost: unitCost !== undefined ? new Prisma.Decimal(unitCost) : undefined,
    referenceDocument,
    notes,
    idempotencyKey,
    createdBy: req.user!.userId,
  };

  const result = await withIdempotencyRecovery(
    prisma,
    idempotencyKey ? IDEMPOTENCY_CONSTRAINTS.STOCK_TRANSFER_OPERATION : null,
    (tx) => inventoryService.transferStock(tx, transferInput),
    (recoveryTx) => inventoryService.transferStock(recoveryTx, transferInput)
  );

  res.status(201).json({ data: { outMovement: result.outMovement, inMovement: result.inMovement }, fromStockLevel: result.fromStockLevel, toStockLevel: result.toStockLevel });
}));

// GET /api/inventory/stock-levels (Current stock across all warehouses)
router.get('/stock-levels', authenticateToken, validateQuery(z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(50),
  productId: z.string().uuid().optional(),
  warehouseId: z.string().uuid().optional(),
  lowStock: z.coerce.boolean().optional(),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { page, limit, productId, warehouseId, lowStock } = req.query as any;
  const skip = (page - 1) * limit;

  const where: any = {
    product: { organizationId: req.user!.organizationId },
  };

  if (productId) where.productId = productId;
  if (warehouseId) where.warehouseId = warehouseId;
  if (lowStock) {
    where.quantityOnHand = { lte: prisma.warehouseStock.fields.productId }; // This needs raw query
  }

  const crossBranchRoles: UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'];
  if (!crossBranchRoles.includes(req.user!.role)) {
    where.warehouse = { branchId: req.user!.branchId };
  }

  const [stockLevels, total] = await Promise.all([
    prisma.warehouseStock.findMany({
      where,
      skip,
      take: limit,
      orderBy: { quantityOnHand: 'asc' },
      include: {
        product: { select: { id: true, sku: true, name: true, reorderLevel: true, costPrice: true, sellingPrice: true } },
        warehouse: { select: { id: true, name: true, code: true, branch: { select: { id: true, name: true } } } },
      },
    }),
    prisma.warehouseStock.count({ where }),
  ]);

  res.json({
    data: stockLevels,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit),
    },
  });
}));

// POST /api/inventory/reserve
router.post('/reserve', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'SALES_MANAGER'), validateBody(z.object({
  sourceType: z.nativeEnum(ReservationSource),
  sourceDocumentId: z.string().uuid(),
  sourceLineId: z.string().uuid().optional(),
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
  binId: z.string().uuid().optional(),
  quantity: z.number().positive(),
  idempotencyKey: z.string().optional(),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { sourceType, sourceDocumentId, sourceLineId, productId, warehouseId, binId, quantity, idempotencyKey } = req.body;
  const reserveInput = {
    organizationId: req.user!.organizationId,
    sourceType,
    sourceDocumentId,
    sourceLineId,
    productId,
    warehouseId,
    binId,
    quantity: new Prisma.Decimal(quantity),
    idempotencyKey,
  };

  const result = await withIdempotencyRecovery(
    prisma,
    idempotencyKey ? IDEMPOTENCY_CONSTRAINTS.RESERVATION : null,
    (tx) => inventoryService.reserveStock(tx, reserveInput),
    (recoveryTx) => inventoryService.reserveStock(recoveryTx, reserveInput)
  );
  res.status(201).json({ data: result });
}));

// POST /api/inventory/reservations/:id/release
router.post('/reservations/:id/release', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'SALES_MANAGER'), validateParams(z.object({ id: z.string().uuid() })), validateBody(z.object({
  releaseReason: z.string().min(1),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    return inventoryService.releaseReservation(tx, {
      organizationId: req.user!.organizationId,
      reservationId: req.params.id,
      releasedBy: req.user!.userId,
      releaseReason: req.body.releaseReason,
    });
  });
  res.json({ data: result });
}));

// GET /api/inventory/valuation
router.get('/valuation', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'FINANCE_MANAGER', 'ACCOUNTANT'), validateQuery(z.object({
  productId: z.string().uuid(),
  warehouseId: z.string().uuid(),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { productId, warehouseId } = req.query as { productId: string; warehouseId: string };
  const result = await prisma.$transaction(async (tx) => {
    return inventoryService.getValuation(tx, productId, warehouseId, req.user!.organizationId);
  });
  res.json({ data: result });
}));

// POST /api/inventory/reorder-suggestions/generate
router.post('/reorder-suggestions/generate', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'INVENTORY_MANAGER', 'PROCUREMENT_OFFICER'), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const result = await prisma.$transaction(async (tx) => {
    return inventoryService.generateReorderSuggestions(tx, req.user!.organizationId);
  });
  res.status(201).json({ data: result });
}));

export default router;
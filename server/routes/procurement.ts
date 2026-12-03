import { Router, Response } from 'express';
import { InspectionStatus } from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';
import { z } from 'zod';
import { prisma } from '../prisma';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { validateBody, validateParams } from '../middleware/validation';
import { authenticateToken, authorize, AuthenticatedRequest } from '../middleware/auth';
import * as procurementService from '../services/procurement/procurementService';
import { IDEMPOTENCY_CONSTRAINTS, withIdempotencyRecovery } from '../utils/idempotency-recovery';

const router = Router();

// ── Authentication required on all routes ──
router.use(authenticateToken);

// ── Zod schemas ───────────────────────────────────────────────────────────────

const idParamSchema = z.object({
  id: z.string().uuid(),
});

const rfqIdParamSchema = z.object({
  rfqId: z.string().uuid(),
});

const createRequisitionSchema = z.object({
  branchId: z.string().uuid().optional(),
  requiredDate: z.string().min(1),
  notes: z.string().optional(),
  departmentId: z.string().uuid().optional(),
  items: z
    .array(
      z.object({
        productId: z.string().uuid().optional(),
        description: z.string().min(1),
        quantity: z.number().positive(),
        uom: z.string().min(1).optional(),
        estimatedUnitCost: z.number().nonnegative(),
      })
    )
    .min(1),
});

const createRFQSchema = z.object({
  requisitionId: z.string().uuid(),
  issuedDate: z.string().min(1),
  closingDate: z.string().min(1),
  terms: z.string().optional(),
});

const submitQuoteSchema = z.object({
  supplierId: z.string().uuid(),
  quoteNumber: z.string().optional(),
  validUntil: z.string().min(1),
  paymentTerms: z.number().int().nonnegative().optional(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        rfqItemId: z.string().uuid(),
        unitPrice: z.number().nonnegative(),
        taxRate: z.number().nonnegative().optional(),
        notes: z.string().optional(),
      })
    )
    .min(1),
});

const awardRFQSchema = z.object({
  quoteId: z.string().uuid(),
  branchId: z.string().uuid().optional(),
  selectionReason: z.string().optional(),
  orderDate: z.string().optional(),
});

const createGRNSchema = z.object({
  branchId: z.string().uuid().optional(),
  purchaseOrderId: z.string().uuid(),
  supplierId: z.string().uuid(),
  receivedDate: z.string().min(1),
  warehouseId: z.string().uuid(),
  notes: z.string().optional(),
  items: z
    .array(
      z.object({
        purchaseOrderItemId: z.string().uuid().optional(),
        productId: z.string().uuid(),
        orderedQty: z.number().nonnegative(),
        receivedQty: z.number().positive(),
        acceptedQty: z.number().nonnegative(),
        rejectedQty: z.number().nonnegative(),
        unitCost: z.number().nonnegative(),
        landedCost: z.number().nonnegative().optional(),
        batchId: z.string().optional(),
        serialNumbers: z.array(z.string()).optional(),
        expiryDate: z.string().optional(),
        binId: z.string().uuid().optional(),
      })
    )
    .min(1),
});

const approveGRNSchema = z.object({
  itemApprovals: z
    .array(
      z.object({
        grnItemId: z.string().uuid(),
        acceptedQty: z.number().nonnegative(),
        rejectedQty: z.number().nonnegative(),
        inspectionStatus: z.nativeEnum(InspectionStatus),
        rejectionReason: z.string().optional(),
      })
    )
    .min(1),
});

const threeWayMatchSchema = z.object({
  supplierBillId: z.string().uuid(),
  purchaseOrderId: z.string().uuid(),
  grnId: z.string().uuid(),
  priceTolerance: z.number().nonnegative().optional(),
  qtyTolerance: z.number().nonnegative().optional(),
});

// ── Requisition routes ────────────────────────────────────────────────────────

router.get(
  '/requisitions',
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const requisitions = await prisma.purchaseRequisition.findMany({
      where: { organizationId },
      include: { items: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: requisitions });
  })
);

router.post(
  '/requisitions',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER', 'EMPLOYEE'),
  validateBody(createRequisitionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId, branchId: userBranchId } = req.user!;
    const branchId = req.body.branchId ?? userBranchId;
    if (!branchId) {
      throw new AppError(400, 'BRANCH_REQUIRED', 'branchId is required');
    }

    const result = await prisma.$transaction((tx) =>
      procurementService.createPurchaseRequisition(tx, {
        organizationId,
        branchId,
        requestedById: userId,
        requiredDate: new Date(req.body.requiredDate),
        notes: req.body.notes,
        departmentId: req.body.departmentId,
        items: req.body.items.map((item: any) => ({
          productId: item.productId,
          description: item.description,
          quantity: new Decimal(item.quantity),
          uom: item.uom,
          estimatedUnitCost: new Decimal(item.estimatedUnitCost),
        })),
      })
    );

    res.status(201).json({ success: true, data: result.requisition });
  })
);

router.post(
  '/requisitions/:id/submit',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER', 'EMPLOYEE'),
  validateParams(idParamSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.submitRequisition(tx, {
        organizationId,
        requisitionId: req.params.id as string,
        submittedById: userId,
      })
    );
    res.json({ success: true, data: result.requisition });
  })
);

router.post(
  '/requisitions/:id/approve',
  authorize('SUPER_ADMIN', 'ADMIN', 'EXECUTIVE', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER'),
  validateParams(idParamSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.approveRequisition(tx, {
        organizationId,
        requisitionId: req.params.id as string,
        approvedById: userId,
      })
    );
    res.json({ success: true, data: result.requisition });
  })
);

// ── RFQ & Quote routes ────────────────────────────────────────────────────────

router.get(
  '/rfqs',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const rfqs = await prisma.rFQ.findMany({
      where: { organizationId },
      include: { items: true, quotes: { include: { supplier: true } } },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: rfqs });
  })
);

router.post(
  '/rfqs',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER'),
  validateBody(createRFQSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.createRFQ(tx, {
        organizationId,
        requisitionId: req.body.requisitionId,
        issuedDate: new Date(req.body.issuedDate),
        closingDate: new Date(req.body.closingDate),
        terms: req.body.terms,
        createdById: userId,
      })
    );
    res.status(201).json({ success: true, data: result.rfq });
  })
);

router.post(
  '/rfqs/:id/issue',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER'),
  validateParams(idParamSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.issueRFQ(tx, {
        organizationId,
        rfqId: req.params.id as string,
        issuedById: userId,
      })
    );
    res.json({ success: true, data: result.rfq });
  })
);

router.get(
  '/rfqs/:id/quotes',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER'),
  validateParams(idParamSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const rfq = await prisma.rFQ.findFirst({
      where: { id: req.params.id as string, organizationId },
      include: { quotes: { include: { items: true, supplier: true } } },
    });
    if (!rfq) {
      throw new AppError(404, 'NOT_FOUND', 'RFQ not found');
    }
    res.json({ success: true, data: rfq.quotes });
  })
);

router.post(
  '/rfqs/:rfqId/quotes',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER'),
  validateParams(rfqIdParamSchema),
  validateBody(submitQuoteSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.submitSupplierQuote(tx, {
        organizationId,
        rfqId: req.params.rfqId as string,
        supplierId: req.body.supplierId,
        quoteNumber: req.body.quoteNumber,
        validUntil: new Date(req.body.validUntil),
        paymentTerms: req.body.paymentTerms,
        notes: req.body.notes,
        items: req.body.items.map((item: any) => ({
          rfqItemId: item.rfqItemId,
          unitPrice: new Decimal(item.unitPrice),
          taxRate: item.taxRate !== undefined ? new Decimal(item.taxRate) : undefined,
          notes: item.notes,
        })),
      })
    );
    res.status(201).json({ success: true, data: result.quote });
  })
);

router.post(
  '/rfqs/:id/award',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER'),
  validateParams(idParamSchema),
  validateBody(awardRFQSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId, branchId: userBranchId } = req.user!;
    const branchId = req.body.branchId ?? userBranchId;
    if (!branchId) {
      throw new AppError(400, 'BRANCH_REQUIRED', 'branchId is required');
    }

    const result = await prisma.$transaction((tx) =>
      procurementService.awardRFQ(tx, {
        organizationId,
        branchId,
        rfqId: req.params.id as string,
        quoteId: req.body.quoteId,
        awardedById: userId,
        selectionReason: req.body.selectionReason,
        orderDate: req.body.orderDate ? new Date(req.body.orderDate) : undefined,
      })
    );
    res.status(201).json({ success: true, data: result.purchaseOrder });
  })
);

// ── GRN & Three-Way Match routes ──────────────────────────────────────────────

router.get(
  '/grns',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER'),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId } = req.user!;
    const grns = await prisma.goodsReceiptNote.findMany({
      where: { organizationId },
      include: { items: true, supplier: true, purchaseOrder: true },
      orderBy: { createdAt: 'desc' },
    });
    res.json({ success: true, data: grns });
  })
);

router.post(
  '/grns',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER'),
  validateBody(createGRNSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId, branchId: userBranchId } = req.user!;
    const branchId = req.body.branchId ?? userBranchId;
    if (!branchId) {
      throw new AppError(400, 'BRANCH_REQUIRED', 'branchId is required');
    }

    const result = await prisma.$transaction((tx) =>
      procurementService.createGRN(tx, {
        organizationId,
        branchId,
        purchaseOrderId: req.body.purchaseOrderId,
        supplierId: req.body.supplierId,
        receivedDate: new Date(req.body.receivedDate),
        receivedById: userId,
        warehouseId: req.body.warehouseId,
        notes: req.body.notes,
        items: req.body.items.map((item: any) => ({
          purchaseOrderItemId: item.purchaseOrderItemId,
          productId: item.productId,
          orderedQty: new Decimal(item.orderedQty),
          receivedQty: new Decimal(item.receivedQty),
          acceptedQty: new Decimal(item.acceptedQty),
          rejectedQty: new Decimal(item.rejectedQty),
          unitCost: new Decimal(item.unitCost),
          landedCost: item.landedCost !== undefined ? new Decimal(item.landedCost) : undefined,
          batchId: item.batchId,
          serialNumbers: item.serialNumbers,
          expiryDate: item.expiryDate ? new Date(item.expiryDate) : undefined,
          binId: item.binId,
        })),
      })
    );
    res.status(201).json({ success: true, data: result });
  })
);

router.post(
  '/grns/:id/approve',
  authorize('SUPER_ADMIN', 'ADMIN', 'PROCUREMENT_OFFICER', 'INVENTORY_MANAGER'),
  validateParams(idParamSchema),
  validateBody(approveGRNSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const result = await prisma.$transaction((tx) =>
      procurementService.approveGRN(tx, {
        organizationId,
        grnId: req.params.id as string,
        inspectedById: userId,
        itemApprovals: req.body.itemApprovals.map((a: any) => ({
          grnItemId: a.grnItemId,
          acceptedQty: new Decimal(a.acceptedQty),
          rejectedQty: new Decimal(a.rejectedQty),
          inspectionStatus: a.inspectionStatus,
          rejectionReason: a.rejectionReason,
        })),
      })
    );
    res.json({ success: true, data: result.grn });
  })
);

router.post(
  '/three-way-match',
  authorize('SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'ACCOUNTANT', 'PROCUREMENT_OFFICER'),
  validateBody(threeWayMatchSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const { organizationId, userId } = req.user!;
    const matchInput = {
      organizationId,
      supplierBillId: req.body.supplierBillId,
      purchaseOrderId: req.body.purchaseOrderId,
      grnId: req.body.grnId,
      performedById: userId,
      priceTolerance:
        req.body.priceTolerance !== undefined ? new Decimal(req.body.priceTolerance) : undefined,
      qtyTolerance:
        req.body.qtyTolerance !== undefined ? new Decimal(req.body.qtyTolerance) : undefined,
    };

    const result = await withIdempotencyRecovery(
      prisma,
      IDEMPOTENCY_CONSTRAINTS.THREE_WAY_MATCH,
      (tx) => procurementService.runThreeWayMatch(tx, matchInput),
      (recoveryTx) => procurementService.runThreeWayMatch(recoveryTx, matchInput)
    );
    res.status(201).json({ success: true, data: result });
  })
);

export default router;

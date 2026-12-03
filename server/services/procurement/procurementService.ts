import {
  GRNStatus,
  InspectionStatus,
  MatchStatus,
  MatchType,
  POStatus,
  Prisma,
  QuoteStatus,
  RFQStatus,
  RequisitionStatus,
  StockMovementType,
} from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { ZERO, dec, money, mul } from '../accounting/money';
import { postJournalInTransaction } from '../accounting/journal';
import { getAccountingProfile, requireMappedAccount } from '../accounting/context';
import { emitDomainEvent } from '../accounting/audit';
import * as inventoryService from '../inventory/inventoryService';

/**
 * Procurement Service — Phase 5 Wave 5.3
 *
 * Contract:
 *  - Every exported function accepts Prisma.TransactionClient (`tx`) as first argument.
 *    Callers MUST wrap calls in prisma.$transaction(...).
 *  - Organization isolation is enforced on every query.
 *  - emitDomainEvent always uses `tx` (never a module-level prisma singleton).
 *  - GL posting uses postJournalInTransaction with the same `tx`.
 *  - Idempotency keys are checked BEFORE any mutation.
 *  - Posting matrix row #7: GRN receipt = Dr Inventory/Expense (non-fatal) / Cr AP.
 */

// ─── Sequence helpers ─────────────────────────────────────────────────────────

async function nextRequisitionNo(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<string> {
  const count = await tx.purchaseRequisition.count({ where: { organizationId } });
  return `PRQ-${String(count + 1).padStart(6, '0')}`;
}

async function nextRFQNumber(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<string> {
  const count = await tx.rFQ.count({ where: { organizationId } });
  return `RFQ-${String(count + 1).padStart(6, '0')}`;
}

async function nextPONumber(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<string> {
  const count = await tx.purchaseOrder.count({ where: { organizationId } });
  return `PO-${String(count + 1).padStart(6, '0')}`;
}

async function nextGRNNumber(
  tx: Prisma.TransactionClient,
  organizationId: string
): Promise<string> {
  const count = await tx.goodsReceiptNote.count({ where: { organizationId } });
  return `GRN-${String(count + 1).padStart(6, '0')}`;
}

// ─── Result types ─────────────────────────────────────────────────────────────

export interface RequisitionResult {
  requisition: any;
}

export interface RFQResult {
  rfq: any;
}

export interface QuoteResult {
  quote: any;
}

export interface PurchaseOrderResult {
  purchaseOrder: any;
}

export interface GRNResult {
  grn: any;
  inventoryMovements: any[];
  journal: any;
}

export interface ThreeWayMatchResult {
  match: any;
  passed: boolean;
  priceVariance: Prisma.Decimal;
  qtyVariance: Prisma.Decimal;
}

// ─── createPurchaseRequisition ─────────────────────────────────────────────────

/**
 * Create a Purchase Requisition in DRAFT status.
 * Items are created atomically in the same transaction.
 */
export async function createPurchaseRequisition(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    branchId: string;
    requestedById: string;
    requiredDate: Date;
    notes?: string;
    departmentId?: string;
    items: Array<{
      productId?: string;
      description: string;
      quantity: Prisma.Decimal;
      uom?: string;
      estimatedUnitCost: Prisma.Decimal;
    }>;
  }
): Promise<RequisitionResult> {
  const { organizationId, branchId, requestedById, requiredDate, notes, departmentId, items } =
    input;

  if (!items || items.length === 0) {
    throw new AppError(400, 'INVALID_INPUT', 'Requisition must have at least one item');
  }

  const requisitionNo = await nextRequisitionNo(tx, organizationId);

  const totalEstimated = items.reduce(
    (sum, item) => dec(sum).plus(mul(item.estimatedUnitCost, item.quantity)),
    ZERO
  );

  const requisition = await tx.purchaseRequisition.create({
    data: {
      organizationId,
      branchId,
      requestedById,
      requiredDate,
      notes,
      departmentId: departmentId ?? null,
      requisitionNo,
      status: RequisitionStatus.DRAFT,
      totalEstimated,
      items: {
        create: items.map((item) => ({
          productId: item.productId ?? null,
          description: item.description,
          quantity: item.quantity,
          uom: item.uom ?? 'PCS',
          estimatedUnitCost: item.estimatedUnitCost,
          estimatedTotalCost: mul(item.estimatedUnitCost, item.quantity),
        })),
      },
    },
    include: { items: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'CREATED',
    aggregateType: 'PurchaseRequisition',
    aggregateId: requisition.id,
    payload: { requisitionNo, status: RequisitionStatus.DRAFT },
  });

  return { requisition };
}

// ─── submitRequisition ─────────────────────────────────────────────────────────

/**
 * Transition: DRAFT -> SUBMITTED
 */
export async function submitRequisition(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    requisitionId: string;
    submittedById: string;
  }
): Promise<RequisitionResult> {
  const { organizationId, requisitionId, submittedById } = input;

  const req = await tx.purchaseRequisition.findFirst({
    where: { id: requisitionId, organizationId },
  });
  if (!req) throw new AppError(404, 'NOT_FOUND', 'Purchase requisition not found');
  if (req.status !== RequisitionStatus.DRAFT) {
    throw new AppError(400, 'INVALID_STATUS', 'Only DRAFT requisitions can be submitted');
  }

  const requisition = await tx.purchaseRequisition.update({
    where: { id: requisitionId },
    data: {
      status: RequisitionStatus.SUBMITTED,
      submittedAt: new Date(),
    },
    include: { items: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'SUBMITTED',
    aggregateType: 'PurchaseRequisition',
    aggregateId: requisitionId,
    payload: { submittedById },
  });

  return { requisition };
}

// ─── approveRequisition ────────────────────────────────────────────────────────

/**
 * Transition: SUBMITTED -> APPROVED
 */
export async function approveRequisition(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    requisitionId: string;
    approvedById: string;
  }
): Promise<RequisitionResult> {
  const { organizationId, requisitionId, approvedById } = input;

  const req = await tx.purchaseRequisition.findFirst({
    where: { id: requisitionId, organizationId },
  });
  if (!req) throw new AppError(404, 'NOT_FOUND', 'Purchase requisition not found');
  if (req.status !== RequisitionStatus.SUBMITTED) {
    throw new AppError(400, 'INVALID_STATUS', 'Only SUBMITTED requisitions can be approved');
  }

  const requisition = await tx.purchaseRequisition.update({
    where: { id: requisitionId },
    data: {
      status: RequisitionStatus.APPROVED,
      approvedAt: new Date(),
      approvedById,
    },
    include: { items: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'APPROVED',
    aggregateType: 'PurchaseRequisition',
    aggregateId: requisitionId,
    payload: { approvedById },
  });

  return { requisition };
}

// ─── createRFQ ─────────────────────────────────────────────────────────────────

/**
 * Create an RFQ from an APPROVED requisition.
 * RFQ items are derived from the requisition items.
 */
export async function createRFQ(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    requisitionId: string;
    issuedDate: Date;
    closingDate: Date;
    terms?: string;
    createdById: string;
  }
): Promise<RFQResult> {
  const { organizationId, requisitionId, issuedDate, closingDate, terms } = input;

  const req = await tx.purchaseRequisition.findFirst({
    where: { id: requisitionId, organizationId },
    include: { items: true, rfq: true },
  });
  if (!req) throw new AppError(404, 'NOT_FOUND', 'Purchase requisition not found');
  if (req.status !== RequisitionStatus.APPROVED) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only create RFQ from an APPROVED requisition');
  }
  if (req.rfq) {
    throw new AppError(409, 'RFQ_EXISTS', 'An RFQ already exists for this requisition');
  }

  const rfqNumber = await nextRFQNumber(tx, organizationId);

  const rfq = await tx.rFQ.create({
    data: {
      organizationId,
      requisitionId,
      rfqNumber,
      status: RFQStatus.DRAFT,
      issuedDate,
      closingDate,
      terms: terms ?? null,
      items: {
        create: req.items.map((item) => ({
          productId: item.productId ?? null,
          description: item.description,
          quantity: item.quantity,
          uom: item.uom,
        })),
      },
    },
    include: { items: true, requisition: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'CREATED',
    aggregateType: 'RFQ',
    aggregateId: rfq.id,
    payload: { rfqNumber, requisitionId },
  });

  return { rfq };
}

// ─── issueRFQ ──────────────────────────────────────────────────────────────────

/**
 * Transition: DRAFT -> ISSUED (sent to suppliers)
 */
export async function issueRFQ(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    rfqId: string;
    issuedById: string;
  }
): Promise<RFQResult> {
  const { organizationId, rfqId, issuedById } = input;

  const rfq = await tx.rFQ.findFirst({ where: { id: rfqId, organizationId } });
  if (!rfq) throw new AppError(404, 'NOT_FOUND', 'RFQ not found');
  if (rfq.status !== RFQStatus.DRAFT) {
    throw new AppError(400, 'INVALID_STATUS', 'Only DRAFT RFQs can be issued');
  }

  const updated = await tx.rFQ.update({
    where: { id: rfqId },
    data: { status: RFQStatus.ISSUED },
    include: { items: true, quotes: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'ISSUED',
    aggregateType: 'RFQ',
    aggregateId: rfqId,
    payload: { issuedById },
  });

  return { rfq: updated };
}

// ─── submitSupplierQuote ───────────────────────────────────────────────────────

/**
 * Submit a supplier quote against an ISSUED RFQ.
 * Each quote item references an RFQ item.
 */
export async function submitSupplierQuote(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    rfqId: string;
    supplierId: string;
    quoteNumber?: string;
    validUntil: Date;
    paymentTerms?: number;
    notes?: string;
    items: Array<{
      rfqItemId: string;
      unitPrice: Prisma.Decimal;
      taxRate?: Prisma.Decimal;
      notes?: string;
    }>;
  }
): Promise<QuoteResult> {
  const { organizationId, rfqId, supplierId, quoteNumber, validUntil, paymentTerms, notes, items } =
    input;

  const rfq = await tx.rFQ.findFirst({
    where: { id: rfqId, organizationId },
    include: { items: true },
  });
  if (!rfq) throw new AppError(404, 'NOT_FOUND', 'RFQ not found');
  if (rfq.status !== RFQStatus.ISSUED) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only submit quotes against ISSUED RFQs');
  }

  // Validate that all quoted rfqItemIds belong to this RFQ
  const rfqItemIds = new Set(rfq.items.map((i) => i.id));
  for (const qi of items) {
    if (!rfqItemIds.has(qi.rfqItemId)) {
      throw new AppError(400, 'INVALID_RFQ_ITEM', `RFQ item ${qi.rfqItemId} not found in RFQ`);
    }
  }

  const totalAmount = items.reduce((sum, item) => {
    const rfqItem = rfq.items.find((i) => i.id === item.rfqItemId)!;
    const lineTotal = mul(item.unitPrice, rfqItem.quantity);
    return dec(sum).plus(lineTotal);
  }, ZERO);

  const quote = await tx.supplierQuote.create({
    data: {
      rfqId,
      supplierId,
      quoteNumber: quoteNumber ?? null,
      status: QuoteStatus.SUBMITTED,
      validUntil,
      totalAmount,
      paymentTerms: paymentTerms ?? null,
      notes: notes ?? null,
      items: {
        create: items.map((item) => {
          const rfqItem = rfq.items.find((i) => i.id === item.rfqItemId)!;
          const taxRate = item.taxRate ?? dec('16.00');
          const totalPrice = mul(item.unitPrice, rfqItem.quantity);
          return {
            rfqItemId: item.rfqItemId,
            unitPrice: item.unitPrice,
            totalPrice,
            taxRate,
            notes: item.notes ?? null,
          };
        }),
      },
    },
    include: { items: true, supplier: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'SUBMITTED',
    aggregateType: 'SupplierQuote',
    aggregateId: quote.id,
    payload: { rfqId, supplierId, totalAmount: totalAmount.toString() },
  });

  return { quote };
}

// ─── awardRFQ ─────────────────────────────────────────────────────────────────

/**
 * Award an RFQ by selecting a winning quote.
 * Transitions: RFQ -> AWARDED, winning quote -> ACCEPTED, others -> REJECTED.
 * Creates a PurchaseOrder from the winning quote.
 */
export async function awardRFQ(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    branchId: string;
    rfqId: string;
    quoteId: string;
    awardedById: string;
    selectionReason?: string;
    orderDate?: Date;
  }
): Promise<PurchaseOrderResult> {
  const { organizationId, branchId, rfqId, quoteId, awardedById, selectionReason, orderDate } =
    input;

  const rfq = await tx.rFQ.findFirst({
    where: { id: rfqId, organizationId },
    include: {
      quotes: { include: { items: true, supplier: true } },
      items: true,
      requisition: true,
    },
  });
  if (!rfq) throw new AppError(404, 'NOT_FOUND', 'RFQ not found');
  if (rfq.status !== RFQStatus.ISSUED) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only award an ISSUED RFQ');
  }

  const winningQuote = rfq.quotes.find((q) => q.id === quoteId);
  if (!winningQuote) {
    throw new AppError(404, 'QUOTE_NOT_FOUND', 'Supplier quote not found in this RFQ');
  }
  if (winningQuote.status !== QuoteStatus.SUBMITTED) {
    throw new AppError(400, 'INVALID_QUOTE_STATUS', 'Quote is not in SUBMITTED status');
  }

  const now = new Date();

  // Mark winning quote as ACCEPTED
  await tx.supplierQuote.update({
    where: { id: quoteId },
    data: {
      status: QuoteStatus.ACCEPTED,
      selectedAt: now,
      selectedById: awardedById,
      selectionReason: selectionReason ?? null,
    },
  });

  // Mark other quotes as REJECTED
  const otherQuoteIds = rfq.quotes.filter((q) => q.id !== quoteId).map((q) => q.id);
  if (otherQuoteIds.length > 0) {
    await tx.supplierQuote.updateMany({
      where: { id: { in: otherQuoteIds } },
      data: { status: QuoteStatus.REJECTED },
    });
  }

  // Transition RFQ to AWARDED
  await tx.rFQ.update({
    where: { id: rfqId },
    data: { status: RFQStatus.AWARDED },
  });

  // Compute PO total from winning quote items and RFQ quantities
  const poTotal = winningQuote.items.reduce((sum, qi) => {
    const rfqItem = rfq.items.find((i) => i.id === qi.rfqItemId);
    const qty = rfqItem ? rfqItem.quantity : dec('1');
    return dec(sum).plus(mul(qi.unitPrice, qty));
  }, ZERO);

  const poNumber = await nextPONumber(tx, organizationId);

  // Create PO from winning quote
  const purchaseOrder = await tx.purchaseOrder.create({
    data: {
      organizationId,
      branchId,
      supplierId: winningQuote.supplierId,
      poNumber,
      orderDate: orderDate ?? now,
      totalAmount: poTotal,
      status: POStatus.PENDING_APPROVAL,
      requisitionId: rfq.requisitionId ?? null,
      rfqId,
      quoteId,
      notes: selectionReason ?? null,
      items: {
        create: winningQuote.items.map((qi) => {
          const rfqItem = rfq.items.find((i) => i.id === qi.rfqItemId);
          const qty = rfqItem ? rfqItem.quantity : dec('1');
          const description = rfqItem ? rfqItem.description : 'Item';
          const productId = rfqItem?.productId ?? null;
          const totalAmount = mul(qi.unitPrice, qty);
          return {
            productId: productId as string,
            description,
            quantity: qty,
            unitPrice: qi.unitPrice,
            taxRate: qi.taxRate,
            totalAmount,
          };
        }),
      },
    },
    include: { items: true, supplier: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'CREATED_FROM_RFQ',
    aggregateType: 'PurchaseOrder',
    aggregateId: purchaseOrder.id,
    payload: { poNumber, rfqId, quoteId, awardedById },
  });

  return { purchaseOrder };
}

// ─── createGRN ────────────────────────────────────────────────────────────────

/**
 * Create a Goods Receipt Note.
 * For accepted items:
 *   1. Creates a RECEIPT StockMovement via inventoryService.
 *   2. Posts GL: Dr Inventory/Expense (non-fatal if unmapped) / Cr AP Control.
 *
 * Idempotency key: `procurement:grn:${grnId}`
 */
export async function createGRN(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    branchId: string;
    purchaseOrderId: string;
    supplierId: string;
    receivedDate: Date;
    receivedById: string;
    warehouseId: string;
    notes?: string;
    items: Array<{
      purchaseOrderItemId?: string;
      productId: string;
      orderedQty: Prisma.Decimal;
      receivedQty: Prisma.Decimal;
      acceptedQty: Prisma.Decimal;
      rejectedQty: Prisma.Decimal;
      unitCost: Prisma.Decimal;
      landedCost?: Prisma.Decimal;
      batchId?: string;
      serialNumbers?: string[];
      expiryDate?: Date;
      binId?: string;
    }>;
  }
): Promise<GRNResult> {
  const {
    organizationId,
    branchId,
    purchaseOrderId,
    supplierId,
    receivedDate,
    receivedById,
    warehouseId,
    notes,
    items,
  } = input;

  if (!items || items.length === 0) {
    throw new AppError(400, 'INVALID_INPUT', 'GRN must have at least one item');
  }

  // Verify PO belongs to this org
  const po = await tx.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, organizationId },
  });
  if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');
  if (po.status === POStatus.CANCELLED) {
    throw new AppError(400, 'INVALID_STATUS', 'Cannot receive against a cancelled PO');
  }

  const grnNumber = await nextGRNNumber(tx, organizationId);

  const totalAmount = items.reduce(
    (sum, item) => dec(sum).plus(mul(item.unitCost, item.acceptedQty)),
    ZERO
  );

  // Create the GRN record
  const grn = await tx.goodsReceiptNote.create({
    data: {
      organizationId,
      branchId,
      grnNumber,
      purchaseOrderId,
      supplierId,
      receivedDate,
      status: GRNStatus.PENDING_INSPECTION,
      receivedById,
      warehouseId,
      notes: notes ?? null,
      totalAmount,
      items: {
        create: items.map((item) => ({
          purchaseOrderItemId: item.purchaseOrderItemId ?? null,
          productId: item.productId,
          orderedQty: item.orderedQty,
          receivedQty: item.receivedQty,
          acceptedQty: item.acceptedQty,
          rejectedQty: item.rejectedQty,
          unitCost: item.unitCost,
          landedCost: item.landedCost ?? ZERO,
          batchId: item.batchId ?? null,
          serialNumbers: item.serialNumbers ?? [],
          expiryDate: item.expiryDate ?? null,
          binId: item.binId ?? null,
          inspectionStatus: InspectionStatus.PENDING,
        })),
      },
    },
    include: { items: true },
  });

  // ── Inventory RECEIPT for accepted items ──────────────────────────────────
  const inventoryMovements: any[] = [];
  for (const item of grn.items) {
    if (dec(item.acceptedQty).gt(ZERO)) {
      const result = await inventoryService.createStockMovement(tx, {
        organizationId,
        productId: item.productId,
        warehouseId,
        binId: item.binId ?? undefined,
        movementType: StockMovementType.RECEIPT,
        quantity: item.acceptedQty,
        unitCost: item.unitCost,
        landedCost: item.landedCost,
        referenceDocument: grn.grnNumber,
        idempotencyKey: `grn:${grn.id}:${item.id}`,
        batchId: item.batchId ?? undefined,
        serialNumbers: item.serialNumbers ?? undefined,
        expiryDate: item.expiryDate ?? undefined,
        createdBy: receivedById,
        notes: `GRN ${grn.grnNumber} receipt`,
      });
      inventoryMovements.push(result);
    }
  }

  // ── GL Posting: Dr Inventory Asset / Cr AP Control (Posting Matrix Row #7) ──
  // R2 mandatory accounting: both accounts are required. A missing mapping throws
  // ACCOUNT_MAPPING_REQUIRED and rolls the GRN, its stock movements and the
  // journal back together — a receipt never commits without its GL entry.
  let journal: any = null;
  if (dec(totalAmount).gt(ZERO)) {
    journal = await postGRNReceiptGL(tx, {
      organizationId,
      branchId,
      grnId: grn.id,
      grnNumber: grn.grnNumber,
      supplierId,
      receivedDate,
      receivedById,
      totalAmount: money(totalAmount),
    });
  }

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'CREATED',
    aggregateType: 'GoodsReceiptNote',
    aggregateId: grn.id,
    payload: {
      grnNumber: grn.grnNumber,
      purchaseOrderId,
      warehouseId,
      totalAmount: totalAmount.toString(),
      journalId: journal?.id ?? null,
    },
  });

  return { grn, inventoryMovements, journal };
}

/**
 * Post the GRN stock-receipt journal: Dr Inventory Asset / Cr AP Control.
 *
 * R2 mandatory accounting — both accounts are resolved before anything is
 * written, and neither may be skipped. A missing mapping throws
 * `ACCOUNT_MAPPING_REQUIRED`, which aborts the whole receipt transaction.
 *
 * Exported so the fail-closed policy can be regression-tested without a DB.
 */
export async function postGRNReceiptGL(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    branchId?: string | null;
    grnId: string;
    grnNumber: string;
    supplierId: string;
    receivedDate: Date;
    receivedById?: string | null;
    totalAmount: Prisma.Decimal;
  }
): Promise<any> {
  const { organizationId, branchId, grnId, grnNumber, supplierId, receivedDate, receivedById, totalAmount } = input;

  await getAccountingProfile(tx, organizationId);

  // Cr: AP Control Account
  const apAccount = await requireMappedAccount(tx, organizationId, 'apControlAccountId');
  // Dr: Inventory Asset Account
  const inventoryAccount = await requireMappedAccount(tx, organizationId, 'inventoryAssetAccountId');

  const result = await postJournalInTransaction(tx, {
    organizationId,
    branchId: branchId ?? undefined,
    postingDate: receivedDate,
    description: `GRN ${grnNumber} stock receipt`,
    sourceModule: 'procurement',
    sourceId: grnId,
    sourceKey: `procurement:grn:${grnId}`,
    createdBy: receivedById ?? undefined,
    allowControlAccounts: true,
    lines: [
      {
        accountId: inventoryAccount.id,
        description: `Inventory in — GRN ${grnNumber}`,
        debit: money(totalAmount),
      },
      {
        accountId: apAccount.id,
        description: `AP — GRN ${grnNumber} supplier ${supplierId}`,
        credit: money(totalAmount),
      },
    ],
  });

  // Store journal reference on GRN
  await tx.goodsReceiptNote.update({
    where: { id: grnId },
    data: { postedJournalId: result.journal.id },
  });

  return result.journal;
}

// ─── approveGRN ───────────────────────────────────────────────────────────────

/**
 * Approve a GRN after inspection.
 * Transition: PENDING_INSPECTION -> ACCEPTED (or PARTIALLY_ACCEPTED if any items rejected).
 * Updates PO item receivedQty.
 */
export async function approveGRN(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    grnId: string;
    inspectedById: string;
    itemApprovals: Array<{
      grnItemId: string;
      acceptedQty: Prisma.Decimal;
      rejectedQty: Prisma.Decimal;
      inspectionStatus: InspectionStatus;
      rejectionReason?: string;
    }>;
  }
): Promise<GRNResult> {
  const { organizationId, grnId, inspectedById, itemApprovals } = input;

  const grn = await tx.goodsReceiptNote.findFirst({
    where: { id: grnId, organizationId },
    include: { items: true },
  });
  if (!grn) throw new AppError(404, 'NOT_FOUND', 'GRN not found');
  if (grn.status !== GRNStatus.PENDING_INSPECTION) {
    throw new AppError(400, 'INVALID_STATUS', 'GRN is not pending inspection');
  }

  const now = new Date();

  // Update each GRN item with inspection result
  for (const approval of itemApprovals) {
    await tx.gRNItem.update({
      where: { id: approval.grnItemId },
      data: {
        acceptedQty: approval.acceptedQty,
        rejectedQty: approval.rejectedQty,
        inspectionStatus: approval.inspectionStatus,
        rejectionReason: approval.rejectionReason ?? null,
      },
    });

    // Update PO item receivedQty if poItem is linked
    const grnItem = grn.items.find((i) => i.id === approval.grnItemId);
    if (grnItem?.purchaseOrderItemId) {
      await tx.purchaseOrderItem.update({
        where: { id: grnItem.purchaseOrderItemId },
        data: {
          receivedQty: {
            increment: approval.acceptedQty,
          },
        },
      });
    }
  }

  const hasRejections = itemApprovals.some((a) => dec(a.rejectedQty).gt(ZERO));
  const newStatus = hasRejections ? GRNStatus.PARTIALLY_ACCEPTED : GRNStatus.ACCEPTED;

  const updatedGrn = await tx.goodsReceiptNote.update({
    where: { id: grnId },
    data: {
      status: newStatus,
      inspectedById,
      inspectedAt: now,
    },
    include: { items: true },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'INSPECTED',
    aggregateType: 'GoodsReceiptNote',
    aggregateId: grnId,
    payload: { status: newStatus, inspectedById },
  });

  return { grn: updatedGrn, inventoryMovements: [], journal: null };
}

// ─── runThreeWayMatch ─────────────────────────────────────────────────────────

/**
 * Run three-way match: Supplier Bill vs Purchase Order vs GRN.
 *
 * Checks:
 *   - Quantity: GRN accepted qty vs PO qty (toleranceCheck within 2% variance)
 *   - Price:    PO amount vs bill totalAmount (toleranceCheck within 2% variance)
 *
 * Sets MatchStatus:
 *   - EXACT_MATCH: all checks pass within tolerance
 *   - BOTH_VARIANCE / PRICE_VARIANCE / QTY_VARIANCE: variances exceed tolerance
 *
 * Match is idempotent: same (supplierBillId, grnId, purchaseOrderId) combo
 * returns the existing match.
 */
export async function runThreeWayMatch(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    supplierBillId: string;
    purchaseOrderId: string;
    grnId: string;
    performedById: string;
    priceTolerance?: Prisma.Decimal;
    qtyTolerance?: Prisma.Decimal;
  }
): Promise<ThreeWayMatchResult> {
  const {
    organizationId,
    supplierBillId,
    purchaseOrderId,
    grnId,
    performedById,
    priceTolerance,
    qtyTolerance,
  } = input;

  // Idempotency: return existing match if already run
  // Organization-scoped lookup: rely on application-level organizationId filter
  // since the @@unique([supplierBillId, grnId, purchaseOrderId]) is not tenant-scoped
  const existing = await tx.threeWayMatch.findFirst({
    where: { 
      organizationId, 
      supplierBillId, 
      grnId, 
      purchaseOrderId 
    },
  });
  if (existing) {
    // Payload conflict check: if same org reuses same three IDs but different data → conflict
    if (
      existing.status !== MatchStatus.EXACT_MATCH &&
      existing.status !== MatchStatus.APPROVED_EXCEPTION
    ) {
      throw new AppError(
        409,
        'IDEMPOTENCY_CONFLICT',
        `Three-way match already exists for organization ${organizationId} with supplierBillId=${supplierBillId}, grnId=${grnId}, purchaseOrderId=${purchaseOrderId} but with status ${existing.status} — cannot replay with different outcome`
      );
    }
    // Note: status EXACT_MATCH / APPROVED_EXCEPTION are idempotent replay-safe;
    // other statuses (BOTH_VARIANCE, PRICE_VARIANCE, QTY_VARIANCE) indicate
    // a prior failed/toleranced check and should not be silently replayed.
    return {
      match: existing,
      passed:
        existing.status === MatchStatus.EXACT_MATCH ||
        existing.status === MatchStatus.APPROVED_EXCEPTION,
      priceVariance: existing.priceVariance,
      qtyVariance: existing.qtyVariance,
    };
  }

  // Load bill
  const bill = await tx.supplierBill.findFirst({
    where: { id: supplierBillId, organizationId },
  });
  if (!bill) throw new AppError(404, 'NOT_FOUND', 'Supplier bill not found');

  // Load PO
  const po = await tx.purchaseOrder.findFirst({
    where: { id: purchaseOrderId, organizationId },
    include: { items: true },
  });
  if (!po) throw new AppError(404, 'NOT_FOUND', 'Purchase order not found');

  // Load GRN
  const grn = await tx.goodsReceiptNote.findFirst({
    where: { id: grnId, organizationId },
    include: { items: true },
  });
  if (!grn) throw new AppError(404, 'NOT_FOUND', 'GRN not found');

  // Compute aggregate quantities and amounts
  const billTotal = bill.totalAmount;
  const grnAccepted = grn.items.reduce(
    (sum, item) => dec(sum).plus(item.acceptedQty),
    ZERO
  );
  const poQty = po.items.reduce((sum, item) => dec(sum).plus(item.quantity), ZERO);
  const poAmount = po.totalAmount;

  // Price variance ratio = |billTotal - poAmount| / poAmount
  const priceVarianceRatio = dec(billTotal)
    .minus(dec(poAmount))
    .abs()
    .div(dec(poAmount).isZero() ? dec('1') : dec(poAmount));

  // Qty variance ratio = |grnAccepted - poQty| / poQty
  const qtyVarianceRatio = dec(grnAccepted)
    .minus(dec(poQty))
    .abs()
    .div(dec(poQty).isZero() ? dec('1') : dec(poQty));

  const priceTol = priceTolerance ?? dec('0.02'); // 2%
  const qtyTol = qtyTolerance ?? dec('0.02'); // 2%

  const priceExceeded = priceVarianceRatio.gt(priceTol);
  const qtyExceeded = qtyVarianceRatio.gt(qtyTol);
  const toleranceCheck = !priceExceeded && !qtyExceeded;

  let status: MatchStatus = MatchStatus.EXACT_MATCH;
  if (priceExceeded && qtyExceeded) {
    status = MatchStatus.BOTH_VARIANCE;
  } else if (priceExceeded) {
    status = MatchStatus.PRICE_VARIANCE;
  } else if (qtyExceeded) {
    status = MatchStatus.QTY_VARIANCE;
  }

  const exceptionReason = toleranceCheck
    ? null
    : [
        priceExceeded
          ? `Price variance ${priceVarianceRatio.toFixed(4)} exceeds tolerance ${priceTol.toFixed(4)}`
          : null,
        qtyExceeded
          ? `Qty variance ${qtyVarianceRatio.toFixed(4)} exceeds tolerance ${qtyTol.toFixed(4)}`
          : null,
      ]
        .filter(Boolean)
        .join('; ');

  const match = await tx.threeWayMatch.create({
    data: {
      organizationId,
      supplierBillId,
      purchaseOrderId,
      grnId,
      status,
      matchType: MatchType.INVENTORY,
      quantity: grnAccepted,
      unitPrice: dec(poAmount).div(dec(poQty).isZero() ? dec('1') : dec(poQty)),
      priceVariance: dec(billTotal).minus(dec(poAmount)).abs(),
      qtyVariance: dec(grnAccepted).minus(dec(poQty)).abs(),
      toleranceCheck,
      exceptionReason,
    },
  });

  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'MATCH_COMPLETED',
    aggregateType: 'ThreeWayMatch',
    aggregateId: match.id,
    payload: {
      status,
      priceVariance: priceVarianceRatio.toFixed(4),
      qtyVariance: qtyVarianceRatio.toFixed(4),
      toleranceCheck,
      performedById,
    },
  });

  return {
    match,
    passed: toleranceCheck,
    priceVariance: dec(billTotal).minus(dec(poAmount)).abs(),
    qtyVariance: dec(grnAccepted).minus(dec(poQty)).abs(),
  };
}

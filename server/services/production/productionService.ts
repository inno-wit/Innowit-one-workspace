import {
  Prisma,
  ProductionOrderStatus,
  IssueMethod,
  QualityStatus,
  OperationStatus,
} from '@prisma/client';
import { AppError } from '../../middleware/errorHandler';
import { ZERO, money, mul } from '../accounting/money';
import * as inventoryService from '../inventory/inventoryService';
import { getAccountingProfile, requireMappedAccount } from '../accounting/context';
import { postJournalInTransaction } from '../accounting/journal';
import { emitDomainEvent } from '../accounting/audit';

export interface ProductionOrderResult {
  productionOrder: any;
  materialIssues: any[];
  outputs: any[];
  operations: any[];
}

export interface MaterialIssueResult {
  materialIssues: any[];
  inventoryMovements: any[];
}

export interface OutputResult {
  outputs: any[];
  inventoryMovements: any[];
}

export interface OperationResult {
  operations: any[];
}

/**
 * Create a production order from BOM
 */
export async function createProductionOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    bomId: string;
    warehouseId: string;
    orderNumber: string;
    plannedQty: Prisma.Decimal;
    priority?: number;
    startDate?: Date;
    dueDate?: Date;
    notes?: string;
    createdBy: string;
  }
): Promise<any> {
  const { organizationId, bomId, warehouseId, orderNumber, plannedQty, priority, startDate, dueDate, notes, createdBy } = input;

  // Verify BOM exists and is active
  const bom = await tx.bOM.findFirst({
    where: { id: bomId, organizationId, isActive: true },
    include: { lines: true, operations: true },
  });

  if (!bom) {
    throw new AppError(404, 'BOM_NOT_FOUND', 'Bill of Materials not found or inactive');
  }

  // Verify warehouse
  const warehouse = await tx.warehouse.findFirst({
    where: { id: warehouseId, branch: { organizationId } },
  });
  if (!warehouse) {
    throw new AppError(404, 'WAREHOUSE_NOT_FOUND', 'Output warehouse not found');
  }

  // Create production order with material requirements from BOM
  const productionOrder = await tx.productionOrder.create({
    data: {
      organizationId,
      bomId,
      productId: bom.productId,
      warehouseId,
      orderNumber,
      status: ProductionOrderStatus.PLANNED,
      priority: priority || 0,
      plannedQty,
      completedQty: ZERO,
      scrapQty: ZERO,
      startDate,
      dueDate,
      notes,
      createdBy,
      materialIssues: {
        create: bom.lines.map(line => ({
          productId: line.productId,
          warehouseId,
          bomLineId: line.id,
          plannedQty: mul(line.quantity, plannedQty),
          issuedQty: ZERO,
          unitCost: ZERO,
          totalCost: ZERO,
          issueMethod: IssueMethod.MANUAL,
        })),
      },
      operations: {
        create: bom.operations.map(op => ({
          bomOperationId: op.id,
          operationNumber: op.operationNumber,
          name: op.name,
          workCenterId: op.workCenterId,
          status: OperationStatus.PENDING,
          plannedStartTime: null,
          plannedEndTime: null,
          setupTimeMinutes: op.setupTimeMinutes,
          runTimeMinutes: op.runTimeMinutes,
          completedQty: ZERO,
          scrapQty: ZERO,
        })),
      },
    },
    include: {
      materialIssues: { include: { product: true } },
      operations: { include: { workCenter: true, bomOperation: true } },
      bom: { include: { product: true } },
    },
  });

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.order.created',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrder.id,
    payload: { bomId, productId: bom.productId, plannedQty: plannedQty.toFixed(2) },
  });

  return productionOrder;
}

/**
 * Release production order (change status to RELEASED)
 */
export async function releaseProductionOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    releasedBy: string;
  }
): Promise<any> {
  const { organizationId, productionOrderId, releasedBy } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  if (order.status !== ProductionOrderStatus.PLANNED) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only release planned production orders');
  }

  const updated = await tx.productionOrder.update({
    where: { id: productionOrderId },
    data: {
      status: ProductionOrderStatus.RELEASED,
      actualStartDate: new Date(),
    },
    include: {
      materialIssues: { include: { product: true } },
      operations: { include: { workCenter: true, bomOperation: true } },
    },
  });

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.order.released',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { releasedBy },
  });

  return updated;
}

/**
 * Issue materials to production (BACKFLUSH or MANUAL)
 */
export async function issueMaterialsToProduction(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    issues: Array<{
      materialIssueId: string;
      quantity: Prisma.Decimal;
      unitCost?: Prisma.Decimal;
      issueMethod: IssueMethod;
      batchId?: string;
      serialNumbers?: string[];
      expiryDate?: Date;
    }>;
    issuedBy: string;
  }
): Promise<MaterialIssueResult> {
  const { organizationId, productionOrderId, issues, issuedBy } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
    include: { materialIssues: true },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  if (order.status === ProductionOrderStatus.CANCELLED || order.status === ProductionOrderStatus.CLOSED) {
    throw new AppError(400, 'INVALID_STATUS', 'Cannot issue materials to cancelled or closed production order');
  }

  const inventoryMovements = [];
  const updatedIssues = [];

  for (const issue of issues) {
    const materialIssue = order.materialIssues.find(mi => mi.id === issue.materialIssueId);
    if (!materialIssue) {
      throw new AppError(404, 'MATERIAL_ISSUE_NOT_FOUND', `Material issue ${issue.materialIssueId} not found`);
    }

    // Check available stock
    const stockLevel = await tx.warehouseStock.findUnique({
      where: { productId_warehouseId: { productId: materialIssue.productId, warehouseId: materialIssue.warehouseId } },
    });

    if (!stockLevel) {
      throw new AppError(404, 'STOCK_LEVEL_NOT_FOUND', `No stock for product ${materialIssue.productId} in warehouse`);
    }

    const available = money(stockLevel.quantityOnHand).minus(stockLevel.quantityReserved);
    if (available.lessThan(issue.quantity)) {
      throw new AppError(400, 'INSUFFICIENT_STOCK', `Insufficient stock for product ${materialIssue.productId}`);
    }

    const unitCost = issue.unitCost || materialIssue.unitCost || ZERO;
    const totalCost = mul(issue.quantity, unitCost);

    // Create inventory ISSUE movement
    const movement = await inventoryService.createStockMovement(tx, {
      organizationId,
      productId: materialIssue.productId,
      warehouseId: materialIssue.warehouseId,
      movementType: 'ISSUE',
      quantity: issue.quantity,
      unitCost,
      referenceDocument: `PO-${order.orderNumber}`,
      notes: `Material issue for production order ${order.orderNumber}`,
      valuationMethod: 'FIFO',
    });

    // Update material issue
    const updatedIssue = await tx.productionMaterialIssue.update({
      where: { id: materialIssue.id },
      data: {
        issuedQty: money(materialIssue.issuedQty).plus(issue.quantity),
        unitCost: unitCost,
        totalCost: money(materialIssue.totalCost).plus(totalCost),
        issueMethod: issue.issueMethod,
        referenceDoc: movement.movement.id,
        issuedAt: new Date(),
        issuedBy,
      },
    });

    inventoryMovements.push(movement);
    updatedIssues.push(updatedIssue);
  }

  // Check if all materials fully issued
  const allIssues = await tx.productionMaterialIssue.findMany({
    where: { productionOrderId },
  });

  const allFullyIssued = allIssues.every(mi => money(mi.issuedQty).greaterThanOrEqualTo(mi.plannedQty));

  if (allFullyIssued && order.status === ProductionOrderStatus.RELEASED) {
    await tx.productionOrder.update({
      where: { id: productionOrderId },
      data: { status: ProductionOrderStatus.IN_PROGRESS },
    });
  }

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.materials.issued',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { issueCount: issues.length },
  });

  return { materialIssues: updatedIssues, inventoryMovements };
}

/**
 * Report production output (finished goods receipt)
 */
export async function reportProductionOutput(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    outputs: Array<{
      productId: string;
      quantity: Prisma.Decimal;
      unitCost: Prisma.Decimal;
      qualityStatus: QualityStatus;
      batchId?: string;
      serialNumbers?: string[];
      expiryDate?: Date;
    }>;
    completedBy: string;
  }
): Promise<OutputResult> {
  const { organizationId, productionOrderId, outputs, completedBy } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
    include: { outputs: true },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  if (order.status === ProductionOrderStatus.CANCELLED || order.status === ProductionOrderStatus.CLOSED) {
    throw new AppError(400, 'INVALID_STATUS', 'Cannot report output for cancelled or closed production order');
  }

  const inventoryMovements = [];
  const createdOutputs = [];

  for (const output of outputs) {
    // Create inventory RECEIPT movement for finished goods
    const movement = await inventoryService.createStockMovement(tx, {
      organizationId,
      productId: output.productId,
      warehouseId: order.warehouseId,
      movementType: 'RECEIPT',
      quantity: output.quantity,
      unitCost: output.unitCost,
      referenceDocument: `PO-${order.orderNumber}`,
      notes: `Production output for order ${order.orderNumber}`,
      valuationMethod: 'FIFO',
    });

    const createdOutput = await tx.productionOutput.create({
      data: {
        productionOrderId,
        productId: output.productId,
        warehouseId: order.warehouseId,
        quantity: output.quantity,
        unitCost: output.unitCost,
        totalCost: mul(output.quantity, output.unitCost),
        qualityStatus: output.qualityStatus,
        referenceDoc: movement.movement.id,
        completedAt: new Date(),
        completedBy,
      },
    });

    inventoryMovements.push(movement);
    createdOutputs.push(createdOutput);
  }

  // Update completed quantity
  const totalOutput = outputs.reduce((sum, o) => money(sum).plus(o.quantity), ZERO);
  const newCompletedQty = money(order.completedQty).plus(totalOutput);

  // Check if order complete
  let newStatus = order.status;
  if (money(newCompletedQty).greaterThanOrEqualTo(order.plannedQty)) {
    newStatus = ProductionOrderStatus.COMPLETED;
  } else if (order.status === ProductionOrderStatus.RELEASED) {
    newStatus = ProductionOrderStatus.IN_PROGRESS;
  }

  await tx.productionOrder.update({
    where: { id: productionOrderId },
    data: {
      completedQty: newCompletedQty,
      status: newStatus,
      actualEndDate: newStatus === ProductionOrderStatus.COMPLETED ? new Date() : null,
    },
  });

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.output.reported',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { outputCount: outputs.length, totalQty: totalOutput.toFixed(2) },
  });

  return { outputs: createdOutputs, inventoryMovements };
}

/**
 * Update production operation status
 */
export async function updateOperationStatus(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    operations: Array<{
      operationId: string;
      status: OperationStatus;
      actualStartTime?: Date;
      actualEndTime?: Date;
      completedQty?: Prisma.Decimal;
      scrapQty?: Prisma.Decimal;
      assignedTo?: string;
    }>;
  }
): Promise<OperationResult> {
  const { organizationId, productionOrderId, operations } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  const updatedOperations = [];

  for (const op of operations) {
    const updated = await tx.productionOperation.update({
      where: { id: op.operationId },
      data: {
        status: op.status,
        actualStartTime: op.actualStartTime,
        actualEndTime: op.actualEndTime,
        completedQty: op.completedQty,
        scrapQty: op.scrapQty,
        assignedTo: op.assignedTo,
      },
    });
    updatedOperations.push(updated);
  }

  // Check if all operations complete
  const allOps = await tx.productionOperation.findMany({
    where: { productionOrderId },
  });

  const allComplete = allOps.every(op => op.status === OperationStatus.COMPLETED || op.status === OperationStatus.SKIPPED);

  if (allComplete && order.status !== ProductionOrderStatus.COMPLETED && order.status !== ProductionOrderStatus.CLOSED) {
    // Don't auto-complete order, let output reporting do that
  }

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.operation.updated',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { updatedCount: operations.length },
  });

  return { operations: updatedOperations };
}

/**
 * Complete production order (WIP -> FG + Variance posting via GL)
 */
export async function completeProductionOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    completedBy: string;
  }
): Promise<any> {
  const { organizationId, productionOrderId, completedBy } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
    include: {
      outputs: true,
      materialIssues: { include: { product: true } },
      bom: { include: { product: true } },
    },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  if (order.status === ProductionOrderStatus.COMPLETED || order.status === ProductionOrderStatus.CLOSED) {
    throw new AppError(400, 'INVALID_STATUS', 'Production order already completed or closed');
  }

  // Calculate total material cost
  let totalMaterialCost = ZERO;
  for (const issue of order.materialIssues) {
    totalMaterialCost = money(totalMaterialCost).plus(issue.totalCost);
  }

  // Calculate total output value
  let totalOutputValue = ZERO;
  for (const output of order.outputs) {
    totalOutputValue = money(totalOutputValue).plus(output.totalCost);
  }

  // Calculate variance
  const variance = money(totalOutputValue).minus(totalMaterialCost);

  // ── GL posting (R2 mandatory accounting) ───────────────────────────────────
  // All accounts are resolved inside postProductionCompletionGL before the
  // journal is written, and the journal is written before the order status
  // change. A missing mapping therefore throws ACCOUNT_MAPPING_REQUIRED while
  // the order is still untouched, and the caller's transaction rolls back.
  const journal = await postProductionCompletionGL(tx, {
    organizationId,
    orderId: order.id,
    orderNumber: order.orderNumber,
    totalMaterialCost,
    totalOutputValue,
    variance,
  });

  // Update order status
  const completed = await tx.productionOrder.update({
    where: { id: productionOrderId },
    data: {
      status: ProductionOrderStatus.COMPLETED,
      completedQty: order.plannedQty,
      actualEndDate: new Date(),
    },
  });

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.order.completed',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { totalMaterialCost: totalMaterialCost.toFixed(2), totalOutputValue: totalOutputValue.toFixed(2), variance: variance.toFixed(2), journalEntryId: journal.journal.id },
  });

  return { productionOrder: completed, journalEntryId: journal.journal.id, variance };
}

/**
 * Post the production-completion journal: Cr WIP / Dr Finished Goods / variance.
 *
 * R2 mandatory accounting — every account is resolved BEFORE the journal is
 * posted, so a missing mapping throws `ACCOUNT_MAPPING_REQUIRED` before any
 * mutation and the caller's transaction rolls back. No fallback to
 * defaultExpenseAccountId, no silent skip.
 *
 * Variance sign convention (variance = output value − material cost):
 *  - variance > 0 (favourable): Cr Production Variance Gain
 *  - variance < 0 (adverse):    Dr Production Variance Loss
 *
 * Exported so the fail-closed policy can be regression-tested without a DB.
 */
export async function postProductionCompletionGL(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    orderId: string;
    orderNumber: string;
    totalMaterialCost: Prisma.Decimal;
    totalOutputValue: Prisma.Decimal;
    variance: Prisma.Decimal;
  }
): Promise<any> {
  const { organizationId, orderId, orderNumber, totalMaterialCost, totalOutputValue, variance } = input;

  // ── Validation phase: resolve every account before writing anything ───────
  const wipAccount = await requireMappedAccount(tx, organizationId, 'wipAccountId');
  const finishedGoodsAccount = await requireMappedAccount(tx, organizationId, 'finishedGoodsAccountId');
  const varianceAccount = variance.greaterThanOrEqualTo(ZERO)
    ? await requireMappedAccount(tx, organizationId, 'productionVarianceGainAccountId')
    : await requireMappedAccount(tx, organizationId, 'productionVarianceLossAccountId');

  const journalLines = [
    // Credit WIP (material cost)
    {
      accountId: wipAccount.id,
      description: `Production completion ${orderNumber} - WIP relief`,
      debit: ZERO,
      credit: totalMaterialCost,
    },
    // Debit Finished Goods (output value)
    {
      accountId: finishedGoodsAccount.id,
      description: `Production completion ${orderNumber} - FG receipt`,
      debit: totalOutputValue,
      credit: ZERO,
    },
  ];

  // Variance balances the entry: credit a gain when favourable, debit a loss when adverse.
  if (!variance.equals(ZERO)) {
    journalLines.push({
      accountId: varianceAccount.id,
      description: `Production variance ${orderNumber}`,
      debit: variance.lessThan(ZERO) ? variance.abs() : ZERO,
      credit: variance.greaterThan(ZERO) ? variance : ZERO,
    });
  }

  return postJournalInTransaction(tx, {
    organizationId,
    postingDate: new Date(),
    description: `Production completion ${orderNumber}`,
    sourceModule: 'PRODUCTION',
    sourceId: orderId,
    sourceKey: `PROD-COMPLETE-${orderId}`,
    lines: journalLines,
  });
}

/**
 * Close production order
 */
export async function closeProductionOrder(
  tx: Prisma.TransactionClient,
  input: {
    organizationId: string;
    productionOrderId: string;
    closedBy: string;
  }
): Promise<any> {
  const { organizationId, productionOrderId, closedBy } = input;

  const order = await tx.productionOrder.findFirst({
    where: { id: productionOrderId, organizationId },
  });

  if (!order) {
    throw new AppError(404, 'PRODUCTION_ORDER_NOT_FOUND', 'Production order not found');
  }

  if (order.status !== ProductionOrderStatus.COMPLETED) {
    throw new AppError(400, 'INVALID_STATUS', 'Can only close completed production orders');
  }

  const closed = await tx.productionOrder.update({
    where: { id: productionOrderId },
    data: {
      status: ProductionOrderStatus.CLOSED,
    },
  });

  // Emit domain event (using tx for atomicity per P5-AUD-006)
  await emitDomainEvent(tx, {
    organizationId,
    eventType: 'production.order.closed',
    aggregateType: 'ProductionOrder',
    aggregateId: productionOrderId,
    payload: { closedBy },
  });

  return closed;
}

export default {
  createProductionOrder,
  releaseProductionOrder,
  issueMaterialsToProduction,
  reportProductionOutput,
  updateOperationStatus,
  completeProductionOrder,
  closeProductionOrder,
};
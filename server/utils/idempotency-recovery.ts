import { Prisma, PrismaClient } from '@prisma/client';

/**
 * Stable unique constraint / index names matching `prisma/schema.prisma`.
 * Only expected idempotency constraints are caught at the transaction-owning
 * boundary; unrelated P2002 errors are always rethrown.
 */
export const IDEMPOTENCY_CONSTRAINTS = {
  SHIPMENT: 'Shipment_organizationId_idempotencyKey_key',
  STOCK_MOVEMENT: 'StockMovement_org_idem_key',
  STOCK_TRANSFER_OPERATION: 'StockTransferOperation_org_idem_key',
  RESERVATION: 'Reservation_organizationId_idempotencyKey_key',
  THREE_WAY_MATCH: 'ThreeWayMatch_org_supplierBill_grn_po_key',
} as const;

export type IdempotencyConstraintName =
  (typeof IDEMPOTENCY_CONSTRAINTS)[keyof typeof IDEMPOTENCY_CONSTRAINTS];

const EXPECTED_CONSTRAINT_COLUMNS: Record<IdempotencyConstraintName, readonly string[]> = {
  [IDEMPOTENCY_CONSTRAINTS.SHIPMENT]: ['organizationId', 'idempotencyKey'],
  [IDEMPOTENCY_CONSTRAINTS.STOCK_MOVEMENT]: ['organizationId', 'idempotencyKey'],
  [IDEMPOTENCY_CONSTRAINTS.STOCK_TRANSFER_OPERATION]: ['organizationId', 'idempotencyKey'],
  [IDEMPOTENCY_CONSTRAINTS.RESERVATION]: ['organizationId', 'idempotencyKey'],
  [IDEMPOTENCY_CONSTRAINTS.THREE_WAY_MATCH]: [
    'organizationId',
    'supplierBillId',
    'grnId',
    'purchaseOrderId',
  ],
};

/**
 * Returns true ONLY if `err` is a Prisma P2002 unique constraint violation
 * targeting the specific expected idempotency constraint.
 */
export function isExpectedIdempotencyP2002(
  err: unknown,
  expectedConstraint: IdempotencyConstraintName
): boolean {
  if (!(err instanceof Prisma.PrismaClientKnownRequestError) || err.code !== 'P2002') {
    return false;
  }

  const target = (err.meta as { target?: unknown } | undefined)?.target;

  if (typeof target === 'string' && target.includes(expectedConstraint)) {
    return true;
  }

  if (Array.isArray(target)) {
    const expectedCols = EXPECTED_CONSTRAINT_COLUMNS[expectedConstraint];
    if (
      target.length === expectedCols.length &&
      expectedCols.every((col, idx) => target[idx] === col)
    ) {
      return true;
    }
  }

  if (typeof err.message === 'string' && err.message.includes(expectedConstraint)) {
    return true;
  }

  return false;
}

/**
 * Executes `txFn` inside `prismaClient.$transaction`.
 * If `expectedConstraint` triggers a P2002 unique violation, the failed outer
 * transaction rolls back completely before `recoverFn` runs inside a fresh
 * root-client `prismaClient.$transaction`.
 *
 * Services MUST NOT catch P2002 and query through an aborted `tx`.
 */
export async function withIdempotencyRecovery<T>(
  prismaClient: Pick<PrismaClient, '$transaction'>,
  expectedConstraint: IdempotencyConstraintName | null,
  txFn: (tx: Prisma.TransactionClient) => Promise<T>,
  recoverFn?: (recoveryTx: Prisma.TransactionClient) => Promise<T | null>
): Promise<T> {
  try {
    return await prismaClient.$transaction(txFn);
  } catch (err) {
    if (
      expectedConstraint &&
      recoverFn &&
      isExpectedIdempotencyP2002(err, expectedConstraint)
    ) {
      const recovered = await prismaClient.$transaction(recoverFn);
      if (recovered === null) {
        throw err;
      }
      return recovered;
    }
    throw err;
  }
}

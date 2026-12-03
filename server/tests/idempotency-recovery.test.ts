import { describe, it, expect, vi } from 'vitest';
import { Prisma } from '@prisma/client';
import {
  IDEMPOTENCY_CONSTRAINTS,
  isExpectedIdempotencyP2002,
  withIdempotencyRecovery,
} from '../utils/idempotency-recovery';

function makeP2002(target: string | string[], message = 'Unique constraint failed'): Prisma.PrismaClientKnownRequestError {
  return new Prisma.PrismaClientKnownRequestError(message, {
    code: 'P2002',
    clientVersion: '5.22.0',
    meta: { target },
  });
}

describe('idempotency-recovery (transaction-owning P2002 boundary)', () => {
  it('matches expected constraint by exact constraint name or column target', () => {
    expect(
      isExpectedIdempotencyP2002(
        makeP2002('Shipment_organizationId_idempotencyKey_key'),
        IDEMPOTENCY_CONSTRAINTS.SHIPMENT
      )
    ).toBe(true);

    expect(
      isExpectedIdempotencyP2002(
        makeP2002(['organizationId', 'idempotencyKey']),
        IDEMPOTENCY_CONSTRAINTS.STOCK_TRANSFER_OPERATION
      )
    ).toBe(true);

    expect(
      isExpectedIdempotencyP2002(
        makeP2002('ThreeWayMatch_org_supplierBill_grn_po_key'),
        IDEMPOTENCY_CONSTRAINTS.THREE_WAY_MATCH
      )
    ).toBe(true);
  });

  it('rejects unrelated P2002 targets and non-P2002 errors', () => {
    expect(
      isExpectedIdempotencyP2002(
        makeP2002('SalesOrder_orderNumber_key'),
        IDEMPOTENCY_CONSTRAINTS.SHIPMENT
      )
    ).toBe(false);

    expect(
      isExpectedIdempotencyP2002(
        new Error('Connection refused'),
        IDEMPOTENCY_CONSTRAINTS.SHIPMENT
      )
    ).toBe(false);
  });

  it('runs recovery in a fresh root-client transaction after outer TX rollback', async () => {
    const outerTx = { tag: 'aborted-tx' } as unknown as Prisma.TransactionClient;
    const recoveryTx = { tag: 'fresh-recovery-tx' } as unknown as Prisma.TransactionClient;
    let callCount = 0;

    const mockPrisma = {
      $transaction: vi.fn(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => {
        callCount += 1;
        return fn(callCount === 1 ? outerTx : recoveryTx);
      }),
    };

    const result = await withIdempotencyRecovery(
      mockPrisma as any,
      IDEMPOTENCY_CONSTRAINTS.SHIPMENT,
      async () => {
        throw makeP2002(IDEMPOTENCY_CONSTRAINTS.SHIPMENT);
      },
      async (tx) => {
        expect(tx).toBe(recoveryTx);
        return { recovered: true };
      }
    );

    expect(result).toEqual({ recovered: true });
    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
  });

  it('rethrows unrelated P2002 without opening a recovery transaction', async () => {
    const mockPrisma = {
      $transaction: vi.fn(async () => {
        throw makeP2002('Product_organizationId_sku_key');
      }),
    };
    const recoverFn = vi.fn();

    await expect(
      withIdempotencyRecovery(
        mockPrisma as any,
        IDEMPOTENCY_CONSTRAINTS.STOCK_MOVEMENT,
        async () => ({ ok: true }),
        recoverFn
      )
    ).rejects.toMatchObject({ code: 'P2002' });

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(1);
    expect(recoverFn).not.toHaveBeenCalled();
  });

  it('rethrows original P2002 if recovery returns null', async () => {
    const mockPrisma = {
      $transaction: vi.fn(async (fn: (tx: Prisma.TransactionClient) => Promise<unknown>) => fn({} as any)),
    };

    await expect(
      withIdempotencyRecovery(
        mockPrisma as any,
        IDEMPOTENCY_CONSTRAINTS.RESERVATION,
        async () => {
          throw makeP2002(IDEMPOTENCY_CONSTRAINTS.RESERVATION);
        },
        async () => null
      )
    ).rejects.toMatchObject({ code: 'P2002' });

    expect(mockPrisma.$transaction).toHaveBeenCalledTimes(2);
  });
});

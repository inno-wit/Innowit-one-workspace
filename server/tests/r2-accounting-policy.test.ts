/**
 * R2 accounting policy — fail-closed GL posting regression tests.
 *
 * Covers HIGH-001 (inventory adjustment) and HIGH-002 (GRN + production
 * completion): every workflow must resolve its accounts through
 * `requireMappedAccount` and must throw `ACCOUNT_MAPPING_REQUIRED` instead of
 * silently skipping the journal. Nothing here touches a database: the
 * accounting context, the journal writer and the domain-event emitter are
 * replaced with test doubles, and each workflow receives a hand-built `tx`.
 *
 * Three cases per workflow:
 *  1. missing mapping  -> throws, journal never posted, no state mutated
 *  2. posting failure  -> error bubbles (never swallowed)
 *  3. success          -> correct debit/credit structure
 */

import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { Prisma } from '@prisma/client';

// ── Test doubles ──────────────────────────────────────────────────────────────
// The real context module is kept (AppError, types) and only the mapping
// resolver is replaced. The journal writer and the event emitter are fully
// replaced so no Prisma client or SQL is ever reached.

vi.mock('../services/accounting/journal', () => ({
  postJournalInTransaction: vi.fn(),
}));

vi.mock('../services/accounting/audit', () => ({
  emitDomainEvent: vi.fn(),
}));

vi.mock('../services/accounting/context', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../services/accounting/context')>();
  return { ...actual, requireMappedAccount: vi.fn() };
});

import { requireMappedAccount } from '../services/accounting/context';
import type { ResolvedAccount } from '../services/accounting/context';
import { postJournalInTransaction } from '../services/accounting/journal';
import { postInventoryAdjustmentGL } from '../services/inventory/inventoryService';
import { postGRNReceiptGL } from '../services/procurement/procurementService';
import {
  completeProductionOrder,
  postProductionCompletionGL,
} from '../services/production/productionService';
import { money } from '../services/accounting/money';
import { AppError } from '../middleware/errorHandler';

const requireMock = vi.mocked(requireMappedAccount);
const postJournalMock = vi.mocked(postJournalInTransaction);

function accountFor(key: string): ResolvedAccount {
  return {
    id: `acct-${key}`,
    accountNumber: '9999',
    name: `Account ${key}`,
    isPostable: true,
    isControl: false,
    type: 'ASSET',
  };
}

function mappingError(key: string): AppError {
  return new AppError(
    400,
    'ACCOUNT_MAPPING_REQUIRED',
    `No general ledger account is configured for ${key}. Map it in Accounting Settings before posting.`,
    { mappingKey: key }
  );
}

/** Every semantic role resolves to a postable account. */
function mappingsPresent(): void {
  requireMock.mockImplementation(async (_tx, _organizationId, key) => accountFor(key));
}

/** Every role resolves except `missing`, which fails closed. */
function mappingMissingFor(missing: string): void {
  requireMock.mockImplementation(async (_tx, _organizationId, key) => {
    if (key === missing) throw mappingError(key);
    return accountFor(key);
  });
}

/** The journal writer is the only place a posting can be observed. */
function lastJournalInput(): { lines: Array<Record<string, unknown>>; sourceKey?: string } {
  return JSON.parse(JSON.stringify(postJournalMock.mock.calls[0][1]));
}

/** Test-double result for postJournalInTransaction; only `journal.id` is read. */
function journalResult(id: string): Awaited<ReturnType<typeof postJournalInTransaction>> {
  return { journal: { id }, created: true } as unknown as Awaited<
    ReturnType<typeof postJournalInTransaction>
  >;
}

beforeEach(() => {
  vi.clearAllMocks();
  mappingsPresent();
});

// ── 1. Inventory adjustment (HIGH-001) ───────────────────────────────────────

describe('R2 / inventory adjustment GL (postInventoryAdjustmentGL)', () => {
  const tx = {} as unknown as Prisma.TransactionClient;

  it('throws ACCOUNT_MAPPING_REQUIRED and posts no journal when the inventory asset account is unmapped', async () => {
    mappingMissingFor('inventoryAssetAccountId');

    await expect(
      postInventoryAdjustmentGL(tx, 'org-1', 'mov-1', money(4), money(25))
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    expect(postJournalMock).not.toHaveBeenCalled();
  });

  it('throws ACCOUNT_MAPPING_REQUIRED when the adjustment gain account is unmapped', async () => {
    mappingMissingFor('inventoryAdjustmentGainAccountId');

    await expect(
      postInventoryAdjustmentGL(tx, 'org-1', 'mov-2', money(4), money(25))
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    expect(postJournalMock).not.toHaveBeenCalled();
  });

  it('propagates a journal-posting failure instead of swallowing it', async () => {
    postJournalMock.mockRejectedValueOnce(new Error('posting period is closed'));

    await expect(
      postInventoryAdjustmentGL(tx, 'org-1', 'mov-3', money(4), money(25))
    ).rejects.toThrow('posting period is closed');
  });

  it('posts Dr Inventory Asset / Cr Adjustment Gain for an increase', async () => {
    postJournalMock.mockResolvedValueOnce(journalResult('journal-inc'));

    await postInventoryAdjustmentGL(tx, 'org-1', 'mov-4', money(4), money(25));

    expect(postJournalMock).toHaveBeenCalledTimes(1);
    const input = lastJournalInput();
    expect(input.lines).toEqual([
      {
        accountId: 'acct-inventoryAssetAccountId',
        debit: '100',
        credit: '0',
        description: 'Inventory adjustment increase',
      },
      {
        accountId: 'acct-inventoryAdjustmentGainAccountId',
        debit: '0',
        credit: '100',
        description: 'Inventory adjustment gain',
      },
    ]);
  });

  it('posts Dr Adjustment Loss / Cr Inventory Asset for a decrease', async () => {
    postJournalMock.mockResolvedValueOnce(journalResult('journal-dec'));

    await postInventoryAdjustmentGL(tx, 'org-1', 'mov-5', money(-4), money(25));

    const input = lastJournalInput();
    expect(input.lines).toEqual([
      {
        accountId: 'acct-inventoryAdjustmentLossAccountId',
        debit: '100',
        credit: '0',
        description: 'Inventory adjustment loss',
      },
      {
        accountId: 'acct-inventoryAssetAccountId',
        debit: '0',
        credit: '100',
        description: 'Inventory adjustment decrease',
      },
    ]);
  });
});

// ── 2. GRN receipt (HIGH-002) ────────────────────────────────────────────────

describe('R2 / GRN stock receipt GL (postGRNReceiptGL)', () => {
  function grnTx() {
    return {
      organizationAccountingProfile: {
        findUnique: vi.fn().mockResolvedValue({ organizationId: 'org-1', functionalCurrency: 'KES' }),
      },
      goodsReceiptNote: {
        update: vi.fn().mockResolvedValue({ id: 'grn-1' }),
      },
    } as unknown as Prisma.TransactionClient & {
      goodsReceiptNote: { update: ReturnType<typeof vi.fn> };
    };
  }

  const baseInput = {
    organizationId: 'org-1',
    grnId: 'grn-1',
    grnNumber: 'GRN-0001',
    supplierId: 'sup-1',
    receivedDate: new Date('2026-01-15T00:00:00.000Z'),
    receivedById: 'user-1',
    totalAmount: money(450),
  };

  it('throws ACCOUNT_MAPPING_REQUIRED and posts no journal when AP control is unmapped', async () => {
    const tx = grnTx();
    mappingMissingFor('apControlAccountId');

    await expect(postGRNReceiptGL(tx, baseInput)).rejects.toMatchObject({
      code: 'ACCOUNT_MAPPING_REQUIRED',
    });

    expect(postJournalMock).not.toHaveBeenCalled();
    expect(tx.goodsReceiptNote.update).not.toHaveBeenCalled();
  });

  it('throws ACCOUNT_MAPPING_REQUIRED when the inventory asset account is unmapped', async () => {
    const tx = grnTx();
    mappingMissingFor('inventoryAssetAccountId');

    await expect(postGRNReceiptGL(tx, baseInput)).rejects.toMatchObject({
      code: 'ACCOUNT_MAPPING_REQUIRED',
    });

    expect(postJournalMock).not.toHaveBeenCalled();
    expect(tx.goodsReceiptNote.update).not.toHaveBeenCalled();
  });

  it('propagates a journal-posting failure without stamping the GRN', async () => {
    const tx = grnTx();
    postJournalMock.mockRejectedValueOnce(new Error('journal unbalanced'));

    await expect(postGRNReceiptGL(tx, baseInput)).rejects.toThrow('journal unbalanced');
    expect(tx.goodsReceiptNote.update).not.toHaveBeenCalled();
  });

  it('posts Dr Inventory Asset / Cr AP Control and stamps the journal on the GRN', async () => {
    const tx = grnTx();
    postJournalMock.mockResolvedValueOnce(journalResult('journal-grn'));

    const journal = await postGRNReceiptGL(tx, baseInput);

    expect(journal).toEqual({ id: 'journal-grn' });
    const input = lastJournalInput();
    expect(input.sourceKey).toBe('procurement:grn:grn-1');
    expect(input.lines).toEqual([
      {
        accountId: 'acct-inventoryAssetAccountId',
        description: 'Inventory in — GRN GRN-0001',
        debit: '450',
      },
      {
        accountId: 'acct-apControlAccountId',
        description: 'AP — GRN GRN-0001 supplier sup-1',
        credit: '450',
      },
    ]);
    expect(tx.goodsReceiptNote.update).toHaveBeenCalledWith({
      where: { id: 'grn-1' },
      data: { postedJournalId: 'journal-grn' },
    });
  });
});

// ── 3. Production completion (HIGH-002) ──────────────────────────────────────

describe('R2 / production completion GL (postProductionCompletionGL)', () => {
  const tx = {} as unknown as Prisma.TransactionClient;
  const baseInput = {
    organizationId: 'org-1',
    orderId: 'prod-1',
    orderNumber: 'PROD-0001',
    totalMaterialCost: money(100),
    totalOutputValue: money(120),
    variance: money(20),
  };

  it('throws ACCOUNT_MAPPING_REQUIRED and posts no journal when WIP is unmapped', async () => {
    mappingMissingFor('wipAccountId');

    await expect(postProductionCompletionGL(tx, baseInput)).rejects.toMatchObject({
      code: 'ACCOUNT_MAPPING_REQUIRED',
    });
    expect(postJournalMock).not.toHaveBeenCalled();
  });

  it('throws ACCOUNT_MAPPING_REQUIRED when finished goods is unmapped', async () => {
    mappingMissingFor('finishedGoodsAccountId');

    await expect(postProductionCompletionGL(tx, baseInput)).rejects.toMatchObject({
      code: 'ACCOUNT_MAPPING_REQUIRED',
    });
    expect(postJournalMock).not.toHaveBeenCalled();
  });

  it('throws ACCOUNT_MAPPING_REQUIRED when the variance gain account is unmapped', async () => {
    mappingMissingFor('productionVarianceGainAccountId');

    await expect(postProductionCompletionGL(tx, baseInput)).rejects.toMatchObject({
      code: 'ACCOUNT_MAPPING_REQUIRED',
    });
    expect(postJournalMock).not.toHaveBeenCalled();
  });

  it('propagates a journal-posting failure instead of swallowing it', async () => {
    postJournalMock.mockRejectedValueOnce(new Error('no open accounting period'));

    await expect(postProductionCompletionGL(tx, baseInput)).rejects.toThrow(
      'no open accounting period'
    );
  });

  it('posts Cr WIP / Dr Finished Goods / Cr variance gain when favourable', async () => {
    postJournalMock.mockResolvedValueOnce(journalResult('journal-prod'));

    await postProductionCompletionGL(tx, baseInput);

    const input = lastJournalInput();
    expect(input.lines).toEqual([
      {
        accountId: 'acct-wipAccountId',
        description: 'Production completion PROD-0001 - WIP relief',
        debit: '0',
        credit: '100',
      },
      {
        accountId: 'acct-finishedGoodsAccountId',
        description: 'Production completion PROD-0001 - FG receipt',
        debit: '120',
        credit: '0',
      },
      {
        accountId: 'acct-productionVarianceGainAccountId',
        description: 'Production variance PROD-0001',
        debit: '0',
        credit: '20',
      },
    ]);
  });

  it('debits the variance loss account when adverse, keeping the entry balanced', async () => {
    postJournalMock.mockResolvedValueOnce(journalResult('journal-prod-loss'));

    await postProductionCompletionGL(tx, {
      ...baseInput,
      totalOutputValue: money(80),
      variance: money(-20),
    });

    const input = lastJournalInput();
    expect(input.lines[2]).toEqual({
      accountId: 'acct-productionVarianceLossAccountId',
      description: 'Production variance PROD-0001',
      debit: '20',
      credit: '0',
    });
  });

  it('completeProductionOrder validates mappings before mutating the order', async () => {
    const order = {
      id: 'prod-1',
      organizationId: 'org-1',
      status: 'IN_PROGRESS',
      orderNumber: 'PROD-0001',
      plannedQty: money(10),
      outputs: [],
      materialIssues: [],
    };
    const orderTx = {
      productionOrder: {
        findFirst: vi.fn().mockResolvedValue(order),
        update: vi.fn().mockResolvedValue(order),
      },
    } as unknown as Prisma.TransactionClient & {
      productionOrder: { update: ReturnType<typeof vi.fn> };
    };
    mappingMissingFor('wipAccountId');

    await expect(
      completeProductionOrder(orderTx, {
        organizationId: 'org-1',
        productionOrderId: 'prod-1',
        completedBy: 'user-1',
      })
    ).rejects.toMatchObject({ code: 'ACCOUNT_MAPPING_REQUIRED' });

    expect(postJournalMock).not.toHaveBeenCalled();
    expect(orderTx.productionOrder.update).not.toHaveBeenCalled();
  });
});

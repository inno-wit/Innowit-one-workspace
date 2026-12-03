import { Router, Response } from 'express';
import { z } from 'zod';
import { Prisma } from '@prisma/client';
import { prisma } from '../prisma';
import { authenticateToken, AuthenticatedRequest, authorize, UserRole } from '../middleware/auth';
import { validateBody, validateParams, validateQuery } from '../middleware/validation';
import { asyncHandler, AppError } from '../middleware/errorHandler';
import { postJournalInTransaction, PostingLineInput } from '../services/accounting/journal';
import { requireMappedAccount } from '../services/accounting/context';
import { dec, ZERO } from '../services/accounting/money';

const router = Router();

const createPayrollRunSchema = z.object({
  month: z.number().int().min(1).max(12),
  year: z.number().int().min(2020).max(2100),
});

const payslipSchema = z.object({
  employeeId: z.string().uuid(),
  basicSalary: z.number().nonnegative(),
  allowances: z.number().nonnegative().default(0),
  grossPay: z.number().nonnegative(),
  payeTax: z.number().nonnegative(),
  nssfDeduction: z.number().nonnegative(),
  nhifDeduction: z.number().nonnegative(),
  housingLevy: z.number().nonnegative(),
  netPay: z.number().nonnegative(),
});

const createPayslipsSchema = z.object({
  payslips: z.array(payslipSchema).min(1),
});

const payrollParamsSchema = z.object({
  id: z.string().uuid('Invalid payroll run ID'),
});

const listQuerySchema = z.object({
  page: z.coerce.number().int().positive().default(1),
  limit: z.coerce.number().int().positive().max(100).default(20),
  year: z.coerce.number().int().optional(),
  isApproved: z.coerce.boolean().optional(),
});

// GET /api/payroll
router.get('/', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'EXECUTIVE'), validateQuery(listQuerySchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { page, limit, year, isApproved } = req.query as any;
  const skip = (page - 1) * limit;

  const where: any = {};
  if (year) where.year = year;
  if (isApproved !== undefined) where.isApproved = isApproved;

  const [runs, total] = await Promise.all([
    prisma.payrollRun.findMany({
      where,
      skip,
      take: limit,
      orderBy: [{ year: 'desc' }, { month: 'desc' }],
      include: {
        _count: { select: { payslips: true } },
      },
    }),
    prisma.payrollRun.count({ where }),
  ]);

  res.json({
    data: runs,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  });
}));

// GET /api/payroll/:id
router.get('/:id', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'EXECUTIVE'), validateParams(payrollParamsSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;

  const run = await prisma.payrollRun.findFirst({
    where: { id, organizationId: req.user!.organizationId },
    include: {
      payslips: {
        include: {
          employee: {
            include: {
              user: { select: { id: true, fullName: true, email: true } },
              department: { select: { id: true, name: true } },
            },
          },
        },
      },
    },
  });

  if (!run) {
    throw new AppError(404, 'NOT_FOUND', 'Payroll run not found');
  }

  res.json({ data: run });
}));

// POST /api/payroll (Create payroll run)
router.post('/', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER'), validateBody(createPayrollRunSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { month, year } = req.body;
  const organizationId = req.user!.organizationId;

  // Check if payroll run already exists for this month/year (tenant-scoped)
  const existing = await prisma.payrollRun.findUnique({
    where: { organizationId_month_year: { organizationId, month, year } },
  });

  if (existing) {
    throw new AppError(409, 'PAYROLL_EXISTS', `Payroll run for ${month}/${year} already exists`);
  }

  const run = await prisma.payrollRun.create({
    data: {
      organizationId,
      month,
      year,
      // Totals are recalculated when payslips are added; the schema requires them.
      totalGross: ZERO,
      totalTax: ZERO,
      totalNet: ZERO,
    },
  });

  res.status(201).json({ data: run });
}));

// POST /api/payroll/:id/payslips (Bulk create payslips)
router.post('/:id/payslips', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER'), validateParams(payrollParamsSchema), validateBody(createPayslipsSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const { payslips } = req.body;

  const run = await prisma.payrollRun.findFirst({
    where: { id, organizationId: req.user!.organizationId },
  });

  if (!run) {
    throw new AppError(404, 'NOT_FOUND', 'Payroll run not found');
  }

  if (run.isApproved) {
    throw new AppError(400, 'ALREADY_APPROVED', 'Cannot add payslips to approved payroll run');
  }

  // Verify all employees belong to organization
  const employeeIds = payslips.map((p: any) => p.employeeId);
  const employees = await prisma.employee.findMany({
    where: { id: { in: employeeIds } },
    include: { user: true },
  });

  if (employees.length !== employeeIds.length) {
    throw new AppError(400, 'INVALID_EMPLOYEE', 'One or more employees not found');
  }

  const invalidOrg = employees.some(e => e.user.organizationId !== req.user!.organizationId);
  if (invalidOrg) {
    throw new AppError(403, 'FORBIDDEN', 'Employee belongs to different organization');
  }

  // Check for duplicates
  const existingPayslips = await prisma.payslip.findMany({
    where: { payrollRunId: id, employeeId: { in: employeeIds } },
  });

  if (existingPayslips.length > 0) {
    throw new AppError(409, 'DUPLICATE_PAYSLIP', 'Some employees already have payslips for this run');
  }

  // Calculate totals with Decimal-safe arithmetic (never float accumulation on money)
  let totalGross = ZERO;
  let totalTax = ZERO;
  let totalNet = ZERO;

  const payslipData = payslips.map((p: any) => {
    totalGross = totalGross.plus(dec(p.grossPay));
    totalTax = totalTax.plus(dec(p.payeTax));
    totalNet = totalNet.plus(dec(p.netPay));
    return {
      ...p,
      payrollRunId: id,
    };
  });

  const result = await prisma.$transaction(async (tx) => {
    // Create payslips
    await tx.payslip.createMany({
      data: payslipData,
    });

    // Update payroll run totals
    const updatedRun = await tx.payrollRun.update({
      where: { id },
      data: {
        totalGross,
        totalTax,
        totalNet,
      },
    });

    return updatedRun;
  });

  res.status(201).json({ data: result, message: `${payslips.length} payslips created` });
}));

// POST /api/payroll/:id/approve
//
// Posts a single, balanced payroll journal through the canonical Phase 4
// posting engine (services/accounting/journal) and lets that engine own every
// ledger invariant: exact debit/credit equality, Decimal-safe money, fiscal
// period lock enforcement, document sequencing, audit and idempotency.
//
// Account mapping (resolved in one place, never as scattered literals):
//   • Wages expense  (debit  gross)   -> dedicated payroll expense account,
//                                       else the profile's default expense account.
//   • PAYE payable   (credit PAYE)    -> liability account named PAYE / Income Tax.
//   • NSSF payable   (credit NSSF)    -> liability account named NSSF / Social Security.
//   • NHIF payable   (credit NHIF)    -> liability account named NHIF / SHIF / Health.
//   • Housing levy   (credit Housing) -> liability account named Housing.
//   • Net pay        (credit Net)     -> bank/cash account from the accounting profile.
// Statutory liabilities are only required when the corresponding total is > 0.
//
// NOTE: Kenya has replaced NHIF with SHIF (Social Health Insurance Fund). This
// handler still posts the legacy `nhifDeduction` column and labels the liability
// "NHIF/SHIF". The deduction itself should migrate to SHIF under an
// effective-dated payroll rule engine (rate/ceiling as data, not code). That is
// intentionally NOT implemented here.
interface PayrollGlAccount {
  id: string;
  accountNumber: string;
  name: string;
}

interface PayrollTotals {
  gross: Prisma.Decimal;
  paye: Prisma.Decimal;
  nssf: Prisma.Decimal;
  nhif: Prisma.Decimal;
  housing: Prisma.Decimal;
  net: Prisma.Decimal;
}

function toAccountRef(account: { id: string; accountNumber: string; name: string }): PayrollGlAccount {
  return { id: account.id, accountNumber: account.accountNumber, name: account.name };
}

async function findPostableAccount(
  tx: Prisma.TransactionClient,
  organizationId: string,
  type: 'ASSET' | 'LIABILITY' | 'EXPENSE',
  keywords: string[]
): Promise<PayrollGlAccount | null> {
  const account = await tx.account.findFirst({
    where: {
      organizationId,
      isActive: true,
      isPostable: true,
      type,
      OR: keywords.map((keyword) => ({
        name: { contains: keyword, mode: 'insensitive' as const },
      })),
    },
    orderBy: { accountNumber: 'asc' },
    select: { id: true, accountNumber: true, name: true },
  });
  return account;
}

/**
 * Resolve every GL account a payroll posting needs, centralised so the mapping
 * lives in exactly one place. Profile-backed roles use the Phase 4 mapping
 * helpers; payroll-specific statutory roles use documented name lookups.
 */
async function resolvePayrollAccounts(
  tx: Prisma.TransactionClient,
  organizationId: string,
  totals: PayrollTotals
): Promise<{
  wages: PayrollGlAccount;
  paye: PayrollGlAccount | null;
  nssf: PayrollGlAccount | null;
  nhif: PayrollGlAccount | null;
  housing: PayrollGlAccount | null;
  netPay: PayrollGlAccount;
}> {
  const wages =
    (await findPostableAccount(tx, organizationId, 'EXPENSE', ['salar', 'wage', 'payroll'])) ??
    toAccountRef(await requireMappedAccount(tx, organizationId, 'defaultExpenseAccountId'));

  const netPay = toAccountRef(await requireMappedAccount(tx, organizationId, 'defaultCashAccountId'));

  const paye = await findPostableAccount(tx, organizationId, 'LIABILITY', ['paye', 'income tax']);
  const nssf = await findPostableAccount(tx, organizationId, 'LIABILITY', ['nssf', 'social security']);
  const nhif = await findPostableAccount(tx, organizationId, 'LIABILITY', ['nhif', 'shif', 'health']);
  const housing = await findPostableAccount(tx, organizationId, 'LIABILITY', ['housing']);

  const missing: string[] = [];
  if (totals.paye.greaterThan(0) && !paye) missing.push('PAYE');
  if (totals.nssf.greaterThan(0) && !nssf) missing.push('NSSF');
  if (totals.nhif.greaterThan(0) && !nhif) missing.push('NHIF/SHIF');
  if (totals.housing.greaterThan(0) && !housing) missing.push('Housing Levy');

  if (missing.length > 0) {
    throw new AppError(
      400,
      'PAYROLL_ACCOUNT_MAPPING_REQUIRED',
      `No general ledger liability account is configured for: ${missing.join(', ')}. Add the statutory payable accounts (or zero the deductions) before posting.`,
      { missing }
    );
  }

  return { wages, paye, nssf, nhif, housing, netPay };
}

router.post('/:id/approve', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER'), validateParams(payrollParamsSchema), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id } = req.params;
  const organizationId = req.user!.organizationId;
  const userId = req.user!.userId;

  const run = await prisma.payrollRun.findFirst({
    where: { id, organizationId },
    include: { payslips: true },
  });

  if (!run) {
    throw new AppError(404, 'NOT_FOUND', 'Payroll run not found');
  }

  if (run.isApproved) {
    throw new AppError(400, 'ALREADY_APPROVED', 'Payroll run already approved');
  }

  if (run.payslips.length === 0) {
    throw new AppError(400, 'NO_PAYSLIPS', 'Cannot approve payroll run without payslips');
  }

  // Aggregate the statutory deductions with Decimal arithmetic. The run's
  // gross/tax/net totals were derived from these same payslips, so the journal
  // balances: gross = net + PAYE + NSSF + NHIF + Housing Levy.
  let nssfTotal = ZERO;
  let nhifTotal = ZERO;
  let housingTotal = ZERO;
  for (const payslip of run.payslips) {
    nssfTotal = nssfTotal.plus(dec(payslip.nssfDeduction));
    nhifTotal = nhifTotal.plus(dec(payslip.nhifDeduction));
    housingTotal = housingTotal.plus(dec(payslip.housingLevy));
  }

  const totals: PayrollTotals = {
    gross: dec(run.totalGross),
    paye: dec(run.totalTax),
    nssf: nssfTotal,
    nhif: nhifTotal,
    housing: housingTotal,
    net: dec(run.totalNet),
  };

  if (!totals.gross.greaterThan(0)) {
    throw new AppError(400, 'INVALID_PAYROLL_TOTALS', 'Payroll run has no gross pay to post');
  }

  // Anchor the posting date to UTC so it resolves to the correct monthly
  // accounting period (local midnight in UTC+3 would otherwise fall into the
  // previous month).
  const postingDate = new Date(Date.UTC(run.year, run.month - 1, 1));

  const updatedRun = await prisma.$transaction(async (tx) => {
    // Idempotency pre-check: a run must never produce a second payroll journal.
    // The journal engine also dedupes on sourceKey, so a concurrent retry cannot
    // double-post either.
    const existingJournal = await tx.journalEntry.findFirst({
      where: { organizationId, sourceModule: 'PAYROLL', sourceId: run.id },
      select: { id: true },
    });

    if (existingJournal) {
      return tx.payrollRun.update({
        where: { id },
        data: { isApproved: true, postedToGl: true },
      });
    }

    const accounts = await resolvePayrollAccounts(tx, organizationId, totals);

    const lines: PostingLineInput[] = [
      {
        accountId: accounts.wages.id,
        description: 'Wages & Salaries',
        debit: totals.gross,
      },
    ];

    if (accounts.paye && totals.paye.greaterThan(0)) {
      lines.push({ accountId: accounts.paye.id, description: 'PAYE Tax Payable', credit: totals.paye });
    }
    if (accounts.nssf && totals.nssf.greaterThan(0)) {
      lines.push({ accountId: accounts.nssf.id, description: 'NSSF Payable', credit: totals.nssf });
    }
    if (accounts.nhif && totals.nhif.greaterThan(0)) {
      lines.push({ accountId: accounts.nhif.id, description: 'NHIF/SHIF Payable', credit: totals.nhif });
    }
    if (accounts.housing && totals.housing.greaterThan(0)) {
      lines.push({ accountId: accounts.housing.id, description: 'Housing Levy Payable', credit: totals.housing });
    }
    if (totals.net.greaterThan(0)) {
      lines.push({ accountId: accounts.netPay.id, description: 'Net Pay - Bank Transfer', credit: totals.net });
    }

    // The journal engine owns account balances, period locks, sequencing,
    // balance enforcement, audit and domain events. We never touch
    // Account.currentBalance here.
    await postJournalInTransaction(tx, {
      organizationId,
      branchId: req.user!.branchId ?? null,
      postingDate,
      description: `Payroll ${run.month}/${run.year}`,
      sourceModule: 'PAYROLL',
      sourceId: run.id,
      sourceKey: `payroll-run:${run.id}`,
      transactionRef: `PR-${run.year}-${String(run.month).padStart(2, '0')}`,
      status: 'POSTED',
      // Net pay settles into a bank/cash account, which is commonly a control
      // account in Phase 4 charts, so posting through it is permitted.
      allowControlAccounts: true,
      createdBy: userId,
      postedBy: userId,
      lines,
    });

    return tx.payrollRun.update({
      where: { id },
      data: {
        isApproved: true,
        postedToGl: true,
      },
    });
  });

  res.json({ data: updatedRun, message: 'Payroll run approved and posted to General Ledger' });
}));

// GET /api/payroll/:id/payslip/:employeeId
router.get('/:id/payslip/:employeeId', authenticateToken, authorize('SUPER_ADMIN', 'ADMIN', 'HR_MANAGER', 'FINANCE_MANAGER', 'EXECUTIVE'), validateParams(z.object({
  id: z.string().uuid(),
  employeeId: z.string().uuid(),
})), asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
  const { id, employeeId } = req.params;

  const payslip = await prisma.payslip.findFirst({
    where: {
      payrollRunId: id,
      employeeId,
      payrollRun: { organizationId: req.user!.organizationId },
    },
    include: {
      employee: {
        include: {
          user: { select: { id: true, fullName: true, email: true, organizationId: true } },
          department: { select: { id: true, name: true } },
        },
      },
      payrollRun: { select: { id: true, month: true, year: true, isApproved: true } },
    },
  });

  if (!payslip) {
    throw new AppError(404, 'NOT_FOUND', 'Payslip not found');
  }

  if (payslip.employee.user.organizationId !== req.user!.organizationId) {
    throw new AppError(403, 'FORBIDDEN', 'Access denied');
  }

  res.json({ data: payslip });
}));

export default router;
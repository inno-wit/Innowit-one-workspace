import {
  Prisma,
  LeaveRequestStatus,
  LeaveAdjustmentType,
  AttendanceStatus,
} from '@prisma/client';
import { prisma } from '../../prisma';
import { AppError } from '../../middleware/errorHandler';
import { recordAudit, emitDomainEvent } from '../accounting/audit';

export type { LeaveRequestStatus, LeaveAdjustmentType };

/**
 * Wave 5.7 — HR Leave service.
 *
 * Balance invariant:
 *
 *   available = entitled + carriedForward + adjustment - used - pending
 *
 * `pending` is a reservation created at submit time and released or converted
 * on approve/reject/cancel. `used` only moves when a request is approved, so
 * reporting never counts unapproved leave as consumption.
 *
 * Decisions run under SERIALIZABLE isolation with a bounded retry loop so two
 * concurrent approvals for the same employee cannot both pass the balance check.
 */

const MAX_SERIALIZABLE_ATTEMPTS = 3;

function toDecimal(value: Prisma.Decimal | number | string): Prisma.Decimal {
  return value instanceof Prisma.Decimal ? value : new Prisma.Decimal(String(value));
}

function toDateOnly(input: Date | string): Date {
  const source = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(source.getTime())) {
    throw new AppError(400, 'INVALID_DATE', 'A valid date is required.');
  }
  return new Date(
    Date.UTC(source.getUTCFullYear(), source.getUTCMonth(), source.getUTCDate())
  );
}

async function withSerializable<T>(
  fn: (tx: Prisma.TransactionClient, attempt: number) => Promise<T>
): Promise<T> {
  let lastError: unknown;
  for (let attempt = 1; attempt <= MAX_SERIALIZABLE_ATTEMPTS; attempt++) {
    try {
      return await prisma.$transaction((tx) => fn(tx, attempt - 1), {
        isolationLevel: Prisma.TransactionIsolationLevel.Serializable,
      });
    } catch (error) {
      lastError = error;
      const retryable =
        error instanceof Prisma.PrismaClientKnownRequestError &&
        (error.code === 'P2034' || error.code === 'P2002');
      if (!retryable || attempt === MAX_SERIALIZABLE_ATTEMPTS) throw error;
    }
  }
  throw lastError instanceof Error
    ? lastError
    : new AppError(500, 'TRANSACTION_FAILED', 'Leave transaction could not be completed.');
}

/** Inclusive business-day count; Saturday and Sunday are excluded. */
export function countBusinessDays(startDate: Date | string, endDate: Date | string): number {
  const start = toDateOnly(startDate);
  const end = toDateOnly(endDate);
  if (end < start) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'End date cannot precede start date.');
  }

  let days = 0;
  const cursor = new Date(start);
  while (cursor <= end) {
    const weekday = cursor.getUTCDay();
    if (weekday !== 0 && weekday !== 6) days += 1;
    cursor.setUTCDate(cursor.getUTCDate() + 1);
  }
  return days;
}

export function availableDays(balance: {
  entitledDays: Prisma.Decimal;
  carriedForwardDays: Prisma.Decimal;
  adjustmentDays: Prisma.Decimal;
  usedDays: Prisma.Decimal;
  pendingDays: Prisma.Decimal;
}): Prisma.Decimal {
  return balance.entitledDays
    .plus(balance.carriedForwardDays)
    .plus(balance.adjustmentDays)
    .minus(balance.usedDays)
    .minus(balance.pendingDays);
}

export interface LeaveActor {
  organizationId: string;
  userId?: string | null;
  branchId?: string | null;
  ipAddress?: string | null;
}

async function assertEmployeeInOrg(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string
): Promise<{ id: string }> {
  const employee = await tx.employee.findFirst({
    where: { id: employeeId, organizationId },
    select: { id: true },
  });
  if (!employee) {
    throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found in this organisation.');
  }
  return employee;
}

async function assertLeaveTypeInOrg(
  tx: Prisma.TransactionClient,
  organizationId: string,
  leaveTypeId: string
) {
  const leaveType = await tx.leaveType.findFirst({
    where: { id: leaveTypeId, organizationId },
  });
  if (!leaveType) {
    throw new AppError(404, 'LEAVE_TYPE_NOT_FOUND', 'Leave type not found in this organisation.');
  }
  return leaveType;
}

/** Ensure a balance row exists, seeding entitlement from the leave type. */
async function ensureBalance(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string,
  leaveTypeId: string,
  year: number
) {
  const existing = await tx.leaveBalance.findUnique({
    where: {
      organizationId_employeeId_leaveTypeId_year: {
        organizationId,
        employeeId,
        leaveTypeId,
        year,
      },
    },
  });
  if (existing) return existing;

  const leaveType = await assertLeaveTypeInOrg(tx, organizationId, leaveTypeId);

  return tx.leaveBalance.create({
    data: {
      organizationId,
      employeeId,
      leaveTypeId,
      year,
      entitledDays: leaveType.annualEntitlementDays,
    },
  });
}

async function nextRequestNumber(
  tx: Prisma.TransactionClient,
  organizationId: string,
  year: number,
  attempt: number
): Promise<string> {
  const prefix = `LV-${year}-`;
  const last = await tx.leaveRequest.findFirst({
    where: { organizationId, requestNumber: { startsWith: prefix } },
    orderBy: { requestNumber: 'desc' },
    select: { requestNumber: true },
  });
  let nextSeq = 1 + attempt;
  if (last) {
    const parsed = parseInt(last.requestNumber.replace(prefix, ''), 10);
    if (!Number.isNaN(parsed)) nextSeq = parsed + 1 + attempt;
  }
  const sequence = String(nextSeq).padStart(6, '0');
  return `${prefix}${sequence}`;
}

// ============================================================================
// Leave types
// ============================================================================

export interface LeaveTypeInput extends LeaveActor {
  code: string;
  name: string;
  annualEntitlementDays?: number | string;
  isPaid?: boolean;
  requiresApproval?: boolean;
  isActive?: boolean;
}

export async function createLeaveType(input: LeaveTypeInput) {
  const code = input.code.trim().toUpperCase();
  if (!code) throw new AppError(400, 'INVALID_LEAVE_TYPE', 'A leave type code is required.');

  return prisma.$transaction(async (tx) => {
    const duplicate = await tx.leaveType.findFirst({
      where: { organizationId: input.organizationId, code },
      select: { id: true },
    });
    if (duplicate) {
      throw new AppError(
        409,
        'LEAVE_TYPE_CODE_EXISTS',
        `Leave type code "${code}" already exists for this organisation.`
      );
    }

    const leaveType = await tx.leaveType.create({
      data: {
        organizationId: input.organizationId,
        code,
        name: input.name.trim(),
        annualEntitlementDays: toDecimal(input.annualEntitlementDays ?? 0),
        isPaid: input.isPaid ?? true,
        requiresApproval: input.requiresApproval ?? true,
        isActive: input.isActive ?? true,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_TYPE_CREATED',
      entityType: 'LeaveType',
      entityId: leaveType.id,
      changes: { code: leaveType.code, name: leaveType.name },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.type_created',
      aggregateType: 'LeaveType',
      aggregateId: leaveType.id,
      payload: { code: leaveType.code, name: leaveType.name },
    });

    return leaveType;
  });
}

export async function listLeaveTypes(
  organizationId: string,
  isActive?: boolean,
  page = 1,
  limit = 50
) {
  const safePage = Math.max(1, page);
  const safeLimit = Math.min(200, Math.max(1, limit));
  const where: Prisma.LeaveTypeWhereInput = {
    organizationId,
    ...(isActive === undefined ? {} : { isActive }),
  };

  const [data, total] = await Promise.all([
    prisma.leaveType.findMany({
      where,
      orderBy: [{ name: 'asc' }],
      skip: (safePage - 1) * safeLimit,
      take: safeLimit,
    }),
    prisma.leaveType.count({ where }),
  ]);

  return {
    data,
    pagination: {
      page: safePage,
      limit: safeLimit,
      total,
      totalPages: Math.ceil(total / safeLimit),
    },
  };
}

export async function getLeaveType(organizationId: string, leaveTypeId: string) {
  const leaveType = await prisma.leaveType.findFirst({
    where: { id: leaveTypeId, organizationId },
  });
  if (!leaveType) {
    throw new AppError(404, 'LEAVE_TYPE_NOT_FOUND', 'Leave type not found.');
  }
  return leaveType;
}

export interface UpdateLeaveTypeInput extends LeaveActor {
  leaveTypeId: string;
  name?: string;
  annualEntitlementDays?: number | string;
  isPaid?: boolean;
  requiresApproval?: boolean;
  isActive?: boolean;
}

export async function updateLeaveType(input: UpdateLeaveTypeInput) {
  return prisma.$transaction(async (tx) => {
    const existing = await assertLeaveTypeInOrg(tx, input.organizationId, input.leaveTypeId);

    const leaveType = await tx.leaveType.update({
      where: { id: existing.id },
      data: {
        ...(input.name === undefined ? {} : { name: input.name.trim() }),
        ...(input.annualEntitlementDays === undefined
          ? {}
          : { annualEntitlementDays: toDecimal(input.annualEntitlementDays) }),
        ...(input.isPaid === undefined ? {} : { isPaid: input.isPaid }),
        ...(input.requiresApproval === undefined
          ? {}
          : { requiresApproval: input.requiresApproval }),
        ...(input.isActive === undefined ? {} : { isActive: input.isActive }),
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_TYPE_UPDATED',
      entityType: 'LeaveType',
      entityId: leaveType.id,
      changes: { name: leaveType.name, isActive: leaveType.isActive },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.type_updated',
      aggregateType: 'LeaveType',
      aggregateId: leaveType.id,
      payload: { code: leaveType.code, name: leaveType.name },
    });

    return leaveType;
  });
}

export async function deleteLeaveType(
  actor: LeaveActor,
  leaveTypeId: string
): Promise<void> {
  await prisma.$transaction(async (tx) => {
    const existing = await assertLeaveTypeInOrg(tx, actor.organizationId, leaveTypeId);

    const usage = await tx.leaveBalance.count({
      where: { organizationId: actor.organizationId, leaveTypeId },
    });
    if (usage > 0) {
      throw new AppError(
        409,
        'LEAVE_TYPE_IN_USE',
        'This leave type has balances or requests and cannot be deleted. Deactivate it instead.'
      );
    }

    await tx.leaveType.delete({ where: { id: existing.id } });

    await recordAudit(tx, {
      organizationId: actor.organizationId,
      branchId: actor.branchId ?? null,
      userId: actor.userId ?? null,
      action: 'LEAVE_TYPE_DELETED',
      entityType: 'LeaveType',
      entityId: existing.id,
      changes: { code: existing.code, name: existing.name },
      ipAddress: actor.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: actor.organizationId,
      eventType: 'leave.type_deleted',
      aggregateType: 'LeaveType',
      aggregateId: existing.id,
      payload: { code: existing.code },
    });
  });
}

// ============================================================================
// Balances
// ============================================================================

export async function listLeaveBalances(params: {
  organizationId: string;
  employeeId?: string;
  leaveTypeId?: string;
  year?: number;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));

  const where: Prisma.LeaveBalanceWhereInput = {
    organizationId: params.organizationId,
    ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    ...(params.leaveTypeId ? { leaveTypeId: params.leaveTypeId } : {}),
    ...(params.year ? { year: params.year } : {}),
  };

  const [rows, total] = await Promise.all([
    prisma.leaveBalance.findMany({
      where,
      include: { leaveType: { select: { code: true, name: true } } },
      orderBy: [{ year: 'desc' }, { employeeId: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.leaveBalance.count({ where }),
  ]);

  const data = rows.map((row) => ({
    ...row,
    availableDays: availableDays(row),
  }));

  return {
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// ============================================================================
// Requests
// ============================================================================

export interface CreateLeaveRequestInput extends LeaveActor {
  employeeId: string;
  leaveTypeId: string;
  startDate: Date | string;
  endDate: Date | string;
  reason?: string | null;
  daysRequested?: number | string;
}

export async function createLeaveRequest(input: CreateLeaveRequestInput) {
  const startDate = toDateOnly(input.startDate);
  const endDate = toDateOnly(input.endDate);

  const computedDays = countBusinessDays(startDate, endDate);
  if (computedDays <= 0) {
    throw new AppError(
      400,
      'INVALID_LEAVE_WINDOW',
      'A leave request must cover at least one business day.'
    );
  }
  const daysRequested = toDecimal(input.daysRequested ?? computedDays);
  if (daysRequested.lte(0)) {
    throw new AppError(400, 'INVALID_LEAVE_DAYS', 'Requested days must be greater than zero.');
  }

  const year = startDate.getUTCFullYear();

  return withSerializable(async (tx, attempt) => {
    await assertEmployeeInOrg(tx, input.organizationId, input.employeeId);
    const leaveType = await assertLeaveTypeInOrg(
      tx,
      input.organizationId,
      input.leaveTypeId
    );
    if (!leaveType.isActive) {
      throw new AppError(409, 'LEAVE_TYPE_INACTIVE', 'This leave type is not active.');
    }

    const overlapping = await tx.leaveRequest.findFirst({
      where: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        status: { in: [LeaveRequestStatus.PENDING, LeaveRequestStatus.APPROVED] },
        startDate: { lte: endDate },
        endDate: { gte: startDate },
      },
      select: { id: true, requestNumber: true },
    });
    if (overlapping) {
      throw new AppError(
        409,
        'LEAVE_REQUEST_OVERLAP',
        `This leave window overlaps existing request ${overlapping.requestNumber}.`
      );
    }

    const balance = await ensureBalance(
      tx,
      input.organizationId,
      input.employeeId,
      input.leaveTypeId,
      year
    );

    const available = availableDays(balance);
    if (available.lt(daysRequested)) {
      throw new AppError(
        409,
        'INSUFFICIENT_LEAVE_BALANCE',
        `Insufficient ${leaveType.name} balance: ${available.toFixed(2)} day(s) available, ${daysRequested.toFixed(2)} requested.`
      );
    }

    const requestNumber = await nextRequestNumber(
      tx,
      input.organizationId,
      year,
      attempt
    );

    const request = await tx.leaveRequest.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        leaveTypeId: input.leaveTypeId,
        requestNumber,
        startDate,
        endDate,
        daysRequested,
        reason: input.reason ?? null,
        status: LeaveRequestStatus.PENDING,
      },
    });

    await tx.leaveBalance.update({
      where: { id: balance.id },
      data: { pendingDays: balance.pendingDays.plus(daysRequested) },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_REQUEST_SUBMITTED',
      entityType: 'LeaveRequest',
      entityId: request.id,
      changes: {
        requestNumber,
        startDate,
        endDate,
        daysRequested,
        leaveTypeCode: leaveType.code,
      },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.requested',
      aggregateType: 'LeaveRequest',
      aggregateId: request.id,
      payload: {
        requestNumber,
        employeeId: input.employeeId,
        leaveTypeId: input.leaveTypeId,
        daysRequested,
      },
    });

    return request;
  });
}

export async function listLeaveRequests(params: {
  organizationId: string;
  employeeId?: string;
  status?: LeaveRequestStatus;
  leaveTypeId?: string;
  startDate?: Date | string;
  endDate?: Date | string;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));

  const where: Prisma.LeaveRequestWhereInput = {
    organizationId: params.organizationId,
    ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    ...(params.status ? { status: params.status } : {}),
    ...(params.leaveTypeId ? { leaveTypeId: params.leaveTypeId } : {}),
  };

  if (params.startDate || params.endDate) {
    where.AND = [
      params.endDate ? { startDate: { lte: toDateOnly(params.endDate) } } : {},
      params.startDate ? { endDate: { gte: toDateOnly(params.startDate) } } : {},
    ];
  }

  const [data, total] = await Promise.all([
    prisma.leaveRequest.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.leaveRequest.count({ where }),
  ]);

  return {
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getLeaveRequest(organizationId: string, requestId: string) {
  const request = await prisma.leaveRequest.findFirst({
    where: { id: requestId, organizationId },
  });
  if (!request) {
    throw new AppError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request not found.');
  }
  return request;
}

async function loadRequestForDecision(
  tx: Prisma.TransactionClient,
  organizationId: string,
  requestId: string
) {
  const request = await tx.leaveRequest.findFirst({
    where: { id: requestId, organizationId },
  });
  if (!request) {
    throw new AppError(404, 'LEAVE_REQUEST_NOT_FOUND', 'Leave request not found.');
  }
  return request;
}

async function loadBalanceForRequest(
  tx: Prisma.TransactionClient,
  request: { organizationId: string; employeeId: string; leaveTypeId: string; startDate: Date }
) {
  const year = request.startDate.getUTCFullYear();
  return ensureBalance(
    tx,
    request.organizationId,
    request.employeeId,
    request.leaveTypeId,
    year
  );
}

export interface DecisionInput extends LeaveActor {
  requestId: string;
  decisionNotes?: string | null;
}

export async function approveLeaveRequest(input: DecisionInput) {
  return withSerializable(async (tx, attempt) => {
    const request = await loadRequestForDecision(
      tx,
      input.organizationId,
      input.requestId
    );

    // Idempotent replay: approving an approved request is a no-op.
    if (request.status === LeaveRequestStatus.APPROVED) return request;
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new AppError(
        409,
        'INVALID_LEAVE_TRANSITION',
        `Cannot approve a leave request in ${request.status} state.`
      );
    }

    const balance = await loadBalanceForRequest(tx, request);
    const pendingAfter = balance.pendingDays.minus(request.daysRequested);
    const usedAfter = balance.usedDays.plus(request.daysRequested);

    const updatedBalance = await tx.leaveBalance.update({
      where: { id: balance.id },
      data: {
        pendingDays: pendingAfter.lt(0) ? toDecimal(0) : pendingAfter,
        usedDays: usedAfter,
      },
    });

    const decided = await tx.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: LeaveRequestStatus.APPROVED,
        decidedBy: input.userId ?? null,
        decidedAt: new Date(),
        decisionNotes: input.decisionNotes ?? null,
      },
    });

    await tx.leaveBalanceAdjustment.create({
      data: {
        organizationId: input.organizationId,
        leaveBalanceId: updatedBalance.id,
        employeeId: request.employeeId,
        leaveTypeId: request.leaveTypeId,
        type: LeaveAdjustmentType.USAGE,
        days: request.daysRequested.negated(),
        reason: `Leave request ${request.requestNumber} approved`,
        referenceType: 'LeaveRequest',
        referenceId: request.id,
        createdBy: input.userId ?? null,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_REQUEST_APPROVED',
      entityType: 'LeaveRequest',
      entityId: request.id,
      changes: {
        requestNumber: request.requestNumber,
        daysRequested: request.daysRequested,
        usedDaysAfter: usedAfter,
      },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.approved',
      aggregateType: 'LeaveRequest',
      aggregateId: request.id,
      payload: {
        requestNumber: request.requestNumber,
        employeeId: request.employeeId,
        daysRequested: request.daysRequested,
      },
    });

    return decided;
  });
}

export async function rejectLeaveRequest(input: DecisionInput) {
  return withSerializable(async (tx, attempt) => {
    const request = await loadRequestForDecision(
      tx,
      input.organizationId,
      input.requestId
    );

    if (request.status === LeaveRequestStatus.REJECTED) return request;
    if (request.status !== LeaveRequestStatus.PENDING) {
      throw new AppError(
        409,
        'INVALID_LEAVE_TRANSITION',
        `Cannot reject a leave request in ${request.status} state.`
      );
    }

    const balance = await loadBalanceForRequest(tx, request);
    const pendingAfter = balance.pendingDays.minus(request.daysRequested);

    await tx.leaveBalance.update({
      where: { id: balance.id },
      data: { pendingDays: pendingAfter.lt(0) ? toDecimal(0) : pendingAfter },
    });

    const decided = await tx.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: LeaveRequestStatus.REJECTED,
        decidedBy: input.userId ?? null,
        decidedAt: new Date(),
        decisionNotes: input.decisionNotes ?? null,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_REQUEST_REJECTED',
      entityType: 'LeaveRequest',
      entityId: request.id,
      changes: { requestNumber: request.requestNumber, decisionNotes: input.decisionNotes ?? null },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.rejected',
      aggregateType: 'LeaveRequest',
      aggregateId: request.id,
      payload: {
        requestNumber: request.requestNumber,
        employeeId: request.employeeId,
      },
    });

    return decided;
  });
}

export async function cancelLeaveRequest(input: DecisionInput) {
  return withSerializable(async (tx, attempt) => {
    const request = await loadRequestForDecision(
      tx,
      input.organizationId,
      input.requestId
    );

    if (request.status === LeaveRequestStatus.CANCELLED) return request;
    if (request.status === LeaveRequestStatus.REJECTED) {
      throw new AppError(
        409,
        'INVALID_LEAVE_TRANSITION',
        'A rejected leave request cannot be cancelled.'
      );
    }

    const balance = await loadBalanceForRequest(tx, request);
    const wasApproved = request.status === LeaveRequestStatus.APPROVED;

    if (wasApproved) {
      const usedAfter = balance.usedDays.minus(request.daysRequested);
      if (usedAfter.lt(0)) {
        throw new AppError(
          409,
          'BALANCE_ALREADY_CONSUMED',
          'Cancelling this approved request would drive used days below zero.'
        );
      }
      const updatedBalance = await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { usedDays: usedAfter },
      });
      await tx.leaveBalanceAdjustment.create({
        data: {
          organizationId: input.organizationId,
          leaveBalanceId: updatedBalance.id,
          employeeId: request.employeeId,
          leaveTypeId: request.leaveTypeId,
          type: LeaveAdjustmentType.REVERSAL,
          days: request.daysRequested,
          reason: `Leave request ${request.requestNumber} cancelled after approval`,
          referenceType: 'LeaveRequest',
          referenceId: request.id,
          createdBy: input.userId ?? null,
        },
      });
    } else {
      const pendingAfter = balance.pendingDays.minus(request.daysRequested);
      await tx.leaveBalance.update({
        where: { id: balance.id },
        data: { pendingDays: pendingAfter.lt(0) ? toDecimal(0) : pendingAfter },
      });
    }

    const cancelled = await tx.leaveRequest.update({
      where: { id: request.id },
      data: {
        status: LeaveRequestStatus.CANCELLED,
        cancelledAt: new Date(),
        decisionNotes: input.decisionNotes ?? request.decisionNotes,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_REQUEST_CANCELLED',
      entityType: 'LeaveRequest',
      entityId: request.id,
      changes: {
        requestNumber: request.requestNumber,
        wasApproved,
        daysReleased: request.daysRequested,
      },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.cancelled',
      aggregateType: 'LeaveRequest',
      aggregateId: request.id,
      payload: {
        requestNumber: request.requestNumber,
        employeeId: request.employeeId,
        wasApproved,
      },
    });

    return cancelled;
  });
}

// ============================================================================
// Balance adjustments
// ============================================================================

export interface CreateAdjustmentInput extends LeaveActor {
  leaveBalanceId: string;
  type: LeaveAdjustmentType;
  days: number | string;
  reason?: string | null;
  referenceType?: string | null;
  referenceId?: string | null;
}

export async function createLeaveAdjustment(input: CreateAdjustmentInput) {
  const rawDays = toDecimal(input.days);
  if (rawDays.isZero()) {
    throw new AppError(400, 'INVALID_ADJUSTMENT', 'Adjustment days cannot be zero.');
  }
  if (rawDays.abs().gt(366)) {
    throw new AppError(400, 'INVALID_ADJUSTMENT', 'A single adjustment cannot exceed 366 days.');
  }

  return withSerializable(async (tx, attempt) => {
    const balance = await tx.leaveBalance.findFirst({
      where: { id: input.leaveBalanceId, organizationId: input.organizationId },
    });
    if (!balance) {
      throw new AppError(404, 'LEAVE_BALANCE_NOT_FOUND', 'Leave balance not found.');
    }

    const update: Prisma.LeaveBalanceUpdateInput = {};
    const absDays = rawDays.abs();

    switch (input.type) {
      case LeaveAdjustmentType.ACCRUAL:
        update.entitledDays = balance.entitledDays.plus(absDays);
        break;
      case LeaveAdjustmentType.CARRY_FORWARD:
        update.carriedForwardDays = balance.carriedForwardDays.plus(absDays);
        break;
      case LeaveAdjustmentType.ADJUSTMENT:
        update.adjustmentDays = balance.adjustmentDays.plus(rawDays);
        break;
      case LeaveAdjustmentType.EXPIRY:
        if (rawDays.gt(0)) {
          throw new AppError(
            400,
            'INVALID_ADJUSTMENT',
            'An EXPIRY adjustment must be a negative number of days.'
          );
        }
        update.adjustmentDays = balance.adjustmentDays.plus(rawDays);
        break;
      case LeaveAdjustmentType.USAGE: {
        const usedAfter = balance.usedDays.plus(absDays);
        update.usedDays = usedAfter;
        break;
      }
      case LeaveAdjustmentType.REVERSAL: {
        const usedAfter = balance.usedDays.minus(absDays);
        if (usedAfter.lt(0)) {
          throw new AppError(
            409,
            'BALANCE_ALREADY_CONSUMED',
            'This reversal would drive used days below zero.'
          );
        }
        update.usedDays = usedAfter;
        break;
      }
      default:
        throw new AppError(400, 'INVALID_ADJUSTMENT_TYPE', 'Unsupported adjustment type.');
    }

    const updatedBalance = await tx.leaveBalance.update({
      where: { id: balance.id },
      data: update,
    });

    const adjustment = await tx.leaveBalanceAdjustment.create({
      data: {
        organizationId: input.organizationId,
        leaveBalanceId: balance.id,
        employeeId: balance.employeeId,
        leaveTypeId: balance.leaveTypeId,
        type: input.type,
        days: rawDays,
        reason: input.reason ?? null,
        referenceType: input.referenceType ?? null,
        referenceId: input.referenceId ?? null,
        createdBy: input.userId ?? null,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'LEAVE_BALANCE_ADJUSTED',
      entityType: 'LeaveBalanceAdjustment',
      entityId: adjustment.id,
      changes: {
        leaveBalanceId: balance.id,
        type: input.type,
        days: rawDays,
        availableDaysAfter: availableDays(updatedBalance),
      },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'leave.adjusted',
      aggregateType: 'LeaveBalance',
      aggregateId: balance.id,
      payload: {
        employeeId: balance.employeeId,
        leaveTypeId: balance.leaveTypeId,
        type: input.type,
        days: rawDays,
      },
    });

    return adjustment;
  });
}

export async function listLeaveAdjustments(params: {
  organizationId: string;
  employeeId?: string;
  leaveTypeId?: string;
  type?: LeaveAdjustmentType;
  year?: number;
  page?: number;
  limit?: number;
}) {
  const page = Math.max(1, params.page ?? 1);
  const limit = Math.min(200, Math.max(1, params.limit ?? 50));

  const where: Prisma.LeaveBalanceAdjustmentWhereInput = {
    organizationId: params.organizationId,
    ...(params.employeeId ? { employeeId: params.employeeId } : {}),
    ...(params.leaveTypeId ? { leaveTypeId: params.leaveTypeId } : {}),
    ...(params.type ? { type: params.type } : {}),
    ...(params.year ? { leaveBalance: { year: params.year } } : {}),
  };

  const [data, total] = await Promise.all([
    prisma.leaveBalanceAdjustment.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.leaveBalanceAdjustment.count({ where }),
  ]);

  return {
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

// Re-exported for consumers that classify attendance alongside leave days.
export { AttendanceStatus };

import { Prisma, AttendanceStatus, AttendanceSource } from '@prisma/client';
import { prisma } from '../../prisma';
import { AppError } from '../../middleware/errorHandler';
import { recordAudit, emitDomainEvent } from '../accounting/audit';

export type { AttendanceStatus };

/**
 * Wave 5.7 — HR Attendance service.
 *
 * All mutations run inside a transaction that also writes the audit row and
 * the domain-event outbox row, so a rolled-back write never leaves a phantom
 * trail behind.
 *
 * Timezone: the operating entities are Kenyan, so payroll-facing attendance
 * classification uses a fixed UTC+3 offset. Storing timestamps in UTC keeps
 * cross-region reporting unambiguous.
 */

export const HR_TIMEZONE_OFFSET_MINUTES = 180; // Africa/Nairobi (UTC+3)
export const WORK_START_MINUTES = 9 * 60; // 09:00 local
export const LATE_THRESHOLD_MINUTES = 15; // grace period after 09:00
export const HALF_DAY_THRESHOLD_MINUTES = 4 * 60; // < 4h worked is a half day

export interface AttendanceActor {
  organizationId: string;
  userId?: string | null;
  branchId?: string | null;
  ipAddress?: string | null;
}

/** Normalise any date-ish input to a UTC-midnight `DATE` value. */
export function toDateOnly(input: Date | string): Date {
  const source = typeof input === 'string' ? new Date(input) : input;
  if (Number.isNaN(source.getTime())) {
    throw new AppError(400, 'INVALID_DATE', 'A valid date is required.');
  }
  return new Date(
    Date.UTC(source.getUTCFullYear(), source.getUTCMonth(), source.getUTCDate())
  );
}

/** Minutes since local midnight for a UTC instant. */
export function localMinutesOfDay(at: Date): number {
  const shifted = new Date(at.getTime() + HR_TIMEZONE_OFFSET_MINUTES * 60_000);
  return shifted.getUTCHours() * 60 + shifted.getUTCMinutes();
}

/** Classify a clock-in instant as PRESENT or LATE against the grace period. */
export function classifyClockIn(at: Date): AttendanceStatus {
  return localMinutesOfDay(at) > WORK_START_MINUTES + LATE_THRESHOLD_MINUTES
    ? AttendanceStatus.LATE
    : AttendanceStatus.PRESENT;
}

/**
 * Downgrade to HALF_DAY when fewer than the half-day threshold of minutes were
 * worked. LATE is preserved when the employee was already late.
 */
export function classifyWorkedMinutes(
  baseStatus: AttendanceStatus,
  workedMinutes: number
): AttendanceStatus {
  if (workedMinutes < HALF_DAY_THRESHOLD_MINUTES) return AttendanceStatus.HALF_DAY;
  return baseStatus;
}

async function assertEmployeeInOrg(
  tx: Prisma.TransactionClient,
  organizationId: string,
  employeeId: string
): Promise<{ id: string; userId: string }> {
  const employee = await tx.employee.findFirst({
    where: { id: employeeId, organizationId },
    select: { id: true, userId: true },
  });
  if (!employee) {
    throw new AppError(404, 'EMPLOYEE_NOT_FOUND', 'Employee not found in this organisation.');
  }
  return employee;
}

export interface ClockInInput extends AttendanceActor {
  employeeId: string;
  at?: Date;
  notes?: string | null;
}

export async function clockIn(input: ClockInInput) {
  const at = input.at ?? new Date();
  const date = toDateOnly(at);

  return prisma.$transaction(async (tx) => {
    await assertEmployeeInOrg(tx, input.organizationId, input.employeeId);

    const existing = await tx.attendanceRecord.findUnique({
      where: {
        organizationId_employeeId_date: {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          date,
        },
      },
    });

    if (existing?.clockIn) {
      throw new AppError(
        409,
        'ATTENDANCE_ALREADY_CLOCKED_IN',
        'This employee has already clocked in for the selected date.'
      );
    }

    const status = classifyClockIn(at);
    const record = existing
      ? await tx.attendanceRecord.update({
          where: { id: existing.id },
          data: {
            clockIn: at,
            status,
            source: AttendanceSource.CLOCK,
            notes: input.notes ?? existing.notes,
          },
        })
      : await tx.attendanceRecord.create({
          data: {
            organizationId: input.organizationId,
            employeeId: input.employeeId,
            date,
            clockIn: at,
            status,
            source: AttendanceSource.CLOCK,
            notes: input.notes ?? null,
            createdBy: input.userId ?? null,
          },
        });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'ATTENDANCE_CLOCK_IN',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      changes: { date: record.date, clockIn: at, status },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'attendance.clocked_in',
      aggregateType: 'AttendanceRecord',
      aggregateId: record.id,
      payload: {
        employeeId: input.employeeId,
        date: record.date,
        clockIn: at,
        status,
      },
    });

    return record;
  });
}

export interface ClockOutInput extends AttendanceActor {
  employeeId: string;
  at?: Date;
}

export async function clockOut(input: ClockOutInput) {
  const at = input.at ?? new Date();
  const date = toDateOnly(at);

  return prisma.$transaction(async (tx) => {
    await assertEmployeeInOrg(tx, input.organizationId, input.employeeId);

    const existing = await tx.attendanceRecord.findUnique({
      where: {
        organizationId_employeeId_date: {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          date,
        },
      },
    });

    if (!existing || !existing.clockIn) {
      throw new AppError(
        400,
        'ATTENDANCE_NOT_CLOCKED_IN',
        'Cannot clock out without a matching clock-in for the selected date.'
      );
    }
    if (existing.clockOut) {
      throw new AppError(
        409,
        'ATTENDANCE_ALREADY_CLOCKED_OUT',
        'This employee has already clocked out for the selected date.'
      );
    }
    if (at.getTime() < existing.clockIn.getTime()) {
      throw new AppError(
        400,
        'INVALID_CLOCK_OUT',
        'Clock-out time cannot precede the clock-in time.'
      );
    }

    const workedMinutes = Math.max(
      0,
      Math.round((at.getTime() - existing.clockIn.getTime()) / 60_000)
    );
    const status = classifyWorkedMinutes(existing.status, workedMinutes);

    const record = await tx.attendanceRecord.update({
      where: { id: existing.id },
      data: { clockOut: at, workedMinutes, status },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'ATTENDANCE_CLOCK_OUT',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      changes: { clockOut: at, workedMinutes, status },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'attendance.clocked_out',
      aggregateType: 'AttendanceRecord',
      aggregateId: record.id,
      payload: {
        employeeId: input.employeeId,
        date: record.date,
        clockOut: at,
        workedMinutes,
        status,
      },
    });

    return record;
  });
}

export interface ManualAttendanceInput extends AttendanceActor {
  employeeId: string;
  date: Date | string;
  status: AttendanceStatus;
  clockIn?: Date | null;
  clockOut?: Date | null;
  notes?: string | null;
}

export async function createManualAttendance(input: ManualAttendanceInput) {
  const date = toDateOnly(input.date);

  return prisma.$transaction(async (tx) => {
    await assertEmployeeInOrg(tx, input.organizationId, input.employeeId);

    const existing = await tx.attendanceRecord.findUnique({
      where: {
        organizationId_employeeId_date: {
          organizationId: input.organizationId,
          employeeId: input.employeeId,
          date,
        },
      },
      select: { id: true },
    });
    if (existing) {
      throw new AppError(
        409,
        'ATTENDANCE_RECORD_EXISTS',
        'An attendance record already exists for this employee and date.'
      );
    }

    if (input.clockIn && input.clockOut && input.clockOut < input.clockIn) {
      throw new AppError(
        400,
        'INVALID_ATTENDANCE_WINDOW',
        'Clock-out time cannot precede the clock-in time.'
      );
    }

    const workedMinutes =
      input.clockIn && input.clockOut
        ? Math.max(
            0,
            Math.round((input.clockOut.getTime() - input.clockIn.getTime()) / 60_000)
          )
        : null;

    const record = await tx.attendanceRecord.create({
      data: {
        organizationId: input.organizationId,
        employeeId: input.employeeId,
        date,
        clockIn: input.clockIn ?? null,
        clockOut: input.clockOut ?? null,
        workedMinutes,
        status: input.status,
        source: AttendanceSource.MANUAL,
        notes: input.notes ?? null,
        createdBy: input.userId ?? null,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'ATTENDANCE_MANUAL_ENTRY',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      changes: { date: record.date, status: record.status, workedMinutes },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'attendance.manual_entry',
      aggregateType: 'AttendanceRecord',
      aggregateId: record.id,
      payload: {
        employeeId: input.employeeId,
        date: record.date,
        status: record.status,
      },
    });

    return record;
  });
}

export interface CorrectionInput extends AttendanceActor {
  recordId: string;
  status?: AttendanceStatus;
  clockIn?: Date | null;
  clockOut?: Date | null;
  workedMinutes?: number | null;
  notes?: string | null;
  correctionReason: string;
}

export async function correctAttendanceRecord(input: CorrectionInput) {
  if (!input.correctionReason || input.correctionReason.trim().length < 3) {
    throw new AppError(
      400,
      'CORRECTION_REASON_REQUIRED',
      'A correction reason of at least 3 characters is required.'
    );
  }

  return prisma.$transaction(async (tx) => {
    const existing = await tx.attendanceRecord.findFirst({
      where: { id: input.recordId, organizationId: input.organizationId },
    });
    if (!existing) {
      throw new AppError(404, 'ATTENDANCE_NOT_FOUND', 'Attendance record not found.');
    }

    const clockIn = input.clockIn === undefined ? existing.clockIn : input.clockIn;
    const clockOut = input.clockOut === undefined ? existing.clockOut : input.clockOut;
    if (clockIn && clockOut && clockOut.getTime() < clockIn.getTime()) {
      throw new AppError(
        400,
        'INVALID_ATTENDANCE_WINDOW',
        'Clock-out time cannot precede the clock-in time.'
      );
    }

    const workedMinutes =
      input.workedMinutes !== undefined
        ? input.workedMinutes
        : clockIn && clockOut
          ? Math.max(0, Math.round((clockOut.getTime() - clockIn.getTime()) / 60_000))
          : existing.workedMinutes;

    const status = input.status ?? existing.status;

    const record = await tx.attendanceRecord.update({
      where: { id: existing.id },
      data: {
        clockIn,
        clockOut,
        workedMinutes,
        status,
        source: AttendanceSource.CORRECTION,
        correctedBy: input.userId ?? null,
        correctionReason: input.correctionReason.trim(),
        notes: input.notes === undefined ? existing.notes : input.notes,
      },
    });

    await recordAudit(tx, {
      organizationId: input.organizationId,
      branchId: input.branchId ?? null,
      userId: input.userId ?? null,
      action: 'ATTENDANCE_CORRECTION',
      entityType: 'AttendanceRecord',
      entityId: record.id,
      changes: {
        before: {
          status: existing.status,
          clockIn: existing.clockIn,
          clockOut: existing.clockOut,
          workedMinutes: existing.workedMinutes,
          source: existing.source,
        },
        after: {
          status: record.status,
          clockIn: record.clockIn,
          clockOut: record.clockOut,
          workedMinutes: record.workedMinutes,
          source: record.source,
        },
        reason: input.correctionReason,
      },
      ipAddress: input.ipAddress ?? null,
    });

    await emitDomainEvent(tx, {
      organizationId: input.organizationId,
      eventType: 'attendance.corrected',
      aggregateType: 'AttendanceRecord',
      aggregateId: record.id,
      payload: {
        employeeId: record.employeeId,
        date: record.date,
        status: record.status,
        reason: input.correctionReason,
      },
    });

    return record;
  });
}

export interface AttendanceQuery {
  organizationId: string;
  employeeId?: string;
  startDate?: Date | string;
  endDate?: Date | string;
  status?: AttendanceStatus;
  page?: number;
  limit?: number;
}

export async function listAttendance(query: AttendanceQuery) {
  const page = Math.max(1, query.page ?? 1);
  const limit = Math.min(200, Math.max(1, query.limit ?? 50));

  const where: Prisma.AttendanceRecordWhereInput = {
    organizationId: query.organizationId,
    ...(query.employeeId ? { employeeId: query.employeeId } : {}),
    ...(query.status ? { status: query.status } : {}),
  };

  if (query.startDate || query.endDate) {
    where.date = {};
    if (query.startDate) where.date.gte = toDateOnly(query.startDate);
    if (query.endDate) where.date.lte = toDateOnly(query.endDate);
  }

  const [data, total] = await Promise.all([
    prisma.attendanceRecord.findMany({
      where,
      orderBy: [{ date: 'desc' }, { employeeId: 'asc' }],
      skip: (page - 1) * limit,
      take: limit,
    }),
    prisma.attendanceRecord.count({ where }),
  ]);

  return {
    data,
    pagination: { page, limit, total, totalPages: Math.ceil(total / limit) },
  };
}

export async function getAttendanceRecord(organizationId: string, recordId: string) {
  const record = await prisma.attendanceRecord.findFirst({
    where: { id: recordId, organizationId },
  });
  if (!record) {
    throw new AppError(404, 'ATTENDANCE_NOT_FOUND', 'Attendance record not found.');
  }
  return record;
}

export interface AttendanceSummaryQuery {
  organizationId: string;
  employeeId?: string;
  startDate: Date | string;
  endDate: Date | string;
}

export async function getAttendanceSummary(query: AttendanceSummaryQuery) {
  const startDate = toDateOnly(query.startDate);
  const endDate = toDateOnly(query.endDate);
  if (endDate < startDate) {
    throw new AppError(400, 'INVALID_DATE_RANGE', 'End date cannot precede start date.');
  }

  const grouped = await prisma.attendanceRecord.groupBy({
    by: ['status'],
    where: {
      organizationId: query.organizationId,
      ...(query.employeeId ? { employeeId: query.employeeId } : {}),
      date: { gte: startDate, lte: endDate },
    },
    _count: { _all: true },
    _sum: { workedMinutes: true },
  });

  const counts: Record<string, number> = {};
  for (const status of Object.values(AttendanceStatus)) counts[status] = 0;

  let totalWorkedMinutes = 0;
  for (const row of grouped) {
    counts[row.status] = row._count._all;
    totalWorkedMinutes += row._sum.workedMinutes ?? 0;
  }

  return {
    startDate,
    endDate,
    employeeId: query.employeeId ?? null,
    counts,
    totalRecords: Object.values(counts).reduce((sum, value) => sum + value, 0),
    totalWorkedMinutes,
  };
}

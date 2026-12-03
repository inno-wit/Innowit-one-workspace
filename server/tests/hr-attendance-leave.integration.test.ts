/**
 * HR Attendance & Leave (Wave 5.7) — Real PostgreSQL Integration Suite
 *
 * Exercises the exported domain services directly (no route handlers, no HTTP):
 *   - server/services/hr/attendanceService
 *   - server/services/hr/leaveService
 *
 * Coverage:
 *   - Attendance: clock-in/out classification (fixed UTC+3), manual entry,
 *     corrections, listing, pagination, summaries.
 *   - Leave: types CRUD, request lifecycle, authoritative balance semantics,
 *     adjustments, request numbering, overlap + insufficient-balance guards.
 *   - Tenant isolation: cross-org calls fail closed; list functions never leak
 *     rows across organisations.
 *
 * Uses ONLY innowit_one_phase5_test with explicit fail-closed target
 * verification (P5-AUD-001) and tears every created row down in FK order.
 */

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import {
  PrismaClient,
  AttendanceStatus,
  LeaveRequestStatus,
  LeaveAdjustmentType,
  UserRole,
} from '@prisma/client';
import { Decimal } from '@prisma/client/runtime/library';

import { assertTestDatabaseUrl } from './integration.setup';
import * as attendanceService from '../services/hr/attendanceService';
import * as leaveService from '../services/hr/leaveService';

const testDbUrl = assertTestDatabaseUrl(process.env.DATABASE_URL);

const prisma = new PrismaClient({
  datasources: { db: { url: testDbUrl } },
});

/** Return the synchronous or asynchronous AppError thrown by `fn`, or fail the test. */
function thrown(fn: () => unknown): any {
  try {
    const result = fn();
    if (result instanceof Promise) {
      // For async functions, we can't easily catch the rejection synchronously.
      // The test should use `await expect(fn()).rejects.toMatchObject(...)` instead.
      throw new Error('Use await expect(fn()).rejects for async functions');
    }
    return result;
  } catch (error) {
    return error as any;
  }
  throw new Error('Expected the call to throw, but it returned normally.');
}

/** Coerce a Prisma.Decimal | number | string to a plain number for assertions. */
function num(value: unknown): number {
  return Number(value);
}

describe('Wave 5.7 — HR Attendance & Leave Services (Real PostgreSQL)', () => {
  const runTag = `hr_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
  let empSeq = 0;

  // Org A (primary tenant)
  let orgA: string;
  let branchA: string;
  let deptA: string;
  let adminA: string;

  // Org B (isolation tenant)
  let orgB: string;
  let branchB: string;
  let deptB: string;
  let adminB: string;

  // Leave type fixtures for Org A
  let annualA: { id: string };
  let casualA: { id: string };
  let inactiveA: { id: string };
  // Leave type fixture for Org B
  let annualB: { id: string };

  const YEAR = 2026;

  beforeAll(async () => {
    await prisma.$connect();

    // ---- Org A ---------------------------------------------------------------
    const organizationA = await prisma.organization.create({
      data: {
        legalName: `HR Attendance/Leave Org A ${runTag}`,
        tradeName: `HRA ${runTag}`,
        kraPin: `HRA-${runTag}`,
      },
    });
    orgA = organizationA.id;

    const bA = await prisma.branch.create({
      data: { organizationId: orgA, branchCode: `BR-A-${runTag}`, name: 'HQ A', isHq: true },
    });
    branchA = bA.id;

    const dA = await prisma.department.create({
      data: { organizationId: orgA, name: `Department A ${runTag}` },
    });
    deptA = dA.id;

    const uA = await prisma.user.create({
      data: {
        organizationId: orgA,
        branchId: branchA,
        email: `hradmin-a-${runTag}@hr.test`,
        passwordHash: 'x',
        fullName: 'HR Admin A',
        role: UserRole.HR_MANAGER,
      },
    });
    adminA = uA.id;

    // ---- Org B ---------------------------------------------------------------
    const organizationB = await prisma.organization.create({
      data: {
        legalName: `HR Attendance/Leave Org B ${runTag}`,
        tradeName: `HRB ${runTag}`,
        kraPin: `HRB-${runTag}`,
      },
    });
    orgB = organizationB.id;

    const bB = await prisma.branch.create({
      data: { organizationId: orgB, branchCode: `BR-B-${runTag}`, name: 'HQ B', isHq: true },
    });
    branchB = bB.id;

    const dB = await prisma.department.create({
      data: { organizationId: orgB, name: `Department B ${runTag}` },
    });
    deptB = dB.id;

    const uB = await prisma.user.create({
      data: {
        organizationId: orgB,
        branchId: branchB,
        email: `hradmin-b-${runTag}@hr.test`,
        passwordHash: 'x',
        fullName: 'HR Admin B',
        role: UserRole.HR_MANAGER,
      },
    });
    adminB = uB.id;

    // ---- Leave type fixtures -------------------------------------------------
    annualA = await leaveService.createLeaveType({
      organizationId: orgA,
      userId: adminA,
      code: 'ANNUAL',
      name: `Annual Leave ${runTag}`,
      annualEntitlementDays: 20,
    });
    casualA = await leaveService.createLeaveType({
      organizationId: orgA,
      userId: adminA,
      code: 'CASUAL',
      name: `Casual Leave ${runTag}`,
      annualEntitlementDays: 2,
    });
    inactiveA = await leaveService.createLeaveType({
      organizationId: orgA,
      userId: adminA,
      code: 'INACTIVE',
      name: `Inactive Leave ${runTag}`,
      annualEntitlementDays: 10,
      isActive: false,
    });
    annualB = await leaveService.createLeaveType({
      organizationId: orgB,
      userId: adminB,
      code: 'ANNUAL',
      name: `Annual Leave B ${runTag}`,
      annualEntitlementDays: 20,
    });
  });

  afterAll(async () => {
    if (!orgA || !orgB) {
      await prisma.$disconnect();
      return;
    }

    const orgIds = [orgA, orgB];

    // Delete children before parents, respecting every FK (Restrict where used).
    await prisma.leaveBalanceAdjustment.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveRequest.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveBalance.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.leaveType.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.attendanceRecord.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.employee.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.department.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.domainEventLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.auditLog.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.user.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.branch.deleteMany({ where: { organizationId: { in: orgIds } } });
    await prisma.organization.deleteMany({ where: { id: { in: orgIds } } });

    await prisma.$disconnect();
  });

  // =========================================================================
  // Helpers
  // =========================================================================

  async function makeEmployeeIn(
    organizationId: string,
    branchId: string,
    departmentId: string,
    label: string
  ) {
    const tag = `${runTag}-${label}-${++empSeq}`;
    const user = await prisma.user.create({
      data: {
        organizationId,
        branchId,
        email: `${tag}@hr.test`,
        passwordHash: 'x',
        fullName: tag,
        role: UserRole.EMPLOYEE,
      },
    });
    const employee = await prisma.employee.create({
      data: {
        organizationId,
        userId: user.id,
        departmentId,
        employeeCode: tag,
        basicSalary: new Decimal('50000.00'),
        hireDate: new Date('2024-01-01T00:00:00.000Z'),
      },
    });
    return { user, employee };
  }

  const makeEmpA = (label: string) => makeEmployeeIn(orgA, branchA, deptA, label);
  const makeEmpB = (label: string) => makeEmployeeIn(orgB, branchB, deptB, label);

  async function getBalance(organizationId: string, employeeId: string, leaveTypeId: string) {
    const result = await leaveService.listLeaveBalances({
      organizationId,
      employeeId,
      leaveTypeId,
      year: YEAR,
    });
    return result.data[0];
  }

  async function getAdjustments(organizationId: string, employeeId: string) {
    const result = await leaveService.listLeaveAdjustments({
      organizationId,
      employeeId,
      limit: 200,
    });
    return result.data;
  }

  /** A UTC instant whose fixed UTC+3 local wall-clock time equals `hh:mm`. */
  function utcForLocal(day: number, hh: number, mm: number, month = 3): Date {
    return new Date(Date.UTC(YEAR, month - 1, day, hh - 3, mm));
  }

  // =========================================================================
  // LEAVE — Helpers and balance arithmetic
  // =========================================================================

  describe('Leave helpers', () => {
    it('counts inclusive weekday business days and rejects inverted ranges', () => {
      // Mon 2026-03-02 .. Fri 2026-03-06
      expect(leaveService.countBusinessDays('2026-03-02', '2026-03-06')).toBe(5);
      // Single Monday
      expect(leaveService.countBusinessDays('2026-03-02', '2026-03-02')).toBe(1);
      // Sat .. Sun contains no business days
      expect(leaveService.countBusinessDays('2026-03-07', '2026-03-08')).toBe(0);
      // Fri .. following Mon skips the weekend
      expect(leaveService.countBusinessDays('2026-03-06', '2026-03-09')).toBe(2);

      const err = thrown(() => leaveService.countBusinessDays('2026-03-10', '2026-03-09'));
      expect(err).toMatchObject({ statusCode: 400, code: 'INVALID_DATE_RANGE' });
    });

    it('availableDays = entitled + carriedForward + adjustment - used - pending', () => {
      const available = leaveService.availableDays({
        entitledDays: new Decimal('20'),
        carriedForwardDays: new Decimal('3'),
        adjustmentDays: new Decimal('-2'),
        usedDays: new Decimal('4'),
        pendingDays: new Decimal('5'),
      });
      // 20 + 3 - 2 - 4 - 5 = 12
      expect(num(available)).toBe(12);
    });
  });

  // =========================================================================
  // LEAVE — Request lifecycle and authoritative balance semantics
  // =========================================================================

  describe('Leave request lifecycle & balance semantics', () => {
    it('submit: increments pendingDays, writes NO adjustment, and issues LV-{year}-{6 digits}', async () => {
      const { user, employee } = await makeEmpA('submit');

      const request = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-03-02', // Mon
        endDate: '2026-03-06', // Fri
      });

      // First successful request in this org => deterministic sequence 000001
      expect(request.requestNumber).toBe('LV-2026-000001');
      expect(request.requestNumber).toMatch(/^LV-2026-\d{6}$/);
      expect(request.status).toBe(LeaveRequestStatus.PENDING);
      expect(num(request.daysRequested)).toBe(5);

      const balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.entitledDays)).toBe(20);
      expect(num(balance.pendingDays)).toBe(5);
      expect(num(balance.usedDays)).toBe(0);
      expect(num(balance.availableDays)).toBe(15);

      // No ledger row is written at submit time.
      const adjustments = await getAdjustments(orgA, employee.id);
      expect(adjustments).toHaveLength(0);
    });

    it('approve: releases pending, consumes used, writes one USAGE adjustment (negative days)', async () => {
      const { user, employee } = await makeEmpA('approve');
      const request = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-03-09', // Mon
        endDate: '2026-03-11', // Wed => 3 business days
      });
      expect(num(request.daysRequested)).toBe(3);

      const approved = await leaveService.approveLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
        decisionNotes: 'ok',
      });
      expect(approved.status).toBe(LeaveRequestStatus.APPROVED);

      let balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.pendingDays)).toBe(0);
      expect(num(balance.usedDays)).toBe(3);
      expect(num(balance.availableDays)).toBe(17);

      const adjustments = await getAdjustments(orgA, employee.id);
      expect(adjustments).toHaveLength(1);
      expect(adjustments[0]).toMatchObject({
        type: LeaveAdjustmentType.USAGE,
        referenceType: 'LeaveRequest',
        referenceId: request.id,
      });
      expect(num(adjustments[0].days)).toBe(-3);

      // Idempotent replay: same status returns unchanged, no double movement.
      const replay = await leaveService.approveLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });
      expect(replay.status).toBe(LeaveRequestStatus.APPROVED);

      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.usedDays)).toBe(3);
      expect(num(balance.pendingDays)).toBe(0);
      const afterReplay = await getAdjustments(orgA, employee.id);
      expect(afterReplay).toHaveLength(1);
    });

    it('reject: releases pending, keeps used, writes NO adjustment, idempotent', async () => {
      const { user, employee } = await makeEmpA('reject');
      const request = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-03-16', // Mon
        endDate: '2026-03-18', // Wed => 3 business days
      });

      const rejected = await leaveService.rejectLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
        decisionNotes: 'no coverage',
      });
      expect(rejected.status).toBe(LeaveRequestStatus.REJECTED);

      let balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.pendingDays)).toBe(0);
      expect(num(balance.usedDays)).toBe(0);
      expect(num(balance.availableDays)).toBe(20);

      expect(await getAdjustments(orgA, employee.id)).toHaveLength(0);

      // Idempotent replay
      const replay = await leaveService.rejectLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });
      expect(replay.status).toBe(LeaveRequestStatus.REJECTED);
      expect(await getAdjustments(orgA, employee.id)).toHaveLength(0);
    });

    it('cancel PENDING: releases pending, writes NO adjustment, idempotent', async () => {
      const { user, employee } = await makeEmpA('cancel-pending');
      const request = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-03-19', // Thu
        endDate: '2026-03-20', // Fri => 2 business days
      });

      const cancelled = await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });
      expect(cancelled.status).toBe(LeaveRequestStatus.CANCELLED);

      const balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.pendingDays)).toBe(0);
      expect(num(balance.usedDays)).toBe(0);
      expect(num(balance.availableDays)).toBe(20);

      expect(await getAdjustments(orgA, employee.id)).toHaveLength(0);

      const replay = await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });
      expect(replay.status).toBe(LeaveRequestStatus.CANCELLED);
      expect(await getAdjustments(orgA, employee.id)).toHaveLength(0);
    });

    it('cancel APPROVED: restores used days and writes one REVERSAL (positive days)', async () => {
      const { user, employee } = await makeEmpA('cancel-approved');
      const request = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-03-23', // Mon
        endDate: '2026-03-24', // Tue => 2 business days
      });
      await leaveService.approveLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });

      let balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.usedDays)).toBe(2);

      const cancelled = await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
        decisionNotes: 'plans changed',
      });
      expect(cancelled.status).toBe(LeaveRequestStatus.CANCELLED);

      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.usedDays)).toBe(0);
      expect(num(balance.availableDays)).toBe(20);

      const adjustments = await getAdjustments(orgA, employee.id);
      expect(adjustments).toHaveLength(2);
      const usage = adjustments.find((a) => a.type === LeaveAdjustmentType.USAGE);
      const reversal = adjustments.find((a) => a.type === LeaveAdjustmentType.REVERSAL);
      expect(usage).toBeDefined();
      expect(reversal).toBeDefined();
      expect(num(usage!.days)).toBe(-2);
      expect(num(reversal!.days)).toBe(2);
      expect(reversal!.referenceType).toBe('LeaveRequest');

      // Idempotent replay => no second REVERSAL.
      const replay = await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: request.id,
      });
      expect(replay.status).toBe(LeaveRequestStatus.CANCELLED);
      expect(await getAdjustments(orgA, employee.id)).toHaveLength(2);
    });

    it('rejects invalid transitions: cancel REJECTED, approve CANCELLED, reject APPROVED', async () => {
      const { user, employee } = await makeEmpA('transitions');

      // cancel a REJECTED request => INVALID_LEAVE_TRANSITION
      const rejectedReq = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-04-06',
        endDate: '2026-04-06',
      });
      await leaveService.rejectLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: rejectedReq.id,
      });
      await expect(
        leaveService.cancelLeaveRequest({
          organizationId: orgA,
          userId: adminA,
          requestId: rejectedReq.id,
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_LEAVE_TRANSITION' });

      // approve a CANCELLED request => INVALID_LEAVE_TRANSITION
      const cancelledReq = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-04-07',
        endDate: '2026-04-07',
      });
      await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: cancelledReq.id,
      });
      await expect(
        leaveService.approveLeaveRequest({
          organizationId: orgA,
          userId: adminA,
          requestId: cancelledReq.id,
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_LEAVE_TRANSITION' });

      // reject an APPROVED request => INVALID_LEAVE_TRANSITION
      const approvedReq = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-04-08',
        endDate: '2026-04-08',
      });
      await leaveService.approveLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: approvedReq.id,
      });
      await expect(
        leaveService.rejectLeaveRequest({
          organizationId: orgA,
          userId: adminA,
          requestId: approvedReq.id,
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'INVALID_LEAVE_TRANSITION' });
    });

    it('rejects submissions that exceed available balance', async () => {
      const { user, employee } = await makeEmpA('insufficient');
      // CASUAL entitlement is 2 days; request a full work week (5 days).
      // Ensure balance exists (entitlement = 2 days) via direct upsert since ensureBalance is not exported.
      await prisma.leaveBalance.upsert({
        where: { organizationId_employeeId_leaveTypeId_year: { organizationId: orgA, employeeId: employee.id, leaveTypeId: casualA.id, year: YEAR } },
        create: { organizationId: orgA, employeeId: employee.id, leaveTypeId: casualA.id, year: YEAR, entitledDays: new Decimal('2') },
        update: {},
      });
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          leaveTypeId: casualA.id,
          startDate: '2026-03-02',
          endDate: '2026-03-06',
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'INSUFFICIENT_LEAVE_BALANCE' });

      // Nothing should have been reserved.
      const balance = await getBalance(orgA, employee.id, casualA.id);
      expect(balance).toBeDefined();
      expect(num(balance.pendingDays)).toBe(0);
    });

    it('rejects overlapping PENDING/APPROVED windows but allows reuse after cancellation', async () => {
      const { user, employee } = await makeEmpA('overlap');

      const first = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-05-04', // Mon
        endDate: '2026-05-08', // Fri
      });

      // Overlap against the PENDING request.
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          leaveTypeId: annualA.id,
          startDate: '2026-05-06',
          endDate: '2026-05-12',
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'LEAVE_REQUEST_OVERLAP' });

      // After cancelling the only overlapping request, the window is free again.
      await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: first.id,
      });

      const second = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-05-06',
        endDate: '2026-05-12',
      });
      expect(second.status).toBe(LeaveRequestStatus.PENDING);

      // An APPROVED request must still block overlapping submissions.
      const { user: user2, employee: employee2 } = await makeEmpA('overlap-approved');
      const approved = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user2.id,
        employeeId: employee2.id,
        leaveTypeId: annualA.id,
        startDate: '2026-05-18',
        endDate: '2026-05-22',
      });
      await leaveService.approveLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: approved.id,
      });
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: user2.id,
          employeeId: employee2.id,
          leaveTypeId: annualA.id,
          startDate: '2026-05-20',
          endDate: '2026-05-21',
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'LEAVE_REQUEST_OVERLAP' });
    });

    it('rejects submissions against an inactive leave type', async () => {
      const { user, employee } = await makeEmpA('inactive-type');
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          leaveTypeId: inactiveA.id,
          startDate: '2026-03-02',
          endDate: '2026-03-02',
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'LEAVE_TYPE_INACTIVE' });
    });

    it('every request number is unique and matches LV-{year}-{6 digits}', async () => {
      const requests = await prisma.leaveRequest.findMany({
        where: { organizationId: orgA },
        select: { requestNumber: true },
      });
      expect(requests.length).toBeGreaterThan(0);
      for (const r of requests) {
        expect(r.requestNumber).toMatch(/^LV-2026-\d{6}$/);
      }
      const unique = new Set(requests.map((r) => r.requestNumber));
      expect(unique.size).toBe(requests.length);
    });
  });

  // =========================================================================
  // LEAVE — Balance adjustments ledger
  // =========================================================================

  describe('Leave balance adjustments', () => {
    it('applies ACCRUAL/CARRY_FORWARD/ADJUSTMENT/EXPIRY/USAGE/REVERSAL and guards bounds', async () => {
      const { user, employee } = await makeEmpA('adjustments');
      // Materialise the balance by making a zero-cost read via a valid request type.
      // ensureBalance seeds entitledDays from the leave type (20).
      let balance = await getBalance(orgA, employee.id, annualA.id);
      expect(balance).toBeUndefined(); // no request yet => no balance row

      // Seed the balance by submitting then cancelling a 1-day request.
      const seed = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        leaveTypeId: annualA.id,
        startDate: '2026-06-01',
        endDate: '2026-06-01',
      });
      await leaveService.cancelLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        requestId: seed.id,
      });
      balance = await getBalance(orgA, employee.id, annualA.id);
      const balanceId = balance.id;
      expect(num(balance.entitledDays)).toBe(20);

      // ACCRUAL +5 => entitled 25
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.ACCRUAL,
        days: 5,
        reason: 'annual accrual',
      });
      // CARRY_FORWARD +3
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.CARRY_FORWARD,
        days: 3,
      });
      // ADJUSTMENT -2 (signed)
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.ADJUSTMENT,
        days: -2,
      });
      // USAGE +4 => used 4
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.USAGE,
        days: 4,
      });

      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.entitledDays)).toBe(25);
      expect(num(balance.carriedForwardDays)).toBe(3);
      expect(num(balance.adjustmentDays)).toBe(-2);
      expect(num(balance.usedDays)).toBe(4);

      // EXPIRY must be negative.
      await expect(
        leaveService.createLeaveAdjustment({
          organizationId: orgA,
          userId: adminA,
          leaveBalanceId: balanceId,
          type: LeaveAdjustmentType.EXPIRY,
          days: 1,
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_ADJUSTMENT' });

      // EXPIRY -1 => adjustment -3
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.EXPIRY,
        days: -1,
      });
      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.adjustmentDays)).toBe(-3);

      // REVERSAL 10 would drive used (4) below zero.
      await expect(
        leaveService.createLeaveAdjustment({
          organizationId: orgA,
          userId: adminA,
          leaveBalanceId: balanceId,
          type: LeaveAdjustmentType.REVERSAL,
          days: 10,
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'BALANCE_ALREADY_CONSUMED' });

      // REVERSAL 2 => used 2
      await leaveService.createLeaveAdjustment({
        organizationId: orgA,
        userId: adminA,
        leaveBalanceId: balanceId,
        type: LeaveAdjustmentType.REVERSAL,
        days: 2,
      });
      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.usedDays)).toBe(2);

      // Zero and out-of-bounds adjustments are rejected.
      await expect(
        leaveService.createLeaveAdjustment({
          organizationId: orgA,
          userId: adminA,
          leaveBalanceId: balanceId,
          type: LeaveAdjustmentType.ACCRUAL,
          days: 0,
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_ADJUSTMENT' });

      await expect(
        leaveService.createLeaveAdjustment({
          organizationId: orgA,
          userId: adminA,
          leaveBalanceId: balanceId,
          type: LeaveAdjustmentType.ACCRUAL,
          days: 400,
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_ADJUSTMENT' });

      // Final invariant: 25 + 3 - 3 - 2 - 0 = 23
      balance = await getBalance(orgA, employee.id, annualA.id);
      expect(num(balance.availableDays)).toBe(23);

      // Six successful ledger rows (ACCRUAL, CARRY_FORWARD, ADJUSTMENT, USAGE, EXPIRY, REVERSAL).
      const adjustments = await getAdjustments(orgA, employee.id);
      expect(adjustments).toHaveLength(6);
    });
  });

  // =========================================================================
  // LEAVE — Types CRUD
  // =========================================================================

  describe('Leave types', () => {
    it('creates types with an upper-cased code and rejects duplicate codes', async () => {
      const created = await leaveService.createLeaveType({
        organizationId: orgA,
        userId: adminA,
        code: 'study',
        name: 'Study Leave',
        annualEntitlementDays: 5,
      });
      expect(created.code).toBe('STUDY');
      expect(num(created.annualEntitlementDays)).toBe(5);

      await expect(
        leaveService.createLeaveType({
          organizationId: orgA,
          userId: adminA,
          code: 'STUDY',
          name: 'Dup Study',
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'LEAVE_TYPE_CODE_EXISTS' });

      await expect(
        leaveService.createLeaveType({ organizationId: orgA, code: '   ', name: 'x' })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_LEAVE_TYPE' });
    });

    it('lists, reads and updates leave types', async () => {
      const list = await leaveService.listLeaveTypes(orgA, undefined, 1, 200);
      expect(list.data.length).toBeGreaterThanOrEqual(4);
      expect(list.data.every((t) => t.organizationId === orgA)).toBe(true);

      const study = list.data.find((t) => t.code === 'STUDY')!;
      const fetched = await leaveService.getLeaveType(orgA, study.id);
      expect(fetched.id).toBe(study.id);

      const updated = await leaveService.updateLeaveType({
        organizationId: orgA,
        userId: adminA,
        leaveTypeId: study.id,
        name: 'Study Leave (revised)',
        annualEntitlementDays: 7,
        isActive: false,
      });
      expect(updated.name).toBe('Study Leave (revised)');
      expect(num(updated.annualEntitlementDays)).toBe(7);
      expect(updated.isActive).toBe(false);

      const activeOnly = await leaveService.listLeaveTypes(orgA, true, 1, 200);
      expect(activeOnly.data.some((t) => t.id === study.id)).toBe(false);
    });

    it('blocks deletion of a leave type that has balances, allows deletion of an unused one', async () => {
      // 'ANNUAL' has balances => cannot delete.
      await expect(
        leaveService.deleteLeaveType({ organizationId: orgA, userId: adminA }, annualA.id)
      ).rejects.toMatchObject({ statusCode: 409, code: 'LEAVE_TYPE_IN_USE' });

      const disposable = await leaveService.createLeaveType({
        organizationId: orgA,
        userId: adminA,
        code: 'DISPOSABLE',
        name: 'Disposable',
        annualEntitlementDays: 1,
      });
      await expect(
        leaveService.deleteLeaveType({ organizationId: orgA, userId: adminA }, disposable.id)
      ).resolves.toBeUndefined();
      await expect(leaveService.getLeaveType(orgA, disposable.id)).rejects.toMatchObject({
        statusCode: 404,
        code: 'LEAVE_TYPE_NOT_FOUND',
      });
    });
  });

  // =========================================================================
  // ATTENDANCE — Classification helpers (fixed UTC+3)
  // =========================================================================

  describe('Attendance classification helpers', () => {
    it('toDateOnly normalises to UTC midnight and rejects invalid dates', () => {
      const normalised = attendanceService.toDateOnly(new Date('2026-03-10T18:45:00.000Z'));
      expect(normalised.toISOString()).toBe('2026-03-10T00:00:00.000Z');

      const err = thrown(() => attendanceService.toDateOnly('not-a-date'));
      expect(err).toMatchObject({ statusCode: 400, code: 'INVALID_DATE' });
    });

    it('classifyClockIn: grace up to 09:15 local, LATE strictly after', () => {
      // 09:00 local => PRESENT
      expect(attendanceService.classifyClockIn(utcForLocal(10, 9, 0))).toBe(AttendanceStatus.PRESENT);
      // 09:15 local => PRESENT (at the threshold, not after it)
      expect(attendanceService.classifyClockIn(utcForLocal(10, 9, 15))).toBe(AttendanceStatus.PRESENT);
      // 09:16 local => LATE
      expect(attendanceService.classifyClockIn(utcForLocal(10, 9, 16))).toBe(AttendanceStatus.LATE);
      // 10:00 local => LATE
      expect(attendanceService.classifyClockIn(utcForLocal(10, 10, 0))).toBe(AttendanceStatus.LATE);
    });

    it('classifyWorkedMinutes: under 240 minutes downgrades to HALF_DAY', () => {
      expect(
        attendanceService.classifyWorkedMinutes(AttendanceStatus.PRESENT, 240)
      ).toBe(AttendanceStatus.PRESENT);
      expect(
        attendanceService.classifyWorkedMinutes(AttendanceStatus.PRESENT, 239)
      ).toBe(AttendanceStatus.HALF_DAY);
      expect(
        attendanceService.classifyWorkedMinutes(AttendanceStatus.LATE, 300)
      ).toBe(AttendanceStatus.LATE);
      expect(
        attendanceService.classifyWorkedMinutes(AttendanceStatus.LATE, 100)
      ).toBe(AttendanceStatus.HALF_DAY);
    });
  });

  // =========================================================================
  // ATTENDANCE — clock-in / clock-out
  // =========================================================================

  describe('Attendance clock in/out', () => {
    it('clockIn records PRESENT/LATE with source CLOCK and blocks a second clock-in', async () => {
      const { user, employee } = await makeEmpA('clockin');

      const record = await attendanceService.clockIn({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(10, 9, 0), // 09:00 local => PRESENT
      });
      expect(record.status).toBe(AttendanceStatus.PRESENT);
      expect(record.source).toBe('CLOCK');
      expect(record.clockIn).not.toBeNull();
      expect(record.workedMinutes).toBeNull();

      await expect(
        attendanceService.clockIn({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          at: utcForLocal(10, 9, 5),
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'ATTENDANCE_ALREADY_CLOCKED_IN' });
    });

    it('clockIn after the grace window records LATE', async () => {
      const { user, employee } = await makeEmpA('clockin-late');
      const record = await attendanceService.clockIn({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(11, 9, 45), // 09:45 local => LATE
      });
      expect(record.status).toBe(AttendanceStatus.LATE);
    });

    it('clockIn for an unknown employee fails closed', async () => {
      await expect(
        attendanceService.clockIn({
          organizationId: orgA,
          userId: adminA,
          employeeId: '00000000-0000-0000-0000-000000000000',
          at: utcForLocal(10, 9, 0),
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'EMPLOYEE_NOT_FOUND' });
    });

    it('clockOut without a clock-in is rejected', async () => {
      const { employee } = await makeEmpA('no-clockin');
      await expect(
        attendanceService.clockOut({
          organizationId: orgA,
          userId: adminA,
          employeeId: employee.id,
          at: utcForLocal(10, 17, 0),
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'ATTENDANCE_NOT_CLOCKED_IN' });
    });

    it('clockOut computes workedMinutes and keeps status at/over 240 minutes', async () => {
      const { user, employee } = await makeEmpA('clockout-full');
      await attendanceService.clockIn({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(12, 9, 0),
      });
      const record = await attendanceService.clockOut({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(12, 13, 0), // 4h => 240 minutes
      });
      expect(record.workedMinutes).toBe(240);
      expect(record.status).toBe(AttendanceStatus.PRESENT);
    });

    it('clockOut under 240 minutes downgrades to HALF_DAY and preserves LATE above threshold', async () => {
      // Under threshold => HALF_DAY
      const short = await makeEmpA('clockout-half');
      await attendanceService.clockIn({
        organizationId: orgA,
        userId: short.user.id,
        employeeId: short.employee.id,
        at: utcForLocal(13, 9, 0),
      });
      const half = await attendanceService.clockOut({
        organizationId: orgA,
        userId: short.user.id,
        employeeId: short.employee.id,
        at: utcForLocal(13, 12, 59), // 239 minutes
      });
      expect(half.workedMinutes).toBe(239);
      expect(half.status).toBe(AttendanceStatus.HALF_DAY);

      // Late start, still >= 240 worked => LATE preserved
      const late = await makeEmpA('clockout-late');
      await attendanceService.clockIn({
        organizationId: orgA,
        userId: late.user.id,
        employeeId: late.employee.id,
        at: utcForLocal(14, 9, 30), // LATE
      });
      const lateOut = await attendanceService.clockOut({
        organizationId: orgA,
        userId: late.user.id,
        employeeId: late.employee.id,
        at: utcForLocal(14, 13, 31), // 241 minutes
      });
      expect(lateOut.workedMinutes).toBe(241);
      expect(lateOut.status).toBe(AttendanceStatus.LATE);
    });

    it('clockOut before clock-in and double clock-out are rejected', async () => {
      const { user, employee } = await makeEmpA('clockout-invalid');
      await attendanceService.clockIn({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(15, 9, 0),
      });

      // Before clock-in
      await expect(
        attendanceService.clockOut({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          at: utcForLocal(15, 8, 0),
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_CLOCK_OUT' });

      // Valid clock-out
      await attendanceService.clockOut({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        at: utcForLocal(15, 17, 0),
      });

      // Second clock-out
      await expect(
        attendanceService.clockOut({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          at: utcForLocal(15, 18, 0),
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'ATTENDANCE_ALREADY_CLOCKED_OUT' });
    });
  });

  // =========================================================================
  // ATTENDANCE — manual entry & correction
  // =========================================================================

  describe('Manual attendance & corrections', () => {
    it('createManualAttendance stores source MANUAL, computes workedMinutes, blocks duplicates', async () => {
      const { user, employee } = await makeEmpA('manual');

      const absent = await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-03-25',
        status: AttendanceStatus.ABSENT,
      });
      expect(absent.source).toBe('MANUAL');
      expect(absent.status).toBe(AttendanceStatus.ABSENT);
      expect(absent.workedMinutes).toBeNull();

      await expect(
        attendanceService.createManualAttendance({
          organizationId: orgA,
          userId: user.id,
          employeeId: employee.id,
          date: '2026-03-25',
          status: AttendanceStatus.PRESENT,
        })
      ).rejects.toMatchObject({ statusCode: 409, code: 'ATTENDANCE_RECORD_EXISTS' });

      // With a worked window
      const { user: user2, employee: employee2 } = await makeEmpA('manual-window');
      const withWindow = await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user2.id,
        employeeId: employee2.id,
        date: '2026-03-25',
        status: AttendanceStatus.PRESENT,
        clockIn: utcForLocal(25, 9, 0),
        clockOut: utcForLocal(25, 17, 0),
      });
      expect(withWindow.workedMinutes).toBe(480);

      // Invalid window (clock-out before clock-in)
      const { user: user3, employee: employee3 } = await makeEmpA('manual-bad-window');
      await expect(
        attendanceService.createManualAttendance({
          organizationId: orgA,
          userId: user3.id,
          employeeId: employee3.id,
          date: '2026-03-26',
          status: AttendanceStatus.PRESENT,
          clockIn: utcForLocal(26, 17, 0),
          clockOut: utcForLocal(26, 9, 0),
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_ATTENDANCE_WINDOW' });
    });

    it('correctAttendanceRecord recomputes and marks source CORRECTION', async () => {
      const { user, employee } = await makeEmpA('correct');
      const record = await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-03-27',
        status: AttendanceStatus.PRESENT,
        clockIn: utcForLocal(27, 9, 0),
        clockOut: utcForLocal(27, 12, 0), // 180 => would be HALF_DAY if classified
      });

      const corrected = await attendanceService.correctAttendanceRecord({
        organizationId: orgA,
        userId: adminA,
        recordId: record.id,
        status: AttendanceStatus.PRESENT,
        clockIn: utcForLocal(27, 9, 0),
        clockOut: utcForLocal(27, 17, 0), // 480 minutes
        correctionReason: 'employee forgot to clock out',
      });
      expect(corrected.source).toBe('CORRECTION');
      expect(corrected.workedMinutes).toBe(480);
      expect(corrected.correctedBy).toBe(adminA);
      expect(corrected.correctionReason).toBe('employee forgot to clock out');

      // Short reason rejected
      await expect(
        attendanceService.correctAttendanceRecord({
          organizationId: orgA,
          userId: adminA,
          recordId: record.id,
          correctionReason: 'ab',
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'CORRECTION_REASON_REQUIRED' });

      // Unknown record rejected
      await expect(
        attendanceService.correctAttendanceRecord({
          organizationId: orgA,
          userId: adminA,
          recordId: '00000000-0000-0000-0000-000000000000',
          correctionReason: 'valid reason',
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'ATTENDANCE_NOT_FOUND' });
    });
  });

  // =========================================================================
  // ATTENDANCE — listing, reads, summary
  // =========================================================================

  describe('Attendance listing & summary', () => {
    it('listAttendance filters by employee, status and date range, with pagination', async () => {
      const { user, employee } = await makeEmpA('list');
      // Three records on distinct dates.
      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-06-01',
        status: AttendanceStatus.PRESENT,
      });
      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-06-02',
        status: AttendanceStatus.LATE,
      });
      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-06-03',
        status: AttendanceStatus.PRESENT,
      });

      const all = await attendanceService.listAttendance({
        organizationId: orgA,
        employeeId: employee.id,
      });
      expect(all.pagination.total).toBe(3);
      expect(all.data.every((r) => r.employeeId === employee.id)).toBe(true);

      const presentOnly = await attendanceService.listAttendance({
        organizationId: orgA,
        employeeId: employee.id,
        status: AttendanceStatus.PRESENT,
      });
      expect(presentOnly.pagination.total).toBe(2);
      expect(presentOnly.data.every((r) => r.status === AttendanceStatus.PRESENT)).toBe(true);

      const ranged = await attendanceService.listAttendance({
        organizationId: orgA,
        employeeId: employee.id,
        startDate: '2026-06-02',
        endDate: '2026-06-02',
      });
      expect(ranged.pagination.total).toBe(1);
      expect(ranged.data[0].status).toBe(AttendanceStatus.LATE);

      const page1 = await attendanceService.listAttendance({
        organizationId: orgA,
        employeeId: employee.id,
        page: 1,
        limit: 2,
      });
      expect(page1.data).toHaveLength(2);
      expect(page1.pagination.totalPages).toBe(2);

      const page2 = await attendanceService.listAttendance({
        organizationId: orgA,
        employeeId: employee.id,
        page: 2,
        limit: 2,
      });
      expect(page2.data).toHaveLength(1);
    });

    it('getAttendanceRecord is tenant-scoped', async () => {
      const { user, employee } = await makeEmpA('get-record');
      const record = await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-06-08',
        status: AttendanceStatus.PRESENT,
      });

      const fetched = await attendanceService.getAttendanceRecord(orgA, record.id);
      expect(fetched.id).toBe(record.id);

      await expect(
        attendanceService.getAttendanceRecord(orgB, record.id)
      ).rejects.toMatchObject({ statusCode: 404, code: 'ATTENDANCE_NOT_FOUND' });
    });

    it('getAttendanceSummary aggregates status counts, worked minutes and validates range', async () => {
      const { user, employee } = await makeEmpA('summary');

      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-07-06',
        status: AttendanceStatus.PRESENT,
        clockIn: utcForLocal(6, 9, 0, 7),
        clockOut: utcForLocal(6, 17, 0, 7), // 480
      });
      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-07-07',
        status: AttendanceStatus.LATE,
        clockIn: utcForLocal(7, 9, 30, 7),
        clockOut: utcForLocal(7, 14, 30, 7), // 300
      });
      await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: user.id,
        employeeId: employee.id,
        date: '2026-07-08',
        status: AttendanceStatus.ABSENT,
      });

      const summary = await attendanceService.getAttendanceSummary({
        organizationId: orgA,
        employeeId: employee.id,
        startDate: '2026-07-01',
        endDate: '2026-07-31',
      });
      expect(summary.counts[AttendanceStatus.PRESENT]).toBe(1);
      expect(summary.counts[AttendanceStatus.LATE]).toBe(1);
      expect(summary.counts[AttendanceStatus.ABSENT]).toBe(1);
      expect(summary.counts[AttendanceStatus.HALF_DAY]).toBe(0);
      expect(summary.totalRecords).toBe(3);
      expect(summary.totalWorkedMinutes).toBe(780);

      await expect(
        attendanceService.getAttendanceSummary({
          organizationId: orgA,
          employeeId: employee.id,
          startDate: '2026-07-31',
          endDate: '2026-07-01',
        })
      ).rejects.toMatchObject({ statusCode: 400, code: 'INVALID_DATE_RANGE' });

      // Cross-org summary never sees Org A rows.
      const crossOrg = await attendanceService.getAttendanceSummary({
        organizationId: orgB,
        startDate: '2026-07-01',
        endDate: '2026-07-31',
      });
      expect(crossOrg.totalRecords).toBe(0);
    });
  });

  // =========================================================================
  // TENANT ISOLATION — cross-org service calls fail closed
  // =========================================================================

  describe('Tenant isolation', () => {
    it('attendance service rejects a cross-org employee and never returns foreign rows', async () => {
      const { user: userA, employee: employeeA } = await makeEmpA('iso-att');

      // Org B cannot clock in an Org A employee.
      await expect(
        attendanceService.clockIn({
          organizationId: orgB,
          userId: adminB,
          employeeId: employeeA.id,
          at: utcForLocal(20, 9, 0),
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'EMPLOYEE_NOT_FOUND' });

      // Org B cannot create manual attendance for an Org A employee.
      await expect(
        attendanceService.createManualAttendance({
          organizationId: orgB,
          userId: adminB,
          employeeId: employeeA.id,
          date: '2026-08-03',
          status: AttendanceStatus.PRESENT,
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'EMPLOYEE_NOT_FOUND' });

      // Org A record is invisible to Org B reads.
      const record = await attendanceService.createManualAttendance({
        organizationId: orgA,
        userId: userA.id,
        employeeId: employeeA.id,
        date: '2026-08-03',
        status: AttendanceStatus.PRESENT,
      });
      await expect(
        attendanceService.getAttendanceRecord(orgB, record.id)
      ).rejects.toMatchObject({ statusCode: 404, code: 'ATTENDANCE_NOT_FOUND' });

      // Listing Org B returns only Org B rows (none of Org A's).
      const orgBAttendance = await attendanceService.listAttendance({
        organizationId: orgB,
        limit: 200,
      });
      expect(orgBAttendance.data.every((r) => r.organizationId === orgB)).toBe(true);
    });

    it('leave service rejects cross-org employees, leave types and requests', async () => {
      const { user: userA, employee: employeeA } = await makeEmpA('iso-leave');
      const { user: userB, employee: employeeB } = await makeEmpB('iso-leave');

      // Org B cannot submit leave for an Org A employee.
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgB,
          userId: userB.id,
          employeeId: employeeA.id,
          leaveTypeId: annualB.id,
          startDate: '2026-09-07',
          endDate: '2026-09-07',
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'EMPLOYEE_NOT_FOUND' });

      // Org A cannot submit leave for an Org B employee.
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: userA.id,
          employeeId: employeeB.id,
          leaveTypeId: annualA.id,
          startDate: '2026-09-07',
          endDate: '2026-09-07',
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'EMPLOYEE_NOT_FOUND' });

      // Org A cannot use an Org B leave type.
      await expect(
        leaveService.createLeaveRequest({
          organizationId: orgA,
          userId: userA.id,
          employeeId: employeeA.id,
          leaveTypeId: annualB.id,
          startDate: '2026-09-07',
          endDate: '2026-09-07',
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'LEAVE_TYPE_NOT_FOUND' });

      // Org B cannot read an Org A leave type by id.
      await expect(leaveService.getLeaveType(orgB, annualA.id)).rejects.toMatchObject({
        statusCode: 404,
        code: 'LEAVE_TYPE_NOT_FOUND',
      });

      // Create a valid Org A request, then prove Org B cannot see or decide it.
      const requestA = await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: userA.id,
        employeeId: employeeA.id,
        leaveTypeId: annualA.id,
        startDate: '2026-09-14',
        endDate: '2026-09-14',
      });

      await expect(leaveService.getLeaveRequest(orgB, requestA.id)).rejects.toMatchObject({
        statusCode: 404,
        code: 'LEAVE_REQUEST_NOT_FOUND',
      });
      await expect(
        leaveService.approveLeaveRequest({
          organizationId: orgB,
          userId: adminB,
          requestId: requestA.id,
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'LEAVE_REQUEST_NOT_FOUND' });
      await expect(
        leaveService.cancelLeaveRequest({
          organizationId: orgB,
          userId: adminB,
          requestId: requestA.id,
        })
      ).rejects.toMatchObject({ statusCode: 404, code: 'LEAVE_REQUEST_NOT_FOUND' });
    });

    it('list functions never return cross-org leave rows', async () => {
      const { employee: employeeA } = await makeEmpA('iso-lists');
      // Materialise an Org A balance.
      await leaveService.createLeaveRequest({
        organizationId: orgA,
        userId: adminA,
        employeeId: employeeA.id,
        leaveTypeId: annualA.id,
        startDate: '2026-09-21',
        endDate: '2026-09-21',
      });

      const orgBRequests = await leaveService.listLeaveRequests({ organizationId: orgB });
      expect(orgBRequests.data.every((r) => r.organizationId === orgB)).toBe(true);

      const orgBBalances = await leaveService.listLeaveBalances({ organizationId: orgB });
      expect(orgBBalances.data.every((r) => r.organizationId === orgB)).toBe(true);

      const orgBTypes = await leaveService.listLeaveTypes(orgB, undefined, 1, 200);
      expect(orgBTypes.data.every((t) => t.organizationId === orgB)).toBe(true);

      const orgBAdjustments = await leaveService.listLeaveAdjustments({ organizationId: orgB });
      expect(orgBAdjustments.data.every((a) => a.organizationId === orgB)).toBe(true);
    });
  });
});

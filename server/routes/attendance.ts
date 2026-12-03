import { Router, Response } from 'express';
import { z } from 'zod';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { authenticateToken, authorize, AuthenticatedRequest } from '../middleware/auth';
import { validateBody, validateQuery, validateParams } from '../middleware/validation';
import { prisma } from '../prisma';
import * as attendanceService from '../services/hr/attendanceService';

const router = Router();
router.use(authenticateToken);

const attendanceClockInSchema = z.object({
  at: z.string().datetime().optional(),
  notes: z.string().max(500).optional(),
});

const attendanceClockOutSchema = z.object({
  at: z.string().datetime().optional(),
});

const dateOrDatetimeSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date or datetime');

const manualAttendanceSchema = z.object({
  employeeId: z.string().uuid(),
  date: dateOrDatetimeSchema,
  status: z.enum([
    'PRESENT',
    'ABSENT',
    'LATE',
    'HALF_DAY',
    'ON_LEAVE',
    'HOLIDAY',
    'REMOTE',
  ]),
  clockIn: z.string().datetime().nullable().optional(),
  clockOut: z.string().datetime().nullable().optional(),
  notes: z.string().max(500).optional(),
});

const correctionSchema = z.object({
  status: z
    .enum([
      'PRESENT',
      'ABSENT',
      'LATE',
      'HALF_DAY',
      'ON_LEAVE',
      'HOLIDAY',
      'REMOTE',
    ])
    .optional(),
  clockIn: z.string().datetime().nullable().optional(),
  clockOut: z.string().datetime().nullable().optional(),
  workedMinutes: z.number().int().min(0).max(1440).nullable().optional(),
  notes: z.string().max(500).nullable().optional(),
  correctionReason: z.string().min(3).max(500),
});

const listQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  startDate: dateOrDatetimeSchema.optional(),
  endDate: dateOrDatetimeSchema.optional(),
  status: z
    .enum([
      'PRESENT',
      'ABSENT',
      'LATE',
      'HALF_DAY',
      'ON_LEAVE',
      'HOLIDAY',
      'REMOTE',
    ])
    .optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const summaryQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  startDate: dateOrDatetimeSchema,
  endDate: dateOrDatetimeSchema,
});

const getSelfEmployeeId = async (
  organizationId: string,
  userId: string
): Promise<string> => {
  const employee = await prisma.employee.findFirst({
    where: { organizationId, userId },
    select: { id: true },
  });
  if (!employee) {
    throw new AppError(
      404,
      'EMPLOYEE_PROFILE_NOT_FOUND',
      'No employee profile linked to your user account.'
    );
  }
  return employee.id;
};

/**
 * POST /api/attendance/clock-in
 * Employee clocks themselves in for today.
 */
router.post(
  '/clock-in',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(attendanceClockInSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const employeeId = await getSelfEmployeeId(
      req.user!.organizationId,
      req.user!.userId
    );
    const at = req.body.at ? new Date(req.body.at) : new Date();
    const record = await attendanceService.clockIn({
      organizationId: req.user!.organizationId,
      employeeId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      at,
      notes: req.body.notes ?? null,
    });
    res.status(201).json({ data: record, message: 'Clocked in successfully.' });
  })
);

/**
 * POST /api/attendance/clock-out
 * Employee clocks themselves out for today.
 */
router.post(
  '/clock-out',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(attendanceClockOutSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const employeeId = await getSelfEmployeeId(
      req.user!.organizationId,
      req.user!.userId
    );
    const at = req.body.at ? new Date(req.body.at) : new Date();
    const record = await attendanceService.clockOut({
      organizationId: req.user!.organizationId,
      employeeId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      at,
    });
    res.json({ data: record, message: 'Clocked out successfully.' });
  })
);

/**
 * GET /api/attendance
 * List attendance records with filters. HR/Manager can filter by any employee;
 * Employee can only see their own.
 */
router.get(
  '/',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(listQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof listQuerySchema>;
    const canViewAll = ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'].includes(
      req.user!.role
    );
    const targetEmployeeId = canViewAll
      ? query.employeeId
      : await getSelfEmployeeId(req.user!.organizationId, req.user!.userId);

    const result = await attendanceService.listAttendance({
      organizationId: req.user!.organizationId,
      employeeId: targetEmployeeId,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
      status: query.status as attendanceService.AttendanceStatus | undefined,
      page: query.page,
      limit: query.limit,
    });
    res.json(result);
  })
);

/**
 * GET /api/attendance/summary
 * Aggregate counts by status over a date range.
 */
router.get(
  '/summary',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(summaryQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof summaryQuerySchema>;
    const canViewAll = ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'].includes(
      req.user!.role
    );
    const targetEmployeeId = canViewAll
      ? query.employeeId
      : await getSelfEmployeeId(req.user!.organizationId, req.user!.userId);

    const summary = await attendanceService.getAttendanceSummary({
      organizationId: req.user!.organizationId,
      employeeId: targetEmployeeId,
      startDate: new Date(query.startDate),
      endDate: new Date(query.endDate),
    });
    res.json({ data: summary });
  })
);

/**
 * GET /api/attendance/:id
 * Single record.
 */
router.get(
  '/:id',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const record = await attendanceService.getAttendanceRecord(
      req.user!.organizationId,
      req.params.id
    );

    const canViewAll = ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'].includes(
      req.user!.role
    );
    if (!canViewAll) {
      const selfEmployeeId = await getSelfEmployeeId(
        req.user!.organizationId,
        req.user!.userId
      );
      if (record.employeeId !== selfEmployeeId) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'You are not authorized to view this attendance record.'
        );
      }
    }
    res.json({ data: record });
  })
);

/**
 * POST /api/attendance/manual
 * HR/Manager creates a manual attendance entry for any employee.
 */
router.post(
  '/manual',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(manualAttendanceSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const record = await attendanceService.createManualAttendance({
      organizationId: req.user!.organizationId,
      employeeId: req.body.employeeId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      date: new Date(req.body.date),
      status: req.body.status as attendanceService.AttendanceStatus,
      clockIn: req.body.clockIn ? new Date(req.body.clockIn) : undefined,
      clockOut: req.body.clockOut ? new Date(req.body.clockOut) : undefined,
      notes: req.body.notes ?? null,
    });
    res.status(201).json({
      data: record,
      message: 'Manual attendance record created.',
    });
  })
);

/**
 * PATCH /api/attendance/:id/correct
 * HR/Manager corrects an existing record.
 */
router.patch(
  '/:id/correct',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(correctionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const record = await attendanceService.correctAttendanceRecord({
      organizationId: req.user!.organizationId,
      recordId: req.params.id,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      status: req.body.status as attendanceService.AttendanceStatus | undefined,
      clockIn:
        req.body.clockIn === undefined
          ? undefined
          : req.body.clockIn === null
            ? null
            : new Date(req.body.clockIn),
      clockOut:
        req.body.clockOut === undefined
          ? undefined
          : req.body.clockOut === null
            ? null
            : new Date(req.body.clockOut),
      workedMinutes: req.body.workedMinutes,
      notes: req.body.notes,
      correctionReason: req.body.correctionReason,
    });
    res.json({ data: record, message: 'Attendance record corrected.' });
  })
);

export default router;
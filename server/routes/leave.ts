import { Router, Response } from 'express';
import { z } from 'zod';
import { AppError, asyncHandler } from '../middleware/errorHandler';
import { authenticateToken, authorize, AuthenticatedRequest } from '../middleware/auth';
import { validateBody, validateQuery, validateParams } from '../middleware/validation';
import { prisma } from '../prisma';
import * as leaveService from '../services/hr/leaveService';

const router = Router();
router.use(authenticateToken);

const leaveTypeSchema = z.object({
  code: z.string().min(1).max(20).transform((v) => v.trim().toUpperCase()),
  name: z.string().min(1).max(100).transform((v) => v.trim()),
  annualEntitlementDays: z
    .union([z.string(), z.number()])
    .transform((v) => new (require('@prisma/client').Prisma.Decimal)(String(v)))
    .optional()
    .default(0),
  isPaid: z.boolean().optional().default(true),
  requiresApproval: z.boolean().optional().default(true),
  isActive: z.boolean().optional().default(true),
});

const updateLeaveTypeSchema = leaveTypeSchema.partial().omit({ code: true });

const leaveTypeQuerySchema = z.object({
  isActive: z.coerce.boolean().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const balanceQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid().optional(),
  year: z.coerce.number().int().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const dateOrDatetimeSchema = z
  .string()
  .refine((v) => !Number.isNaN(Date.parse(v)), 'Invalid date or datetime');

const createRequestSchema = z.object({
  leaveTypeId: z.string().uuid(),
  startDate: dateOrDatetimeSchema,
  endDate: dateOrDatetimeSchema,
  reason: z.string().max(1000).optional(),
});

const listRequestsSchema = z.object({
  employeeId: z.string().uuid().optional(),
  status: z
    .enum(['PENDING', 'APPROVED', 'REJECTED', 'CANCELLED'])
    .optional(),
  leaveTypeId: z.string().uuid().optional(),
  startDate: dateOrDatetimeSchema.optional(),
  endDate: dateOrDatetimeSchema.optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
});

const decisionSchema = z.object({
  decisionNotes: z.string().max(1000).optional(),
});

const adjustmentSchema = z.object({
  leaveBalanceId: z.string().uuid(),
  type: z.enum([
    'ACCRUAL',
    'USAGE',
    'CARRY_FORWARD',
    'ADJUSTMENT',
    'EXPIRY',
    'REVERSAL',
  ]),
  days: z.union([z.string(), z.number()]).transform((v) => String(v)),
  reason: z.string().max(500).optional(),
  referenceType: z.string().max(50).optional(),
  referenceId: z.string().uuid().optional(),
});

const adjustmentQuerySchema = z.object({
  employeeId: z.string().uuid().optional(),
  leaveTypeId: z.string().uuid().optional(),
  type: z
    .enum([
      'ACCRUAL',
      'USAGE',
      'CARRY_FORWARD',
      'ADJUSTMENT',
      'EXPIRY',
      'REVERSAL',
    ])
    .optional(),
  year: z.coerce.number().int().optional(),
  page: z.coerce.number().int().min(1).default(1),
  limit: z.coerce.number().int().min(1).max(200).default(50),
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

const canManageAnyEmployee = (role: string) =>
  ['SUPER_ADMIN', 'ADMIN', 'HR_MANAGER'].includes(role);

// ============================================================================
// Leave Types (HR/Manager CRUD, all authenticated VIEW)
// ============================================================================

router.post(
  '/leave-types',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(leaveTypeSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const leaveType = await leaveService.createLeaveType({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      ...req.body,
    });
    res.status(201).json({ data: leaveType, message: 'Leave type created.' });
  })
);

router.get(
  '/leave-types',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(leaveTypeQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof leaveTypeQuerySchema>;
    const result = await leaveService.listLeaveTypes(
      req.user!.organizationId,
      query.isActive,
      query.page,
      query.limit
    );
    res.json(result);
  })
);

router.get(
  '/leave-types/:id',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const leaveType = await leaveService.getLeaveType(
      req.user!.organizationId,
      req.params.id
    );
    res.json({ data: leaveType });
  })
);

router.put(
  '/leave-types/:id',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(updateLeaveTypeSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const leaveType = await leaveService.updateLeaveType({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      leaveTypeId: req.params.id,
      ...req.body,
    });
    res.json({ data: leaveType, message: 'Leave type updated.' });
  })
);

router.delete(
  '/leave-types/:id',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    await leaveService.deleteLeaveType(
      {
        organizationId: req.user!.organizationId,
        userId: req.user!.userId,
        branchId: req.user!.branchId,
        ipAddress: req.ip,
      },
      req.params.id
    );
    res.json({ message: 'Leave type deleted.' });
  })
);

// ============================================================================
// Leave Balances (VIEW for all, HR/Manager can view any employee)
// ============================================================================

router.get(
  '/leave-balances',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(balanceQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof balanceQuerySchema>;
    const canViewAll = canManageAnyEmployee(req.user!.role);
    const targetEmployeeId = canViewAll
      ? query.employeeId
      : await getSelfEmployeeId(req.user!.organizationId, req.user!.userId);

    const result = await leaveService.listLeaveBalances({
      organizationId: req.user!.organizationId,
      employeeId: targetEmployeeId,
      leaveTypeId: query.leaveTypeId,
      year: query.year,
      page: query.page,
      limit: query.limit,
    });
    res.json(result);
  })
);

// ============================================================================
// Leave Requests
// ============================================================================

/**
 * POST /api/leave-requests
 * Employee submits a request for themselves.
 */
router.post(
  '/leave-requests',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(createRequestSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const employeeId = await getSelfEmployeeId(
      req.user!.organizationId,
      req.user!.userId
    );
    const request = await leaveService.createLeaveRequest({
      organizationId: req.user!.organizationId,
      employeeId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      leaveTypeId: req.body.leaveTypeId,
      startDate: new Date(req.body.startDate),
      endDate: new Date(req.body.endDate),
      reason: req.body.reason ?? null,
    });
    res.status(201).json({
      data: request,
      message: 'Leave request submitted successfully.',
    });
  })
);

/**
 * GET /api/leave-requests
 * List with filters. Employee sees only own; HR/Manager sees all.
 */
router.get(
  '/leave-requests',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(listRequestsSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof listRequestsSchema>;
    const canViewAll = canManageAnyEmployee(req.user!.role);
    const targetEmployeeId = canViewAll
      ? query.employeeId
      : await getSelfEmployeeId(req.user!.organizationId, req.user!.userId);

    const result = await leaveService.listLeaveRequests({
      organizationId: req.user!.organizationId,
      employeeId: targetEmployeeId,
      status: query.status as leaveService.LeaveRequestStatus | undefined,
      leaveTypeId: query.leaveTypeId,
      startDate: query.startDate ? new Date(query.startDate) : undefined,
      endDate: query.endDate ? new Date(query.endDate) : undefined,
      page: query.page,
      limit: query.limit,
    });
    res.json(result);
  })
);

/**
 * GET /api/leave-requests/:id
 * Single request. Employee only own; HR/Manager any.
 */
router.get(
  '/leave-requests/:id',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const request = await leaveService.getLeaveRequest(
      req.user!.organizationId,
      req.params.id
    );

    const canViewAll = canManageAnyEmployee(req.user!.role);
    if (!canViewAll) {
      const selfEmployeeId = await getSelfEmployeeId(
        req.user!.organizationId,
        req.user!.userId
      );
      if (request.employeeId !== selfEmployeeId) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'You are not authorized to view this leave request.'
        );
      }
    }
    res.json({ data: request });
  })
);

/**
 * POST /api/leave-requests/:id/approve
 * HR/Manager approves a request.
 */
router.post(
  '/leave-requests/:id/approve',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(decisionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const request = await leaveService.approveLeaveRequest({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      requestId: req.params.id,
      decisionNotes: req.body.decisionNotes ?? null,
    });
    res.json({ data: request, message: 'Leave request approved.' });
  })
);

/**
 * POST /api/leave-requests/:id/reject
 * HR/Manager rejects a request.
 */
router.post(
  '/leave-requests/:id/reject',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(decisionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const request = await leaveService.rejectLeaveRequest({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      requestId: req.params.id,
      decisionNotes: req.body.decisionNotes ?? null,
    });
    res.json({ data: request, message: 'Leave request rejected.' });
  })
);

/**
 * POST /api/leave-requests/:id/cancel
 * Employee can cancel own PENDING; HR/Manager can cancel any PENDING/APPROVED.
 */
router.post(
  '/leave-requests/:id/cancel',
  authorize('EMPLOYEE', 'HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateParams(z.object({ id: z.string().uuid() })),
  validateBody(decisionSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const canManageAll = canManageAnyEmployee(req.user!.role);
    const request = await leaveService.getLeaveRequest(
      req.user!.organizationId,
      req.params.id
    );

    if (!canManageAll) {
      const selfEmployeeId = await getSelfEmployeeId(
        req.user!.organizationId,
        req.user!.userId
      );
      if (request.employeeId !== selfEmployeeId) {
        throw new AppError(
          403,
          'FORBIDDEN',
          'You are not authorized to cancel this leave request.'
        );
      }
      if (request.status !== 'PENDING') {
        throw new AppError(
          403,
          'FORBIDDEN',
          'You can only cancel pending leave requests.'
        );
      }
    }

    const cancelled = await leaveService.cancelLeaveRequest({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      requestId: req.params.id,
      decisionNotes: req.body.decisionNotes ?? null,
    });
    res.json({ data: cancelled, message: 'Leave request cancelled.' });
  })
);

// ============================================================================
// Leave Adjustments (HR/Manager only)
// ============================================================================

router.post(
  '/leave-adjustments',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateBody(adjustmentSchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const adjustment = await leaveService.createLeaveAdjustment({
      organizationId: req.user!.organizationId,
      userId: req.user!.userId,
      branchId: req.user!.branchId,
      ipAddress: req.ip,
      ...req.body,
    });
    res.status(201).json({
      data: adjustment,
      message: 'Leave balance adjustment created.',
    });
  })
);

router.get(
  '/leave-adjustments',
  authorize('HR_MANAGER', 'ADMIN', 'SUPER_ADMIN'),
  validateQuery(adjustmentQuerySchema),
  asyncHandler(async (req: AuthenticatedRequest, res: Response) => {
    const query = req.query as unknown as z.infer<typeof adjustmentQuerySchema>;
    const result = await leaveService.listLeaveAdjustments({
      organizationId: req.user!.organizationId,
      employeeId: query.employeeId,
      leaveTypeId: query.leaveTypeId,
      type: query.type as leaveService.LeaveAdjustmentType | undefined,
      year: query.year,
      page: query.page,
      limit: query.limit,
    });
    res.json(result);
  })
);

export default router;
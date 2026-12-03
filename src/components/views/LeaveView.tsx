import React, { useState, useCallback, useEffect, FormEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import {
  Search,
  Plus,
  Eye,
  RotateCcw,
  AlertCircle,
  CheckCircle,
  XCircle,
  Calendar,
  Clock,
  Filter,
  ChevronDown,
  ChevronUp,
  Loader2,
  User,
  Edit2,
  Trash2,
  FileText,
  Users,
} from 'lucide-react';
import { apiClient, ApiError } from '@/services/api/apiClient';
import { hasPermission } from '@/modules/auth/rbac';
import type { UserRole } from '@/types';
import type { LeaveRequestStatus, LeaveAdjustmentType } from '@prisma/client';

const REQUEST_STATUS_LABELS: Record<LeaveRequestStatus, string> = {
  PENDING: 'Pending',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};

const REQUEST_STATUS_COLORS: Record<LeaveRequestStatus, string> = {
  PENDING: 'bg-amber-100 text-amber-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-red-100 text-red-700',
  CANCELLED: 'bg-slate-100 text-slate-700',
};

const ADJUSTMENT_TYPE_LABELS: Record<LeaveAdjustmentType, string> = {
  ACCRUAL: 'Accrual',
  USAGE: 'Usage',
  CARRY_FORWARD: 'Carry Forward',
  ADJUSTMENT: 'Adjustment',
  EXPIRY: 'Expiry',
  REVERSAL: 'Reversal',
};

interface LeaveType {
  id: string;
  code: string;
  name: string;
  annualEntitlementDays: string | number;
  isPaid: boolean;
  requiresApproval: boolean;
  isActive: boolean;
  createdAt: string;
  updatedAt: string;
}

interface LeaveBalance {
  id: string;
  employeeId: string;
  employeeName?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  year: number;
  entitledDays: string | number;
  carriedForwardDays: string | number;
  adjustmentDays: string | number;
  usedDays: string | number;
  pendingDays: string | number;
  availableDays?: string | number;
  createdAt: string;
  updatedAt: string;
}

interface LeaveRequest {
  id: string;
  employeeId: string;
  employeeName?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  requestNumber: string;
  startDate: string;
  endDate: string;
  daysRequested: string | number;
  reason: string | null;
  status: LeaveRequestStatus;
  decidedBy: string | null;
  decidedAt: string | null;
  decisionNotes: string | null;
  cancelledAt: string | null;
  createdAt: string;
  updatedAt: string;
}

interface LeaveAdjustment {
  id: string;
  employeeId: string;
  employeeName?: string;
  leaveTypeId: string;
  leaveTypeCode?: string;
  leaveTypeName?: string;
  type: LeaveAdjustmentType;
  days: string | number;
  reason: string | null;
  referenceType: string | null;
  referenceId: string | null;
  createdBy: string | null;
  createdAt: string;
}

export function LeaveView({ userRole }: { userRole: UserRole }) {
  const canManage = hasPermission(userRole, 'HR_PAYROLL', 'APPROVE');
  const canCreate = hasPermission(userRole, 'HR_PAYROLL', 'CREATE');
  const canView = hasPermission(userRole, 'HR_PAYROLL', 'VIEW');

  const [activeTab, setActiveTab] = useState<
    'myRequests' | 'teamRequests' | 'leaveTypes' | 'balances' | 'adjustments'
  >('myRequests');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // My Requests tab
  const [myRequests, setMyRequests] = useState<LeaveRequest[]>([]);
  const [myRequestsPagination, setMyRequestsPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [myRequestForm, setMyRequestForm] = useState({
    leaveTypeId: '',
    startDate: '',
    endDate: '',
    reason: '',
  });
  const [newRequestModalOpen, setNewRequestModalOpen] = useState(false);
  const [leaveTypes, setLeaveTypes] = useState<LeaveType[]>([]);

  // Team Requests tab
  const [teamRequests, setTeamRequests] = useState<LeaveRequest[]>([]);
  const [teamRequestsPagination, setTeamRequestsPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [teamFilters, setTeamFilters] = useState({
    employeeId: '',
    status: '',
    leaveTypeId: '',
    startDate: '',
    endDate: '',
  });
  const [employees, setEmployees] = useState<{ id: string; fullName: string; employeeCode: string }[]>([]);

  // Leave Types tab
  const [leaveTypesList, setLeaveTypesList] = useState<LeaveType[]>([]);
  const [leaveTypesPagination, setLeaveTypesPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [leaveTypeForm, setLeaveTypeForm] = useState({
    code: '',
    name: '',
    annualEntitlementDays: '',
    isPaid: true,
    requiresApproval: true,
    isActive: true,
  });
  const [editingLeaveType, setEditingLeaveType] = useState<LeaveType | null>(null);
  const [leaveTypeModalOpen, setLeaveTypeModalOpen] = useState(false);

  // Balances tab
  const [balances, setBalances] = useState<LeaveBalance[]>([]);
  const [balancesPagination, setBalancesPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [balanceFilters, setBalanceFilters] = useState({
    employeeId: '',
    leaveTypeId: '',
    year: new Date().getFullYear().toString(),
  });

  // Adjustments tab
  const [adjustments, setAdjustments] = useState<LeaveAdjustment[]>([]);
  const [adjustmentsPagination, setAdjustmentsPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [adjustmentForm, setAdjustmentForm] = useState({
    leaveBalanceId: '',
    type: 'ACCRUAL' as LeaveAdjustmentType,
    days: '',
    reason: '',
    referenceType: '',
    referenceId: '',
  });
  const [adjustmentModalOpen, setAdjustmentModalOpen] = useState(false);
  const [leaveBalancesForAdjustment, setLeaveBalancesForAdjustment] = useState<LeaveBalance[]>([]);

  // Load leave types for dropdowns
  useEffect(() => {
    loadLeaveTypesForDropdown();
  }, []);

  // Load employees for filters
  useEffect(() => {
    if (canManage) loadEmployees();
  }, [canManage]);

  const loadLeaveTypesForDropdown = async () => {
    try {
      const res = await apiClient.getLeaveTypes({ isActive: true, limit: 100 });
      setLeaveTypes(res.data);
    } catch (err) {
      console.error('Failed to load leave types:', err);
    }
  };

  const loadEmployees = async () => {
    try {
      const res = await apiClient.getEmployees({ limit: 200 });
      setEmployees(res.data);
    } catch (err) {
      console.error('Failed to load employees:', err);
    }
  };

  // My Requests
  const loadMyRequests = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      const res = await apiClient.getLeaveRequests({
        page,
        limit: myRequestsPagination.limit,
      });
      setMyRequests(res.data);
      setMyRequestsPagination(res.pagination);
    } catch (err) {
      console.error('Failed to load my requests:', err);
    } finally {
      setLoading(false);
    }
  }, [myRequestsPagination.limit]);

  useEffect(() => {
    loadMyRequests(1);
  }, []);

  const handleSubmitRequest = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      await apiClient.createLeaveRequest({
        leaveTypeId: myRequestForm.leaveTypeId,
        startDate: myRequestForm.startDate,
        endDate: myRequestForm.endDate,
        reason: myRequestForm.reason || undefined,
      });
      setNewRequestModalOpen(false);
      setMyRequestForm({ leaveTypeId: '', startDate: '', endDate: '', reason: '' });
      loadMyRequests(1);
    } catch (err: any) {
      setError(err.message || 'Failed to submit request');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelMyRequest = async (requestId: string) => {
    if (!confirm('Cancel this leave request?')) return;
    try {
      setLoading(true);
      await apiClient.cancelLeaveRequest(requestId);
      loadMyRequests(myRequestsPagination.page);
    } catch (err: any) {
      setError(err.message || 'Failed to cancel request');
    } finally {
      setLoading(false);
    }
  };

  // Team Requests
  const loadTeamRequests = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      const res = await apiClient.getLeaveRequests({
        ...teamFilters,
        employeeId: teamFilters.employeeId || undefined,
        status: teamFilters.status as LeaveRequestStatus | undefined,
        leaveTypeId: teamFilters.leaveTypeId || undefined,
        startDate: teamFilters.startDate || undefined,
        endDate: teamFilters.endDate || undefined,
        page,
        limit: teamRequestsPagination.limit,
      });
      setTeamRequests(res.data);
      setTeamRequestsPagination(res.pagination);
    } catch (err) {
      console.error('Failed to load team requests:', err);
    } finally {
      setLoading(false);
    }
  }, [teamFilters, teamRequestsPagination.limit]);

  useEffect(() => {
    if (canManage) loadTeamRequests(1);
  }, [teamFilters, canManage]);

  const handleApproveRequest = async (requestId: string) => {
    if (!confirm('Approve this leave request?')) return;
    try {
      setLoading(true);
      await apiClient.approveLeaveRequest(requestId);
      loadTeamRequests(teamRequestsPagination.page);
    } catch (err: any) {
      setError(err.message || 'Failed to approve request');
    } finally {
      setLoading(false);
    }
  };

  const handleRejectRequest = async (requestId: string) => {
    const notes = prompt('Rejection reason (optional):');
    if (notes === null) return;
    try {
      setLoading(true);
      await apiClient.rejectLeaveRequest(requestId, notes || undefined);
      loadTeamRequests(teamRequestsPagination.page);
    } catch (err: any) {
      setError(err.message || 'Failed to reject request');
    } finally {
      setLoading(false);
    }
  };

  const handleCancelTeamRequest = async (requestId: string) => {
    if (!confirm('Cancel this leave request?')) return;
    try {
      setLoading(true);
      await apiClient.cancelLeaveRequest(requestId);
      loadTeamRequests(teamRequestsPagination.page);
    } catch (err: any) {
      setError(err.message || 'Failed to cancel request');
    } finally {
      setLoading(false);
    }
  };

  // Leave Types
  const loadLeaveTypesList = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      const res = await apiClient.getLeaveTypes({
        page,
        limit: leaveTypesPagination.limit,
      });
      setLeaveTypesList(res.data);
      setLeaveTypesPagination(res.pagination);
    } catch (err) {
      console.error('Failed to load leave types:', err);
    } finally {
      setLoading(false);
    }
  }, [leaveTypesPagination.limit]);

  useEffect(() => {
    if (canManage) loadLeaveTypesList(1);
  }, [canManage]);

  const openLeaveTypeModal = (type?: LeaveType) => {
    if (type) {
      setEditingLeaveType(type);
      setLeaveTypeForm({
        code: type.code,
        name: type.name,
        annualEntitlementDays: type.annualEntitlementDays.toString(),
        isPaid: type.isPaid,
        requiresApproval: type.requiresApproval,
        isActive: type.isActive,
      });
    } else {
      setEditingLeaveType(null);
      setLeaveTypeForm({
        code: '',
        name: '',
        annualEntitlementDays: '',
        isPaid: true,
        requiresApproval: true,
        isActive: true,
      });
    }
    setLeaveTypeModalOpen(true);
  };

  const handleLeaveTypeSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      const entitlementDays = leaveTypeForm.annualEntitlementDays ? parseFloat(leaveTypeForm.annualEntitlementDays) : 0;
      if (editingLeaveType) {
        await apiClient.updateLeaveType(editingLeaveType.id, {
          name: leaveTypeForm.name,
          annualEntitlementDays: entitlementDays,
          isPaid: leaveTypeForm.isPaid,
          requiresApproval: leaveTypeForm.requiresApproval,
          isActive: leaveTypeForm.isActive,
        });
      } else {
        await apiClient.createLeaveType({
          code: leaveTypeForm.code,
          name: leaveTypeForm.name,
          annualEntitlementDays: entitlementDays,
          isPaid: leaveTypeForm.isPaid,
          requiresApproval: leaveTypeForm.requiresApproval,
          isActive: leaveTypeForm.isActive,
        });
      }
      setLeaveTypeModalOpen(false);
      loadLeaveTypesList(1);
      loadLeaveTypesForDropdown();
    } catch (err: any) {
      setError(err.message || 'Failed to save leave type');
    } finally {
      setLoading(false);
    }
  };

  const handleDeleteLeaveType = async (id: string) => {
    if (!confirm('Delete this leave type? This cannot be undone.')) return;
    try {
      setLoading(true);
      await apiClient.deleteLeaveType(id);
      loadLeaveTypesList(1);
      loadLeaveTypesForDropdown();
    } catch (err: any) {
      setError(err.message || 'Failed to delete leave type');
    } finally {
      setLoading(false);
    }
  };

  // Balances
  const loadBalances = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      const res = await apiClient.getLeaveBalances({
        ...balanceFilters,
        employeeId: balanceFilters.employeeId || undefined,
        leaveTypeId: balanceFilters.leaveTypeId || undefined,
        year: balanceFilters.year ? parseInt(balanceFilters.year) : undefined,
        page,
        limit: balancesPagination.limit,
      });
      setBalances(res.data);
      setBalancesPagination(res.pagination);
    } catch (err) {
      console.error('Failed to load balances:', err);
    } finally {
      setLoading(false);
    }
  }, [balanceFilters, balancesPagination.limit]);

  useEffect(() => {
    loadBalances(1);
  }, []);

  // Adjustments
  const loadAdjustments = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      const res = await apiClient.getLeaveAdjustments({
        page,
        limit: adjustmentsPagination.limit,
      });
      setAdjustments(res.data);
      setAdjustmentsPagination(res.pagination);
    } catch (err) {
      console.error('Failed to load adjustments:', err);
    } finally {
      setLoading(false);
    }
  }, [adjustmentsPagination.limit]);

  const loadLeaveBalancesForAdjustment = async () => {
    try {
      const res = await apiClient.getLeaveBalances({ limit: 500 });
      setLeaveBalancesForAdjustment(res.data);
    } catch (err) {
      console.error('Failed to load leave balances for adjustment:', err);
    }
  };

  useEffect(() => {
    if (canManage) {
      loadAdjustments(1);
      loadLeaveBalancesForAdjustment();
    }
  }, [canManage]);

  const openAdjustmentModal = () => {
    setAdjustmentForm({
      leaveBalanceId: '',
      type: 'ACCRUAL',
      days: '',
      reason: '',
      referenceType: '',
      referenceId: '',
    });
    setAdjustmentModalOpen(true);
  };

  const handleAdjustmentSubmit = async (e: FormEvent) => {
    e.preventDefault();
    try {
      setLoading(true);
      const selectedBalance = leaveBalancesForAdjustment.find(b => b.id === adjustmentForm.leaveBalanceId);
      await apiClient.createLeaveAdjustment({
        leaveBalanceId: adjustmentForm.leaveBalanceId,
        employeeId: selectedBalance?.employeeId || '',
        leaveTypeId: selectedBalance?.leaveTypeId || '',
        type: adjustmentForm.type,
        days: parseFloat(adjustmentForm.days),
        reason: adjustmentForm.reason || undefined,
        referenceType: adjustmentForm.referenceType || undefined,
        referenceId: adjustmentForm.referenceId || undefined,
      });
      setAdjustmentModalOpen(false);
      loadAdjustments(1);
    } catch (err: any) {
      setError(err.message || 'Failed to create adjustment');
    } finally {
      setLoading(false);
    }
  };

  const formatDate = (iso: string) => new Date(iso).toLocaleDateString();

  const formatDays = (val: string | number) => {
    const num = typeof val === 'string' ? parseFloat(val) : val;
    return num.toFixed(2);
  };

  if (!canView) {
    return (
      <div className="p-6 text-center text-slate-500">
        You don't have permission to view leave management.
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">Leave Management</h1>
      </div>

      <div className="border-b border-slate-200">
        <nav className="flex gap-2 overflow-x-auto pb-1" aria-label="Leave tabs">
          <button
            onClick={() => setActiveTab('myRequests')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'myRequests'
                ? 'border-emerald-500 text-emerald-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            My Requests
          </button>
          {canManage && (
            <button
              onClick={() => setActiveTab('teamRequests')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'teamRequests'
                  ? 'border-emerald-500 text-emerald-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Team Requests
            </button>
          )}
          {canManage && (
            <button
              onClick={() => setActiveTab('leaveTypes')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'leaveTypes'
                  ? 'border-emerald-500 text-emerald-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Leave Types
            </button>
          )}
          <button
            onClick={() => setActiveTab('balances')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
              activeTab === 'balances'
                ? 'border-emerald-500 text-emerald-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Balances
          </button>
          {canManage && (
            <button
              onClick={() => setActiveTab('adjustments')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors whitespace-nowrap ${
                activeTab === 'adjustments'
                  ? 'border-emerald-500 text-emerald-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Adjustments
            </button>
          )}
        </nav>
      </div>

      {error && (
        <div className="p-4 bg-red-50 border border-red-200 rounded-lg text-red-700 flex items-center justify-between">
          <span>{error}</span>
          <Button variant="ghost" size="sm" onClick={() => setError(null)}>
            <XCircle className="w-4 h-4" />
          </Button>
        </div>
      )}

      {/* My Requests Tab */}
      {activeTab === 'myRequests' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-medium text-slate-900">My Leave Requests</h2>
              {leaveTypes.length > 0 && (
                <Button onClick={() => setNewRequestModalOpen(true)}>
                  <Plus className="w-4 h-4 mr-1" /> New Request
                </Button>
              )}
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Request #</th>
                    <th className="pb-2 font-medium">Type</th>
                    <th className="pb-2 font-medium">Period</th>
                    <th className="pb-2 font-medium">Days</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {myRequests.map((req) => (
                    <tr key={req.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3 font-mono text-sm">{req.requestNumber}</td>
                      <td className="py-3">{req.leaveTypeCode || req.leaveTypeName || req.leaveTypeId}</td>
                      <td className="py-3">
                        {formatDate(req.startDate)} – {formatDate(req.endDate)}
                      </td>
                      <td className="py-3">{formatDays(req.daysRequested)}</td>
                      <td className="py-3">
                        <Badge className={REQUEST_STATUS_COLORS[req.status]}>
                          {REQUEST_STATUS_LABELS[req.status]}
                        </Badge>
                      </td>
                      <td className="py-3">
                        {req.status === 'PENDING' && (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleCancelMyRequest(req.id)}
                          >
                            <XCircle className="w-4 h-4 mr-1" /> Cancel
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {myRequests.length === 0 && (
                    <tr>
                      <td colSpan={6} className="py-8 text-center text-slate-500">
                        No leave requests yet. Click "New Request" to submit one.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {myRequestsPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {myRequestsPagination.page} of {myRequestsPagination.totalPages} ({myRequestsPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={myRequestsPagination.page === 1}
                    onClick={() => loadMyRequests(myRequestsPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={myRequestsPagination.page === myRequestsPagination.totalPages}
                    onClick={() => loadMyRequests(myRequestsPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* New Request Modal */}
          <Modal
            isOpen={newRequestModalOpen}
            onClose={() => setNewRequestModalOpen(false)}
            title="New Leave Request"
            maxWidth="md"
          >
            <form onSubmit={handleSubmitRequest} className="space-y-4">
              <div>
                <label className="block text-sm text-slate-500 mb-1">Leave Type *</label>
                <select
                  value={myRequestForm.leaveTypeId}
                  onChange={(e) => setMyRequestForm((f) => ({ ...f, leaveTypeId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  required
                >
                  <option value="">Select leave type</option>
                  {leaveTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>
                      {lt.name} ({lt.code}) — {lt.annualEntitlementDays} days/year
                    </option>
                  ))}
                </select>
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-1">Start Date *</label>
                  <input
                    type="date"
                    value={myRequestForm.startDate}
                    onChange={(e) => setMyRequestForm((f) => ({ ...f, startDate: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    required
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-1">End Date *</label>
                  <input
                    type="date"
                    value={myRequestForm.endDate}
                    onChange={(e) => setMyRequestForm((f) => ({ ...f, endDate: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    required
                  />
                </div>
              </div>
              <div>
                <label className="block text-sm text-slate-500 mb-1">Reason</label>
                <textarea
                  value={myRequestForm.reason}
                  onChange={(e) => setMyRequestForm((f) => ({ ...f, reason: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  rows={3}
                />
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
                <Button type="button" variant="outline" onClick={() => setNewRequestModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={loading}>
                  {loading ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : ''} Submit Request
                </Button>
              </div>
            </form>
          </Modal>
        </div>
      )}

      {/* Team Requests Tab */}
      {activeTab === 'teamRequests' && canManage && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-lg font-medium text-slate-900 mb-4">Team Leave Requests</h2>
            <div className="flex flex-wrap gap-4 mb-4">
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Employee</label>
                <select
                  value={teamFilters.employeeId}
                  onChange={(e) => setTeamFilters((f) => ({ ...f, employeeId: e.target.value }))}
                  className="w-64 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All Employees</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Status</label>
                <select
                  value={teamFilters.status}
                  onChange={(e) => setTeamFilters((f) => ({ ...f, status: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All</option>
                  {Object.entries(REQUEST_STATUS_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Leave Type</label>
                <select
                  value={teamFilters.leaveTypeId}
                  onChange={(e) => setTeamFilters((f) => ({ ...f, leaveTypeId: e.target.value }))}
                  className="w-52 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All</option>
                  {leaveTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>{lt.name}</option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Start Date</label>
                <input
                  type="date"
                  value={teamFilters.startDate}
                  onChange={(e) => setTeamFilters((f) => ({ ...f, startDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">End Date</label>
                <input
                  type="date"
                  value={teamFilters.endDate}
                  onChange={(e) => setTeamFilters((f) => ({ ...f, endDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Request #</th>
                    <th className="pb-2 font-medium">Employee</th>
                    <th className="pb-2 font-medium">Type</th>
                    <th className="pb-2 font-medium">Period</th>
                    <th className="pb-2 font-medium">Days</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {teamRequests.map((req) => (
                    <tr key={req.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3 font-mono text-sm">{req.requestNumber}</td>
                      <td className="py-3">{req.employeeName || req.employeeId}</td>
                      <td className="py-3">{req.leaveTypeCode || req.leaveTypeName || req.leaveTypeId}</td>
                      <td className="py-3">
                        {formatDate(req.startDate)} – {formatDate(req.endDate)}
                      </td>
                      <td className="py-3">{formatDays(req.daysRequested)}</td>
                      <td className="py-3">
                        <Badge className={REQUEST_STATUS_COLORS[req.status]}>
                          {REQUEST_STATUS_LABELS[req.status]}
                        </Badge>
                      </td>
                      <td className="py-3">
                        {req.status === 'PENDING' && (
                          <>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleApproveRequest(req.id)}
                              className="text-emerald-600 hover:bg-emerald-50"
                            >
                              <CheckCircle className="w-4 h-4 mr-1" /> Approve
                            </Button>
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleRejectRequest(req.id)}
                              className="text-red-600 hover:bg-red-50"
                            >
                              <XCircle className="w-4 h-4 mr-1" /> Reject
                            </Button>
                          </>
                        )}
                        {(req.status === 'PENDING' || req.status === 'APPROVED') && (
                          <Button
                            variant="destructive"
                            size="sm"
                            onClick={() => handleCancelTeamRequest(req.id)}
                          >
                            <XCircle className="w-4 h-4 mr-1" /> Cancel
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {teamRequests.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No leave requests found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {teamRequestsPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {teamRequestsPagination.page} of {teamRequestsPagination.totalPages} ({teamRequestsPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={teamRequestsPagination.page === 1}
                    onClick={() => loadTeamRequests(teamRequestsPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={teamRequestsPagination.page === teamRequestsPagination.totalPages}
                    onClick={() => loadTeamRequests(teamRequestsPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Leave Types Tab */}
      {activeTab === 'leaveTypes' && canManage && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-medium text-slate-900">Leave Types</h2>
              <Button onClick={() => openLeaveTypeModal()}>
                <Plus className="w-4 h-4 mr-1" /> Add Leave Type
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Code</th>
                    <th className="pb-2 font-medium">Name</th>
                    <th className="pb-2 font-medium">Entitlement</th>
                    <th className="pb-2 font-medium">Paid</th>
                    <th className="pb-2 font-medium">Req. Approval</th>
                    <th className="pb-2 font-medium">Active</th>
                    <th className="pb-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {leaveTypesList.map((lt) => (
                    <tr key={lt.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3 font-mono">{lt.code}</td>
                      <td className="py-3">{lt.name}</td>
                      <td className="py-3">{lt.annualEntitlementDays} days</td>
                      <td className="py-3">
                        <Badge className={lt.isPaid ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'}>
                          {lt.isPaid ? 'Yes' : 'No'}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <Badge className={lt.requiresApproval ? 'bg-blue-100 text-blue-700' : 'bg-slate-100 text-slate-700'}>
                          {lt.requiresApproval ? 'Yes' : 'No'}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <Badge className={lt.isActive ? 'bg-emerald-100 text-emerald-700' : 'bg-slate-100 text-slate-700'}>
                          {lt.isActive ? 'Yes' : 'No'}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openLeaveTypeModal(lt)}
                        >
                          <Edit2 className="w-4 h-4 mr-1" /> Edit
                        </Button>
                        <Button
                          variant="destructive"
                          size="sm"
                          onClick={() => handleDeleteLeaveType(lt.id)}
                        >
                          <Trash2 className="w-4 h-4 mr-1" /> Delete
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {leaveTypesList.length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No leave types yet. Click "Add Leave Type" to create one.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {leaveTypesPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {leaveTypesPagination.page} of {leaveTypesPagination.totalPages} ({leaveTypesPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={leaveTypesPagination.page === 1}
                    onClick={() => loadLeaveTypesList(leaveTypesPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={leaveTypesPagination.page === leaveTypesPagination.totalPages}
                    onClick={() => loadLeaveTypesList(leaveTypesPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Leave Type Modal */}
          <Modal
            isOpen={leaveTypeModalOpen}
            onClose={() => setLeaveTypeModalOpen(false)}
            title={editingLeaveType ? 'Edit Leave Type' : 'Add Leave Type'}
            maxWidth="md"
          >
            <form onSubmit={handleLeaveTypeSubmit} className="space-y-4">
              {!editingLeaveType && (
                <div>
                  <label className="block text-sm text-slate-500 mb-1">Code *</label>
                  <input
                    type="text"
                    value={leaveTypeForm.code}
                    onChange={(e) => setLeaveTypeForm((f) => ({ ...f, code: e.target.value.toUpperCase() }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                    maxLength={20}
                    required
                  />
                  <p className="text-xs text-slate-500 mt-1">Uppercase, max 20 chars.</p>
                </div>
              )}
              <div>
                <label className="block text-sm text-slate-500 mb-1">Name *</label>
                <input
                  type="text"
                  value={leaveTypeForm.name}
                  onChange={(e) => setLeaveTypeForm((f) => ({ ...f, name: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  required
                />
              </div>
              <div>
                <label className="block text-sm text-slate-500 mb-1">Annual Entitlement (days)</label>
                <input
                  type="number"
                  step="0.5"
                  min="0"
                  value={leaveTypeForm.annualEntitlementDays}
                  onChange={(e) => setLeaveTypeForm((f) => ({ ...f, annualEntitlementDays: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={leaveTypeForm.isPaid}
                    onChange={(e) => setLeaveTypeForm((f) => ({ ...f, isPaid: e.target.checked }))}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
                  />
                  <span className="text-sm">Paid Leave</span>
                </label>
                <label className="flex items-center gap-2">
                  <input
                    type="checkbox"
                    checked={leaveTypeForm.requiresApproval}
                    onChange={(e) => setLeaveTypeForm((f) => ({ ...f, requiresApproval: e.target.checked }))}
                    className="w-4 h-4 rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
                  />
                  <span className="text-sm">Requires Approval</span>
                </label>
              </div>
              <div className="flex items-center gap-2">
                <input
                  type="checkbox"
                  checked={leaveTypeForm.isActive}
                  onChange={(e) => setLeaveTypeForm((f) => ({ ...f, isActive: e.target.checked }))}
                  className="w-4 h-4 rounded border-slate-300 text-emerald-500 focus:ring-emerald-500"
                />
                <span className="text-sm">Active</span>
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
                <Button type="button" variant="outline" onClick={() => setLeaveTypeModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={loading}>
                  {loading ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : ''} {editingLeaveType ? 'Update' : 'Create'}
                </Button>
              </div>
            </form>
          </Modal>
        </div>
      )}

      {/* Balances Tab */}
      {activeTab === 'balances' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-lg font-medium text-slate-900 mb-4">Leave Balances</h2>
            <div className="flex flex-wrap gap-4 mb-4">
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Year</label>
                <input
                  type="number"
                  value={balanceFilters.year}
                  onChange={(e) => setBalanceFilters((f) => ({ ...f, year: e.target.value }))}
                  className="w-32 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  min="2020"
                  max="2030"
                />
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Employee</label>
                <select
                  value={balanceFilters.employeeId}
                  onChange={(e) => setBalanceFilters((f) => ({ ...f, employeeId: e.target.value }))}
                  className="w-64 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All Employees</option>
                  {employees.map((emp) => (
                    <option key={emp.id} value={emp.id}>
                      {emp.fullName} ({emp.employeeCode})
                    </option>
                  ))}
                </select>
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Leave Type</label>
                <select
                  value={balanceFilters.leaveTypeId}
                  onChange={(e) => setBalanceFilters((f) => ({ ...f, leaveTypeId: e.target.value }))}
                  className="w-52 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All Types</option>
                  {leaveTypes.map((lt) => (
                    <option key={lt.id} value={lt.id}>{lt.name}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Employee</th>
                    <th className="pb-2 font-medium">Leave Type</th>
                    <th className="pb-2 font-medium">Year</th>
                    <th className="pb-2 font-medium">Entitled</th>
                    <th className="pb-2 font-medium">Carried Fwd</th>
                    <th className="pb-2 font-medium">Adjustment</th>
                    <th className="pb-2 font-medium">Used</th>
                    <th className="pb-2 font-medium">Pending</th>
                    <th className="pb-2 font-medium">Available</th>
                  </tr>
                </thead>
                <tbody>
                  {balances.map((bal) => (
                    <tr key={bal.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3">{bal.employeeName || bal.employeeId}</td>
                      <td className="py-3">{bal.leaveTypeCode || bal.leaveTypeName || bal.leaveTypeId}</td>
                      <td className="py-3">{bal.year}</td>
                      <td className="py-3">{formatDays(bal.entitledDays)}</td>
                      <td className="py-3">{formatDays(bal.carriedForwardDays)}</td>
                      <td className="py-3">{formatDays(bal.adjustmentDays)}</td>
                      <td className="py-3">{formatDays(bal.usedDays)}</td>
                      <td className="py-3">{formatDays(bal.pendingDays)}</td>
                      <td className="py-3 font-medium text-emerald-700">{formatDays(bal.availableDays ?? 0)}</td>
                    </tr>
                  ))}
                  {balances.length === 0 && (
                    <tr>
                      <td colSpan={9} className="py-8 text-center text-slate-500">
                        No leave balances found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {balancesPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {balancesPagination.page} of {balancesPagination.totalPages} ({balancesPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={balancesPagination.page === 1}
                    onClick={() => loadBalances(balancesPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={balancesPagination.page === balancesPagination.totalPages}
                    onClick={() => loadBalances(balancesPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Adjustments Tab */}
      {activeTab === 'adjustments' && canManage && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex items-center justify-between mb-4">
              <h2 className="text-lg font-medium text-slate-900">Balance Adjustments</h2>
              <Button onClick={openAdjustmentModal}>
                <Plus className="w-4 h-4 mr-1" /> Add Adjustment
              </Button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Employee</th>
                    <th className="pb-2 font-medium">Leave Type</th>
                    <th className="pb-2 font-medium">Type</th>
                    <th className="pb-2 font-medium">Days</th>
                    <th className="pb-2 font-medium">Reason</th>
                    <th className="pb-2 font-medium">Reference</th>
                    <th className="pb-2 font-medium">Created By</th>
                    <th className="pb-2 font-medium">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {adjustments.map((adj) => (
                    <tr key={adj.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3">{adj.employeeName || adj.employeeId}</td>
                      <td className="py-3">{adj.leaveTypeCode || adj.leaveTypeName || adj.leaveTypeId}</td>
                      <td className="py-3">
                        <Badge className="bg-blue-100 text-blue-700">
                          {ADJUSTMENT_TYPE_LABELS[adj.type]}
                        </Badge>
                      </td>
                      <td className="py-3 font-mono">{formatDays(adj.days)}</td>
                      <td className="py-3 max-w-xs truncate">{adj.reason || '—'}</td>
                      <td className="py-3 text-sm text-slate-500">
                        {adj.referenceType && adj.referenceId
                          ? `${adj.referenceType}: ${adj.referenceId.slice(0, 8)}...`
                          : '—'}
                      </td>
                      <td className="py-3">{adj.createdBy || '—'}</td>
                      <td className="py-3">{formatDate(adj.createdAt)}</td>
                    </tr>
                  ))}
                  {adjustments.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No adjustments yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {adjustmentsPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {adjustmentsPagination.page} of {adjustmentsPagination.totalPages} ({adjustmentsPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={adjustmentsPagination.page === 1}
                    onClick={() => loadAdjustments(adjustmentsPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={adjustmentsPagination.page === adjustmentsPagination.totalPages}
                    onClick={() => loadAdjustments(adjustmentsPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>

          {/* Adjustment Modal */}
          <Modal
            isOpen={adjustmentModalOpen}
            onClose={() => setAdjustmentModalOpen(false)}
            title="Add Balance Adjustment"
            maxWidth="lg"
          >
            <form onSubmit={handleAdjustmentSubmit} className="space-y-4">
              <div>
                <label className="block text-sm text-slate-500 mb-1">Leave Balance *</label>
                <select
                  value={adjustmentForm.leaveBalanceId}
                  onChange={(e) => setAdjustmentForm((f) => ({ ...f, leaveBalanceId: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  required
                >
                  <option value="">Select leave balance</option>
                  {leaveBalancesForAdjustment.map((bal) => (
                    <option key={bal.id} value={bal.id}>
                      {bal.employeeName || bal.employeeId} — {bal.leaveTypeCode || bal.leaveTypeName} ({bal.year}) — Avail: {formatDays(bal.availableDays ?? 0)}
                    </option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-500 mb-1">Adjustment Type *</label>
                <select
                  value={adjustmentForm.type}
                  onChange={(e) => setAdjustmentForm((f) => ({ ...f, type: e.target.value as LeaveAdjustmentType }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  {Object.entries(ADJUSTMENT_TYPE_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm text-slate-500 mb-1">Days (positive or negative) *</label>
                <input
                  type="number"
                  step="0.5"
                  value={adjustmentForm.days}
                  onChange={(e) => setAdjustmentForm((f) => ({ ...f, days: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  required
                />
                <p className="text-xs text-slate-500 mt-1">Use negative for EXPIRY, positive for ACCRUAL/CARRY_FORWARD, etc.</p>
              </div>
              <div>
                <label className="block text-sm text-slate-500 mb-1">Reason</label>
                <textarea
                  value={adjustmentForm.reason}
                  onChange={(e) => setAdjustmentForm((f) => ({ ...f, reason: e.target.value }))}
                  className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  rows={2}
                />
              </div>
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm text-slate-500 mb-1">Reference Type</label>
                  <input
                    type="text"
                    value={adjustmentForm.referenceType}
                    onChange={(e) => setAdjustmentForm((f) => ({ ...f, referenceType: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  />
                </div>
                <div>
                  <label className="block text-sm text-slate-500 mb-1">Reference ID</label>
                  <input
                    type="text"
                    value={adjustmentForm.referenceId}
                    onChange={(e) => setAdjustmentForm((f) => ({ ...f, referenceId: e.target.value }))}
                    className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                  />
                </div>
              </div>
              <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
                <Button type="button" variant="outline" onClick={() => setAdjustmentModalOpen(false)}>
                  Cancel
                </Button>
                <Button type="submit" disabled={loading}>
                  {loading ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : ''} Create Adjustment
                </Button>
              </div>
            </form>
          </Modal>
        </div>
      )}
    </div>
  );
}
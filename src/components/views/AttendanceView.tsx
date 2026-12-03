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
} from 'lucide-react';
import { apiClient, ApiError } from '@/services/api/apiClient';
import { hasPermission } from '@/modules/auth/rbac';
import type { UserRole } from '@/types';
import type { AttendanceStatus } from '@prisma/client';

type AttendanceSource = 'CLOCK' | 'MANUAL' | 'CORRECTION';

const STATUS_LABELS: Record<AttendanceStatus, string> = {
  PRESENT: 'Present',
  ABSENT: 'Absent',
  LATE: 'Late',
  HALF_DAY: 'Half Day',
  ON_LEAVE: 'On Leave',
  HOLIDAY: 'Holiday',
  REMOTE: 'Remote',
};

const STATUS_COLORS: Record<AttendanceStatus, string> = {
  PRESENT: 'bg-emerald-100 text-emerald-700',
  ABSENT: 'bg-red-100 text-red-700',
  LATE: 'bg-amber-100 text-amber-700',
  HALF_DAY: 'bg-blue-100 text-blue-700',
  ON_LEAVE: 'bg-purple-100 text-purple-700',
  HOLIDAY: 'bg-slate-100 text-slate-700',
  REMOTE: 'bg-cyan-100 text-cyan-700',
};

const SOURCE_LABELS: Record<AttendanceSource, string> = {
  CLOCK: 'Clock',
  MANUAL: 'Manual',
  CORRECTION: 'Correction',
};

const SOURCE_COLORS: Record<AttendanceSource, string> = {
  CLOCK: 'bg-green-100 text-green-700',
  MANUAL: 'bg-blue-100 text-blue-700',
  CORRECTION: 'bg-amber-100 text-amber-700',
};

interface AttendanceRecord {
  id: string;
  employeeId: string;
  employeeName?: string;
  date: string;
  clockIn: string | null;
  clockOut: string | null;
  workedMinutes: number | null;
  status: AttendanceStatus;
  source: AttendanceSource;
  notes: string | null;
  correctedBy?: string | null;
  correctionReason?: string | null;
  createdAt: string;
  updatedAt: string;
}

interface AttendanceSummary {
  startDate: string;
  endDate: string;
  counts: Record<AttendanceStatus, number>;
  totalRecords: number;
  totalWorkedMinutes: number;
}

export function AttendanceView({ userRole }: { userRole: UserRole }) {
  const canManage = hasPermission(userRole, 'HR_PAYROLL', 'UPDATE');
  const canView = hasPermission(userRole, 'HR_PAYROLL', 'VIEW');

  const [activeTab, setActiveTab] = useState<'clock' | 'records' | 'corrections' | 'summary'>('clock');
  const [todayRecord, setTodayRecord] = useState<AttendanceRecord | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  // Records tab
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [recordsPagination, setRecordsPagination] = useState({ page: 1, limit: 20, total: 0, totalPages: 0 });
  const [recordsFilters, setRecordsFilters] = useState({
    employeeId: '',
    startDate: '',
    endDate: '',
    status: '',
  });
  const [employees, setEmployees] = useState<{ id: string; fullName: string; employeeCode: string }[]>([]);
  const [selectedEmployeeForRecords, setSelectedEmployeeForRecords] = useState<string>('');

  // Corrections tab
  const [correctionModalOpen, setCorrectionModalOpen] = useState(false);
  const [correctionRecord, setCorrectionRecord] = useState<AttendanceRecord | null>(null);
  const [correctionForm, setCorrectionForm] = useState({
    status: '' as AttendanceStatus | '',
    clockIn: '',
    clockOut: '',
    workedMinutes: '',
    notes: '',
    correctionReason: '',
  });

  // Summary tab
  const [summary, setSummary] = useState<AttendanceSummary | null>(null);
  const [summaryFilters, setSummaryFilters] = useState({
    employeeId: '',
    startDate: new Date(new Date().getFullYear(), new Date().getMonth(), 1).toISOString().split('T')[0],
    endDate: new Date().toISOString().split('T')[0],
  });

  // Load today's record for clock-in/out tab
  useEffect(() => {
    loadTodayRecord();
  }, []);

  // Load employees for filters
  useEffect(() => {
    if (canManage) loadEmployees();
  }, [canManage]);

  const loadTodayRecord = async () => {
    try {
      setLoading(true);
      const res = await apiClient.getAttendanceRecords({
        startDate: new Date().toISOString().split('T')[0],
        endDate: new Date().toISOString().split('T')[0],
        limit: 1,
      });
      if (res.data.length > 0) setTodayRecord(res.data[0]);
    } catch (err) {
      console.error('Failed to load today record:', err);
    } finally {
      setLoading(false);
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

  const handleClockIn = async () => {
    try {
      setError(null);
      const res = await apiClient.clockIn();
      setTodayRecord(res.data);
    } catch (err: any) {
      setError(err.message || 'Failed to clock in');
    }
  };

  const handleClockOut = async () => {
    try {
      setError(null);
      const res = await apiClient.clockOut();
      setTodayRecord(res.data);
    } catch (err: any) {
      setError(err.message || 'Failed to clock out');
    }
  };

  const loadRecords = useCallback(async (page = 1) => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.getAttendanceRecords({
        ...recordsFilters,
        employeeId: recordsFilters.employeeId || undefined,
        startDate: recordsFilters.startDate || undefined,
        endDate: recordsFilters.endDate || undefined,
        status: recordsFilters.status as AttendanceStatus | undefined,
        page,
        limit: recordsPagination.limit,
      });
      setRecords(res.data);
      setRecordsPagination(res.pagination);
    } catch (err: any) {
      setError(err.message || 'Failed to load attendance records');
    } finally {
      setLoading(false);
    }
  }, [recordsFilters, recordsPagination.limit]);

  useEffect(() => {
    loadRecords(1);
  }, [recordsFilters]);

  const loadSummary = async () => {
    try {
      setLoading(true);
      setError(null);
      const res = await apiClient.getAttendanceSummary({
        employeeId: summaryFilters.employeeId || undefined,
        startDate: summaryFilters.startDate,
        endDate: summaryFilters.endDate,
      });
      setSummary(res.data);
    } catch (err: any) {
      setError(err.message || 'Failed to load attendance summary');
    } finally {
      setLoading(false);
    }
  };

  const toLocalDateTimeInput = (iso: string | null) => {
    if (!iso) return '';
    const d = new Date(iso);
    const offsetMs = d.getTimezoneOffset() * 60_000;
    return new Date(d.getTime() - offsetMs).toISOString().slice(0, 16);
  };

  const openCorrectionModal = (record: AttendanceRecord) => {
    setCorrectionRecord(record);
    setCorrectionForm({
      status: record.status,
      clockIn: toLocalDateTimeInput(record.clockIn),
      clockOut: toLocalDateTimeInput(record.clockOut),
      workedMinutes: record.workedMinutes?.toString() || '',
      notes: record.notes || '',
      correctionReason: '',
    });
    setCorrectionModalOpen(true);
  };

  const handleCorrectionSubmit = async (e: FormEvent) => {
    e.preventDefault();
    if (!correctionRecord) return;
    try {
      setLoading(true);
      await apiClient.correctAttendanceRecord(correctionRecord.id, {
        status: correctionForm.status || undefined,
        clockIn: correctionForm.clockIn ? new Date(correctionForm.clockIn).toISOString() : undefined,
        clockOut: correctionForm.clockOut ? new Date(correctionForm.clockOut).toISOString() : undefined,
        workedMinutes: correctionForm.workedMinutes ? parseInt(correctionForm.workedMinutes) : undefined,
        notes: correctionForm.notes || undefined,
        correctionReason: correctionForm.correctionReason,
      });
      setCorrectionModalOpen(false);
      loadRecords(recordsPagination.page);
      if (todayRecord?.id === correctionRecord.id) loadTodayRecord();
    } catch (err: any) {
      setError(err.message || 'Failed to correct record');
    } finally {
      setLoading(false);
    }
  };

  const formatTime = (iso: string | null) => {
    if (!iso) return '—';
    return new Date(iso).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  };

  const formatMinutes = (mins: number | null) => {
    if (mins === null) return '—';
    const h = Math.floor(mins / 60);
    const m = mins % 60;
    return `${h}h ${m}m`;
  };

  if (!canView) {
    return (
      <div className="p-6 text-center text-slate-500">
        You don't have permission to view attendance.
      </div>
    );
  }

  return (
    <div className="p-6 space-y-6">
      <div className="flex items-center justify-between">
        <h1 className="text-2xl font-semibold text-slate-900">Attendance</h1>
      </div>

      <div className="border-b border-slate-200">
        <nav className="flex gap-4" aria-label="Attendance tabs">
          <button
            onClick={() => setActiveTab('clock')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'clock'
                ? 'border-emerald-500 text-emerald-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Clock In/Out
          </button>
          <button
            onClick={() => setActiveTab('records')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'records'
                ? 'border-emerald-500 text-emerald-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Records
          </button>
          {canManage && (
            <button
              onClick={() => setActiveTab('corrections')}
              className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
                activeTab === 'corrections'
                  ? 'border-emerald-500 text-emerald-600'
                  : 'border-transparent text-slate-500 hover:text-slate-700'
              }`}
            >
              Corrections
            </button>
          )}
          <button
            onClick={() => setActiveTab('summary')}
            className={`px-4 py-2 text-sm font-medium border-b-2 transition-colors ${
              activeTab === 'summary'
                ? 'border-emerald-500 text-emerald-600'
                : 'border-transparent text-slate-500 hover:text-slate-700'
            }`}
          >
            Summary
          </button>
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

      {/* Clock In/Out Tab */}
      {activeTab === 'clock' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-6">
            <h2 className="text-lg font-medium text-slate-900 mb-4">Today's Attendance</h2>
            {todayRecord ? (
              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div>
                  <p className="text-sm text-slate-500">Status</p>
                  <Badge className={STATUS_COLORS[todayRecord.status]}>
                    {STATUS_LABELS[todayRecord.status]}
                  </Badge>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Clock In</p>
                  <p className="text-lg font-medium">{formatTime(todayRecord.clockIn)}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Clock Out</p>
                  <p className="text-lg font-medium">{formatTime(todayRecord.clockOut)}</p>
                </div>
                <div>
                  <p className="text-sm text-slate-500">Worked</p>
                  <p className="text-lg font-medium">{formatMinutes(todayRecord.workedMinutes)}</p>
                </div>
              </div>
            ) : (
              <p className="text-slate-500">No attendance record for today yet.</p>
            )}
            {!todayRecord?.clockIn && !loading ? (
              <Button onClick={handleClockIn} className="mt-4">
                <Clock className="w-4 h-4 mr-1" /> Clock In
              </Button>
            ) : todayRecord?.clockIn && !todayRecord?.clockOut && !loading ? (
              <Button onClick={handleClockOut} variant="secondary" className="mt-4">
                <RotateCcw className="w-4 h-4 mr-1" /> Clock Out
              </Button>
            ) : todayRecord?.clockOut ? (
              <p className="text-sm text-slate-500 mt-4">You have completed attendance for today.</p>
            ) : null}
            {loading && <div className="text-center py-4"><Loader2 className="w-6 h-6 animate-spin mx-auto text-emerald-500" /></div>}
          </div>
        </div>
      )}

      {/* Records Tab */}
      {activeTab === 'records' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap gap-4 mb-4">
              {canManage && (
                <div className="relative">
                  <label className="block text-sm text-slate-500 mb-1">Employee</label>
                  <select
                    value={selectedEmployeeForRecords}
                    onChange={(e) => {
                      setSelectedEmployeeForRecords(e.target.value);
                      setRecordsFilters((f) => ({ ...f, employeeId: e.target.value }));
                    }}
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
              )}
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Start Date</label>
                <input
                  type="date"
                  value={recordsFilters.startDate}
                  onChange={(e) => setRecordsFilters((f) => ({ ...f, startDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">End Date</label>
                <input
                  type="date"
                  value={recordsFilters.endDate}
                  onChange={(e) => setRecordsFilters((f) => ({ ...f, endDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Status</label>
                <select
                  value={recordsFilters.status}
                  onChange={(e) => setRecordsFilters((f) => ({ ...f, status: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                >
                  <option value="">All</option>
                  {Object.entries(STATUS_LABELS).map(([key, label]) => (
                    <option key={key} value={key}>{label}</option>
                  ))}
                </select>
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Employee</th>
                    <th className="pb-2 font-medium">Date</th>
                    <th className="pb-2 font-medium">Clock In</th>
                    <th className="pb-2 font-medium">Clock Out</th>
                    <th className="pb-2 font-medium">Worked</th>
                    <th className="pb-2 font-medium">Status</th>
                    <th className="pb-2 font-medium">Source</th>
                    <th className="pb-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {records.map((record) => (
                    <tr key={record.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3">{record.employeeName || record.employeeId}</td>
                      <td className="py-3">{new Date(record.date).toLocaleDateString()}</td>
                      <td className="py-3">{formatTime(record.clockIn)}</td>
                      <td className="py-3">{formatTime(record.clockOut)}</td>
                      <td className="py-3">{formatMinutes(record.workedMinutes)}</td>
                      <td className="py-3">
                        <Badge className={STATUS_COLORS[record.status]}>
                          {STATUS_LABELS[record.status]}
                        </Badge>
                      </td>
                      <td className="py-3">
                        <Badge className={SOURCE_COLORS[record.source]}>
                          {SOURCE_LABELS[record.source]}
                        </Badge>
                      </td>
                      <td className="py-3">
                        {canManage && record.source !== 'CORRECTION' && (
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => openCorrectionModal(record)}
                          >
                            <Edit2 className="w-4 h-4 mr-1" /> Correct
                          </Button>
                        )}
                      </td>
                    </tr>
                  ))}
                  {records.length === 0 && (
                    <tr>
                      <td colSpan={8} className="py-8 text-center text-slate-500">
                        No attendance records found.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
            {recordsPagination.totalPages > 1 && (
              <div className="flex items-center justify-between mt-4 pt-4 border-t border-slate-200">
                <span className="text-sm text-slate-500">
                  Page {recordsPagination.page} of {recordsPagination.totalPages} ({recordsPagination.total} total)
                </span>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={recordsPagination.page === 1}
                    onClick={() => loadRecords(recordsPagination.page - 1)}
                  >
                    Previous
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={recordsPagination.page === recordsPagination.totalPages}
                    onClick={() => loadRecords(recordsPagination.page + 1)}
                  >
                    Next
                  </Button>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Corrections Tab */}
      {activeTab === 'corrections' && canManage && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <h2 className="text-lg font-medium text-slate-900 mb-4">Attendance Corrections</h2>
            <p className="text-sm text-slate-500 mb-4">
              View and create corrections for attendance records. Corrections are tracked with before/after values and reason.
            </p>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-slate-500 border-b border-slate-200">
                    <th className="pb-2 font-medium">Employee</th>
                    <th className="pb-2 font-medium">Date</th>
                    <th className="pb-2 font-medium">Original Status</th>
                    <th className="pb-2 font-medium">Corrected Status</th>
                    <th className="pb-2 font-medium">Corrected By</th>
                    <th className="pb-2 font-medium">Reason</th>
                    <th className="pb-2 font-medium">Actions</th>
                  </tr>
                </thead>
                <tbody>
                  {records.filter(r => r.source === 'CORRECTION').map((record) => (
                    <tr key={record.id} className="border-b border-slate-100 hover:bg-slate-50">
                      <td className="py-3">{record.employeeName || record.employeeId}</td>
                      <td className="py-3">{new Date(record.date).toLocaleDateString()}</td>
                      <td className="py-3">—</td>
                      <td className="py-3">
                        <Badge className={STATUS_COLORS[record.status]}>
                          {STATUS_LABELS[record.status]}
                        </Badge>
                      </td>
                      <td className="py-3">{record.correctedBy || '—'}</td>
                      <td className="py-3 max-w-xs truncate">{record.correctionReason || '—'}</td>
                      <td className="py-3">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => openCorrectionModal(record)}
                        >
                          <Edit2 className="w-4 h-4 mr-1" /> Edit
                        </Button>
                      </td>
                    </tr>
                  ))}
                  {records.filter(r => r.source === 'CORRECTION').length === 0 && (
                    <tr>
                      <td colSpan={7} className="py-8 text-center text-slate-500">
                        No corrections yet.
                      </td>
                    </tr>
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* Summary Tab */}
      {activeTab === 'summary' && (
        <div className="space-y-4">
          <div className="bg-white rounded-xl border border-slate-200 p-4">
            <div className="flex flex-wrap gap-4 mb-4">
              {canManage && (
                <div className="relative">
                  <label className="block text-sm text-slate-500 mb-1">Employee</label>
                  <select
                    value={summaryFilters.employeeId}
                    onChange={(e) => setSummaryFilters((f) => ({ ...f, employeeId: e.target.value }))}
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
              )}
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">Start Date</label>
                <input
                  type="date"
                  value={summaryFilters.startDate}
                  onChange={(e) => setSummaryFilters((f) => ({ ...f, startDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <div className="relative">
                <label className="block text-sm text-slate-500 mb-1">End Date</label>
                <input
                  type="date"
                  value={summaryFilters.endDate}
                  onChange={(e) => setSummaryFilters((f) => ({ ...f, endDate: e.target.value }))}
                  className="w-44 px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
                />
              </div>
              <Button onClick={loadSummary} className="mt-6">
                <Search className="w-4 h-4 mr-1" /> Load Summary
              </Button>
            </div>

            {summary && (
              <div className="grid grid-cols-2 md:grid-cols-4 gap-4">
                {Object.entries(STATUS_LABELS).map(([key, label]) => (
                  <div key={key} className="p-4 bg-slate-50 rounded-lg">
                    <p className="text-sm text-slate-500">{label}</p>
                    <p className="text-3xl font-bold text-slate-900">
                      {summary.counts[key as AttendanceStatus] || 0}
                    </p>
                  </div>
                ))}
                <div className="p-4 bg-emerald-50 rounded-lg md:col-span-2">
                  <p className="text-sm text-emerald-700">Total Records</p>
                  <p className="text-3xl font-bold text-emerald-900">{summary.totalRecords}</p>
                </div>
                <div className="p-4 bg-blue-50 rounded-lg md:col-span-2">
                  <p className="text-sm text-blue-700">Total Worked</p>
                  <p className="text-3xl font-bold text-blue-900">
                    {Math.floor(summary.totalWorkedMinutes / 60)}h {summary.totalWorkedMinutes % 60}m
                  </p>
                </div>
              </div>
            )}
          </div>
        </div>
      )}

      {/* Correction Modal */}
      <Modal
        isOpen={correctionModalOpen}
        onClose={() => setCorrectionModalOpen(false)}
        title="Correct Attendance Record"
        maxWidth="lg"
      >
        <form onSubmit={handleCorrectionSubmit} className="space-y-4">
          <div>
            <label className="block text-sm text-slate-500 mb-1">Status</label>
            <select
              value={correctionForm.status}
              onChange={(e) => setCorrectionForm((f) => ({ ...f, status: e.target.value as AttendanceStatus }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
            >
              {Object.entries(STATUS_LABELS).map(([key, label]) => (
                <option key={key} value={key}>{label}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-4">
            <div>
              <label className="block text-sm text-slate-500 mb-1">Clock In</label>
              <input
                type="datetime-local"
                value={correctionForm.clockIn}
                onChange={(e) => setCorrectionForm((f) => ({ ...f, clockIn: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </div>
            <div>
              <label className="block text-sm text-slate-500 mb-1">Clock Out</label>
              <input
                type="datetime-local"
                value={correctionForm.clockOut}
                onChange={(e) => setCorrectionForm((f) => ({ ...f, clockOut: e.target.value }))}
                className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
              />
            </div>
          </div>
          <div>
            <label className="block text-sm text-slate-500 mb-1">Worked Minutes</label>
            <input
              type="number"
              min="0"
              max="1440"
              value={correctionForm.workedMinutes}
              onChange={(e) => setCorrectionForm((f) => ({ ...f, workedMinutes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
            />
          </div>
          <div>
            <label className="block text-sm text-slate-500 mb-1">Notes</label>
            <textarea
              value={correctionForm.notes}
              onChange={(e) => setCorrectionForm((f) => ({ ...f, notes: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
              rows={2}
            />
          </div>
          <div>
            <label className="block text-sm text-slate-500 mb-1">Correction Reason *</label>
            <textarea
              value={correctionForm.correctionReason}
              onChange={(e) => setCorrectionForm((f) => ({ ...f, correctionReason: e.target.value }))}
              className="w-full px-3 py-2 border border-slate-300 rounded-lg focus:ring-2 focus:ring-emerald-500 focus:border-emerald-500"
              rows={3}
              required
            />
            <p className="text-xs text-slate-500 mt-1">Minimum 3 characters required.</p>
          </div>
          <div className="flex justify-end gap-2 pt-4 border-t border-slate-200">
            <Button type="button" variant="outline" onClick={() => setCorrectionModalOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" disabled={loading}>
              {loading ? <Loader2 className="w-4 h-4 animate-spin mr-1" /> : ''} Save Correction
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
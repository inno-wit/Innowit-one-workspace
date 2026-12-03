import React, { useState, useEffect, useCallback } from 'react';
import {
  PieChart, Plus, RefreshCw, AlertTriangle, CheckCircle2, Trash2,
  TrendingUp, Wallet,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { apiClient, ApiError } from '@/services/api/apiClient';

interface BudgetsViewProps {
  userRole: string;
}

interface FiscalYearOption {
  id: string;
  name: string;
  startDate?: string;
  endDate?: string;
}

interface BudgetLine {
  id?: string;
  accountId: string;
  periodNumber: number;
  amount: string | number;
  costCentreId?: string | null;
}

interface BudgetRow {
  id: string;
  fiscalYearId: string;
  name: string;
  version?: number;
  status: string;
  costCentreId?: string | null;
  notes?: string | null;
  createdBy?: string | null;
  approvedBy?: string | null;
  approvedAt?: string | null;
  createdAt?: string;
  fiscalYear?: { id: string; name: string } | null;
  _count?: { lines: number };
  lines?: BudgetLine[];
}

interface AccountOption {
  id: string;
  accountNumber?: string;
  name: string;
  type?: string;
  isActive?: boolean;
}

interface VarianceRow {
  accountId: string;
  accountNumber: string;
  name: string;
  type: string;
  budget: string;
  actual: string;
  variance: string;
  utilisationPercent: string | null;
}

interface FormLine {
  key: string;
  accountId: string;
  periodNumber: number;
  amount: string;
}

// Mirrors server authorize() for budget create/approve mutations.
const MUTATION_ROLES = ['SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER'];

const MONTH_LABELS = [
  'M1 · Jul', 'M2 · Aug', 'M3 · Sep', 'M4 · Oct', 'M5 · Nov', 'M6 · Dec',
  'M7 · Jan', 'M8 · Feb', 'M9 · Mar', 'M10 · Apr', 'M11 · May', 'M12 · Jun',
];

function newLineKey(): string {
  return `ln_${Date.now().toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
}

function formatMoney(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  if (!Number.isFinite(n)) return '0.00';
  return n.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

export function BudgetsView({ userRole }: BudgetsViewProps) {
  const [activeTab, setActiveTab] = useState<'budgets' | 'variance'>('budgets');

  const [fiscalYears, setFiscalYears] = useState<FiscalYearOption[]>([]);
  const [fiscalYearsLoading, setFiscalYearsLoading] = useState(true);
  const [fiscalYearsError, setFiscalYearsError] = useState<string | null>(null);
  const [selectedFiscalYearId, setSelectedFiscalYearId] = useState<string>('');

  const [budgets, setBudgets] = useState<BudgetRow[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [successMsg, setSuccessMsg] = useState<string | null>(null);

  const [varianceRows, setVarianceRows] = useState<VarianceRow[]>([]);
  const [varianceMeta, setVarianceMeta] = useState<{ name?: string; fiscalYear?: string; status?: string } | null>(null);
  const [varianceLoading, setVarianceLoading] = useState(false);
  const [varianceError, setVarianceError] = useState<string | null>(null);

  const [selectedBudget, setSelectedBudget] = useState<BudgetRow | null>(null);
  const [approveTarget, setApproveTarget] = useState<BudgetRow | null>(null);
  const [approvingId, setApprovingId] = useState<string | null>(null);

  // Create modal state
  const [showCreate, setShowCreate] = useState(false);
  const [accounts, setAccounts] = useState<AccountOption[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(false);
  const [accountsError, setAccountsError] = useState<string | null>(null);
  const [formName, setFormName] = useState('');
  const [formFiscalYearId, setFormFiscalYearId] = useState('');
  const [formCostCentreId, setFormCostCentreId] = useState('');
  const [formNotes, setFormNotes] = useState('');
  const [formLines, setFormLines] = useState<FormLine[]>([]);
  const [formError, setFormError] = useState<string | null>(null);
  const [submitting, setSubmitting] = useState(false);

  const canMutate = MUTATION_ROLES.includes(userRole);

  // --- Fiscal years ---
  const fetchFiscalYears = useCallback(async () => {
    setFiscalYearsLoading(true);
    setFiscalYearsError(null);
    try {
      const result = await apiClient.getFiscalYears();
      const years: FiscalYearOption[] = result.data || [];
      setFiscalYears(years);
      setSelectedFiscalYearId(prev => prev || years[0]?.id || '');
      setFormFiscalYearId(prev => prev || years[0]?.id || '');
    } catch (err) {
      setFiscalYearsError(err instanceof ApiError ? err.message : 'Failed to load fiscal years');
    } finally {
      setFiscalYearsLoading(false);
    }
  }, []);

  useEffect(() => { fetchFiscalYears(); }, [fetchFiscalYears]);

  // --- Budget list ---
  const fetchBudgets = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params = selectedFiscalYearId ? { fiscalYearId: selectedFiscalYearId } : undefined;
      const result = await apiClient.getBudgets(params);
      setBudgets(result.data || []);
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to load budgets');
    } finally {
      setLoading(false);
    }
  }, [selectedFiscalYearId]);

  useEffect(() => { fetchBudgets(); }, [fetchBudgets]);

  // --- Variance ---
  const fetchVariance = useCallback(async () => {
    setVarianceLoading(true);
    setVarianceError(null);
    setVarianceMeta(null);
    setVarianceRows([]);
    try {
      const params = selectedFiscalYearId ? { fiscalYearId: selectedFiscalYearId } : undefined;
      const result = await apiClient.getBudgetVariance(params);
      const payload = result.data;
      let rows: VarianceRow[] = [];
      let meta: { name?: string; fiscalYear?: string; status?: string } | null = null;
      if (Array.isArray(payload)) {
        rows = payload;
      } else if (payload && Array.isArray(payload.rows)) {
        rows = payload.rows;
        const b = payload.budget;
        if (b) meta = { name: b.name, fiscalYear: b.fiscalYear, status: b.status };
      }
      setVarianceRows(rows);
      setVarianceMeta(meta);
    } catch (err) {
      setVarianceError(err instanceof ApiError ? err.message : 'Failed to load budget variance');
    } finally {
      setVarianceLoading(false);
    }
  }, [selectedFiscalYearId]);

  useEffect(() => {
    if (activeTab === 'variance') fetchVariance();
  }, [activeTab, fetchVariance]);

  // --- Accounts for the create form ---
  const fetchAccounts = useCallback(async () => {
    setAccountsLoading(true);
    setAccountsError(null);
    try {
      const result = await apiClient.getAccounts({ limit: 500 });
      setAccounts(result.data || []);
    } catch (err) {
      setAccountsError(err instanceof ApiError ? err.message : 'Failed to load chart of accounts');
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  const openCreateModal = () => {
    setFormName('');
    setFormFiscalYearId(selectedFiscalYearId || fiscalYears[0]?.id || '');
    setFormCostCentreId('');
    setFormNotes('');
    setFormLines([{ key: newLineKey(), accountId: '', periodNumber: 1, amount: '' }]);
    setFormError(null);
    setShowCreate(true);
    if (accounts.length === 0) fetchAccounts();
  };

  const addFormLine = () => {
    setFormLines(prev => [...prev, { key: newLineKey(), accountId: '', periodNumber: 1, amount: '' }]);
  };

  const updateFormLine = (key: string, patch: Partial<FormLine>) => {
    setFormLines(prev => prev.map(l => (l.key === key ? { ...l, ...patch } : l)));
  };

  const removeFormLine = (key: string) => {
    setFormLines(prev => (prev.length <= 1 ? prev : prev.filter(l => l.key !== key)));
  };

  const validateForm = (): string | null => {
    if (!formName.trim()) return 'Budget name is required.';
    if (!formFiscalYearId) return 'A fiscal year must be selected.';
    if (formLines.length === 0) return 'At least one budget line is required.';
    const seen = new Set<string>();
    for (let i = 0; i < formLines.length; i++) {
      const line = formLines[i];
      if (!line.accountId) return `Line ${i + 1}: select an account.`;
      if (!Number.isInteger(line.periodNumber) || line.periodNumber < 1 || line.periodNumber > 12) {
        return `Line ${i + 1}: period must be between 1 and 12.`;
      }
      const amountNum = Number(line.amount);
      if (!line.amount.trim() || !Number.isFinite(amountNum) || amountNum <= 0) {
        return `Line ${i + 1}: amount must be a positive number.`;
      }
      const dupeKey = `${line.accountId}::${line.periodNumber}`;
      if (seen.has(dupeKey)) {
        return `Line ${i + 1}: duplicate account/period combination.`;
      }
      seen.add(dupeKey);
    }
    return null;
  };

  const handleCreate = async () => {
    const validationError = validateForm();
    if (validationError) {
      setFormError(validationError);
      return;
    }
    setSubmitting(true);
    setFormError(null);
    setError(null);
    try {
      await apiClient.createBudget({
        fiscalYearId: formFiscalYearId,
        name: formName.trim(),
        costCentreId: formCostCentreId.trim() || undefined,
        notes: formNotes.trim() || undefined,
        lines: formLines.map(l => ({
          accountId: l.accountId,
          periodNumber: l.periodNumber,
          amount: l.amount,
        })),
      });
      setSuccessMsg('Budget created successfully.');
      setShowCreate(false);
      await fetchBudgets();
    } catch (err) {
      setFormError(err instanceof ApiError ? err.message : 'Failed to create budget');
    } finally {
      setSubmitting(false);
    }
  };

  const handleApprove = async (budget: BudgetRow) => {
    setApprovingId(budget.id);
    setError(null);
    try {
      await apiClient.approveBudget(budget.id, {});
      setSuccessMsg(`Budget "${budget.name}" approved.`);
      setApproveTarget(null);
      await fetchBudgets();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'Failed to approve budget');
    } finally {
      setApprovingId(null);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'APPROVED': return <Badge variant="success">Approved</Badge>;
      case 'PENDING_APPROVAL': return <Badge variant="warning">Pending Approval</Badge>;
      case 'ARCHIVED': return <Badge variant="neutral">Archived</Badge>;
      case 'DRAFT': return <Badge variant="neutral">Draft</Badge>;
      default: return <Badge variant="neutral">{status}</Badge>;
    }
  };

  const totalBudgetValue = budgets.reduce((sum, b) => {
    const lineTotal = (b.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
    return sum + lineTotal;
  }, 0);

  const variancePercent = (row: VarianceRow): string => {
    const budget = Number(row.budget);
    const variance = Number(row.variance);
    if (!Number.isFinite(budget) || budget === 0 || !Number.isFinite(variance)) return '—';
    return `${(variance / budget * 100).toFixed(1)}%`;
  };

  const varianceColor = (row: VarianceRow): string => {
    const v = Number(row.variance);
    if (!Number.isFinite(v)) return 'text-[#54657E]';
    // For expense accounts, actual > budget (positive variance) is overspend.
    if (row.type === 'REVENUE') return v >= 0 ? 'text-emerald-600' : 'text-red-600';
    return v > 0 ? 'text-red-600' : 'text-emerald-600';
  };

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#D8E2EC] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] flex items-center gap-2.5">
              <PieChart className="text-[#00B3C8]" size={22} />
              Budgets &amp; Variance
            </h1>
            <Badge variant="teal">Planning</Badge>
          </div>
          <p className="mt-1 text-xs text-[#54657E]">Fiscal-year budgets, approval workflow, and budget-vs-actual variance analysis.</p>
        </div>
        <div className="flex items-center gap-2.5">
          <Button variant="outline" size="sm" onClick={() => (activeTab === 'budgets' ? fetchBudgets() : fetchVariance())} className="flex items-center gap-1.5 text-xs">
            <RefreshCw size={14} /> Refresh
          </Button>
          {canMutate && (
            <Button variant="primary" size="sm" className="flex items-center gap-1.5 text-xs" onClick={openCreateModal}>
              <Plus size={14} /> New Budget
            </Button>
          )}
        </div>
      </div>

      {/* Alerts */}
      {error && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> {error}
          <button onClick={() => setError(null)} className="ml-auto text-red-600 hover:text-red-800">✕</button>
        </div>
      )}
      {successMsg && (
        <div className="rounded-lg border border-emerald-200 bg-emerald-50 px-4 py-3 text-sm text-emerald-800 flex items-center gap-2">
          <CheckCircle2 size={16} className="shrink-0" /> {successMsg}
          <button onClick={() => setSuccessMsg(null)} className="ml-auto text-emerald-600 hover:text-emerald-800">✕</button>
        </div>
      )}
      {fiscalYearsError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> {fiscalYearsError}
          <button onClick={fetchFiscalYears} className="ml-auto text-red-600 hover:text-red-800 underline text-xs">Retry</button>
        </div>
      )}

      {/* Toolbar: fiscal year + tabs */}
      <div className="flex flex-col sm:flex-row items-stretch sm:items-center justify-between gap-3 bg-white p-3 rounded-xl border border-[#D8E2EC] shadow-xs">
        <div className="flex items-center gap-2">
          <label className="text-[11px] font-semibold uppercase text-[#54657E]">Fiscal Year</label>
          <select
            value={selectedFiscalYearId}
            onChange={e => setSelectedFiscalYearId(e.target.value)}
            disabled={fiscalYearsLoading || fiscalYears.length === 0}
            className="rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#00B3C8] focus:outline-none disabled:opacity-50 min-w-[180px]"
          >
            {fiscalYears.length === 0 && <option value="">{fiscalYearsLoading ? 'Loading…' : 'No fiscal years'}</option>}
            {fiscalYears.map(fy => (
              <option key={fy.id} value={fy.id}>{fy.name}</option>
            ))}
          </select>
        </div>
        <div className="flex items-center gap-1">
          <button
            onClick={() => setActiveTab('budgets')}
            className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'budgets' ? 'bg-[#1B2436] text-white' : 'text-[#54657E] hover:bg-[#E8EEF5]'
            }`}
          >
            Budgets
          </button>
          <button
            onClick={() => setActiveTab('variance')}
            className={`px-3 py-1.5 text-[11px] font-semibold rounded-md transition-colors whitespace-nowrap cursor-pointer ${
              activeTab === 'variance' ? 'bg-[#1B2436] text-white' : 'text-[#54657E] hover:bg-[#E8EEF5]'
            }`}
          >
            Variance
          </button>
        </div>
      </div>

      {/* ============ BUDGETS TAB ============ */}
      {activeTab === 'budgets' && (
        <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#1B2436] text-white select-none">
                <tr>
                  <th className="px-4 py-3 font-semibold">Budget Name</th>
                  <th className="px-4 py-3 font-semibold">Fiscal Year</th>
                  <th className="px-4 py-3 font-semibold text-center">Version</th>
                  <th className="px-4 py-3 font-semibold text-center">Lines</th>
                  <th className="px-4 py-3 font-semibold text-center">Status</th>
                  <th className="px-4 py-3 font-semibold text-right">Total Budget</th>
                  <th className="px-4 py-3 font-semibold text-right">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E2EC]">
                {loading ? (
                  <tr><td colSpan={7} className="py-12 text-center text-xs text-[#64748B]">
                    <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading budgets...
                  </td></tr>
                ) : budgets.length === 0 ? (
                  <tr><td colSpan={7} className="py-12 text-center text-xs text-[#64748B]">
                    <PieChart size={28} className="mx-auto mb-2 text-[#94A3B8]" />
                    No budgets found{selectedFiscalYearId ? ' for this fiscal year' : ''}
                  </td></tr>
                ) : budgets.map(budget => {
                  const lineTotal = (budget.lines || []).reduce((s, l) => s + Number(l.amount || 0), 0);
                  const canApprove = canMutate && (budget.status === 'DRAFT' || budget.status === 'PENDING_APPROVAL');
                  return (
                    <tr key={budget.id} className="hover:bg-[#F8FAFC] transition-colors">
                      <td className="px-4 py-3">
                        <div className="font-semibold text-[#0F172A]">{budget.name}</div>
                        {budget.costCentreId && <div className="text-[10px] text-[#64748B] font-mono">CC: {budget.costCentreId}</div>}
                      </td>
                      <td className="px-4 py-3 text-[#54657E]">{budget.fiscalYear?.name || '—'}</td>
                      <td className="px-4 py-3 text-center font-mono text-[#54657E]">v{budget.version ?? 1}</td>
                      <td className="px-4 py-3 text-center font-mono text-[#54657E]">{budget._count?.lines ?? (budget.lines?.length ?? 0)}</td>
                      <td className="px-4 py-3 text-center">{getStatusBadge(budget.status)}</td>
                      <td className="px-4 py-3 text-right font-mono font-bold text-[#0F172A]">
                        {budget.lines && budget.lines.length > 0 ? formatMoney(lineTotal) : '—'}
                      </td>
                      <td className="px-4 py-3 text-right space-x-1">
                        <button onClick={() => setSelectedBudget(budget)}
                          className="px-2 py-1 rounded text-xs bg-[#E8EEF5] text-[#1B2436] hover:bg-[#D8E2EC] transition-colors font-medium cursor-pointer">
                          View
                        </button>
                        <button onClick={() => setActiveTab('variance')}
                          className="px-2 py-1 rounded text-xs bg-[#E8EEF5] text-[#1B2436] hover:bg-[#D8E2EC] transition-colors font-medium cursor-pointer">
                          Variance
                        </button>
                        {canApprove && (
                          <button
                            onClick={() => setApproveTarget(budget)}
                            disabled={approvingId === budget.id}
                            className="px-2 py-1 rounded text-xs bg-[#00B3C8] text-white hover:bg-[#009DB0] transition-colors font-medium cursor-pointer disabled:opacity-50 disabled:pointer-events-none">
                            {approvingId === budget.id ? 'Approving…' : 'Approve'}
                          </button>
                        )}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <div className="border-t border-[#D8E2EC] bg-[#F8FAFC] px-4 py-2.5 text-[11px] text-[#54657E] font-mono flex items-center justify-between">
            <span>Showing {budgets.length} budget{budgets.length === 1 ? '' : 's'}</span>
            {totalBudgetValue > 0 && <span>Aggregate total: {formatMoney(totalBudgetValue)}</span>}
          </div>
        </div>
      )}

      {/* ============ VARIANCE TAB ============ */}
      {activeTab === 'variance' && (
        <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
          {varianceMeta && (
            <div className="px-4 py-2.5 border-b border-[#D8E2EC] bg-[#F8FAFC] flex flex-wrap items-center gap-x-4 gap-y-1 text-[11px] text-[#54657E]">
              {varianceMeta.name && <span className="font-semibold text-[#0F172A]">{varianceMeta.name}</span>}
              {varianceMeta.fiscalYear && <span>FY: {varianceMeta.fiscalYear}</span>}
              {varianceMeta.status && <span>Status: {varianceMeta.status}</span>}
            </div>
          )}
          <div className="overflow-x-auto">
            <table className="w-full text-left text-xs">
              <thead className="bg-[#1B2436] text-white select-none">
                <tr>
                  <th className="px-4 py-3 font-semibold">Account</th>
                  <th className="px-4 py-3 font-semibold text-center">Type</th>
                  <th className="px-4 py-3 font-semibold text-right">Budget</th>
                  <th className="px-4 py-3 font-semibold text-right">Actual</th>
                  <th className="px-4 py-3 font-semibold text-right">Variance</th>
                  <th className="px-4 py-3 font-semibold text-right">Variance %</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#D8E2EC]">
                {varianceLoading ? (
                  <tr><td colSpan={6} className="py-12 text-center text-xs text-[#64748B]">
                    <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading variance...
                  </td></tr>
                ) : varianceError ? (
                  <tr><td colSpan={6} className="py-12 text-center text-xs text-red-600">
                    <AlertTriangle size={22} className="mx-auto mb-2" /> {varianceError}
                    <div className="mt-2">
                      <button onClick={fetchVariance} className="text-xs underline text-red-700">Retry</button>
                    </div>
                  </td></tr>
                ) : varianceRows.length === 0 ? (
                  <tr><td colSpan={6} className="py-12 text-center text-xs text-[#64748B]">
                    <TrendingUp size={28} className="mx-auto mb-2 text-[#94A3B8]" />
                    No variance data for the selected fiscal year
                  </td></tr>
                ) : varianceRows.map(row => (
                  <tr key={row.accountId} className="hover:bg-[#F8FAFC] transition-colors">
                    <td className="px-4 py-3">
                      <div className="font-semibold text-[#0F172A]">{row.name}</div>
                      <div className="text-[10px] text-[#64748B] font-mono">{row.accountNumber}</div>
                    </td>
                    <td className="px-4 py-3 text-center">
                      <Badge variant="frost">{row.type}</Badge>
                    </td>
                    <td className="px-4 py-3 text-right font-mono text-[#54657E]">{formatMoney(row.budget)}</td>
                    <td className="px-4 py-3 text-right font-mono text-[#0F172A]">{formatMoney(row.actual)}</td>
                    <td className={`px-4 py-3 text-right font-mono font-bold ${varianceColor(row)}`}>
                      {formatMoney(row.variance)}
                    </td>
                    <td className={`px-4 py-3 text-right font-mono font-bold ${varianceColor(row)}`}>
                      {variancePercent(row)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <div className="border-t border-[#D8E2EC] bg-[#F8FAFC] px-4 py-2.5 text-[11px] text-[#54657E] font-mono">
            {varianceRows.length} account{varianceRows.length === 1 ? '' : 's'} · Budget vs Actual (variance = actual − budget)
          </div>
        </div>
      )}

      {/* ============ VIEW BUDGET MODAL ============ */}
      {selectedBudget && (
        <Modal isOpen={!!selectedBudget} onClose={() => setSelectedBudget(null)}
          title={`Budget: ${selectedBudget.name}`}
          description={selectedBudget.fiscalYear?.name ? `Fiscal Year: ${selectedBudget.fiscalYear.name}` : undefined} maxWidth="xl">
          <div className="space-y-4 text-xs">
            <div className="grid grid-cols-3 gap-3">
              {[
                { label: 'Status', value: selectedBudget.status },
                { label: 'Version', value: `v${selectedBudget.version ?? 1}` },
                { label: 'Lines', value: String(selectedBudget._count?.lines ?? (selectedBudget.lines?.length ?? 0)) },
                { label: 'Cost Centre', value: selectedBudget.costCentreId || '—' },
                { label: 'Created', value: selectedBudget.createdAt ? new Date(selectedBudget.createdAt).toLocaleDateString() : '—' },
                { label: 'Approved At', value: selectedBudget.approvedAt ? new Date(selectedBudget.approvedAt).toLocaleDateString() : '—' },
              ].map(({ label, value }) => (
                <div key={label} className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#D8E2EC]">
                  <div className="text-[10px] font-semibold uppercase text-[#54657E]">{label}</div>
                  <div className="font-bold text-[#0F172A] mt-0.5">{value}</div>
                </div>
              ))}
            </div>
            {selectedBudget.notes && (
              <div className="p-3 rounded-lg bg-[#F8FAFC] border border-[#D8E2EC]">
                <div className="text-[10px] font-semibold uppercase text-[#54657E]">Notes</div>
                <div className="text-[#0F172A] mt-1 whitespace-pre-wrap">{selectedBudget.notes}</div>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
              <Button variant="outline" size="sm" onClick={() => setSelectedBudget(null)}>Close</Button>
              {(selectedBudget.status === 'DRAFT' || selectedBudget.status === 'PENDING_APPROVAL') && canMutate && (
                <Button variant="primary" size="sm"
                  onClick={() => { const b = selectedBudget; setSelectedBudget(null); setApproveTarget(b); }}>
                  Approve Budget
                </Button>
              )}
            </div>
          </div>
        </Modal>
      )}

      {/* ============ APPROVE CONFIRMATION MODAL ============ */}
      {approveTarget && (
        <Modal isOpen={!!approveTarget} onClose={() => { if (!approvingId) setApproveTarget(null); }}
          title="Approve Budget"
          description="This action finalises the budget and cannot be undone." maxWidth="md">
          <div className="space-y-4 text-xs">
            <div className="flex items-start gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-amber-800">
              <AlertTriangle size={16} className="shrink-0 mt-0.5" />
              <div>
                Approve <span className="font-bold">{approveTarget.name}</span>
                {approveTarget.fiscalYear?.name ? ` for ${approveTarget.fiscalYear.name}` : ''}?
                <div className="mt-1 text-[11px] text-amber-700">
                  Segregation of duties applies: the budget creator cannot approve their own budget.
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
              <Button variant="outline" size="sm" disabled={!!approvingId} onClick={() => setApproveTarget(null)}>Cancel</Button>
              <Button variant="primary" size="sm" isLoading={!!approvingId} onClick={() => handleApprove(approveTarget)}>
                Confirm Approval
              </Button>
            </div>
          </div>
        </Modal>
      )}

      {/* ============ NEW BUDGET MODAL ============ */}
      {showCreate && (
        <Modal isOpen={showCreate} onClose={() => { if (!submitting) setShowCreate(false); }}
          title="New Budget" description="Define a fiscal-year budget with one or more account lines." maxWidth="2xl">
          <div className="space-y-4 text-xs">
            {formError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" /> {formError}
              </div>
            )}
            {accountsError && (
              <div className="rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800 flex items-center gap-2">
                <AlertTriangle size={14} className="shrink-0" /> {accountsError}
                <button onClick={fetchAccounts} className="ml-auto underline">Retry</button>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Budget Name <span className="text-red-500">*</span></label>
                <input
                  type="text" value={formName} onChange={e => setFormName(e.target.value)}
                  placeholder="e.g. FY2026 Operating Budget"
                  className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#00B3C8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Fiscal Year <span className="text-red-500">*</span></label>
                <select
                  value={formFiscalYearId} onChange={e => setFormFiscalYearId(e.target.value)}
                  className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#00B3C8] focus:outline-none"
                >
                  <option value="">Select fiscal year…</option>
                  {fiscalYears.map(fy => <option key={fy.id} value={fy.id}>{fy.name}</option>)}
                </select>
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Cost Centre (optional)</label>
                <input
                  type="text" value={formCostCentreId} onChange={e => setFormCostCentreId(e.target.value)}
                  placeholder="Cost centre UUID"
                  className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#00B3C8] focus:outline-none"
                />
              </div>
              <div>
                <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Notes (optional)</label>
                <input
                  type="text" value={formNotes} onChange={e => setFormNotes(e.target.value)}
                  placeholder="Internal note"
                  className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#64748B] focus:border-[#00B3C8] focus:outline-none"
                />
              </div>
            </div>

            {/* Lines editor */}
            <div className="border border-[#D8E2EC] rounded-xl overflow-hidden">
              <div className="flex items-center justify-between bg-[#E8EEF5] px-3 py-2">
                <span className="text-[11px] font-bold uppercase text-[#334155]">Budget Lines</span>
                <button onClick={addFormLine}
                  className="flex items-center gap-1 px-2 py-1 rounded text-[11px] font-semibold bg-[#00B3C8] text-white hover:bg-[#009DB0] transition-colors cursor-pointer">
                  <Plus size={12} /> Add Line
                </button>
              </div>
              {accountsLoading && (
                <div className="px-3 py-2 text-[11px] text-[#64748B] flex items-center gap-1.5">
                  <RefreshCw size={12} className="animate-spin" /> Loading accounts…
                </div>
              )}
              <div className="divide-y divide-[#D8E2EC]">
                {formLines.map((line, idx) => (
                  <div key={line.key} className="grid grid-cols-12 gap-2 items-center px-3 py-2">
                    <div className="col-span-5">
                      <select
                        value={line.accountId}
                        onChange={e => updateFormLine(line.key, { accountId: e.target.value })}
                        className="w-full rounded-md border border-[#D8E2EC] bg-white px-2 py-1.5 text-[11px] text-[#0F172A] focus:border-[#00B3C8] focus:outline-none"
                      >
                        <option value="">Select account…</option>
                        {accounts.filter(acc => acc.isActive !== false).map(acc => (
                          <option key={acc.id} value={acc.id}>
                            {acc.accountNumber ? `${acc.accountNumber} — ${acc.name}` : acc.name}
                          </option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-3">
                      <select
                        value={line.periodNumber}
                        onChange={e => updateFormLine(line.key, { periodNumber: Number(e.target.value) })}
                        className="w-full rounded-md border border-[#D8E2EC] bg-white px-2 py-1.5 text-[11px] text-[#0F172A] focus:border-[#00B3C8] focus:outline-none"
                      >
                        {MONTH_LABELS.map((label, i) => (
                          <option key={i + 1} value={i + 1}>{label}</option>
                        ))}
                      </select>
                    </div>
                    <div className="col-span-3">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={line.amount}
                        onChange={e => updateFormLine(line.key, { amount: e.target.value })}
                        placeholder="0.00"
                        className="w-full rounded-md border border-[#D8E2EC] bg-white px-2 py-1.5 text-[11px] font-mono text-right text-[#0F172A] placeholder-[#94A3B8] focus:border-[#00B3C8] focus:outline-none"
                      />
                    </div>
                    <div className="col-span-1 flex justify-end">
                      <button
                        onClick={() => removeFormLine(line.key)}
                        disabled={formLines.length <= 1}
                        className="p-1.5 rounded text-[#E03616] hover:bg-red-50 disabled:opacity-30 disabled:pointer-events-none cursor-pointer"
                        title={`Remove line ${idx + 1}`}
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#D8E2EC]">
              <span className="text-[11px] text-[#54657E] flex items-center gap-1">
                <Wallet size={12} /> {formLines.length} line{formLines.length === 1 ? '' : 's'}
              </span>
              <div className="flex gap-2">
                <Button variant="outline" size="sm" disabled={submitting} onClick={() => setShowCreate(false)}>Cancel</Button>
                <Button variant="primary" size="sm" isLoading={submitting} onClick={handleCreate}>Create Budget</Button>
              </div>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

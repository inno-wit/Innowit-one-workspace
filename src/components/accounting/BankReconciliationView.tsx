import { useState, useEffect, useCallback } from 'react';
import type { ChangeEvent } from 'react';
import {
  Landmark,
  RefreshCw,
  AlertTriangle,
  CheckCircle2,
  Upload,
  FileText,
  Plus,
  Smartphone,
  Wallet,
  Link2,
  Unlink,
  ShieldCheck,
  Scale,
  X,
  ListChecks,
  CircleDollarSign,
  Info,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { apiClient, ApiError } from '@/services/api/apiClient';
import { getAccessToken } from '@/utils/auth';
import { UserRole } from '@/types';

/**
 * Bank Reconciliation & M-Pesa workspace.
 *
 * IMPORTANT CONTRACT NOTE
 * -----------------------
 * `apiClient` exposes getBankAccounts/createBankAccount correctly, but its
 * getBankStatements/importBankStatement/matchStatementLine/unmatchStatementLine
 * and getMpesaTransactions/initiateMpesaStk methods target routes that do not
 * exist on the server (e.g. `/accounting/bank-accounts/:id/statements` instead
 * of `/accounting/bank-statements`). To keep this view functional without
 * touching shared files, genuine calls are made through the local `apiRequest`
 * helper below against the real `/api/accounting/*` routes. The exact
 * apiClient corrections required are listed in the delivery report.
 *
 * This view never fabricates data. Every rendered record is the result of a
 * resolved API call. No success state is shown before the server responds.
 */

const API_BASE: string =
  (import.meta.env.VITE_API_URL as string | undefined) || 'http://localhost:3001/api';

// Server `authorize(...)` role lists, mirrored in the UI.
const VIEW_ROLES: readonly UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER', 'ACCOUNTANT'];
const MANAGE_ROLES: readonly UserRole[] = ['SUPER_ADMIN', 'ADMIN', 'FINANCE_MANAGER'];

// ---------------------------------------------------------------------------
// Types (shapes returned by the accounting routes)
// ---------------------------------------------------------------------------

interface BankAccountDto {
  id: string;
  name: string;
  type: string;
  accountNumber: string | null;
  currency: string;
  provider: string | null;
  mpesaShortcode: string | null;
  openingBalance: string;
  openingDate: string | null;
  isActive: boolean;
  glAccount?: {
    id: string;
    accountNumber: string;
    name: string;
    currentBalance: string;
  };
  _count?: { statements: number; reconciliations: number };
}

interface StatementLineDto {
  id: string;
  lineNumber: number;
  valueDate: string;
  description: string;
  reference: string | null;
  debit: string;
  credit: string;
  balanceAfter: string | null;
  status: string;
  matchedTargetType: string | null;
  matchedTargetId: string | null;
}

interface BankStatementDto {
  id: string;
  bankAccountId: string;
  fileName: string | null;
  fileHash: string;
  format: string;
  statementFrom: string;
  statementTo: string;
  openingBalance: string;
  closingBalance: string;
  lineCount: number;
  importedAt: string;
  lines?: StatementLineDto[];
}

interface ReconciliationDto {
  id: string;
  bankAccountId: string;
  periodStart: string;
  periodEnd: string;
  statementClosingBalance: string;
  glClosingBalance: string;
  difference: string;
  status: string;
  preparedBy: string | null;
  finalizedBy: string | null;
  finalizedAt: string | null;
  createdAt: string;
  bankAccount?: { id: string; name: string };
}

interface MpesaTxnDto {
  id: string;
  transactionType: string;
  mpesaReceiptNumber: string | null;
  phoneNumber: string | null;
  amount: string;
  currency: string;
  status: string;
  resultCode: string | null;
  resultDesc: string | null;
  accountReference: string | null;
  checkoutRequestId: string | null;
  customerPaymentId: string | null;
  createdAt: string;
}

interface ApiList<T> {
  data: T[];
  pagination?: unknown;
}

// ---------------------------------------------------------------------------
// Helpers
// ---------------------------------------------------------------------------

function fmtNum(value: string | number | null | undefined): string {
  const n = Number(value ?? 0);
  const safe = Number.isFinite(n) ? n : 0;
  return safe.toLocaleString('en-KE', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtMoney(value: string | number | null | undefined, currency = 'KES'): string {
  return `${currency} ${fmtNum(value)}`;
}

function fmtDate(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleDateString();
}

function fmtDateTime(value: string | null | undefined): string {
  if (!value) return '—';
  const d = new Date(value);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
}

/**
 * Genuine HTTP request against the accounting API. Mirrors the error envelope
 * used by the server (`{ error, code, details }`) and throws `ApiError` so the
 * UI can surface `.message`/`.code` uniformly.
 */
async function apiRequest<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    ...((options.headers as Record<string, string>) || {}),
  };
  if (token) headers['Authorization'] = `Bearer ${token}`;

  const response = await fetch(`${API_BASE}${endpoint}`, { ...options, headers });

  if (!response.ok) {
    const body = await response
      .json()
      .catch(() => ({ error: `Request failed (${response.status})`, code: 'REQUEST_FAILED' }));
    throw new ApiError(
      response.status,
      body.code ?? 'REQUEST_FAILED',
      body.error ?? `HTTP ${response.status}`,
      body.details
    );
  }

  if (response.status === 204) return undefined as T;
  return (await response.json()) as T;
}

function errMessage(err: unknown, fallback: string): string {
  return err instanceof ApiError ? err.message : err instanceof Error ? err.message : fallback;
}

/**
 * The server does not implement manual statement-line match/unmatch routes yet
 * (`POST /accounting/bank-statements/:id/match|unmatch`). A 404 here means the
 * route is absent, not that the line is invalid. Detect it so the UI can say so
 * plainly instead of implying a business-rule failure.
 */
function isMissingRoute(err: unknown): boolean {
  return err instanceof ApiError && err.status === 404;
}

// ---------------------------------------------------------------------------
// Component
// ---------------------------------------------------------------------------

interface BankReconciliationViewProps {
  userRole: UserRole;
}

type Tab = 'reconciliation' | 'mpesa';

interface Notice {
  type: 'success' | 'error';
  text: string;
}

export function BankReconciliationView({ userRole }: BankReconciliationViewProps) {
  const canView = VIEW_ROLES.includes(userRole);
  const canManage = MANAGE_ROLES.includes(userRole);

  const [activeTab, setActiveTab] = useState<Tab>('reconciliation');
  const [busy, setBusy] = useState<string | null>(null);
  const [notice, setNotice] = useState<Notice | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);

  // Accounts
  const [accounts, setAccounts] = useState<BankAccountDto[]>([]);
  const [accountsLoading, setAccountsLoading] = useState(true);
  const [selectedAccountId, setSelectedAccountId] = useState<string | null>(null);

  // Statements
  const [statements, setStatements] = useState<BankStatementDto[]>([]);
  const [statementsLoading, setStatementsLoading] = useState(false);
  const [importResult, setImportResult] = useState<BankStatementDto | null>(null);

  // Reconciliations
  const [reconciliations, setReconciliations] = useState<ReconciliationDto[]>([]);
  const [reconciliationsLoading, setReconciliationsLoading] = useState(false);
  const [autoMatchResult, setAutoMatchResult] = useState<{ matched: number; unmatched: number } | null>(null);

  // M-Pesa
  const [mpesaTxns, setMpesaTxns] = useState<MpesaTxnDto[]>([]);
  const [mpesaLoading, setMpesaLoading] = useState(false);

  // Modals / forms
  const [importOpen, setImportOpen] = useState(false);
  const [importForm, setImportForm] = useState({
    fileName: '',
    statementFrom: '',
    statementTo: '',
    openingBalance: '',
    closingBalance: '',
    content: '',
  });

  const [reconOpen, setReconOpen] = useState(false);
  const [reconForm, setReconForm] = useState({
    periodStart: '',
    periodEnd: '',
    statementClosingBalance: '',
  });

  const [finalizeModal, setFinalizeModal] = useState<ReconciliationDto | null>(null);

  const [matchModal, setMatchModal] = useState<StatementLineDto | null>(null);
  const [matchTarget, setMatchTarget] = useState({ paymentId: '', journalId: '' });

  const [stkForm, setStkForm] = useState({ phone: '', amount: '', invoiceId: '', accountRef: '' });
  const [stkResult, setStkResult] = useState<unknown>(null);

  const [linkModal, setLinkModal] = useState<MpesaTxnDto | null>(null);
  const [linkPaymentId, setLinkPaymentId] = useState('');

  const selectedAccount = accounts.find((a) => a.id === selectedAccountId) || null;
  const currency = selectedAccount?.currency || 'KES';

  // -------------------------------------------------------------------------
  // Fetchers
  // -------------------------------------------------------------------------

  const fetchAccounts = useCallback(async () => {
    setAccountsLoading(true);
    setLoadError(null);
    try {
      const res = await apiClient.getBankAccounts({ limit: 200 });
      const list: BankAccountDto[] = res.data || [];
      setAccounts(list);
      setSelectedAccountId((prev) => prev ?? (list.length > 0 ? list[0].id : null));
    } catch (err) {
      setLoadError(errMessage(err, 'Failed to load bank accounts'));
    } finally {
      setAccountsLoading(false);
    }
  }, []);

  const fetchStatements = useCallback(async (bankAccountId: string) => {
    setStatementsLoading(true);
    try {
      const res = await apiRequest<ApiList<BankStatementDto>>(
        `/accounting/bank-statements?bankAccountId=${encodeURIComponent(bankAccountId)}&limit=100`
      );
      setStatements(res.data || []);
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Failed to load statements') });
    } finally {
      setStatementsLoading(false);
    }
  }, []);

  const fetchReconciliations = useCallback(async (bankAccountId: string) => {
    setReconciliationsLoading(true);
    try {
      const res = await apiRequest<ApiList<ReconciliationDto>>(
        `/accounting/bank-reconciliation?bankAccountId=${encodeURIComponent(bankAccountId)}&limit=100`
      );
      setReconciliations(res.data || []);
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Failed to load reconciliations') });
    } finally {
      setReconciliationsLoading(false);
    }
  }, []);

  const fetchMpesa = useCallback(async () => {
    setMpesaLoading(true);
    try {
      const res = await apiRequest<ApiList<MpesaTxnDto>>('/accounting/mpesa?limit=100');
      setMpesaTxns(res.data || []);
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Failed to load M-Pesa transactions') });
    } finally {
      setMpesaLoading(false);
    }
  }, []);

  // -------------------------------------------------------------------------
  // Effects
  // -------------------------------------------------------------------------

  useEffect(() => {
    if (!canView) return;
    fetchAccounts();
    fetchMpesa();
  }, [canView, fetchAccounts, fetchMpesa]);

  useEffect(() => {
    if (!selectedAccountId) {
      setStatements([]);
      setReconciliations([]);
      setImportResult(null);
      setAutoMatchResult(null);
      return;
    }
    fetchStatements(selectedAccountId);
    fetchReconciliations(selectedAccountId);
    setImportResult(null);
    setAutoMatchResult(null);
  }, [selectedAccountId, fetchStatements, fetchReconciliations]);

  const refreshAll = useCallback(() => {
    fetchAccounts();
    fetchMpesa();
    if (selectedAccountId) {
      fetchStatements(selectedAccountId);
      fetchReconciliations(selectedAccountId);
    }
  }, [fetchAccounts, fetchMpesa, fetchStatements, fetchReconciliations, selectedAccountId]);

  // -------------------------------------------------------------------------
  // Actions
  // -------------------------------------------------------------------------

  const openImport = () => {
    setImportForm({
      fileName: '',
      statementFrom: '',
      statementTo: '',
      openingBalance: '',
      closingBalance: '',
      content: '',
    });
    setNotice(null);
    setImportOpen(true);
  };

  const handleImportFile = async (e: ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    try {
      const text = await file.text();
      setImportForm((f) => ({ ...f, fileName: file.name, content: text }));
    } catch {
      setNotice({ type: 'error', text: 'Could not read the selected file' });
    }
  };

  const submitImport = async () => {
    if (!selectedAccountId) {
      setNotice({ type: 'error', text: 'Select a bank account first' });
      return;
    }
    setBusy('import');
    setNotice(null);
    try {
      const res = await apiRequest<{ data: BankStatementDto; message?: string }>(
        '/accounting/bank-statements/import',
        {
          method: 'POST',
          body: JSON.stringify({
            bankAccountId: selectedAccountId,
            fileName: importForm.fileName || null,
            format: 'CSV',
            statementFrom: importForm.statementFrom,
            statementTo: importForm.statementTo,
            openingBalance: importForm.openingBalance || '0',
            closingBalance: importForm.closingBalance || '0',
            content: importForm.content,
          }),
        }
      );
      setImportResult(res.data);
      setImportOpen(false);
      setNotice({ type: 'success', text: res.message || `Imported ${res.data.lineCount} statement lines` });
      await fetchStatements(selectedAccountId);
    } catch (err) {
      // Duplicate-hash rejection is a first-class, clearly surfaced error.
      if (err instanceof ApiError && err.code === 'DUPLICATE_STATEMENT') {
        setNotice({
          type: 'error',
          text: `Duplicate statement rejected: ${err.message}`,
        });
      } else {
        setNotice({ type: 'error', text: errMessage(err, 'Statement import failed') });
      }
    } finally {
      setBusy(null);
    }
  };

  const submitReconciliation = async () => {
    if (!selectedAccountId) return;
    setBusy('recon-create');
    setNotice(null);
    try {
      const payload: Record<string, string> = {
        bankAccountId: selectedAccountId,
        periodStart: reconForm.periodStart,
        periodEnd: reconForm.periodEnd,
        statementClosingBalance: reconForm.statementClosingBalance || '0',
      };

      await apiRequest<{ data: ReconciliationDto }>('/accounting/bank-reconciliation', {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      setReconOpen(false);
      setNotice({ type: 'success', text: 'Reconciliation draft created' });
      await fetchReconciliations(selectedAccountId);
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Failed to create reconciliation') });
    } finally {
      setBusy(null);
    }
  };

  const runAutoMatch = async (reconId: string) => {
    setBusy(`auto-${reconId}`);
    setNotice(null);
    try {
      const res = await apiRequest<{ data: { matched: number; unmatched: number }; message?: string }>(
        `/accounting/bank-reconciliation/${encodeURIComponent(reconId)}/auto-match`,
        { method: 'POST' }
      );
      setAutoMatchResult(res.data);
      setNotice({
        type: 'success',
        text: res.message || `Auto-matched ${res.data.matched}; ${res.data.unmatched} remain unmatched`,
      });
      if (selectedAccountId) {
        await fetchReconciliations(selectedAccountId);
        await fetchStatements(selectedAccountId);
      }
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Auto-match failed') });
    } finally {
      setBusy(null);
    }
  };

  const confirmFinalize = async () => {
    if (!finalizeModal) return;
    const reconId = finalizeModal.id;
    setBusy(`finalize-${reconId}`);
    setNotice(null);
    try {
      await apiRequest<{ data: ReconciliationDto; message?: string }>(
        `/accounting/bank-reconciliation/${encodeURIComponent(reconId)}/finalize`,
        { method: 'POST' }
      );
      setFinalizeModal(null);
      setNotice({ type: 'success', text: 'Reconciliation finalized' });
      if (selectedAccountId) await fetchReconciliations(selectedAccountId);
    } catch (err) {
      // Out-of-balance / self-approval rejections are surfaced verbatim.
      setNotice({ type: 'error', text: errMessage(err, 'Failed to finalize reconciliation') });
    } finally {
      setBusy(null);
    }
  };

  const openMatch = (line: StatementLineDto) => {
    setMatchTarget({ paymentId: '', journalId: '' });
    setMatchModal(line);
    setNotice(null);
  };

  const submitMatch = async () => {
    if (!matchModal) return;
    if (!matchTarget.paymentId && !matchTarget.journalId) {
      setNotice({ type: 'error', text: 'Provide a payment ID or a journal ID to match against' });
      return;
    }
    const lineId = matchModal.id;
    setBusy(`match-${lineId}`);
    setNotice(null);
    try {
      const body: Record<string, string> = {};
      if (matchTarget.paymentId) body.paymentId = matchTarget.paymentId;
      if (matchTarget.journalId) body.journalId = matchTarget.journalId;

      await apiRequest<{ data: unknown }>(
        `/accounting/bank-statements/${encodeURIComponent(lineId)}/match`,
        { method: 'POST', body: JSON.stringify(body) }
      );
      // Only update local status AFTER a genuine server success.
      setImportResult((prev) =>
        prev
          ? {
              ...prev,
              lines: (prev.lines || []).map((l) =>
                l.id === lineId ? { ...l, status: 'MATCHED' } : l
              ),
            }
          : prev
      );
      setMatchModal(null);
      setNotice({ type: 'success', text: 'Statement line matched' });
    } catch (err) {
      if (isMissingRoute(err)) {
        setNotice({
          type: 'error',
          text: 'Manual line matching is not yet deployed on the server (POST /accounting/bank-statements/:id/match returns 404). Use reconciliation auto-match instead.',
        });
      } else {
        setNotice({ type: 'error', text: errMessage(err, 'Match failed') });
      }
    } finally {
      setBusy(null);
    }
  };

  const unmatchLine = async (lineId: string) => {
    setBusy(`unmatch-${lineId}`);
    setNotice(null);
    try {
      await apiRequest<{ data: unknown }>(
        `/accounting/bank-statements/${encodeURIComponent(lineId)}/unmatch`,
        { method: 'POST' }
      );
      setImportResult((prev) =>
        prev
          ? {
              ...prev,
              lines: (prev.lines || []).map((l) =>
                l.id === lineId ? { ...l, status: 'UNMATCHED', matchedTargetType: null, matchedTargetId: null } : l
              ),
            }
          : prev
      );
      setNotice({ type: 'success', text: 'Statement line unmatched' });
    } catch (err) {
      if (isMissingRoute(err)) {
        setNotice({
          type: 'error',
          text: 'Manual unmatching is not yet deployed on the server (POST /accounting/bank-statements/:id/unmatch returns 404).',
        });
      } else {
        setNotice({ type: 'error', text: errMessage(err, 'Unmatch failed') });
      }
    } finally {
      setBusy(null);
    }
  };

  const submitStk = async () => {
    setBusy('stk');
    setNotice(null);
    setStkResult(null);
    try {
      const res = await apiRequest<{ data: unknown }>('/accounting/mpesa/stk-push', {
        method: 'POST',
        body: JSON.stringify({
          phone: stkForm.phone,
          amount: stkForm.amount,
          ...(stkForm.invoiceId ? { invoiceId: stkForm.invoiceId } : {}),
          ...(stkForm.accountRef ? { accountRef: stkForm.accountRef } : {}),
        }),
      });
      // We render only the genuine response payload. We never assert success.
      setStkResult(res.data);
      await fetchMpesa();
    } catch (err) {
      if (err instanceof ApiError && err.status === 404) {
        setNotice({
          type: 'error',
          text: 'STK push endpoint is not configured on the server (sandbox). No request was sent to Safaricom.',
        });
      } else {
        setNotice({ type: 'error', text: errMessage(err, 'STK push request failed') });
      }
    } finally {
      setBusy(null);
    }
  };

  const submitLink = async () => {
    if (!linkModal || !linkPaymentId) return;
    const txnId = linkModal.id;
    setBusy(`link-${txnId}`);
    setNotice(null);
    try {
      await apiRequest<{ data: unknown }>(
        `/accounting/mpesa/${encodeURIComponent(txnId)}/link-payment`,
        { method: 'POST', body: JSON.stringify({ paymentId: linkPaymentId }) }
      );
      setLinkModal(null);
      setLinkPaymentId('');
      setNotice({ type: 'success', text: 'M-Pesa transaction linked to payment' });
      await fetchMpesa();
    } catch (err) {
      setNotice({ type: 'error', text: errMessage(err, 'Failed to link payment') });
    } finally {
      setBusy(null);
    }
  };

  // -------------------------------------------------------------------------
  // Badges
  // -------------------------------------------------------------------------

  const reconStatusBadge = (status: string) => {
    switch (status) {
      case 'FINALIZED':
        return <Badge variant="success">Finalized</Badge>;
      case 'REVERSED':
        return <Badge variant="danger">Reversed</Badge>;
      case 'DRAFT':
        return <Badge variant="warning">Draft</Badge>;
      default:
        return <Badge variant="neutral">{status}</Badge>;
    }
  };

  const lineStatusBadge = (status: string) => {
    switch (status) {
      case 'MATCHED':
        return <Badge variant="success">Matched</Badge>;
      case 'EXCLUDED':
        return <Badge variant="frost">Excluded</Badge>;
      case 'UNMATCHED':
        return <Badge variant="warning">Unmatched</Badge>;
      default:
        return <Badge variant="neutral">{status}</Badge>;
    }
  };

  const mpesaStatusBadge = (status: string) => {
    switch (status) {
      case 'CONFIRMED':
        return <Badge variant="success">Confirmed</Badge>;
      case 'ACKNOWLEDGED':
        return <Badge variant="slateBlue">Acknowledged</Badge>;
      case 'REQUESTED':
        return <Badge variant="neutral">Requested</Badge>;
      case 'FAILED':
        return <Badge variant="danger">Failed</Badge>;
      case 'CANCELLED':
        return <Badge variant="danger">Cancelled</Badge>;
      case 'QUARANTINED':
        return <Badge variant="warning">Quarantined</Badge>;
      default:
        return <Badge variant="neutral">{status || 'UNKNOWN'}</Badge>;
    }
  };

  const accountTypeBadge = (type: string) => {
    switch (type) {
      case 'BANK':
        return <Badge variant="slateBlue">Bank</Badge>;
      case 'CASH':
        return <Badge variant="frost">Cash</Badge>;
      case 'MPESA':
        return <Badge variant="teal">M-Pesa</Badge>;
      default:
        return <Badge variant="neutral">{type}</Badge>;
    }
  };

  // -------------------------------------------------------------------------
  // Derived statement invariant (from returned fields only)
  // -------------------------------------------------------------------------

  const statementInvariant = (stmt: BankStatementDto) => {
    const opening = Number(stmt.openingBalance ?? 0);
    const closing = Number(stmt.closingBalance ?? 0);
    if (!stmt.lines || stmt.lines.length === 0) {
      return { available: false, opening, closing, movement: closing - opening, computed: closing, balanced: true };
    }
    const movement = stmt.lines.reduce((sum, l) => sum + Number(l.credit ?? 0) - Number(l.debit ?? 0), 0);
    const computed = opening + movement;
    const balanced = Math.abs(computed - closing) < 0.005;
    return { available: true, opening, closing, movement, computed, balanced };
  };

  // -------------------------------------------------------------------------
  // Guard
  // -------------------------------------------------------------------------

  if (!canView) {
    return (
      <div className="p-8 flex flex-col items-center justify-center gap-3 text-center">
        <div className="w-14 h-14 rounded-full bg-[#00B3C8]/10 flex items-center justify-center">
          <ShieldCheck size={26} className="text-[#00B3C8]" />
        </div>
        <h2 className="text-lg font-semibold text-[#0F172A]">Banking access restricted</h2>
        <p className="text-sm text-[#64748B] max-w-sm">
          Bank reconciliation and the M-Pesa ledger are limited to Super Admin, Admin, Finance Manager and
          Accountant roles.
        </p>
      </div>
    );
  }

  const tabClass = (tab: Tab) =>
    `px-3 py-1.5 text-xs font-semibold rounded-md transition-colors cursor-pointer ${
      activeTab === tab ? 'bg-[#00B3C8] text-white' : 'text-[#54657E] hover:bg-[#E8EEF5]'
    }`;

  // -------------------------------------------------------------------------
  // Render
  // -------------------------------------------------------------------------

  return (
    <div className="space-y-6">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#D8E2EC] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] flex items-center gap-2.5">
              <Landmark className="text-[#00B3C8]" size={22} />
              Bank Reconciliation &amp; M-Pesa
            </h1>
            <Badge variant="teal">Phase 5</Badge>
          </div>
          <p className="mt-1 text-xs text-[#54657E]">
            Reconcile bank statements to the ledger and track the M-Pesa transaction ledger.
          </p>
        </div>
        <div className="flex items-center gap-2.5">
          <div className="inline-flex rounded-lg border border-[#D8E2EC] bg-white p-0.5">
            <button className={tabClass('reconciliation')} onClick={() => setActiveTab('reconciliation')}>
              Bank Reconciliation
            </button>
            <button className={tabClass('mpesa')} onClick={() => setActiveTab('mpesa')}>
              M-Pesa
            </button>
          </div>
          <Button
            variant="outline"
            size="sm"
            onClick={refreshAll}
            disabled={busy !== null}
            className="flex items-center gap-1.5 text-xs"
          >
            <RefreshCw size={14} /> Refresh
          </Button>
        </div>
      </div>

      {/* Load error banner */}
      {loadError && (
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-800 flex items-center gap-2">
          <AlertTriangle size={16} className="shrink-0" /> {loadError}
          <button onClick={() => setLoadError(null)} className="ml-auto text-red-600 hover:text-red-800">
            <X size={14} />
          </button>
        </div>
      )}

      {/* Action notice */}
      {notice && (
        <div
          className={`rounded-lg border px-4 py-3 text-sm flex items-center gap-2 ${
            notice.type === 'success'
              ? 'border-emerald-200 bg-emerald-50 text-emerald-800'
              : 'border-red-200 bg-red-50 text-red-800'
          }`}
        >
          {notice.type === 'success' ? (
            <CheckCircle2 size={16} className="shrink-0" />
          ) : (
            <AlertTriangle size={16} className="shrink-0" />
          )}
          <span className="break-words">{notice.text}</span>
          <button onClick={() => setNotice(null)} className="ml-auto opacity-70 hover:opacity-100">
            <X size={14} />
          </button>
        </div>
      )}

      {activeTab === 'reconciliation' ? (
        <div className="grid grid-cols-1 lg:grid-cols-[300px_1fr] gap-5">
          {/* Accounts column */}
          <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs self-start">
            <div className="bg-[#1B2436] px-4 py-3 flex items-center gap-2">
              <Wallet size={15} className="text-[#00B3C8]" />
              <span className="text-xs font-semibold text-white uppercase tracking-wide">Bank / Cash Accounts</span>
            </div>
            {accountsLoading ? (
              <div className="py-10 text-center text-xs text-[#64748B]">
                <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading accounts...
              </div>
            ) : accounts.length === 0 ? (
              <div className="py-10 px-4 text-center text-xs text-[#64748B]">
                <Wallet size={26} className="mx-auto mb-2 text-[#94A3B8]" />
                No bank accounts configured for this organization.
              </div>
            ) : (
              <div className="divide-y divide-[#D8E2EC]">
                {accounts.map((acc) => {
                  const active = acc.id === selectedAccountId;
                  return (
                    <button
                      key={acc.id}
                      onClick={() => setSelectedAccountId(acc.id)}
                      className={`w-full text-left px-4 py-3 transition-colors cursor-pointer ${
                        active ? 'bg-[#00B3C8]/8 border-l-2 border-[#00B3C8]' : 'hover:bg-[#F8FAFC] border-l-2 border-transparent'
                      }`}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-sm font-semibold text-[#0F172A] truncate">{acc.name}</span>
                        {accountTypeBadge(acc.type)}
                      </div>
                      <div className="mt-1 text-[11px] text-[#54657E] font-mono">
                        {acc.accountNumber || '—'} {acc.provider ? `· ${acc.provider}` : ''}
                      </div>
                      <div className="mt-1.5 flex items-center justify-between text-[11px]">
                        <span className="text-[#54657E]">GL balance</span>
                        <span className="font-mono font-bold text-[#0F172A]">
                          {fmtMoney(acc.glAccount?.currentBalance, acc.currency)}
                        </span>
                      </div>
                      {acc._count && (
                        <div className="mt-1 text-[10px] text-[#94A3B8]">
                          {acc._count.statements} statements · {acc._count.reconciliations} reconciliations
                        </div>
                      )}
                    </button>
                  );
                })}
              </div>
            )}
          </div>

          {/* Main column */}
          <div className="space-y-5">
            {!selectedAccount ? (
              <div className="rounded-xl border border-[#D8E2EC] bg-white py-16 text-center text-xs text-[#64748B]">
                <Landmark size={30} className="mx-auto mb-2 text-[#94A3B8]" />
                Select a bank account to view statements and reconciliations.
              </div>
            ) : (
              <>
                {/* Statements */}
                <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
                  <div className="px-4 py-3 flex items-center justify-between border-b border-[#D8E2EC] bg-[#F8FAFC]">
                    <div className="flex items-center gap-2">
                      <FileText size={15} className="text-[#00B3C8]" />
                      <span className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                        Statements — {selectedAccount.name}
                      </span>
                    </div>
                    {canManage && (
                      <button
                        onClick={openImport}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-3 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
                      >
                        <Upload size={13} /> Import Statement
                      </button>
                    )}
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#1B2436] text-white select-none">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Period</th>
                          <th className="px-4 py-2.5 font-semibold">File</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Opening</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Closing</th>
                          <th className="px-4 py-2.5 font-semibold text-center">Lines</th>
                          <th className="px-4 py-2.5 font-semibold">Imported</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D8E2EC]">
                        {statementsLoading ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-xs text-[#64748B]">
                              <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading statements...
                            </td>
                          </tr>
                        ) : statements.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-xs text-[#64748B]">
                              <FileText size={26} className="mx-auto mb-2 text-[#94A3B8]" />
                              No statements imported yet.
                            </td>
                          </tr>
                        ) : (
                          statements.map((stmt) => (
                            <tr key={stmt.id} className="hover:bg-[#F8FAFC]">
                              <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                                {fmtDate(stmt.statementFrom)} → {fmtDate(stmt.statementTo)}
                              </td>
                              <td className="px-4 py-2.5 text-[#0F172A] truncate max-w-[160px]">
                                {stmt.fileName || '—'}
                              </td>
                              <td className="px-4 py-2.5 text-right font-mono">{fmtNum(stmt.openingBalance)}</td>
                              <td className="px-4 py-2.5 text-right font-mono font-semibold">
                                {fmtNum(stmt.closingBalance)}
                              </td>
                              <td className="px-4 py-2.5 text-center font-mono">{stmt.lineCount}</td>
                              <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                                {fmtDate(stmt.importedAt)}
                              </td>
                            </tr>
                          ))
                        )}
                      </tbody>
                    </table>
                  </div>
                </div>

                {/* Import result + invariant + line matching */}
                {importResult && (
                  <div className="rounded-xl border border-[#00B3C8]/40 bg-white overflow-hidden shadow-xs">
                    <div className="px-4 py-3 flex items-center justify-between border-b border-[#D8E2EC] bg-[#00B3C8]/8">
                      <div className="flex items-center gap-2">
                        <CheckCircle2 size={15} className="text-[#00B3C8]" />
                        <span className="text-xs font-bold uppercase tracking-wide text-[#0F172A]">
                          Imported statement lines ({importResult.lines?.length ?? 0})
                        </span>
                      </div>
                      <button
                        onClick={() => setImportResult(null)}
                        className="text-[#54657E] hover:text-[#0F172A] cursor-pointer"
                        title="Dismiss"
                      >
                        <X size={14} />
                      </button>
                    </div>

                    {/* Invariant: opening + movement = closing (returned fields only) */}
                    {(() => {
                      const inv = statementInvariant(importResult);
                      return (
                        <div className="px-4 py-3 border-b border-[#D8E2EC] bg-[#F8FAFC] flex flex-wrap items-center gap-x-5 gap-y-1 text-[11px] font-mono">
                          <span className="text-[#54657E]">
                            Opening <span className="font-bold text-[#0F172A]">{fmtNum(inv.opening)}</span>
                          </span>
                          <span className="text-[#94A3B8]">+</span>
                          <span className="text-[#54657E]">
                            Movement <span className="font-bold text-[#0F172A]">{fmtNum(inv.movement)}</span>
                          </span>
                          <span className="text-[#94A3B8]">=</span>
                          <span className="text-[#54657E]">
                            Closing <span className="font-bold text-[#0F172A]">{fmtNum(inv.closing)}</span>
                          </span>
                          {inv.available && (
                            <span
                              className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-bold ${
                                inv.balanced
                                  ? 'bg-emerald-100 text-emerald-800'
                                  : 'bg-red-100 text-red-800'
                              }`}
                            >
                              {inv.balanced ? <CheckCircle2 size={10} /> : <AlertTriangle size={10} />}
                              {inv.balanced ? 'Balanced' : `Computed ${fmtNum(inv.computed)}`}
                            </span>
                          )}
                        </div>
                      );
                    })()}

                    <div className="overflow-x-auto">
                      <table className="w-full text-left text-xs">
                        <thead className="bg-[#E8EEF5] text-[11px] font-bold uppercase text-[#334155]">
                          <tr>
                            <th className="px-3 py-2">#</th>
                            <th className="px-3 py-2">Date</th>
                            <th className="px-3 py-2">Description</th>
                            <th className="px-3 py-2">Reference</th>
                            <th className="px-3 py-2 text-right">Debit</th>
                            <th className="px-3 py-2 text-right">Credit</th>
                            <th className="px-3 py-2 text-center">Status</th>
                            {canManage && <th className="px-3 py-2 text-right">Actions</th>}
                          </tr>
                        </thead>
                        <tbody className="divide-y divide-[#D8E2EC]">
                          {(importResult.lines || []).map((line) => (
                            <tr key={line.id} className="hover:bg-[#F8FAFC]">
                              <td className="px-3 py-2 font-mono text-[#54657E]">{line.lineNumber}</td>
                              <td className="px-3 py-2 font-mono text-[11px] text-[#54657E]">
                                {fmtDate(line.valueDate)}
                              </td>
                              <td className="px-3 py-2 text-[#0F172A] truncate max-w-[220px]">
                                {line.description}
                              </td>
                              <td className="px-3 py-2 font-mono text-[#54657E]">{line.reference || '—'}</td>
                              <td className="px-3 py-2 text-right font-mono">
                                {Number(line.debit) > 0 ? fmtNum(line.debit) : '—'}
                              </td>
                              <td className="px-3 py-2 text-right font-mono">
                                {Number(line.credit) > 0 ? fmtNum(line.credit) : '—'}
                              </td>
                              <td className="px-3 py-2 text-center">{lineStatusBadge(line.status)}</td>
                              {canManage && (
                                <td className="px-3 py-2 text-right">
                                  {line.status === 'MATCHED' ? (
                                    <button
                                      onClick={() => unmatchLine(line.id)}
                                      disabled={busy !== null}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] bg-[#E8EEF5] text-[#1B2436] hover:bg-[#D8E2EC] font-medium disabled:opacity-40 cursor-pointer"
                                    >
                                      <Unlink size={11} /> Unmatch
                                    </button>
                                  ) : (
                                    <button
                                      onClick={() => openMatch(line)}
                                      disabled={busy !== null}
                                      className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] bg-[#00B3C8] text-white hover:bg-[#009DB0] font-medium disabled:opacity-40 cursor-pointer"
                                    >
                                      <Link2 size={11} /> Match
                                    </button>
                                  )}
                                </td>
                              )}
                            </tr>
                          ))}
                        </tbody>
                      </table>
                    </div>
                    <div className="px-4 py-2.5 border-t border-[#D8E2EC] bg-[#F8FAFC] text-[10px] text-[#94A3B8] flex items-center gap-1.5">
                      <Info size={11} />
                      Statement lines are returned only by the import response (there is no line-listing
                      endpoint). Manual match/unmatch is not yet deployed on the server; reconciliation
                      auto-match is the supported path.
                    </div>
                  </div>
                )}

                {/* Reconciliations */}
                <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
                  <div className="px-4 py-3 flex items-center justify-between border-b border-[#D8E2EC] bg-[#F8FAFC]">
                    <div className="flex items-center gap-2">
                      <Scale size={15} className="text-[#00B3C8]" />
                      <span className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                        Reconciliations
                      </span>
                    </div>
                    {canManage && (
                      <button
                        onClick={() => {
                          setReconForm({ periodStart: '', periodEnd: '', statementClosingBalance: '' });
                          setNotice(null);
                          setReconOpen(true);
                        }}
                        disabled={busy !== null}
                        className="inline-flex items-center gap-1.5 rounded-md bg-[#1B2436] text-white px-3 py-1.5 text-xs font-semibold hover:bg-[#27334D] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
                      >
                        <Plus size={13} /> New Reconciliation
                      </button>
                    )}
                  </div>

                  {autoMatchResult && (
                    <div className="px-4 py-2.5 border-b border-[#D8E2EC] bg-[#F8FAFC] flex items-center gap-3 text-[11px]">
                      <ListChecks size={13} className="text-[#00B3C8]" />
                      <span className="text-[#54657E]">Auto-match result:</span>
                      <span className="font-bold text-emerald-700">{autoMatchResult.matched} matched</span>
                      <span className="text-[#94A3B8]">·</span>
                      <span className="font-bold text-amber-700">{autoMatchResult.unmatched} unmatched</span>
                    </div>
                  )}

                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="bg-[#1B2436] text-white select-none">
                        <tr>
                          <th className="px-4 py-2.5 font-semibold">Period</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Statement Closing</th>
                          <th className="px-4 py-2.5 font-semibold text-right">GL Closing</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Difference</th>
                          <th className="px-4 py-2.5 font-semibold text-center">Status</th>
                          <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D8E2EC]">
                        {reconciliationsLoading ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-xs text-[#64748B]">
                              <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading reconciliations...
                            </td>
                          </tr>
                        ) : reconciliations.length === 0 ? (
                          <tr>
                            <td colSpan={6} className="py-10 text-center text-xs text-[#64748B]">
                              <Scale size={26} className="mx-auto mb-2 text-[#94A3B8]" />
                              No reconciliations yet for this account.
                            </td>
                          </tr>
                        ) : (
                          reconciliations.map((recon) => {
                            const diff = Number(recon.difference ?? 0);
                            const balanced = Math.abs(diff) < 0.005;
                            return (
                              <tr key={recon.id} className="hover:bg-[#F8FAFC]">
                                <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                                  {fmtDate(recon.periodStart)} → {fmtDate(recon.periodEnd)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono">
                                  {fmtMoney(recon.statementClosingBalance, currency)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono">
                                  {fmtMoney(recon.glClosingBalance, currency)}
                                </td>
                                <td className="px-4 py-2.5 text-right font-mono">
                                  <span className={balanced ? 'text-emerald-700' : 'text-red-700 font-semibold'}>
                                    {fmtMoney(recon.difference, currency)}
                                  </span>
                                </td>
                                <td className="px-4 py-2.5 text-center">{reconStatusBadge(recon.status)}</td>
                                <td className="px-4 py-2.5 text-right space-x-1">
                                  {canManage && recon.status === 'DRAFT' && (
                                    <>
                                      <button
                                        onClick={() => runAutoMatch(recon.id)}
                                        disabled={busy !== null}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] bg-[#E8EEF5] text-[#1B2436] hover:bg-[#D8E2EC] font-medium disabled:opacity-40 cursor-pointer"
                                      >
                                        <ListChecks size={11} /> Auto-match
                                      </button>
                                      <button
                                        onClick={() => setFinalizeModal(recon)}
                                        disabled={busy !== null || !balanced}
                                        title={!balanced ? 'Difference must be zero before finalizing' : undefined}
                                        className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] bg-[#00B3C8] text-white hover:bg-[#009DB0] font-medium disabled:opacity-40 disabled:pointer-events-none cursor-pointer"
                                      >
                                        <CheckCircle2 size={11} /> Finalize
                                      </button>
                                    </>
                                  )}
                                  {recon.status !== 'DRAFT' && (
                                    <span className="text-[10px] text-[#94A3B8] font-mono">
                                      {recon.finalizedAt ? `Finalized ${fmtDate(recon.finalizedAt)}` : '—'}
                                    </span>
                                  )}
                                </td>
                              </tr>
                            );
                          })
                        )}
                      </tbody>
                    </table>
                  </div>
                  <div className="px-4 py-2.5 border-t border-[#D8E2EC] bg-[#F8FAFC] text-[10px] text-[#94A3B8] flex items-center gap-1.5">
                    <Info size={11} />
                    Invariant: statement closing − GL closing = difference. Finalize is only permitted when the
                    difference is zero.
                  </div>
                </div>
              </>
            )}
          </div>
        </div>
      ) : (
        /* ------------------------------- M-PESA TAB ------------------------------- */
        <div className="space-y-5">
          {/* Sandbox / not configured banner (always visible: no live config proven) */}
          <div className="rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 flex items-start gap-2.5">
            <ShieldCheck size={16} className="text-amber-700 shrink-0 mt-0.5" />
            <div className="text-xs text-amber-900">
              <div className="font-bold uppercase tracking-wide">Sandbox / not configured</div>
              <p className="mt-0.5">
                No live M-Pesa (Safaricom Daraja) configuration has been proven for this organization. STK push
                requests run in sandbox and no money moves. A transaction is only shown as
                <span className="font-semibold"> Confirmed </span>
                when the server returns a CONFIRMED status from a genuine provider callback. Cancellation code
                1032 is always shown as cancelled, never confirmed.
              </p>
            </div>
          </div>

          {/* STK push form */}
          <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
            <div className="px-4 py-3 flex items-center gap-2 border-b border-[#D8E2EC] bg-[#F8FAFC]">
              <Smartphone size={15} className="text-[#00B3C8]" />
              <span className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                Initiate STK Push
              </span>
              <Badge variant="warning">Sandbox</Badge>
            </div>
            <div className="p-4 space-y-3">
              <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Phone</label>
                  <input
                    type="text"
                    value={stkForm.phone}
                    onChange={(e) => setStkForm((f) => ({ ...f, phone: e.target.value }))}
                    placeholder="2547XXXXXXXX"
                    className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#00B3C8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Amount (KES)</label>
                  <input
                    type="number"
                    step="0.01"
                    min="0"
                    value={stkForm.amount}
                    onChange={(e) => setStkForm((f) => ({ ...f, amount: e.target.value }))}
                    placeholder="0.00"
                    className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#00B3C8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Invoice ID (optional)</label>
                  <input
                    type="text"
                    value={stkForm.invoiceId}
                    onChange={(e) => setStkForm((f) => ({ ...f, invoiceId: e.target.value }))}
                    placeholder="UUID"
                    className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#00B3C8] focus:outline-none"
                  />
                </div>
                <div>
                  <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">Account Ref (optional)</label>
                  <input
                    type="text"
                    value={stkForm.accountRef}
                    onChange={(e) => setStkForm((f) => ({ ...f, accountRef: e.target.value }))}
                    placeholder="e.g. INV-2026-0001"
                    className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs text-[#0F172A] placeholder-[#94A3B8] focus:border-[#00B3C8] focus:outline-none"
                  />
                </div>
              </div>
              <div className="flex items-center justify-between gap-3">
                <p className="text-[10px] text-[#94A3B8]">
                  Request is not marked successful here. Confirmation appears in the ledger only after a genuine
                  CONFIRMED callback.
                </p>
                <button
                  onClick={submitStk}
                  disabled={busy !== null || !stkForm.phone || !stkForm.amount}
                  className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors shrink-0"
                >
                  {busy === 'stk' ? <RefreshCw size={13} className="animate-spin" /> : <Smartphone size={13} />}
                  Send STK Push
                </button>
              </div>
              {stkResult !== null && (
                <div className="rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-2">
                  <div className="text-[10px] font-semibold uppercase text-[#54657E] mb-1">Raw server response</div>
                  <pre className="text-[10px] text-[#334155] whitespace-pre-wrap break-words font-mono">
                    {JSON.stringify(stkResult, null, 2)}
                  </pre>
                </div>
              )}
            </div>
          </div>

          {/* Transactions list */}
          <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
            <div className="px-4 py-3 flex items-center justify-between border-b border-[#D8E2EC] bg-[#F8FAFC]">
              <div className="flex items-center gap-2">
                <CircleDollarSign size={15} className="text-[#00B3C8]" />
                <span className="text-xs font-bold uppercase tracking-wide text-[#334155]">
                  M-Pesa Transactions
                </span>
              </div>
              <button
                onClick={fetchMpesa}
                disabled={mpesaLoading}
                className="inline-flex items-center gap-1.5 rounded-md bg-white border border-[#D8E2EC] text-[#334155] px-3 py-1.5 text-xs font-semibold hover:bg-[#E8EEF5] disabled:opacity-40 cursor-pointer transition-colors"
              >
                <RefreshCw size={13} className={mpesaLoading ? 'animate-spin' : ''} /> Refresh
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-xs">
                <thead className="bg-[#1B2436] text-white select-none">
                  <tr>
                    <th className="px-4 py-2.5 font-semibold">Created</th>
                    <th className="px-4 py-2.5 font-semibold">Type</th>
                    <th className="px-4 py-2.5 font-semibold">Receipt</th>
                    <th className="px-4 py-2.5 font-semibold">Phone</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Amount</th>
                    <th className="px-4 py-2.5 font-semibold text-center">Status</th>
                    <th className="px-4 py-2.5 font-semibold">Result</th>
                    <th className="px-4 py-2.5 font-semibold">Account Ref</th>
                    <th className="px-4 py-2.5 font-semibold text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-[#D8E2EC]">
                  {mpesaLoading ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-xs text-[#64748B]">
                        <RefreshCw size={18} className="animate-spin mx-auto mb-2" /> Loading transactions...
                      </td>
                    </tr>
                  ) : mpesaTxns.length === 0 ? (
                    <tr>
                      <td colSpan={9} className="py-12 text-center text-xs text-[#64748B]">
                        <Smartphone size={26} className="mx-auto mb-2 text-[#94A3B8]" />
                        No M-Pesa transactions recorded.
                      </td>
                    </tr>
                  ) : (
                    mpesaTxns.map((txn) => {
                      const cancelled1032 = txn.resultCode === '1032';
                      return (
                        <tr key={txn.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                            {fmtDateTime(txn.createdAt)}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#334155]">{txn.transactionType}</td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#0F172A]">
                            {txn.mpesaReceiptNumber || '—'}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                            {txn.phoneNumber || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right font-mono font-bold text-[#0F172A]">
                            {fmtMoney(txn.amount, txn.currency)}
                          </td>
                          <td className="px-4 py-2.5 text-center">
                            <div className="flex flex-col items-center gap-0.5">
                              {mpesaStatusBadge(txn.status)}
                              {cancelled1032 && (
                                <span className="text-[9px] font-bold text-red-700">1032 cancelled</span>
                              )}
                            </div>
                          </td>
                          <td className="px-4 py-2.5 text-[11px] text-[#54657E]">
                            {txn.resultCode ? (
                              <span className={cancelled1032 ? 'text-red-700 font-semibold' : ''}>
                                {txn.resultCode}
                                {txn.resultDesc ? ` · ${txn.resultDesc}` : ''}
                              </span>
                            ) : (
                              '—'
                            )}
                          </td>
                          <td className="px-4 py-2.5 font-mono text-[11px] text-[#54657E]">
                            {txn.accountReference || '—'}
                          </td>
                          <td className="px-4 py-2.5 text-right">
                            {txn.status === 'CONFIRMED' && !txn.customerPaymentId ? (
                              <button
                                onClick={() => {
                                  setLinkPaymentId('');
                                  setLinkModal(txn);
                                  setNotice(null);
                                }}
                                disabled={busy !== null}
                                className="inline-flex items-center gap-1 px-2 py-1 rounded text-[10px] bg-[#E8EEF5] text-[#1B2436] hover:bg-[#D8E2EC] font-medium disabled:opacity-40 cursor-pointer"
                              >
                                <Link2 size={11} /> Link
                              </button>
                            ) : txn.customerPaymentId ? (
                              <span className="text-[10px] text-emerald-700 font-mono">Linked</span>
                            ) : (
                              <span className="text-[10px] text-[#94A3B8]">—</span>
                            )}
                          </td>
                        </tr>
                      );
                    })
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* ------------------------------- Import modal ------------------------------- */}
      <Modal
        isOpen={importOpen}
        onClose={() => setImportOpen(false)}
        title="Import Bank Statement"
        description={`Account: ${selectedAccount?.name ?? '—'}. CSV format: date,description,reference,debit,credit.`}
        maxWidth="xl"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Statement From <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="date"
                value={importForm.statementFrom}
                onChange={(e) => setImportForm((f) => ({ ...f, statementFrom: e.target.value }))}
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Statement To <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="date"
                value={importForm.statementTo}
                onChange={(e) => setImportForm((f) => ({ ...f, statementTo: e.target.value }))}
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Opening Balance <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                value={importForm.openingBalance}
                onChange={(e) => setImportForm((f) => ({ ...f, openingBalance: e.target.value }))}
                placeholder="0.00"
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Closing Balance <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="number"
                step="0.01"
                value={importForm.closingBalance}
                onChange={(e) => setImportForm((f) => ({ ...f, closingBalance: e.target.value }))}
                placeholder="0.00"
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
              CSV File
            </label>
            <input
              type="file"
              accept=".csv,text/csv"
              onChange={handleImportFile}
              className="block w-full text-xs text-[#54657E] file:mr-3 file:rounded-md file:border-0 file:bg-[#00B3C8] file:px-3 file:py-1.5 file:text-white file:text-xs file:font-semibold hover:file:bg-[#009DB0] file:cursor-pointer cursor-pointer"
            />
          </div>

          <div>
            <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
              Or paste CSV content <span className="text-[#E03616]">*</span>
            </label>
            <textarea
              rows={6}
              value={importForm.content}
              onChange={(e) => setImportForm((f) => ({ ...f, content: e.target.value }))}
              placeholder={'date,description,reference,debit,credit\n2026-01-05,Customer payment,INV-001,0,15000.00'}
              className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-2 text-[11px] font-mono focus:border-[#00B3C8] focus:outline-none"
            />
          </div>

          <div className="rounded-lg bg-[#F8FAFC] border border-[#D8E2EC] px-3 py-2 text-[10px] text-[#54657E] flex items-start gap-1.5">
            <Info size={12} className="mt-0.5 shrink-0" />
            A statement file with identical content (SHA-256 hash) is rejected as a duplicate import.
          </div>

          <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
            <Button variant="outline" size="sm" onClick={() => setImportOpen(false)}>
              Cancel
            </Button>
            <button
              onClick={submitImport}
              disabled={
                busy !== null ||
                !importForm.statementFrom ||
                !importForm.statementTo ||
                !importForm.content
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
            >
              {busy === 'import' ? <RefreshCw size={13} className="animate-spin" /> : <Upload size={13} />}
              Import
            </button>
          </div>
        </div>
      </Modal>

      {/* ---------------------------- Reconciliation modal ---------------------------- */}
      <Modal
        isOpen={reconOpen}
        onClose={() => setReconOpen(false)}
        title="New Reconciliation"
        description={`Account: ${selectedAccount?.name ?? '—'}. A draft is created and GL closing is computed by the server.`}
        maxWidth="lg"
      >
        <div className="space-y-3 text-xs">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Period Start <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="date"
                value={reconForm.periodStart}
                onChange={(e) => setReconForm((f) => ({ ...f, periodStart: e.target.value }))}
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Period End <span className="text-[#E03616]">*</span>
              </label>
              <input
                type="date"
                value={reconForm.periodEnd}
                onChange={(e) => setReconForm((f) => ({ ...f, periodEnd: e.target.value }))}
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
          </div>
          <div>
            <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
              Statement Closing Balance <span className="text-[#E03616]">*</span>
            </label>
            <input
              type="number"
              step="0.01"
              value={reconForm.statementClosingBalance}
              onChange={(e) => setReconForm((f) => ({ ...f, statementClosingBalance: e.target.value }))}
              placeholder="0.00"
              className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs focus:border-[#00B3C8] focus:outline-none"
            />
          </div>
          <div className="rounded-lg bg-[#F8FAFC] border border-[#D8E2EC] px-3 py-2 text-[10px] text-[#54657E] flex items-start gap-1.5">
            <Info size={12} className="mt-0.5 shrink-0" />
            The server computes the GL closing balance and the difference. A reconciliation can only be
            finalized once the difference is zero, and the preparer cannot self-approve.
          </div>
          <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
            <Button variant="outline" size="sm" onClick={() => setReconOpen(false)}>
              Cancel
            </Button>
            <button
              onClick={submitReconciliation}
              disabled={
                busy !== null ||
                !reconForm.periodStart ||
                !reconForm.periodEnd ||
                !reconForm.statementClosingBalance
              }
              className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
            >
              {busy === 'recon-create' ? <RefreshCw size={13} className="animate-spin" /> : <Plus size={13} />}
              Create Draft
            </button>
          </div>
        </div>
      </Modal>

      {/* ------------------------------ Finalize modal ------------------------------ */}
      {finalizeModal && (
        <Modal
          isOpen={true}
          onClose={() => setFinalizeModal(null)}
          title="Finalize Reconciliation"
          description="This is a signed statement about the ledger and is audited."
          maxWidth="md"
        >
          <div className="space-y-4 text-xs">
            <div className="rounded-lg bg-amber-50 border border-amber-200 px-4 py-3 text-amber-800 flex items-start gap-2">
              <AlertTriangle size={14} className="mt-0.5 shrink-0" />
              <span>
                Finalize the reconciliation for {fmtDate(finalizeModal.periodStart)} →{' '}
                {fmtDate(finalizeModal.periodEnd)}? The server re-checks that the bank statement and ledger agree
                before signing off.
              </span>
            </div>
            <div className="grid grid-cols-3 gap-2">
              <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#D8E2EC]">
                <div className="text-[10px] font-semibold uppercase text-[#54657E]">Statement Closing</div>
                <div className="font-bold text-[#0F172A] mt-0.5 font-mono">
                  {fmtMoney(finalizeModal.statementClosingBalance, currency)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#D8E2EC]">
                <div className="text-[10px] font-semibold uppercase text-[#54657E]">GL Closing</div>
                <div className="font-bold text-[#0F172A] mt-0.5 font-mono">
                  {fmtMoney(finalizeModal.glClosingBalance, currency)}
                </div>
              </div>
              <div className="p-2.5 rounded-lg bg-[#F8FAFC] border border-[#D8E2EC]">
                <div className="text-[10px] font-semibold uppercase text-[#54657E]">Difference</div>
                <div className="font-bold text-[#0F172A] mt-0.5 font-mono">
                  {fmtMoney(finalizeModal.difference, currency)}
                </div>
              </div>
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
              <Button variant="outline" size="sm" onClick={() => setFinalizeModal(null)}>
                Cancel
              </Button>
              <button
                onClick={confirmFinalize}
                disabled={busy !== null}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
              >
                {busy === `finalize-${finalizeModal.id}` ? (
                  <RefreshCw size={13} className="animate-spin" />
                ) : (
                  <CheckCircle2 size={13} />
                )}
                Finalize
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* ------------------------------- Match modal ------------------------------- */}
      {matchModal && (
        <Modal
          isOpen={true}
          onClose={() => setMatchModal(null)}
          title={`Match Statement Line #${matchModal.lineNumber}`}
          description={`${matchModal.description} · ${fmtDate(matchModal.valueDate)}`}
          maxWidth="md"
        >
          <div className="space-y-3 text-xs">
            <div className="rounded-lg bg-[#F8FAFC] border border-[#D8E2EC] px-3 py-2 flex items-center justify-between">
              <span className="text-[#54657E]">Amount</span>
              <span className="font-mono font-bold text-[#0F172A]">
                {Number(matchModal.debit) > 0
                  ? `Debit ${fmtNum(matchModal.debit)}`
                  : `Credit ${fmtNum(matchModal.credit)}`}
              </span>
            </div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Payment ID (customer / supplier payment)
              </label>
              <input
                type="text"
                value={matchTarget.paymentId}
                onChange={(e) => setMatchTarget((t) => ({ ...t, paymentId: e.target.value, journalId: '' }))}
                placeholder="Payment UUID"
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs font-mono focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div className="text-center text-[10px] text-[#94A3B8] uppercase font-semibold">or</div>
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Journal ID
              </label>
              <input
                type="text"
                value={matchTarget.journalId}
                onChange={(e) => setMatchTarget((t) => ({ ...t, journalId: e.target.value, paymentId: '' }))}
                placeholder="Journal entry UUID"
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs font-mono focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div className="rounded-lg bg-[#F8FAFC] border border-[#D8E2EC] px-3 py-2 text-[10px] text-[#54657E] flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" />
              The match API accepts a payment ID or a journal ID only; it does not accept a free-text reason.
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
              <Button variant="outline" size="sm" onClick={() => setMatchModal(null)}>
                Cancel
              </Button>
              <button
                onClick={submitMatch}
                disabled={busy !== null || (!matchTarget.paymentId && !matchTarget.journalId)}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
              >
                {busy === `match-${matchModal.id}` ? (
                  <RefreshCw size={13} className="animate-spin" />
                ) : (
                  <Link2 size={13} />
                )}
                Match
              </button>
            </div>
          </div>
        </Modal>
      )}

      {/* -------------------------------- Link modal -------------------------------- */}
      {linkModal && (
        <Modal
          isOpen={true}
          onClose={() => {
            setLinkModal(null);
            setLinkPaymentId('');
          }}
          title="Link M-Pesa Transaction to Payment"
          description={`Receipt ${linkModal.mpesaReceiptNumber || '—'} · ${fmtMoney(linkModal.amount, linkModal.currency)}`}
          maxWidth="md"
        >
          <div className="space-y-3 text-xs">
            <div>
              <label className="block text-[10px] font-semibold uppercase text-[#54657E] mb-1">
                Customer Payment ID
              </label>
              <input
                type="text"
                value={linkPaymentId}
                onChange={(e) => setLinkPaymentId(e.target.value)}
                placeholder="Payment UUID"
                className="w-full rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-3 py-1.5 text-xs font-mono focus:border-[#00B3C8] focus:outline-none"
              />
            </div>
            <div className="rounded-lg bg-[#F8FAFC] border border-[#D8E2EC] px-3 py-2 text-[10px] text-[#54657E] flex items-start gap-1.5">
              <Info size={12} className="mt-0.5 shrink-0" />
              Only a CONFIRMED transaction can be linked, and the payment amount must match the M-Pesa amount
              exactly.
            </div>
            <div className="flex justify-end gap-2 pt-2 border-t border-[#D8E2EC]">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setLinkModal(null);
                  setLinkPaymentId('');
                }}
              >
                Cancel
              </Button>
              <button
                onClick={submitLink}
                disabled={busy !== null || !linkPaymentId}
                className="inline-flex items-center gap-1.5 rounded-md bg-[#00B3C8] text-white px-4 py-1.5 text-xs font-semibold hover:bg-[#009DB0] disabled:opacity-40 disabled:pointer-events-none cursor-pointer transition-colors"
              >
                {busy === `link-${linkModal.id}` ? (
                  <RefreshCw size={13} className="animate-spin" />
                ) : (
                  <Link2 size={13} />
                )}
                Link
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

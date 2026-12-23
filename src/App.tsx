/**
 * INNOWIT ONE WORKSPACE — Implementation Phase 1
 * Core Scaffolding, Database Kernel, Design Tokens & Global App Shell
 *
 * @license Apache-2.0
 */

import React, { useState, useMemo, useEffect, useCallback } from 'react';
import { AlertTriangle, Loader2, RefreshCw } from 'lucide-react';
import { Sidebar } from '@/components/shell/Sidebar';
import { TopBar } from '@/components/shell/TopBar';
import { CommandPalette } from '@/components/shell/CommandPalette';
import { RoleSwitcherModal } from '@/components/shell/RoleSwitcherModal';
import { ChartOfAccountsView } from '@/components/views/ChartOfAccountsView';
import { JournalEntriesView } from '@/components/views/JournalEntriesView';
import { EtimsView } from '@/components/views/EtimsView';
import { CustomersView } from '@/components/views/CustomersView';
import { CrmView } from '@/components/views/CrmView';
import { InventoryView } from '@/components/views/InventoryView';
import { CollaborationView } from '@/components/views/CollaborationView';
import { RbacMatrixView } from '@/components/views/RbacMatrixView';
import { ForbiddenNotice } from '@/components/views/ForbiddenNotice';
import { InvoicesView } from '@/components/accounting/InvoicesView';
import { FinancialReportsView } from '@/components/accounting/FinancialReportsView';
import { SupplierBillsView } from '@/components/accounting/SupplierBillsView';
import { FiscalPeriodsView } from '@/components/accounting/FiscalPeriodsView';
import { TaxCodesView } from '@/components/accounting/TaxCodesView';
import { FxRatesView } from '@/components/accounting/FxRatesView';
import { AccountingReportsView } from '@/components/accounting/AccountingReportsView';
import { ChartOfAccountsApiView } from '@/components/accounting/ChartOfAccountsApiView';
import { JournalEntriesApiView } from '@/components/accounting/JournalEntriesApiView';
import { InvoicesApiView } from '@/components/accounting/InvoicesApiView';
import { ProcurementView } from '@/components/views/ProcurementView';
import { SalesFulfillmentView } from '@/components/views/SalesFulfillmentView';
import { SalesReturnsView } from '@/components/views/SalesReturnsView';
import { BudgetsView } from '@/components/accounting/BudgetsView';
import { BankReconciliationView } from '@/components/accounting/BankReconciliationView';
import { HrPayrollView } from '@/components/views/HrPayrollView';
import { AttendanceView } from '@/components/views/AttendanceView';
import { LeaveView } from '@/components/views/LeaveView';
import { ExecutiveBiView } from '@/components/views/ExecutiveBiView';
import { WorkflowAutomationsView } from '@/components/views/WorkflowAutomationsView';
import { AuditLogsView } from '@/components/views/AuditLogsView';
import { Phase8HardeningView } from '@/components/views/Phase8HardeningView';
import { ProductionSwitchModal } from '@/components/etims/ProductionSwitchModal';
import { StarterDashboardView } from '@/components/tiers/StarterDashboardView';
import { StarterPosView } from '@/components/tiers/StarterPosView';
import { StarterReportsView } from '@/components/tiers/StarterReportsView';
import { StarterSettingsView } from '@/components/tiers/StarterSettingsView';
import { GrowthDashboardView } from '@/components/tiers/GrowthDashboardView';
import { GrowthOrdersView } from '@/components/tiers/GrowthOrdersView';
import { BusinessAssistantView } from '@/components/tiers/BusinessAssistantView';
import { EnterpriseDashboardView } from '@/components/tiers/EnterpriseDashboardView';
import { PRODUCT_TIERS, loadProductTier, saveProductTier, isPathAllowedInTier } from '@/modules/tier/config';
import { loadAuditLogs, logAuditEntry } from '@/modules/audit/store';
import {
  SEED_CUSTOMERS,
  SEED_CONTACTS,
  SEED_DEALS,
  SEED_TASKS,
  SEED_SALES_REPS,
  SEED_ACTIVITY_LOGS,
} from '@/data/crmSeed';
import {
  loadAirGapStatus,
  lockSandboxAirGap,
  validateOutboundTransmission,
  KRA_ENDPOINTS,
} from '@/modules/etims/airgap';
import { resetWorkspaceDemoData, getBaselineKernelState } from '@/modules/seed/reset';
import {
  loadAutomationRules,
  saveAutomationRules,
  loadAutomationLogs,
  loadNotifications,
  saveNotifications,
  executeAutomationsEngine,
} from '@/modules/automation/store';

import {
  DEFAULT_BRANCHES,
  DEFAULT_ACCOUNTS,
  DEFAULT_JOURNAL_ENTRIES,
  DEFAULT_ETIMS_RECORDS,
  DEFAULT_CUSTOMERS,
  DEFAULT_PRODUCTS,
  SEED_USERS,
} from '@/data/kernel';
import { SEED_INVOICES } from '@/data/accountingSeed';
import {
  DEFAULT_ETIMS_CONFIG,
  SEED_ETIMS_QUEUE,
  SEED_CREDIT_NOTES,
  serializeKraEtimsPayload,
  serializeKraResponse,
} from '@/data/etimsSeed';
import {
  Branch,
  UserSessionPayload,
  Account,
  JournalEntry,
  JournalLine,
  EtimsRecord,
  CustomerRecord,
  ProductRecord,
  InvoiceRecord,
  PaymentRecord,
  SystemModule,
  WarehouseRecord,
  StockMovementRecord,
  FixedAssetRecord,
  PurchaseOrderRecord,
  GoodsReceiptNoteRecord,
  SupplierRecord,
  SupplierBillRecord,
  SalesOrderRecord,
  PayrollRunRecord,
  EmployeeRecord,
  LeaveRequestRecord,
  EtimsQueueItem,
  EtimsConfigurationRecord,
  CreditNoteRecord,
  AuditLogRecord,
  AutomationRule,
  AutomationExecutionLog,
  SystemNotification,
  ProductTier,
  DealRecord,
  DepartmentRecord,
  AttendanceRecord,
  PayslipRecord,
  QuotationRecord,
} from '@/types';
import { canViewModule } from '@/modules/auth/rbac';
import { SignInView } from '@/components/auth/SignInView';
import { apiClient, setUnauthorizedHandler, setApiBaseUrl } from '@/services/api/apiClient';
import { useFullscreenShortcut } from '@/hooks/useFullscreenShortcut';
import {
  AuthSession,
  activateSession,
  deactivateSession,
  defaultLandingRoute,
  isAccessTokenExpired,
  loadStoredSession,
  toUserSessionPayload,
} from '@/services/auth/session';

// ERP API hooks
import {
  useInventoryCatalog,
  useWarehouses,
  useStockLevels,
  useStockMovements,
  useCreateStockMovement,
  useTransferStock,
  useCreateProduct,
  useCreateWarehouse,
  usePurchaseOrders,
  useSuppliers,
  useGRNs,
  useCreatePurchaseOrder,
  useApprovePurchaseOrder,
  useCreateSupplier,
  useCreateGRN,
  useApproveGRN,
  useSalesOrders,
  useCreateSalesOrder,
  useDepartments,
  useEmployees,
  usePayrollRuns,
  useCreateEmployee,
  useCreatePayrollRun,
  useCreatePayslips,
  useApprovePayrollRun,
} from '@/modules/erp/useErpApi';

/**
 * Payroll UI records store the month as a display name ("November") while the
 * authoritative backend contract requires a 1-12 integer. Map explicitly rather
 * than relying on implicit coercion.
 */
const PAYROLL_MONTH_NUMBER: Record<string, number> = {
  january: 1,
  february: 2,
  march: 3,
  april: 4,
  may: 5,
  june: 6,
  july: 7,
  august: 8,
  september: 9,
  october: 10,
  november: 11,
  december: 12,
};

function toPayrollMonthNumber(month: string): number {
  const normalized = month.trim().toLowerCase();
  if (PAYROLL_MONTH_NUMBER[normalized]) return PAYROLL_MONTH_NUMBER[normalized];
  const parsed = Number(month);
  return Number.isInteger(parsed) && parsed >= 1 && parsed <= 12 ? parsed : 1;
}

type AuthPhase = 'restoring' | 'signed-out' | 'signed-in';
type BackendPhase = 'starting' | 'ready' | 'failed';

export default function App() {
  // DEF-017: F11 toggles native fullscreen; Escape leaves it (never stealing
  // Escape from inputs or open dialogs).
  useFullscreenShortcut();

  // Product tier selector is local presentation/navigation state; RBAC remains independent.
  const [productTier, setProductTier] = useState<ProductTier>(() => loadProductTier());
  const [currentPath, setCurrentPath] = useState<string>(() => PRODUCT_TIERS[loadProductTier()].defaultPath);
  const [sidebarCollapsed, setSidebarCollapsed] = useState<boolean>(() =>
    typeof window !== 'undefined' ? window.innerWidth < 1024 : false
  );

  const handleSelectTier = useCallback((tier: ProductTier) => {
    setProductTier(tier);
    saveProductTier(tier);
    setCurrentPath(PRODUCT_TIERS[tier].defaultPath);
  }, []);

  const handleNavigate = useCallback((path: string) => {
    setCurrentPath(isPathAllowedInTier(productTier, path) ? path : PRODUCT_TIERS[productTier].defaultPath);
  }, [productTier]);

  useEffect(() => {
    if (!isPathAllowedInTier(productTier, currentPath)) {
      setCurrentPath(PRODUCT_TIERS[productTier].defaultPath);
    }
  }, [productTier, currentPath]);

  // AGY-010: collapse the sidebar by default on tablet/mobile (<1024px) so the
  // 256px expanded sidebar never squeezes main content on narrow screens. Desktop
  // (>=1024px) keeps the expanded w-64 shell contract (DEF-013). Re-evaluate on
  // resize so a window dragged across breakpoints stays usable.
  useEffect(() => {
    const update = () => setSidebarCollapsed(window.innerWidth < 1024);
    update();
    window.addEventListener('resize', update);
    return () => window.removeEventListener('resize', update);
  }, []);

  // Shell Modals
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [isCommandPaletteOpen, setIsCommandPaletteOpen] = useState(false);
  const [isRoleSwitcherOpen, setIsRoleSwitcherOpen] = useState(false);
  const [isTopBarProdModalOpen, setIsTopBarProdModalOpen] = useState(false);

  // Operational Context
  const [branches] = useState<Branch[]>(DEFAULT_BRANCHES);
  const [activeBranch, setActiveBranch] = useState<Branch>(DEFAULT_BRANCHES[0]);
  const [currentUser, setCurrentUser] = useState<UserSessionPayload>(SEED_USERS[0]); // populated by the authenticated session
  const [isSandbox, setIsSandbox] = useState<boolean>(() => loadAirGapStatus().environment === 'SANDBOX');

  // Authentication + startup readiness (DEF-005 / DEF-006)
  const [authPhase, setAuthPhase] = useState<AuthPhase>('restoring');
  const [authNotice, setAuthNotice] = useState<string | null>(null);
  const [backendPhase, setBackendPhase] = useState<BackendPhase>('starting');
  const [backendError, setBackendError] = useState<string | null>(null);
  const [startupAttempt, setStartupAttempt] = useState(0);

  const completeSignIn = useCallback((session: AuthSession) => {
    activateSession(session);
    setCurrentUser(toUserSessionPayload(session.user));
    setCurrentPath(defaultLandingRoute(session.user.role));
    setAuthNotice(null);
    setAuthPhase('signed-in');
  }, []);

  const signOut = useCallback((notice?: string) => {
    deactivateSession();
    setAuthNotice(notice ?? null);
    setAuthPhase('signed-out');
  }, []);

  // A 401 from any non-auth endpoint means the session is no longer valid:
  // return to the sign-in flow instead of staying on a dead protected page.
  useEffect(() => {
    setUnauthorizedHandler(() => {
      signOut('Your session expired. Please sign in again.');
    });
    return () => setUnauthorizedHandler(null);
  }, [signOut]);

  // Restore a persisted session on launch. Expired or rejected sessions fall
  // back to sign-in rather than silently rendering a protected module.
  useEffect(() => {
    let cancelled = false;
    const stored = loadStoredSession();

    if (!stored) {
      setAuthPhase('signed-out');
      return;
    }

    if (isAccessTokenExpired(stored.accessToken)) {
      deactivateSession();
      setAuthNotice('Your previous session expired. Please sign in again.');
      setAuthPhase('signed-out');
      return;
    }

    activateSession(stored);
    setCurrentUser(toUserSessionPayload(stored.user));
    setCurrentPath(defaultLandingRoute(stored.user.role));
    setAuthPhase('signed-in');

    // Validate the token against the local backend; drop to sign-in on 401.
    apiClient
      .getCurrentUser()
      .then((res) => {
        if (cancelled || !res?.user) return;
        const refreshed: AuthSession = {
          ...stored,
          user: { ...stored.user, ...res.user } as AuthSession['user'],
        };
        activateSession(refreshed);
        setCurrentUser(toUserSessionPayload(refreshed.user));
      })
      .catch((err: any) => {
        if (cancelled) return;
        if (err?.status === 401) {
          signOut('Your session expired. Please sign in again.');
        }
        // Any other failure keeps the existing session; API calls surface the
        // real error rather than masking it.
      });

    return () => {
      cancelled = true;
    };
  }, [signOut]);

  // Backend readiness gate: never fire module requests before the sidecar has
  // initialized PostgreSQL, migrations and the HTTP API (DEF-006).
  useEffect(() => {
    let mounted = true;
    let unlistenReady: (() => void) | undefined;
    let unlistenError: (() => void) | undefined;

    const init = async () => {
      try {
        const { listen } = await import('@tauri-apps/api/event');
        const { invoke } = await import('@tauri-apps/api/core');

        unlistenReady = await listen('backend-ready', () => {
          if (!mounted) return;
          setBackendPhase('ready');
          setBackendError(null);
        });
        unlistenError = await listen<{ message?: string }>('backend-error', (event) => {
          if (!mounted) return;
          setBackendPhase('failed');
          setBackendError(event.payload?.message || 'Local services failed to start.');
        });

        try {
          const status = await invoke<{
            phase?: string;
            ready?: boolean;
            error?: string | null;
            backend?: { public_api_url?: string };
          }>('get_startup_status');
          if (!mounted) return;
          if (status?.ready) {
            if (status.backend?.public_api_url) {
              setApiBaseUrl(status.backend.public_api_url);
            }
            setBackendPhase('ready');
          } else if (status?.phase === 'failed') {
            setBackendPhase('failed');
            setBackendError(status.error || 'Local services failed to start.');
          }
        } catch {
          // Command unavailable on older binaries: assume ready once IPC works.
          if (mounted) setBackendPhase('ready');
        }
      } catch {
        // Not running under Tauri (browser/dev server): API base comes from env.
        if (mounted) setBackendPhase('ready');
      }
    };

    init();

    return () => {
      mounted = false;
      unlistenReady?.();
      unlistenError?.();
    };
  }, [startupAttempt]);

  const retryStartup = useCallback(async () => {
    setBackendError(null);
    setBackendPhase('starting');
    setStartupAttempt((n) => n + 1);
    try {
      const { invoke } = await import('@tauri-apps/api/core');
      await invoke('trigger_startup_sequence');
    } catch (err: any) {
      setBackendPhase('failed');
      setBackendError(err?.message || 'Retry failed. Restart the application.');
    }
  }, []);

  // Kernel State Stores
  const [accounts, setAccounts] = useState<Account[]>(DEFAULT_ACCOUNTS);
  const [journalEntries, setJournalEntries] = useState<JournalEntry[]>(DEFAULT_JOURNAL_ENTRIES);
  const [invoices, setInvoices] = useState<InvoiceRecord[]>(SEED_INVOICES);
  const [etimsRecords, setEtimsRecords] = useState<EtimsRecord[]>(DEFAULT_ETIMS_RECORDS);
  const [customers, setCustomers] = useState<CustomerRecord[]>(SEED_CUSTOMERS);
  const [deals, setDeals] = useState<DealRecord[]>(SEED_DEALS);
  const [products, setProducts] = useState<ProductRecord[]>(DEFAULT_PRODUCTS);

  // eTIMS Compliance Engine State (Phase 6)
  const [etimsConfig, setEtimsConfig] = useState<EtimsConfigurationRecord>(DEFAULT_ETIMS_CONFIG);
  const [etimsQueue, setEtimsQueue] = useState<EtimsQueueItem[]>(SEED_ETIMS_QUEUE);
  const [creditNotes, setCreditNotes] = useState<CreditNoteRecord[]>(SEED_CREDIT_NOTES);

  // Phase 7: Business Intelligence, Automation & System Services
  const [auditLogs, setAuditLogs] = useState<AuditLogRecord[]>(() => loadAuditLogs());
  const [automationRules, setAutomationRules] = useState<AutomationRule[]>(() => loadAutomationRules());
  const [automationLogs, setAutomationLogs] = useState<AutomationExecutionLog[]>(() => loadAutomationLogs());
  const [notifications, setNotifications] = useState<SystemNotification[]>(() => loadNotifications());

  // Phase 7 Automation & Event Bus Handlers
  const handleRunAutomations = () => {
    const result = executeAutomationsEngine({
      products,
      invoices,
      deals,
      purchaseOrders: purchaseOrders.data,
      etimsQueue,
      payrollRuns: payrollRuns.data,
      currentUser,
    });
    setAutomationLogs(result.logs);
    setNotifications(result.newNotifications);
    setAuditLogs(loadAuditLogs());
  };

  const handleToggleRule = (ruleId: string) => {
    setAutomationRules((prev) => {
      const updated = prev.map((r) =>
        r.id === ruleId ? { ...r, isActive: !r.isActive } : r
      );
      saveAutomationRules(updated);

      const target = updated.find((r) => r.id === ruleId);
      logAuditEntry({
        userId: currentUser.userId,
        userFullName: currentUser.fullName,
        userRole: currentUser.role,
        action: 'UPDATE',
        entityType: 'AutomationRule',
        entityId: ruleId,
        entityName: target?.name,
        changes: { isActive: target?.isActive },
      });
      setAuditLogs(loadAuditLogs());
      return updated;
    });
  };

  const handleDeleteRule = (rule: AutomationRule) => {
    // System-managed rules are owned by the automation backend and the API
    // refuses their deletion (403 SYSTEM_RULE_CANNOT_DELETE); mirror that here.
    if (rule.systemKey) return;

    setAutomationRules((prev) => {
      const updated = prev.filter((r) => r.id !== rule.id);
      saveAutomationRules(updated);

      logAuditEntry({
        userId: currentUser.userId,
        userFullName: currentUser.fullName,
        userRole: currentUser.role,
        action: 'DELETE',
        entityType: 'AutomationRule',
        entityId: rule.id,
        entityName: rule.name,
        changes: { deleted: { name: rule.name, trigger: rule.trigger } },
      });
      setAuditLogs(loadAuditLogs());
      return updated;
    });
  };

  const handleCreateRule = (newRule: AutomationRule) => {    setAutomationRules((prev) => {
      const updated = [newRule, ...prev];
      saveAutomationRules(updated);

      logAuditEntry({
        userId: currentUser.userId,
        userFullName: currentUser.fullName,
        userRole: currentUser.role,
        action: 'CREATE',
        entityType: 'AutomationRule',
        entityId: newRule.id,
        entityName: newRule.name,
        changes: { initial: newRule },
      });
      setAuditLogs(loadAuditLogs());
      return updated;
    });
  };

  const handleClearNotifications = () => {
    const updated = notifications.map((n) => ({ ...n, read: true }));
    setNotifications(updated);
    saveNotifications(updated);
  };

  // ============================================================
  // ERP API-Backed Data Layer (Phase 5) — Replaces localStorage erpState
  // ============================================================

  // Inventory data
  const productsCatalog = useInventoryCatalog();
  const warehouses = useWarehouses();
  const stockLevels = useStockLevels();
  const stockMovements = useStockMovements();
  const createStockMovement = useCreateStockMovement();
  const transferStockMutation = useTransferStock();
  const createProductMutation = useCreateProduct();
  const createWarehouseMutation = useCreateWarehouse();

  // Procurement data
  const purchaseOrders = usePurchaseOrders();
  const suppliers = useSuppliers();
  const grns = useGRNs();
  const createPurchaseOrderMutation = useCreatePurchaseOrder();
  const approvePurchaseOrderMutation = useApprovePurchaseOrder();
  const createSupplierMutation = useCreateSupplier();
  const createGRNMutation = useCreateGRN();
  const approveGRNMutation = useApproveGRN();
  const salesOrders = useSalesOrders();
  const createSalesOrderMutation = useCreateSalesOrder();

  // HR/Payroll data
  const departments = useDepartments();
  const employees = useEmployees();
  const payrollRuns = usePayrollRuns();
  const createEmployeeMutation = useCreateEmployee();
  const createPayrollRunMutation = useCreatePayrollRun();
  const createPayslipsMutation = useCreatePayslips();
  const approvePayrollRunMutation = useApprovePayrollRun();

  // DEF-014: Refetch ERP/HR hooks once the backend sidecar is ready and the user is authenticated.
  useEffect(() => {
    if (backendPhase !== 'ready' || authPhase !== 'signed-in') return;
    void productsCatalog.refetch();
    void warehouses.refetch();
    void stockLevels.refetch();
    void stockMovements.refetch();
    void purchaseOrders.refetch();
    void suppliers.refetch();
    void grns.refetch();
    void salesOrders.refetch();
    void departments.refetch();
    void employees.refetch();
    void payrollRuns.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [backendPhase, authPhase]);

  // Handlers for state updates
  const handleAddAccount = (newAcc: Account) => {
    setAccounts((prev) => [newAcc, ...prev]);
    logAuditEntry({
      userId: currentUser.userId,
      userFullName: currentUser.fullName,
      userRole: currentUser.role,
      action: 'CREATE',
      entityType: 'Account',
      entityId: newAcc.id,
      entityName: `${newAcc.accountNumber} - ${newAcc.name}`,
      changes: { account: newAcc },
    });
    setAuditLogs(loadAuditLogs());
  };

  // Inventory mutations — API-backed
  const handlePostStockAdjustment = async (
    movement: StockMovementRecord,
    journalEntry: JournalEntry,
    updatedProduct: ProductRecord
  ) => {
    try {
      // 1. Create stock movement via API
      await createStockMovement.execute({
        productId: movement.productId,
        warehouseId: movement.warehouseId,
        movementType: movement.movementType as 'RECEIPT' | 'ISSUE' | 'ADJUSTMENT' | 'RETURN',
        quantity: Math.abs(movement.quantity),
        unitCost: movement.unitCostKes,
        referenceDocument: movement.referenceDocument,
        notes: movement.reason,
      });
      // 2. Post balancing GL journal entry
      handleAddJournalEntry(journalEntry);
      // 3. Update product catalog stock (optimistic)
      setProducts((prev) =>
        prev.map((p) => (p.id === updatedProduct.id ? updatedProduct : p))
      );
      // 4. Refetch inventory data to reconcile with server
      stockMovements.refetch();
      stockLevels.refetch();
      productsCatalog.refetch();
    } catch (err) {
      console.error('Failed to post stock adjustment:', err);
      throw err;
    }
  };

  const handleTransferStock = async (movements: StockMovementRecord[]) => {
    try {
      if (movements.length !== 2) throw new Error('Transfer requires exactly 2 movements (out + in)');
      const out = movements[0];
      const inn = movements[1];
      await transferStockMutation.execute({
        productId: out.productId,
        fromWarehouseId: out.warehouseId,
        toWarehouseId: inn.warehouseId,
        quantity: Math.abs(out.quantity),
        unitCost: out.unitCostKes,
        referenceDocument: out.referenceDocument,
        notes: out.reason,
      });
      // Refetch to reconcile
      stockMovements.refetch();
      stockLevels.refetch();
      productsCatalog.refetch();
    } catch (err) {
      console.error('Failed to transfer stock:', err);
      throw err;
    }
  };

  const handleAddAsset = (asset: FixedAssetRecord) => {
    // FIXED ASSETS: No backend endpoint exists — classified as OUT OF SCOPE
    // Keep local-only behavior for now; do not claim API backing
    console.warn('[ERP] Fixed asset creation is local-only (no backend endpoint)');
    // No state update since we don't have a fixed assets API hook yet
  };

  // Procurement mutations — API-backed
  const handleApprovePO = async (poId: string) => {
    try {
      await approvePurchaseOrderMutation.execute(poId);
      purchaseOrders.refetch();
    } catch (err) {
      console.error('Failed to approve PO:', err);
      throw err;
    }
  };

  const handleCreatePO = async (po: PurchaseOrderRecord) => {
    try {
      await createPurchaseOrderMutation.execute({
        branchId: po.branchId,
        supplierId: po.supplierId,
        poNumber: po.poNumber,
        orderDate: po.orderDate,
        totalAmount: po.totalAmountKes,
        isApproved: false,
      });
      purchaseOrders.refetch();
    } catch (err) {
      console.error('Failed to create PO:', err);
      throw err;
    }
  };

  const handleConfirmReceipt = async (
    grn: GoodsReceiptNoteRecord,
    movements: StockMovementRecord[],
    updatedProducts: ProductRecord[],
    bill?: SupplierBillRecord,
    journalEntry?: JournalEntry
  ) => {
    try {
      const selectedWarehouse = (warehouses.data || []).find((w: any) => w.id === grn.warehouseId);
      const selectedPo = (purchaseOrders.data || []).find((p: any) => p.id === grn.poId);
      const resolvedBranchId = selectedWarehouse?.branchId ?? selectedPo?.branchId;
      // 1. Create GRN via API
      await createGRNMutation.execute({
        ...(resolvedBranchId ? { branchId: resolvedBranchId } : {}),
        purchaseOrderId: grn.poId,
        supplierId: grn.supplierId,
        receivedDate: grn.receivedDate,
        warehouseId: grn.warehouseId,
        notes: grn.notes,
        items: grn.items.map((item) => {
          const matchedPoItem = selectedPo?.items?.find((pi: any) => pi.productId === item.productId);
          return {
            ...(matchedPoItem?.id ? { purchaseOrderItemId: matchedPoItem.id } : {}),
            productId: item.productId,
            orderedQty: item.quantityReceived,
            receivedQty: item.quantityReceived,
            acceptedQty: item.quantityReceived,
            rejectedQty: 0,
            unitCost: item.unitCostKes,
            landedCost: item.unitCostKes,
          };
        }),
      });
      // 2. Update product stock on hand (optimistic)
      setProducts(updatedProducts);
      // 3. Post atomic balanced AP journal entry if bill generated
      if (journalEntry) {
        handleAddJournalEntry(journalEntry);
      }
      // 4. Refetch procurement data
      grns.refetch();
      purchaseOrders.refetch();
      stockLevels.refetch();
      productsCatalog.refetch();
    } catch (err) {
      console.error('Failed to confirm receipt:', err);
      throw err;
    }
  };

  const handleCreateSalesOrder = async (so: SalesOrderRecord) => {
    try {
      await createSalesOrderMutation.execute({
        quotationId: so.quotationId,
        customerId: so.customerId,
        orderNumber: so.orderNumber,
        totalAmount: so.totalAmountKes,
        items: so.items.map((item) => ({
          productId: item.productId,
          quantity: item.quantity,
          unitPrice: item.unitPriceKes,
          taxRate: item.taxRate,
        })),
      });
      salesOrders.refetch();
      stockLevels.refetch();
      productsCatalog.refetch();
    } catch (err) {
      console.error('Failed to create sales order:', err);
      throw err;
    }
  };

  const handleAddSupplier = async (supplier: SupplierRecord) => {
    try {
      await createSupplierMutation.execute({
        name: supplier.name,
        kraPin: supplier.kraPin,
        email: supplier.email,
        phone: supplier.phone,
        paymentTermsDays: supplier.paymentTermsDays,
      });
      suppliers.refetch();
    } catch (err) {
      console.error('Failed to create supplier:', err);
      throw err;
    }
  };

  // HR/Payroll mutations — API-backed
  const handleCreatePayrollRun = async (run: PayrollRunRecord) => {
    try {
      await createPayrollRunMutation.execute({ month: toPayrollMonthNumber(run.month), year: run.year });
      payrollRuns.refetch();
    } catch (err) {
      console.error('Failed to create payroll run:', err);
      throw err;
    }
  };

  const handlePostPayrollToGl = async (runId: string, journalEntry: JournalEntry) => {
    try {
      // 1. Post balanced GL journal entry
      handleAddJournalEntry(journalEntry);
      // 2. Approve payroll run via API (posts to GL on backend)
      await approvePayrollRunMutation.execute(runId);
      payrollRuns.refetch();
    } catch (err) {
      console.error('Failed to post payroll to GL:', err);
      throw err;
    }
  };

  const handleAddEmployee = async (emp: EmployeeRecord) => {
    try {
      await createEmployeeMutation.execute({
        userId: emp.userId || '',
        departmentId: emp.departmentId,
        employeeCode: emp.employeeCode,
        nationalId: emp.nationalId,
        kraPin: emp.kraPin,
        nssfNumber: emp.nssfNumber,
        nhifNumber: emp.nhifNumber,
        basicSalary: emp.basicSalaryKes,
        hireDate: emp.hireDate,
        isActive: emp.isActive,
      });
      employees.refetch();
      departments.refetch();
    } catch (err) {
      console.error('Failed to create employee:', err);
      throw err;
    }
  };

  // ATTENDANCE & LEAVE: No backend endpoints exist — classified as OUT OF SCOPE
  // Keep local-only behavior for now; do not claim API backing
  const handleSubmitLeave = (req: LeaveRequestRecord) => {
    console.warn('[ERP] Leave request submission is local-only (no backend endpoint)');
  };

  const handleUpdateLeaveStatus = (
    leaveId: string,
    status: 'APPROVED' | 'REJECTED'
  ) => {
    console.warn('[ERP] Leave status update is local-only (no backend endpoint)');
  };

  const handleAddJournalEntry = (newEntry: JournalEntry) => {
    setJournalEntries((prev) => [newEntry, ...prev]);

    // Also update account balances if posted
    if (newEntry.status === 'POSTED') {
      setAccounts((prev) =>
        prev.map((acc) => {
          const matchingLines = newEntry.lines.filter(
            (l) => l.accountId === acc.id || l.accountNumber === acc.accountNumber
          );
          if (matchingLines.length === 0) return acc;

          let delta = 0;
          for (const l of matchingLines) {
            if (acc.type === 'ASSET' || acc.type === 'EXPENSE') {
              delta += l.debit - l.credit;
            } else {
              delta += l.credit - l.debit;
            }
          }
          return { ...acc, balance: acc.balance + delta };
        })
      );
    }
  };

  const handleReverseJournalEntry = (
    originalEntryId: string,
    reversingEntry: JournalEntry
  ) => {
    // 1. Mark original entry as reversed and append reversing entry
    setJournalEntries((prev) => [
      reversingEntry,
      ...prev.map((je) =>
        je.id === originalEntryId
          ? { ...je, isReversed: true, reversalEntryId: reversingEntry.id }
          : je
      ),
    ]);

    // 2. Adjust account balances by applying reversing entry lines
    setAccounts((prev) =>
      prev.map((acc) => {
        const matchingLines = reversingEntry.lines.filter(
          (l) => l.accountId === acc.id || l.accountNumber === acc.accountNumber
        );
        if (matchingLines.length === 0) return acc;

        let delta = 0;
        for (const l of matchingLines) {
          if (acc.type === 'ASSET' || acc.type === 'EXPENSE') {
            delta += l.debit - l.credit;
          } else {
            delta += l.credit - l.debit;
          }
        }
        return { ...acc, balance: acc.balance + delta };
      })
    );
  };

  const handleCreateInvoice = (newInvoice: InvoiceRecord) => {
    setInvoices((prev) => [newInvoice, ...prev]);

    // Create balanced Double-Entry General Ledger journal entry
    const entryId = `je_inv_${Date.now()}`;
    const entryNumber = `JE-INV-${Date.now().toString().slice(-6)}`;

    // Identify GL accounts
    const arAcc = accounts.find((a) => a.accountNumber === '1200') || accounts[1];
    const revAcc =
      accounts.find((a) => a.accountNumber === '4010') ||
      accounts.find((a) => a.type === 'REVENUE') ||
      accounts[4];
    const vatAcc =
      accounts.find((a) => a.accountNumber === '2020') ||
      accounts.find((a) => a.accountNumber === '2010') ||
      accounts[2];

    const lines: JournalLine[] = [
      {
        id: `line_${Date.now()}_1`,
        accountId: arAcc.id,
        accountNumber: arAcc.accountNumber,
        accountName: arAcc.name,
        debit: newInvoice.totalAmount,
        credit: 0,
        description: `AR: Invoice ${newInvoice.invoiceNumber} - ${newInvoice.customerName}`,
      },
      {
        id: `line_${Date.now()}_2`,
        accountId: revAcc.id,
        accountNumber: revAcc.accountNumber,
        accountName: revAcc.name,
        debit: 0,
        credit: newInvoice.subtotal,
        description: `Revenue: Invoice ${newInvoice.invoiceNumber}`,
      },
      {
        id: `line_${Date.now()}_3`,
        accountId: vatAcc.id,
        accountNumber: vatAcc.accountNumber,
        accountName: vatAcc.name,
        debit: 0,
        credit: newInvoice.taxAmount,
        description: `VAT 16% Output: Invoice ${newInvoice.invoiceNumber}`,
      },
    ];

    const journalEntry: JournalEntry = {
      id: entryId,
      entryNumber,
      date: newInvoice.issueDate,
      reference: newInvoice.invoiceNumber,
      memo: `Customer Invoice ${newInvoice.invoiceNumber} - ${newInvoice.customerName}`,
      status: 'POSTED',
      postedBy: currentUser.fullName,
      createdBy: currentUser.fullName,
      postedAt: new Date().toISOString(),
      lines,
      totalDebit: newInvoice.totalAmount,
      totalCredit: newInvoice.subtotal + newInvoice.taxAmount,
      sourceModule: 'INVOICING',
      sourceId: newInvoice.id,
    };

    setJournalEntries((prev) => [journalEntry, ...prev]);

    // Update account balances
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id === arAcc.id || acc.accountNumber === arAcc.accountNumber) {
          return { ...acc, balance: acc.balance + newInvoice.totalAmount };
        }
        if (acc.id === revAcc.id || acc.accountNumber === revAcc.accountNumber) {
          return { ...acc, balance: acc.balance + newInvoice.subtotal };
        }
        if (acc.id === vatAcc.id || acc.accountNumber === vatAcc.accountNumber) {
          return { ...acc, balance: acc.balance + newInvoice.taxAmount };
        }
        return acc;
      })
    );

    // Auto-enqueue to eTIMS records & transmission queue
    const cuNumber = `KRAMU010049${Date.now().toString().slice(-4)}`;
    const etimsRec: EtimsRecord = {
      id: `etims_${Date.now()}`,
      invoiceId: newInvoice.id,
      invoiceNumber: newInvoice.invoiceNumber,
      customerPin: newInvoice.customerPin || 'P051982736Z',
      customerName: newInvoice.customerName,
      buyerName: newInvoice.customerName,
      cuNumber,
      status: 'PENDING',
      environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
      totalAmountKes: newInvoice.totalAmount,
      vatAmountKes: newInvoice.taxAmount,
      totalAmount: newInvoice.totalAmount,
      taxableAmount: newInvoice.subtotal,
      taxAmount: newInvoice.taxAmount,
      transmissionTimestamp: '',
      retryCount: 0,
    };
    setEtimsRecords((prev) => [etimsRec, ...prev]);

    const queueItem: EtimsQueueItem = {
      id: `queue_${Date.now()}`,
      invoiceId: newInvoice.id,
      invoiceNumber: newInvoice.invoiceNumber,
      customerName: newInvoice.customerName,
      customerPin: newInvoice.customerPin || 'P051982736Z',
      idempotencyKey:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `idemp-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      mode: etimsConfig.mode,
      environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
      status: 'PENDING',
      totalAmountKes: newInvoice.totalAmount,
      vatAmountKes: newInvoice.taxAmount,
      cuNumber,
      attemptCount: 0,
      payloadJson: serializeKraEtimsPayload({
        invoiceNumber: newInvoice.invoiceNumber,
        customerPin: newInvoice.customerPin || 'P051982736Z',
        customerName: newInvoice.customerName,
        issueDate: newInvoice.issueDate,
        subtotal: newInvoice.subtotal,
        taxAmount: newInvoice.taxAmount,
        totalAmount: newInvoice.totalAmount,
        items: newInvoice.items,
      }),
    };
    setEtimsQueue((prev) => [queueItem, ...prev]);
  };

  const handleRecordPayment = (
    invoiceId: string,
    payment: PaymentRecord,
    isFullSettlement: boolean
  ) => {
    // Locate target invoice for references
    const targetInvoice = invoices.find((inv) => inv.id === invoiceId);
    const invNumber = targetInvoice?.invoiceNumber || payment.invoiceNumber || 'INV';
    const custName = targetInvoice?.customerName || payment.customerName || 'Customer';
    const refCode = payment.referenceCode || payment.referenceNumber || 'REF';
    const pmtDate = payment.date || payment.paymentDate || new Date().toISOString().slice(0, 10);

    // 1. Update invoice
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id !== invoiceId) return inv;
        const newPaid = inv.paidAmount + payment.amount;
        const newBalance = Math.max(0, inv.totalAmount - newPaid);
        const newStatus = isFullSettlement || newBalance <= 0 ? 'PAID' : 'POSTED';
        return {
          ...inv,
          paidAmount: newPaid,
          balanceDue: newBalance,
          status: newStatus,
        };
      })
    );

    // 2. Generate balanced cash receipt GL entry
    // Dr: 1020 Stanbic Bank (Asset +)
    // Cr: 1200 Accounts Receivable (Asset -)
    const bankAcc = accounts.find((a) => a.accountNumber === '1020') || accounts[0];
    const arAcc = accounts.find((a) => a.accountNumber === '1200') || accounts[1];

    const lines: JournalLine[] = [
      {
        id: `line_pmt_${Date.now()}_1`,
        accountId: bankAcc.id,
        accountNumber: bankAcc.accountNumber,
        accountName: bankAcc.name,
        debit: payment.amount,
        credit: 0,
        description: `Cash Receipt ${payment.paymentNumber} (${payment.paymentMethod} Ref: ${refCode})`,
      },
      {
        id: `line_pmt_${Date.now()}_2`,
        accountId: arAcc.id,
        accountNumber: arAcc.accountNumber,
        accountName: arAcc.name,
        debit: 0,
        credit: payment.amount,
        description: `AR Settlement: ${invNumber} - ${custName}`,
      },
    ];

    const journalEntry: JournalEntry = {
      id: `je_rcp_${Date.now()}`,
      entryNumber: `JE-RCP-${Date.now().toString().slice(-6)}`,
      date: pmtDate,
      reference: payment.paymentNumber,
      memo: `Payment Receipt ${payment.paymentNumber} for ${invNumber} (${payment.paymentMethod} Ref: ${refCode})`,
      status: 'POSTED',
      postedBy: payment.recordedBy,
      createdBy: payment.recordedBy,
      postedAt: new Date().toISOString(),
      lines,
      totalDebit: payment.amount,
      totalCredit: payment.amount,
      sourceModule: 'AR_PAYMENTS',
      sourceId: payment.id,
    };

    setJournalEntries((prev) => [journalEntry, ...prev]);

    // 3. Update account balances: Bank balance increases, AR decreases
    setAccounts((prev) =>
      prev.map((acc) => {
        if (acc.id === bankAcc.id || acc.accountNumber === bankAcc.accountNumber) {
          return { ...acc, balance: acc.balance + payment.amount };
        }
        if (acc.id === arAcc.id || acc.accountNumber === arAcc.accountNumber) {
          return { ...acc, balance: Math.max(0, acc.balance - payment.amount) };
        }
        return acc;
      })
    );
  };

  const handleAddCustomer = (newCust: CustomerRecord) => {
    setCustomers((prev) => [newCust, ...prev]);
  };

  const handleAddProduct = (newProd: ProductRecord) => {
    setProducts((prev) => [newProd, ...prev]);
  };

  const handleActivateProduction = () => {
    setIsSandbox(false);
    setEtimsConfig((prev) => ({
      ...prev,
      environment: 'PRODUCTION',
      isProductionActive: true,
      apiUrl: KRA_ENDPOINTS.PRODUCTION,
    }));
    setAuditLogs(loadAuditLogs());
  };

  const handleLockSandbox = () => {
    lockSandboxAirGap({
      userId: currentUser.userId,
      userFullName: currentUser.fullName,
      userRole: currentUser.role,
    });
    setIsSandbox(true);
    setEtimsConfig((prev) => ({
      ...prev,
      environment: 'SANDBOX',
      isProductionActive: false,
      apiUrl: KRA_ENDPOINTS.SANDBOX,
    }));
    setAuditLogs(loadAuditLogs());
  };

  const handleResetDemoData = () => {
    resetWorkspaceDemoData();
    const baseline = getBaselineKernelState();
    setAccounts(baseline.accounts);
    setJournalEntries(baseline.journalEntries);
    setInvoices(baseline.invoices);
    setEtimsRecords(baseline.etimsRecords);
    setCustomers(baseline.customers);
    setProducts(baseline.products);
    setEtimsConfig(baseline.etimsConfig);
    setEtimsQueue(baseline.etimsQueue);
    setCreditNotes(baseline.creditNotes);
    setIsSandbox(true);
    // ERP is API-backed: reconcile by refetching server state (no localStorage reset)
    productsCatalog.refetch();
    warehouses.refetch();
    stockLevels.refetch();
    stockMovements.refetch();
    purchaseOrders.refetch();
    suppliers.refetch();
    grns.refetch();
    salesOrders.refetch();
    departments.refetch();
    employees.refetch();
    payrollRuns.refetch();
    setAutomationRules(loadAutomationRules());
    setAutomationLogs(loadAutomationLogs());
    setNotifications(loadNotifications());
    logAuditEntry({
      userId: currentUser.userId,
      userFullName: currentUser.fullName,
      userRole: currentUser.role,
      action: 'UPDATE',
      entityType: 'SystemSeed',
      entityId: 'workspace_demo_reset',
      entityName: 'Demo Workspace Reset to Baseline Seed',
      changes: { environment: 'SANDBOX', resetBy: currentUser.fullName },
    });
    setAuditLogs(loadAuditLogs());
  };

  const handleRetryQueueItem = (itemId: string) => {
    const targetUrl = isSandbox ? KRA_ENDPOINTS.SANDBOX : KRA_ENDPOINTS.PRODUCTION;
    const airGapCheck = validateOutboundTransmission(targetUrl, isSandbox);
    if (!airGapCheck.allowed) {
      return;
    }

    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const controlNo = `KRA2026${Date.now().toString().slice(-7)}`;
    const signature = `SIG-${Math.random().toString(36).substring(2, 10).toUpperCase()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;

    let updatedInvNumber = '';
    let updatedCuNumber = '';

    setEtimsQueue((prev) =>
      prev.map((item) => {
        if (item.id === itemId) {
          updatedInvNumber = item.invoiceNumber;
          updatedCuNumber = item.cuNumber || 'KRAMU010049';
          const resp = serializeKraResponse(item.invoiceNumber, updatedCuNumber, item.totalAmountKes);
          return {
            ...item,
            status: 'ACCEPTED',
            attemptCount: item.attemptCount + 1,
            transmissionTimestamp: timestamp,
            kraControlNumber: controlNo,
            internalSignature: signature,
            qrPayload: `https://itax.kra.go.ke/verify?cu=${item.cuNumber}&inv=${item.invoiceNumber}&tot=${item.totalAmountKes}&sign=${signature}`,
            responseJson: resp,
            lastError: undefined,
            nextRetryAt: undefined,
          };
        }
        return item;
      })
    );

    setEtimsRecords((prev) =>
      prev.map((rec) => {
        if (rec.invoiceNumber === updatedInvNumber || rec.cuNumber === updatedCuNumber) {
          return {
            ...rec,
            status: 'ACCEPTED',
            transmissionTimestamp: timestamp,
            kraReceiptNumber: controlNo,
            verificationUrl: `https://itax.kra.go.ke/KRA-Portal/invoiceConfirmation.htm?cu=${rec.cuNumber}`,
            qrPayload: `https://itax.kra.go.ke/verify?cu=${rec.cuNumber}&receipt=${controlNo}`,
          };
        }
        return rec;
      })
    );

    logAuditEntry({
      userId: currentUser.userId,
      userFullName: currentUser.fullName,
      userRole: currentUser.role,
      action: 'TRANSMIT_TAX',
      entityType: 'EtimsQueueItem',
      entityId: itemId,
      entityName: updatedInvNumber || itemId,
      changes: {
        endpoint: airGapCheck.endpoint,
        environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
        kraControlNumber: controlNo,
      },
    });
    setAuditLogs(loadAuditLogs());
  };

  const handleTransmitEtimsQueue = () => {
    const targetUrl = isSandbox ? KRA_ENDPOINTS.SANDBOX : KRA_ENDPOINTS.PRODUCTION;
    const airGapCheck = validateOutboundTransmission(targetUrl, isSandbox);
    if (!airGapCheck.allowed) {
      return;
    }

    const timestamp = new Date().toISOString().replace('T', ' ').slice(0, 19);
    const generatedMap = new Map<string, { controlNo: string; signature: string }>();

    setEtimsQueue((prev) =>
      prev.map((item) => {
        if (item.status === 'PENDING' || item.status === 'RETRY_SCHEDULED' || item.status === 'FAILED') {
          const controlNo = `KRA2026${Date.now().toString().slice(-7)}${Math.floor(Math.random() * 90 + 10)}`;
          const signature = `SIG-${Math.random().toString(36).substring(2, 10).toUpperCase()}-${Math.random().toString(36).substring(2, 8).toUpperCase()}`;
          generatedMap.set(item.invoiceNumber, { controlNo, signature });

          const resp = serializeKraResponse(item.invoiceNumber, item.cuNumber || 'KRAMU010049', item.totalAmountKes);
          return {
            ...item,
            status: 'ACCEPTED',
            attemptCount: item.attemptCount + 1,
            transmissionTimestamp: timestamp,
            kraControlNumber: controlNo,
            internalSignature: signature,
            qrPayload: `https://itax.kra.go.ke/verify?cu=${item.cuNumber}&inv=${item.invoiceNumber}&tot=${item.totalAmountKes}&sign=${signature}`,
            responseJson: resp,
            lastError: undefined,
            nextRetryAt: undefined,
          };
        }
        return item;
      })
    );

    setEtimsRecords((prev) =>
      prev.map((rec) => {
        if (rec.status === 'PENDING' || rec.status === 'FAILED') {
          const gen = generatedMap.get(rec.invoiceNumber);
          const receiptNumber = gen?.controlNo || `KRA2026${Date.now().toString().slice(-7)}`;
          return {
            ...rec,
            status: 'ACCEPTED',
            transmissionTimestamp: timestamp,
            kraReceiptNumber: receiptNumber,
            verificationUrl: `https://itax.kra.go.ke/KRA-Portal/invoiceConfirmation.htm?cu=${rec.cuNumber}`,
            qrPayload: `https://itax.kra.go.ke/verify?cu=${rec.cuNumber}&receipt=${receiptNumber}`,
          };
        }
        return rec;
      })
    );

    logAuditEntry({
      userId: currentUser.userId,
      userFullName: currentUser.fullName,
      userRole: currentUser.role,
      action: 'TRANSMIT_TAX',
      entityType: 'EtimsOutboxBatch',
      entityId: `batch_${Date.now()}`,
      entityName: `Batch Outbox Dispatch (${generatedMap.size} invoices)`,
      changes: {
        endpoint: airGapCheck.endpoint,
        environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
        dispatchedInvoices: Array.from(generatedMap.keys()),
      },
    });
    setAuditLogs(loadAuditLogs());
  };

  const handleUpdateEtimsConfig = (newConfig: EtimsConfigurationRecord) => {
    setEtimsConfig(newConfig);
    if (newConfig.environment === 'SANDBOX') {
      handleLockSandbox();
    }
  };

  const handleCreateCreditNote = (
    creditNote: CreditNoteRecord,
    reversingJournal: JournalEntry,
    restoredStockMovements: StockMovementRecord[]
  ) => {
    // 1. Append credit note
    setCreditNotes((prev) => [creditNote, ...prev]);

    // 2. Post reversing GL entry
    handleAddJournalEntry(reversingJournal);

    // 3. Update target invoice status and balance if applicable
    setInvoices((prev) =>
      prev.map((inv) => {
        if (inv.id === creditNote.originalInvoiceId || inv.invoiceNumber === creditNote.originalInvoiceNumber) {
          const newBal = Math.max(0, inv.balanceDue - creditNote.totalAmountKes);
          return {
            ...inv,
            balanceDue: newBal,
            status: newBal === 0 ? 'VOID' : inv.status,
          };
        }
        return inv;
      })
    );

    // 4. Restore physical inventory if returned
    if (restoredStockMovements && restoredStockMovements.length > 0) {
      // Stock movements are API-backed; reconcile server state after the local
      // product catalog optimism below instead of mutating a localStorage store.
      // Adjust product catalog stock quantities
      for (const m of restoredStockMovements) {
        setProducts((prev) =>
          prev.map((p) =>
            p.id === m.productId
              ? {
                  ...p,
                  stockOnHand: p.stockOnHand + m.quantity,
                }
              : p
          )
        );
      }
      stockMovements.refetch();
      stockLevels.refetch();
      productsCatalog.refetch();
    }

    // 5. Enqueue Credit Note to eTIMS queue & compliance outbox
    const cnPayload = {
      taxpayerInfo: {
        tin: etimsConfig.kraPin,
        bhfId: etimsConfig.branchCode,
        dvcSrlNo: etimsConfig.deviceSerial,
      },
      custInfo: {
        custTin: creditNote.customerPin,
        custNm: creditNote.customerName,
        prcType: '1',
      },
      trdInvcNo: creditNote.creditNoteNumber,
      orgInvcNo: creditNote.originalInvoiceNumber,
      orgRcptNo: creditNote.originalKraControlNumber,
      invcType: '2', // 2=Credit Note
      pmtTyCd: '01',
      cfrmDate: `${new Date().toISOString().slice(0, 10)} 12:00:00`,
      totItemCnt: creditNote.items.length,
      taxblAmtA: creditNote.subtotalKes,
      taxAmtA: creditNote.taxAmountKes,
      totTaxblAmt: creditNote.subtotalKes,
      totTaxAmt: creditNote.taxAmountKes,
      totAmt: creditNote.totalAmountKes,
      rsnCd: creditNote.reasonCode,
      rsnNotes: creditNote.reasonNotes,
    };

    const cnQueueItem: EtimsQueueItem = {
      id: `queue_${Date.now()}`,
      invoiceId: creditNote.id,
      invoiceNumber: creditNote.creditNoteNumber,
      customerName: creditNote.customerName,
      customerPin: creditNote.customerPin,
      idempotencyKey:
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : `idemp-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
      mode: etimsConfig.mode,
      environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
      status: 'ACCEPTED',
      totalAmountKes: creditNote.totalAmountKes,
      vatAmountKes: creditNote.taxAmountKes,
      cuNumber: creditNote.cuNumber,
      kraControlNumber: creditNote.kraControlNumber,
      internalSignature: `SIG-CN-${Date.now().toString().slice(-6)}`,
      qrPayload: `https://itax.kra.go.ke/verify?cu=${creditNote.cuNumber}&cn=${creditNote.creditNoteNumber}&tot=${creditNote.totalAmountKes}`,
      attemptCount: 1,
      transmissionTimestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      payloadJson: JSON.stringify(cnPayload, null, 2),
      responseJson: serializeKraResponse(creditNote.creditNoteNumber, creditNote.cuNumber, creditNote.totalAmountKes),
    };
    setEtimsQueue((prev) => [cnQueueItem, ...prev]);

    const cnEtimsRec: EtimsRecord = {
      id: `etims_cn_${Date.now()}`,
      invoiceId: creditNote.id,
      invoiceNumber: creditNote.creditNoteNumber,
      customerPin: creditNote.customerPin,
      customerName: creditNote.customerName,
      buyerName: creditNote.customerName,
      cuNumber: creditNote.cuNumber,
      status: 'ACCEPTED',
      environment: isSandbox ? 'SANDBOX' : 'PRODUCTION',
      totalAmountKes: creditNote.totalAmountKes,
      vatAmountKes: creditNote.taxAmountKes,
      totalAmount: creditNote.totalAmountKes,
      taxableAmount: creditNote.subtotalKes,
      taxAmount: creditNote.taxAmountKes,
      kraReceiptNumber: creditNote.kraControlNumber,
      transmissionTimestamp: new Date().toISOString().replace('T', ' ').slice(0, 19),
      retryCount: 0,
      verificationUrl: `https://itax.kra.go.ke/verify?cu=${creditNote.cuNumber}&cn=${creditNote.creditNoteNumber}`,
      qrPayload: `https://itax.kra.go.ke/verify?cu=${creditNote.cuNumber}&cn=${creditNote.creditNoteNumber}`,
    };
    setEtimsRecords((prev) => [cnEtimsRec, ...prev]);
  };

  // Determine required module for current route
  const getRequiredModule = (path: string): SystemModule => {
    if (path.startsWith('/collaboration')) return 'COLLABORATION';
    if (path.startsWith('/crm')) return 'CRM';
    if (path === '/starter/dashboard' || path === '/starter/reports' || path === '/growth/dashboard' || path === '/growth/assistant' || path === '/enterprise/dashboard') return 'BI_REPORTS';
    if (path === '/starter/pos' || path === '/growth/orders') return 'SALES';
    if (path === '/starter/settings') return 'SYSTEM_ADMIN';
    if (path.startsWith('/accounting/reports')) return 'BI_REPORTS';
    if (path.startsWith('/accounting')) return 'ACCOUNTING';
    if (path.startsWith('/inventory')) return 'INVENTORY';
    if (path.startsWith('/procurement')) return 'PROCUREMENT';
    if (path.startsWith('/sales-fulfillment')) return 'SALES';
    if (path.startsWith('/sales-returns')) return 'SALES';
    if (path.startsWith('/hr')) return 'HR_PAYROLL';
    if (path.startsWith('/etims')) return 'ETIMS_COMPLIANCE';
    if (path.startsWith('/system')) return 'SYSTEM_ADMIN';
    return 'ACCOUNTING';
  };

  const requiredModule = getRequiredModule(currentPath);
  const isModuleAllowed = canViewModule(currentUser.role, requiredModule);

  // Content Renderer
  const renderActiveView = () => {
    // RBAC Security Boundary Check
    if (!isModuleAllowed) {
      return (
        <ForbiddenNotice
          module={requiredModule}
          currentRole={currentUser.role}
          onOpenRoleSwitcher={() => setIsRoleSwitcherOpen(true)}
          onNavigateHome={() => handleNavigate('/collaboration')}
        />
      );
    }

    // Tier-specific dashboards and tools; existing module routes remain unchanged.
    if (currentPath === '/starter/dashboard') return <StarterDashboardView invoices={invoices} products={products} customers={customers} supplierBills={[]} branchName={activeBranch.name} onNavigate={handleNavigate} />;
    if (currentPath === '/starter/pos') return <StarterPosView products={products} customers={customers} branchName={activeBranch.name} onCreateInvoice={handleCreateInvoice} />;
    if (currentPath === '/starter/reports') return <StarterReportsView invoices={invoices} products={products} />;
    if (currentPath === '/starter/settings') return <StarterSettingsView productTier={productTier} onSelectTier={handleSelectTier} branchName={activeBranch.name} branchAddress={activeBranch.address} branchPhone={activeBranch.phone} />;
    if (currentPath === '/growth/dashboard') return <GrowthDashboardView invoices={invoices} deals={deals} salesOrders={salesOrders.data || []} customers={customers} onNavigate={handleNavigate} />;
    if (currentPath === '/growth/orders') return <GrowthOrdersView salesOrders={salesOrders.data || []} onNavigate={handleNavigate} />;
    if (currentPath === '/growth/assistant') return <BusinessAssistantView products={products} invoices={invoices} customers={customers} deals={deals} salesOrders={salesOrders.data || []} accounts={accounts} onNavigate={handleNavigate} />;
    if (currentPath === '/enterprise/dashboard') return <EnterpriseDashboardView accounts={accounts} invoices={invoices} products={products} supplierBills={[]} payrollRuns={payrollRuns.data || []} departments={departments.data || []} etimsQueue={etimsQueue} isSandbox={isSandbox} onNavigate={handleNavigate} />;

    // Chart of Accounts — Phase 4 API-wired
    if (currentPath === '/accounting/chart-of-accounts') {
      return <ChartOfAccountsApiView userRole={currentUser.role} />;
    }

    // Accounts Receivable & Sales Invoices — Phase 4 API-wired
    if (currentPath === '/accounting/invoices') {
      return <InvoicesApiView userRole={currentUser.role} userFullName={currentUser.fullName} />;
    }

    // Real-Time GAAP Financial Reports (P&L, Balance Sheet, Trial Balance) - Live API
    if (currentPath === '/accounting/reports') {
      return (
        <AccountingReportsView userRole={currentUser.role} />
      );
    }

    // Phase 4: Supplier Bills (AP)
    if (currentPath === '/accounting/supplier-bills') {
      return <SupplierBillsView userRole={currentUser.role} />;
    }

    // Phase 4: Fiscal Periods
    if (currentPath === '/accounting/fiscal-periods') {
      return <FiscalPeriodsView userRole={currentUser.role} />;
    }

    // Phase 4: Tax Codes & VAT
    if (currentPath === '/accounting/tax-codes') {
      return <TaxCodesView userRole={currentUser.role} />;
    }

    // Phase 4: FX Rates
    if (currentPath === '/accounting/fx-rates') {
      return <FxRatesView userRole={currentUser.role} />;
    }

    // Phase 5: Budgets CRUD + variance (Phase 4 carry-forward)
    if (currentPath === '/accounting/budgets') {
      return <BudgetsView userRole={currentUser.role} />;
    }

    // Phase 5: Bank Reconciliation & M-Pesa (Phase 4 carry-forward)
    if (currentPath === '/accounting/bank-reconciliation') {
      return <BankReconciliationView userRole={currentUser.role} />;
    }

    // Journal Entries & Double-Entry General Ledger — Phase 4 API-wired
    if (currentPath === '/accounting/journal-entries') {
      return <JournalEntriesApiView userRole={currentUser.role} userFullName={currentUser.fullName} />;
    }

    // eTIMS Compliance (Phase 6)
    if (currentPath.startsWith('/etims')) {
      return (
        <EtimsView
          records={etimsRecords}
          queueItems={etimsQueue}
          config={etimsConfig}
          creditNotes={creditNotes}
          invoices={invoices}
          products={products}
          isSandbox={isSandbox}
          userId={currentUser.userId}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
          currentPath={currentPath}
          onNavigate={handleNavigate}
          onToggleSandbox={() => {
            if (isSandbox) {
              handleActivateProduction();
            } else {
              handleLockSandbox();
            }
          }}
          onTransmitQueue={handleTransmitEtimsQueue}
          onRetryQueueItem={handleRetryQueueItem}
          onUpdateConfig={handleUpdateEtimsConfig}
          onCreateCreditNote={handleCreateCreditNote}
        />
      );
    }

    // CRM & Sales Pipeline Management (Phase 3)
    if (currentPath.startsWith('/crm')) {
      return (
        <CrmView
          userFullName={currentUser.fullName}
          userRole={currentUser.role}
          currentPath={currentPath}
          onNavigate={handleNavigate}
          onSyncCustomers={(updated) => setCustomers(updated)}
          onSyncDeals={(updated) => setDeals(updated)}
        />
      );
    }

    // Operations: Inventory & Multi-Warehouse
    if (currentPath.startsWith('/inventory')) {
      return (
        <InventoryView
          products={productsCatalog.data || []}
          warehouses={warehouses.data || []}
          warehouseStocks={stockLevels.data || []}
          stockMovements={stockMovements.data || []}
          fixedAssets={[]} // FIXED ASSETS: No backend endpoint — out of scope
          loading={productsCatalog.loading || warehouses.loading || stockLevels.loading || stockMovements.loading}
          error={(productsCatalog.error || warehouses.error || stockLevels.error || stockMovements.error)?.message ?? null}
          onRetry={() => {
            productsCatalog.refetch();
            warehouses.refetch();
            stockLevels.refetch();
            stockMovements.refetch();
          }}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
          onAddProduct={async (product: ProductRecord) => {
            try {
              await createProductMutation.execute({
                sku: product.sku,
                name: product.name,
                description: product.category,
                costPrice: 0, // not in ProductRecord
                sellingPrice: product.unitPriceKes,
                taxClassification: product.taxCode === 'A' ? 'STANDARD_16' : product.taxCode === 'B' ? 'ZERO_RATED' : 'EXEMPT',
                reorderLevel: product.reorderLevel,
              });
              productsCatalog.refetch();
              stockLevels.refetch();
            } catch (err) {
              console.error('Failed to create product:', err);
              throw err;
            }
          }}
          onPostAdjustment={handlePostStockAdjustment}
          onTransferStock={handleTransferStock}
          onAddAsset={handleAddAsset}
        />
      );
    }

    // Operations: Procurement & Commercial Orders
    if (currentPath.startsWith('/procurement')) {
      return (
        <ProcurementView
          purchaseOrders={purchaseOrders.data || []}
          goodsReceiptNotes={grns.data || []}
          suppliers={suppliers.data || []}
          supplierBills={[]} // SUPPLIER BILLS: AP routes exist but not wired — out of scope
          salesOrders={salesOrders.data || []}
          quotations={[]} // QUOTATIONS: Router exists but not wired — out of scope
          products={products}
          warehouses={warehouses.data || []}
          branches={branches}
          customers={customers}
          loading={purchaseOrders.loading || grns.loading || suppliers.loading || salesOrders.loading}
          error={(purchaseOrders.error || grns.error || suppliers.error || salesOrders.error)?.message ?? null}
          onRetry={() => {
            purchaseOrders.refetch();
            grns.refetch();
            suppliers.refetch();
            salesOrders.refetch();
          }}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
          onApprovePO={handleApprovePO}
          onCreatePO={handleCreatePO}
          onConfirmReceipt={handleConfirmReceipt}
          onCreateSalesOrder={handleCreateSalesOrder}
          onAddSupplier={handleAddSupplier}
        />
      );
    }

    // Phase 5: Sales Fulfillment — allocate → ship → post invoice
    if (currentPath.startsWith('/sales-fulfillment')) {
      return <SalesFulfillmentView userRole={currentUser.role} />;
    }

    // Phase 5.4: Sales Returns & RMA
    if (currentPath.startsWith('/sales-returns')) {
      return <SalesReturnsView userRole={currentUser.role} />;
    }

    // Collaboration
    if (currentPath.startsWith('/collaboration')) {
      return (
        <CollaborationView
          userFullName={currentUser.fullName}
          userRole={currentUser.role}
          userId={currentUser.userId}
          currentPath={currentPath}
          onNavigate={handleNavigate}
        />
      );
    }

    // Phase 7: Executive Business Intelligence & Operational Analytics
    if (currentPath === '/bi/executive') {
      return (
        <ExecutiveBiView
          accounts={accounts}
          journalEntries={journalEntries}
          invoices={invoices}
          products={products}
          customers={customers}
          deals={deals}
          suppliers={suppliers.data || []}
          supplierBills={[]} // SUPPLIER BILLS: AP routes exist but not wired — out of scope
          employees={employees.data || []}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
        />
      );
    }

    // Phase 7: Event-Driven Workflow Automations
    if (currentPath === '/bi/automations') {
      return (
        <WorkflowAutomationsView
          rules={automationRules}
          logs={automationLogs}
          onToggleRule={handleToggleRule}
          onRunEngine={handleRunAutomations}
          onCreateRule={handleCreateRule}
          onDeleteRule={handleDeleteRule}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
        />
      );
    }

    // Phase 7: Immutable System Audit Trail Explorer
    if (currentPath === '/system/audit-logs') {
      return (
        <AuditLogsView
          logs={auditLogs}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
        />
      );
    }

    // 12-Role RBAC Matrix
    if (currentPath === '/system/rbac') {
      return (
        <RbacMatrixView
          currentRole={currentUser.role}
          onOpenRoleSwitcher={() => setIsRoleSwitcherOpen(true)}
        />
      );
    }

    // Phase 8: Production Hardening, Acceptance Testing & Seeding
    if (currentPath === '/system/hardening') {
      return (
        <Phase8HardeningView
          accounts={accounts}
          journalEntries={journalEntries}
          products={products}
          invoices={invoices}
          customers={customers}
          purchaseOrders={purchaseOrders.data || []}
          stockMovements={stockMovements.data || []}
          warehouseStocks={stockLevels.data || []}
          queueItems={etimsQueue}
          creditNotes={creditNotes}
          allUsers={SEED_USERS}
          currentUser={currentUser}
          isSandbox={isSandbox}
          taxpayerPin={etimsConfig.kraPin}
          onLockSandbox={handleLockSandbox}
          onActivateProduction={handleActivateProduction}
          onResetDemoData={handleResetDemoData}
          onSwitchUser={(user) => setCurrentUser(user)}
        />
      );
    }

    // Phase 5.7: HR Payroll, Attendance & Leave
    if (currentPath.startsWith('/hr/payroll')) {
      return (
        <HrPayrollView
          departments={departments.data || []}
          employees={employees.data || []}
          payrollRuns={payrollRuns.data || []}
          attendance={[]}
          leaveRequests={[]}
          userRole={currentUser.role}
          userFullName={currentUser.fullName}
          onAddEmployee={handleAddEmployee}
          onCreatePayrollRun={handleCreatePayrollRun}
          onPostPayrollToGl={handlePostPayrollToGl}
          onSubmitLeave={handleSubmitLeave}
          onUpdateLeaveStatus={handleUpdateLeaveStatus}
        />
      );
    }

    if (currentPath.startsWith('/hr/attendance')) {
      return <AttendanceView userRole={currentUser.role} />;
    }

    if (currentPath.startsWith('/hr/leave')) {
      return <LeaveView userRole={currentUser.role} />;
    }

    // Fallback default
    return <ChartOfAccountsApiView userRole={currentUser.role} />;
  };

  // -------------------------------------------------------------------------
  // Startup + authentication gates (DEF-005 / DEF-006).
  // A fresh or signed-out install never renders a protected business module.
  // -------------------------------------------------------------------------
  if (backendPhase === 'failed') {
    return <StartupFailureScreen message={backendError} onRetry={retryStartup} />;
  }

  if (backendPhase === 'starting' || authPhase === 'restoring') {
    return <StartupLoadingScreen />;
  }

  if (authPhase !== 'signed-in') {
    return <SignInView initialError={authNotice} backendReady onAuthenticated={completeSignIn} />;
  }

  return (
    <div className="flex h-dvh w-full overflow-hidden bg-[#F0F4F8] text-[#0F172A]">
      {/* Persistent Left Sidebar (drawer on mobile) */}
      <Sidebar
        currentPath={currentPath}
        onNavigate={handleNavigate}
        productTier={productTier}
        collapsed={sidebarCollapsed}
        onToggleCollapse={() => setSidebarCollapsed(!sidebarCollapsed)}
        userRole={currentUser.role}
        mobileOpen={mobileMenuOpen}
        onCloseMobile={() => setMobileMenuOpen(false)}
      />

      {/* Main Execution Viewport */}
      <div className="flex min-h-0 flex-1 flex-col overflow-hidden min-w-0">
        <TopBar
          onOpenCommandPalette={() => setIsCommandPaletteOpen(true)}
          onOpenRoleSwitcher={() => setIsRoleSwitcherOpen(true)}
          onOpenMobileMenu={() => setMobileMenuOpen(true)}
          branches={branches}
          activeBranch={activeBranch}
          onSelectBranch={(branch: Branch) => setActiveBranch(branch)}
          isSandbox={isSandbox}
          onToggleSandbox={() => {
            if (isSandbox) {
              setIsTopBarProdModalOpen(true);
            } else {
              handleLockSandbox();
            }
          }}
          currentUser={currentUser}
          productTier={productTier}
          onSelectTier={handleSelectTier}
          notifications={notifications}
          onNotificationClick={(href) => href && handleNavigate(href)}
          onClearNotifications={handleClearNotifications}
          onSignOut={() => signOut()}
        />

        <main className="min-h-0 flex-1 overflow-y-auto p-4 sm:p-6 bg-[#F0F4F8]">
          {renderActiveView()}
        </main>
      </div>

      {/* Ctrl+K Omni-Search Modal */}
      <CommandPalette
        isOpen={isCommandPaletteOpen}
        onClose={() => setIsCommandPaletteOpen(false)}
        onNavigate={handleNavigate}
        onOpenRoleSwitcher={() => setIsRoleSwitcherOpen(true)}
        customers={customers}
        invoices={invoices}
        products={products}
        employees={employees.data || []}
        deals={deals}
        onTriggerAutomations={handleRunAutomations}
      />

      {/* 12-Role RBAC Simulation Engine Modal */}
      <RoleSwitcherModal
        isOpen={isRoleSwitcherOpen}
        onClose={() => setIsRoleSwitcherOpen(false)}
        currentUser={currentUser}
        onSelectUser={(user: UserSessionPayload) => setCurrentUser(user)}
        allUsers={SEED_USERS}
        productTier={productTier}
        onSelectTier={handleSelectTier}
      />

      {/* TopBar Dual-Step eTIMS Production Air-Gap Modal */}
      <ProductionSwitchModal
        isOpen={isTopBarProdModalOpen}
        onClose={() => setIsTopBarProdModalOpen(false)}
        onConfirmSwitch={handleActivateProduction}
        userId={currentUser.userId}
        userFullName={currentUser.fullName}
        userRole={currentUser.role}
        taxpayerPin={etimsConfig.kraPin}
      />
    </div>
  );
}

/**
 * Shown while PostgreSQL, migrations and the local HTTP API are still starting.
 * Blocks module requests so views never render a premature "Failed to fetch".
 */
function StartupLoadingScreen() {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-[#F0F4F8] text-[#0F172A]">
      <div className="flex max-w-md flex-col items-center gap-4 text-center">
        <div className="flex h-11 w-11 items-center justify-center rounded bg-[#E03616] text-sm font-bold text-white">
          IN
        </div>
        <div>
          <h1 className="text-base font-semibold tracking-tight">Starting Innowit One</h1>
          <p className="mt-1 text-xs text-[#54657E]">
            Initializing the local database and business services. This usually takes a few seconds.
          </p>
        </div>
        <div className="flex items-center gap-2 text-xs font-medium text-[#334155]">
          <Loader2 size={14} className="animate-spin text-[#E03616]" />
          Preparing local services…
        </div>
      </div>
    </div>
  );
}

/**
 * Shown when the local stack cannot start (for example a missing runtime or a
 * failed database initialization). Surfaces the real error with recovery
 * options instead of letting pages fail later with "Failed to fetch".
 */
function StartupFailureScreen({
  message,
  onRetry,
}: {
  message: string | null;
  onRetry: () => void;
}) {
  return (
    <div className="flex h-dvh w-full items-center justify-center bg-[#F0F4F8] p-6 text-[#0F172A]">
      <div className="w-full max-w-xl rounded-xl border border-[#D8E2EC] bg-white p-6 shadow-sm">
        <div className="flex items-start gap-3">
          <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-red-50 text-red-600">
            <AlertTriangle size={16} />
          </div>
          <div className="min-w-0 flex-1">
            <h1 className="text-base font-semibold tracking-tight">Local services failed to start</h1>
            <p className="mt-1 text-xs leading-relaxed text-[#54657E]">
              Innowit One could not start its local database or backend. The application cannot load
              business data until this is resolved.
            </p>
          </div>
        </div>

        <pre className="mt-4 max-h-56 overflow-auto whitespace-pre-wrap break-words rounded-lg border border-red-200 bg-red-50 p-3 text-[11px] leading-relaxed text-red-800">
          {message || 'Unknown startup error.'}
        </pre>

        <div className="mt-4 rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] p-3 text-[11px] leading-relaxed text-[#334155]">
          <p className="font-semibold">Common causes and fixes</p>
          <ul className="mt-1.5 list-disc space-y-1 pl-4 text-[#54657E]">
            <li>Missing Microsoft Visual C++ 2015-2022 Redistributable (x64): install it and retry.</li>
            <li>Port already in use: close other Innowit One instances and retry.</li>
            <li>Antivirus blocking the bundled PostgreSQL binaries: allow the install folder.</li>
          </ul>
        </div>

        <div className="mt-5 flex items-center justify-between">
          <span className="text-[10px] font-mono text-[#94A3B8]">
            Logs: %LOCALAPPDATA%\com.innowit.one\logs
          </span>
          <button
            onClick={onRetry}
            className="flex items-center gap-2 rounded-lg bg-[#1B2436] px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-[#243048]"
          >
            <RefreshCw size={13} /> Retry startup
          </button>
        </div>
      </div>
    </div>
  );
}

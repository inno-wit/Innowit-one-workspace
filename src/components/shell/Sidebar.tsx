import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  MessageSquare,
  Users,
  Briefcase,
  CheckSquare,
  BookOpen,
  FileText,
  CreditCard,
  Building2,
  Package,
  ShoppingCart,
  TrendingUp,
  UserCheck,
  ShieldCheck,
  BarChart3,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  Layers,
  Lock,
  Shield,
  FolderKanban,
  Zap,
  Receipt,
  Calendar,
  Percent,
  PieChart,
  BarChart2,
  Landmark,
  PackageCheck,
  RotateCcw,
  Clock,
  X,
} from 'lucide-react';
import { UserRole, SystemModule, ProductTier } from '@/types';
import { PRODUCT_TIERS } from '@/modules/tier/config';
import { canViewModule } from '@/modules/auth/rbac';
import { APP_SHORT_NAME, APP_VERSION_LABEL } from '@/config/appIdentity';

export interface NavItem {
  id: string;
  label: string;
  href: string;
  icon: React.ElementType;
  module: SystemModule;
}

export interface NavSection {
  id: string;
  /** Display title. Rendered uppercase by the shell. */
  title: string;
  /** Optional leading glyph shown next to the section title. */
  icon?: React.ElementType;
  /** DEF-013 default expansion state for a fresh session. */
  defaultExpanded: boolean;
  items: NavItem[];
}

/**
 * Sidebar order is fixed by IOU-STARTUP-003 DEF-013:
 *   1. Collaboration
 *   2. CRM & Sales
 *   3. ERP Operations
 *   4. Business Intelligence & Automations
 *   5. Accounting & Finance
 *   6. Tax Codes & VAT
 *   7. Tax Compliance
 *   8. System Governance & Audit
 *
 * Route permissions, labels, icons and item payloads are unchanged from
 * IOU-STARTUP-002. The only structural change is that "Tax Codes & VAT"
 * is promoted from an Accounting & Finance child to its own section, which
 * is what DEF-013 requires; the route itself is untouched.
 */
export const NAVIGATION_SECTIONS: NavSection[] = [
  {
    id: 'collaboration',
    title: 'Collaboration',
    defaultExpanded: false,
    items: [
      { id: 'channels', label: 'Channels & Chat', href: '/collaboration', icon: MessageSquare, module: 'COLLABORATION' },
      { id: 'notes', label: 'Notes & Living Docs', href: '/collaboration/notes', icon: BookOpen, module: 'COLLABORATION' },
      { id: 'files', label: 'Workspace Files & Vault', href: '/collaboration/files', icon: FolderKanban, module: 'COLLABORATION' },
    ],
  },
  {
    id: 'crm-sales',
    title: 'CRM & Sales',
    defaultExpanded: true,
    items: [
      { id: 'crm-dashboard', label: 'CRM Dashboard', href: '/crm/dashboard', icon: BarChart3, module: 'CRM' },
      { id: 'customers', label: 'Customers', href: '/crm/customers', icon: Users, module: 'CRM' },
      { id: 'deals', label: 'Deals Pipeline', href: '/crm/deals', icon: Briefcase, module: 'CRM' },
      { id: 'tasks', label: 'Tasks & Activities', href: '/crm/tasks', icon: CheckSquare, module: 'CRM' },
    ],
  },
  {
    id: 'erp-operations',
    title: 'ERP Operations',
    defaultExpanded: true,
    items: [
      { id: 'inventory', label: 'Inventory & Stock', href: '/inventory/products', icon: Package, module: 'INVENTORY' },
      { id: 'procurement', label: 'Purchase Orders', href: '/procurement/purchase-orders', icon: ShoppingCart, module: 'PROCUREMENT' },
      { id: 'sales-fulfillment', label: 'Sales Fulfillment', href: '/sales-fulfillment', icon: PackageCheck, module: 'SALES' },
      { id: 'sales-returns', label: 'Sales Returns', href: '/sales-returns', icon: RotateCcw, module: 'SALES' },
      { id: 'hr-payroll', label: 'HR & Payroll', href: '/hr/payroll', icon: UserCheck, module: 'HR_PAYROLL' },
      { id: 'hr-attendance', label: 'Attendance', href: '/hr/attendance', icon: Clock, module: 'HR_PAYROLL' },
      { id: 'hr-leave', label: 'Leave Management', href: '/hr/leave', icon: Calendar, module: 'HR_PAYROLL' },
    ],
  },
  {
    id: 'bi-automations',
    title: 'Business Intelligence & Automations',
    defaultExpanded: false,
    items: [
      { id: 'bi-executive', label: 'Executive BI Dashboard', href: '/bi/executive', icon: TrendingUp, module: 'BI_REPORTS' },
      { id: 'bi-automations', label: 'Workflow Automations', href: '/bi/automations', icon: Zap, module: 'BI_REPORTS' },
    ],
  },
  {
    id: 'accounting-finance',
    title: 'Accounting & Finance',
    defaultExpanded: true,
    items: [
      { id: 'chart-of-accounts', label: 'Chart of Accounts', href: '/accounting/chart-of-accounts', icon: Layers, module: 'ACCOUNTING' },
      { id: 'journal-entries', label: 'Journal Entries', href: '/accounting/journal-entries', icon: FileText, module: 'ACCOUNTING' },
      { id: 'invoices', label: 'Sales Invoices', href: '/accounting/invoices', icon: CreditCard, module: 'ACCOUNTING' },
      { id: 'supplier-bills', label: 'Supplier Bills', href: '/accounting/supplier-bills', icon: Receipt, module: 'ACCOUNTING' },
      { id: 'fiscal-periods', label: 'Fiscal Periods', href: '/accounting/fiscal-periods', icon: Calendar, module: 'ACCOUNTING' },
      { id: 'fx-rates', label: 'FX Rates', href: '/accounting/fx-rates', icon: BarChart2, module: 'ACCOUNTING' },
      { id: 'budgets', label: 'Budgets', href: '/accounting/budgets', icon: PieChart, module: 'ACCOUNTING' },
      { id: 'bank-reconciliation', label: 'Bank Reconciliation', href: '/accounting/bank-reconciliation', icon: Landmark, module: 'ACCOUNTING' },
      { id: 'reports', label: 'Financial Reports (Live)', href: '/accounting/reports', icon: TrendingUp, module: 'BI_REPORTS' },
    ],
  },
  {
    id: 'tax-codes-vat',
    title: 'Tax Codes & VAT',
    icon: Percent,
    defaultExpanded: false,
    items: [
      { id: 'tax-codes', label: 'Tax Codes & VAT', href: '/accounting/tax-codes', icon: Percent, module: 'ACCOUNTING' },
    ],
  },
  {
    id: 'tax-compliance',
    title: 'Tax Compliance',
    defaultExpanded: false,
    items: [
      { id: 'etims-config', label: 'eTIMS Setup', href: '/etims/configuration', icon: ShieldCheck, module: 'ETIMS_COMPLIANCE' },
      { id: 'etims-queue', label: 'Submission Queue', href: '/etims/queue', icon: Building2, module: 'ETIMS_COMPLIANCE' },
      { id: 'etims-credit-notes', label: 'Credit Notes', href: '/etims/credit-notes', icon: FileText, module: 'ETIMS_COMPLIANCE' },
      { id: 'etims-reconciliation', label: '3-Way Reconciliation', href: '/etims/reconciliation', icon: CheckSquare, module: 'ETIMS_COMPLIANCE' },
    ],
  },
  {
    id: 'system-governance',
    title: 'System Governance & Audit',
    defaultExpanded: false,
    items: [
      { id: 'system-audit', label: 'System Audit Trail', href: '/system/audit-logs', icon: Shield, module: 'SYSTEM_ADMIN' },
      { id: 'rbac-matrix', label: '12-Role RBAC Matrix', href: '/system/rbac', icon: ShieldCheck, module: 'SYSTEM_ADMIN' },
      { id: 'system-hardening', label: 'Acceptance & Hardening', href: '/system/hardening', icon: Lock, module: 'SYSTEM_ADMIN' },
    ],
  },
];

const STARTER_NAV_SECTIONS: NavSection[] = [
 { id:'starter-overview', title:'Overview', defaultExpanded:true, items:[{id:'starter-dashboard',label:'Dashboard',href:'/starter/dashboard',icon:BarChart3,module:'BI_REPORTS'}]},
 { id:'starter-sales', title:'Sales', defaultExpanded:true, items:[{id:'starter-pos',label:'Point of Sale',href:'/starter/pos',icon:ShoppingCart,module:'SALES'},{id:'starter-invoices',label:'Invoices',href:'/accounting/invoices',icon:CreditCard,module:'ACCOUNTING'}]},
 { id:'starter-store', title:'Store Management', defaultExpanded:true, items:[{id:'starter-inventory',label:'Products & Stock',href:'/inventory/products',icon:Package,module:'INVENTORY'},{id:'starter-customers',label:'Customers',href:'/crm/customers',icon:Users,module:'CRM'}]},
 { id:'starter-tools', title:'Reports & Settings', defaultExpanded:true, items:[{id:'starter-reports',label:'Sales & Expenses',href:'/starter/reports',icon:TrendingUp,module:'BI_REPORTS'},{id:'starter-settings',label:'Store Settings',href:'/starter/settings',icon:Layers,module:'SYSTEM_ADMIN'}]}
];
const GROWTH_NAV_SECTIONS: NavSection[] = [
 { id:'growth-overview', title:'Overview', defaultExpanded:true, items:[{id:'growth-dashboard',label:'Growth Dashboard',href:'/growth/dashboard',icon:BarChart3,module:'BI_REPORTS'}]},
 { id:'growth-commerce', title:'Commerce', defaultExpanded:true, items:[{id:'growth-pos',label:'Point of Sale',href:'/starter/pos',icon:ShoppingCart,module:'SALES'},{id:'growth-orders',label:'Online & Store Orders',href:'/growth/orders',icon:PackageCheck,module:'SALES'},{id:'growth-inventory',label:'Products & Stock',href:'/inventory/products',icon:Package,module:'INVENTORY'},{id:'growth-invoices',label:'Invoices',href:'/accounting/invoices',icon:CreditCard,module:'ACCOUNTING'}]},
 { id:'growth-sales', title:'CRM & Sales', defaultExpanded:true, items:[{id:'growth-customers',label:'Customers',href:'/crm/customers',icon:Users,module:'CRM'},{id:'growth-deals',label:'Deals Pipeline',href:'/crm/deals',icon:Briefcase,module:'CRM'},{id:'growth-tasks',label:'Tasks & Activities',href:'/crm/tasks',icon:CheckSquare,module:'CRM'}]},
 { id:'growth-tools', title:'Business Tools', defaultExpanded:true, items:[{id:'growth-automations',label:'Workflow Automations',href:'/bi/automations',icon:Zap,module:'BI_REPORTS'},{id:'growth-assistant',label:'Business Assistant',href:'/growth/assistant',icon:MessageSquare,module:'BI_REPORTS'},{id:'growth-reports',label:'Sales & Expenses',href:'/starter/reports',icon:TrendingUp,module:'BI_REPORTS'}]}
];
function navigationSectionsForTier(tier: ProductTier): NavSection[] {
 if (tier === 'STARTER') return STARTER_NAV_SECTIONS;
 if (tier === 'GROWTH') return GROWTH_NAV_SECTIONS;
 const executive: NavItem = { id:'enterprise-dashboard', label:'Executive Dashboard', href:'/enterprise/dashboard', icon:TrendingUp, module:'BI_REPORTS' };
 return NAVIGATION_SECTIONS.map(section => section.id === 'bi-automations' ? {...section, items:[executive,...section.items]} : section);
}

interface SidebarProps {
  currentPath: string;
  onNavigate: (href: string) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  userRole: UserRole;
  productTier?: ProductTier;
  mobileOpen?: boolean;
  onCloseMobile?: () => void;
}

function sectionForPath(path: string, sections: NavSection[] = NAVIGATION_SECTIONS): string | undefined {
  const match = sections.find((section) =>
    section.items.some((item) => item.href === path)
  );
  return match?.id;
}

export function Sidebar({
  currentPath,
  onNavigate,
  collapsed,
  onToggleCollapse,
  userRole,
  productTier = 'ENTERPRISE',
  mobileOpen = false,
  onCloseMobile,
}: SidebarProps) {
  const visibleNavigationSections = useMemo(() => navigationSectionsForTier(productTier), [productTier]);
  const defaultExpansion = useMemo<Record<string, boolean>>(
    () => Object.fromEntries(visibleNavigationSections.map((s) => [s.id, s.defaultExpanded])),
    []
  );

  const [expandedSections, setExpandedSections] =
    useState<Record<string, boolean>>(defaultExpansion);

  const activeSectionId = useMemo(() => sectionForPath(currentPath, visibleNavigationSections), [currentPath, visibleNavigationSections]);

  // DEF-013: preserve the active route's visibility. Whenever navigation lands
  // inside a collapsed section, reveal that section without touching the rest.
  useEffect(() => {
    if (!activeSectionId) return;
    setExpandedSections((prev) =>
      prev[activeSectionId] ? prev : { ...prev, [activeSectionId]: true }
    );
  }, [activeSectionId]);

  const toggleSection = useCallback((id: string) => {
    setExpandedSections((prev) => ({ ...prev, [id]: !prev[id] }));
  }, []);

  const handleSectionKeyDown = useCallback(
    (event: React.KeyboardEvent<HTMLButtonElement>, id: string, isExpanded: boolean) => {
      if (event.key === 'ArrowRight' && !isExpanded) {
        event.preventDefault();
        setExpandedSections((prev) => ({ ...prev, [id]: true }));
      } else if (event.key === 'ArrowLeft' && isExpanded) {
        event.preventDefault();
        setExpandedSections((prev) => ({ ...prev, [id]: false }));
      }
    },
    []
  );

  const renderItem = (item: NavItem) => {
    const Icon = item.icon;
    const isActive = currentPath === item.href;
    const isAllowed = canViewModule(userRole, item.module);

    return (
      <button
        key={item.href}
        type="button"
        onClick={() => {
          onNavigate(item.href);
          onCloseMobile?.();
        }}
        aria-current={isActive ? 'page' : undefined}
        className={`flex h-9 w-full items-center justify-between rounded-md px-3 text-[13px] font-medium transition-colors text-left group cursor-pointer ${
          isActive
            ? 'bg-[#27334D] text-white border-l-3 border-[#E03616] font-semibold'
            : isAllowed
            ? 'text-slate-300 hover:bg-[#243048] hover:text-white'
            : 'text-slate-500 hover:bg-[#243048]/50 hover:text-slate-400 opacity-60'
        }`}
        title={
          isEffectiveCollapsed
            ? `${item.label}${!isAllowed ? ' (Locked for ' + userRole + ')' : ''}`
            : !isAllowed
            ? `Access restricted for role: ${userRole}`
            : undefined
        }
      >
        <div className="flex items-center min-w-0">
          <Icon
            size={17}
            className={
              isEffectiveCollapsed
                ? 'mx-auto shrink-0'
                : `mr-3 shrink-0 ${isActive ? 'text-[#E03616]' : 'text-slate-400 group-hover:text-white'}`
            }
          />
          {!isEffectiveCollapsed && <span className="truncate">{item.label}</span>}
        </div>

        {!isEffectiveCollapsed && !isAllowed && (
          <Lock
            size={12}
            className="text-slate-500 ml-1 shrink-0 group-hover:text-slate-400 transition-colors"
          />
        )}
      </button>
    );
  };

  const isEffectiveCollapsed = collapsed && !mobileOpen;

  return (
    <>
      {mobileOpen && onCloseMobile && (
        <div
          className="fixed inset-0 z-40 bg-[#0F172A]/60 backdrop-blur-xs md:hidden"
          onClick={onCloseMobile}
          aria-hidden="true"
        />
      )}
      <aside
        className={`fixed inset-y-0 left-0 z-50 flex min-h-0 flex-col border-r border-[#243048] bg-[#1B2436] transition-all duration-200 select-none shrink-0 text-slate-200 md:static md:z-20 ${
          mobileOpen ? 'translate-x-0 w-64' : '-translate-x-full md:translate-x-0'
        } ${isEffectiveCollapsed ? 'md:w-16' : 'md:w-64'}`}
      >
        {/* Brand Header */}
        <div className="flex h-14 items-center justify-between border-b border-[#243048] px-4 bg-[#141B29]">
          {!isEffectiveCollapsed && (
            <div className="flex items-center space-x-2.5">
              {/* Loud Blood Orange Logo Accent */}
              <div className="h-7 w-7 rounded bg-[#E03616] flex items-center justify-center font-bold text-white text-xs shadow-sm">
                IN
              </div>
              <div className="flex flex-col">
                <span className="font-semibold tracking-tight text-white text-[13px] leading-none">
                  {APP_SHORT_NAME.split(' ')[0]} <span className="text-[#E03616]">One</span>
                </span>
                <span className="text-[10px] text-slate-400 font-mono tracking-wider mt-1">
                  {PRODUCT_TIERS[productTier].badgeText.toUpperCase()}
                </span>
              </div>
            </div>
          )}
          {isEffectiveCollapsed && (
            <div className="h-7 w-7 mx-auto rounded bg-[#E03616] flex items-center justify-center font-bold text-white text-xs">
              IN
            </div>
          )}
          {mobileOpen && onCloseMobile ? (
            <button
              type="button"
              onClick={onCloseMobile}
              className="md:hidden rounded p-1.5 text-slate-400 hover:bg-[#243048] hover:text-white transition-colors cursor-pointer"
              aria-label="Close navigation menu"
            >
              <X size={18} />
            </button>
          ) : (
            <button
              type="button"
              onClick={onToggleCollapse}
              className="hidden md:inline-flex rounded p-1 text-slate-400 hover:bg-[#243048] hover:text-white transition-colors cursor-pointer"
              title={collapsed ? 'Expand Sidebar' : 'Collapse Sidebar'}
              aria-label={collapsed ? 'Expand sidebar' : 'Collapse sidebar'}
              aria-expanded={!collapsed}
            >
              {collapsed ? <ChevronRight size={16} /> : <ChevronLeft size={16} />}
            </button>
          )}
        </div>

      {/* Nav groups. min-h-0 lets this region shrink and scroll inside the
          fixed-height sidebar so every entry is reachable (DEF-008). */}
      <nav
        className="min-h-0 flex-1 overflow-y-auto overscroll-contain px-2 py-4 space-y-4"
        aria-label="Primary navigation"
      >
        {visibleNavigationSections.map((section) => {
          const isExpanded = isEffectiveCollapsed ? true : !!expandedSections[section.id];
          const headerId = `nav-section-${section.id}-header`;
          const panelId = `nav-section-${section.id}-items`;
          const SectionIcon = section.icon;

          return (
            <div key={section.id} className="space-y-1">
              {!isEffectiveCollapsed && (
                <h3 className="m-0">
                  <button
                    type="button"
                    id={headerId}
                    aria-expanded={isExpanded}
                    aria-controls={panelId}
                    onClick={() => toggleSection(section.id)}
                    onKeyDown={(event) =>
                      handleSectionKeyDown(event, section.id, isExpanded)
                    }
                    className="flex w-full items-center justify-between gap-2 rounded px-3 py-1 text-[10px] font-bold tracking-wider text-slate-400 uppercase hover:text-slate-200 hover:bg-[#243048]/60 focus:outline-none focus-visible:ring-2 focus-visible:ring-[#E03616] focus-visible:ring-offset-1 focus-visible:ring-offset-[#1B2436] transition-colors cursor-pointer"
                    title={`${isExpanded ? 'Collapse' : 'Expand'} ${section.title}`}
                  >
                    <span className="flex items-center gap-1.5 min-w-0">
                      {SectionIcon ? <SectionIcon size={11} className="shrink-0" /> : null}
                      <span className="truncate">{section.title}</span>
                    </span>
                    <ChevronDown
                      size={12}
                      aria-hidden="true"
                      className={`shrink-0 transition-transform duration-150 ${
                        isExpanded ? 'rotate-0' : '-rotate-90'
                      }`}
                    />
                  </button>
                </h3>
              )}
              <div
                id={panelId}
                role="group"
                aria-labelledby={isEffectiveCollapsed ? undefined : headerId}
                hidden={!isEffectiveCollapsed && !isExpanded}
                className="space-y-1"
              >
                {section.items.map(renderItem)}
              </div>
            </div>
          );
        })}
      </nav>

      {/* Bottom Status / Organization in Slate Blue */}
      {!isEffectiveCollapsed && (
        <div className="shrink-0 border-t border-[#243048] p-3 bg-[#141B29] text-[11px] text-slate-400">
          <div className="font-medium text-slate-300 truncate">Innowit Technologies Ltd</div>
          <div className="font-mono text-[10px] text-slate-400 flex items-center justify-between mt-0.5">
            <span>PIN: P051234567Z</span>
            <span className="text-[#E03616] font-semibold">{APP_VERSION_LABEL}</span>
          </div>
        </div>
      )}
    </aside>
    </>
  );
}

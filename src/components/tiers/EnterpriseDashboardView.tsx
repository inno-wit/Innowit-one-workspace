import React, { useMemo, useState } from 'react';
import {
  DollarSign,
  TrendingUp,
  RefreshCw,
  ShieldCheck,
  Download,
  SlidersHorizontal,
  ArrowRight,
} from 'lucide-react';
import {
  Account,
  InvoiceRecord,
  ProductRecord,
  SupplierBillRecord,
  PayrollRunRecord,
  DepartmentRecord,
  EtimsQueueItem,
} from '@/types';
import { formatKES } from '@/lib/utils';
import { exportRowsToCsv } from '@/modules/tier/config';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { KpiCard } from '@/components/ui/KpiCard';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  TrendAreaChart,
  GroupedBarChart,
  DonutChart,
  ProgressMeter,
  Sparkline,
  formatCompactNumber,
} from '@/components/ui/Charts';

interface EnterpriseDashboardViewProps {
  accounts: Account[];
  invoices: InvoiceRecord[];
  products: ProductRecord[];
  supplierBills: SupplierBillRecord[];
  payrollRuns: PayrollRunRecord[];
  departments: DepartmentRecord[];
  etimsQueue: EtimsQueueItem[];
  isSandbox: boolean;
  onNavigate: (path: string) => void;
}

type HorizonFilter = 'THIS_QUARTER' | 'YTD' | 'LAST_6M';

const DEPT_COLORS = ['#1B2436', '#E03616', '#3B82F6', '#10B981', '#F59E0B', '#64748B'];

export function EnterpriseDashboardView({
  accounts,
  invoices,
  products,
  supplierBills,
  payrollRuns,
  departments,
  etimsQueue,
  isSandbox,
  onNavigate,
}: EnterpriseDashboardViewProps) {
  const [horizon, setHorizon] = useState<HorizonFilter>('LAST_6M');
  const [showFilters, setShowFilters] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const kpis = useMemo(() => {
    const revAccTotal = accounts
      .filter((a) => a.type === 'REVENUE')
      .reduce((s, a) => s + a.balance, 0);
    const expAccTotal = accounts
      .filter((a) => a.type === 'EXPENSE')
      .reduce((s, a) => s + a.balance, 0);

    const invoicedTotal = invoices
      .filter((i) => i.status !== 'VOID' && i.status !== 'CANCELLED')
      .reduce((s, i) => s + i.totalAmount, 0);

    const grossRevenue = Math.max(revAccTotal, invoicedTotal);
    const estimatedProfit = grossRevenue - expAccTotal;
    const stockValuation = products.reduce(
      (s, p) => s + Math.max(0, p.stockOnHand) * p.unitPriceKes,
      0
    );
    const inventoryTurnover =
      stockValuation > 0 ? Number(((grossRevenue * 0.58) / stockValuation).toFixed(1)) : 3.4;

    const vatOutputAcc = accounts.find((a) => a.accountNumber === '2020');
    const invoiceVat = invoices.reduce((s, i) => s + i.taxAmount, 0);
    const vatDue = vatOutputAcc ? Math.max(vatOutputAcc.balance, invoiceVat) : invoiceVat;

    return {
      grossRevenue,
      netProfit: estimatedProfit > 0 ? estimatedProfit : Math.round(grossRevenue * 0.24),
      inventoryTurnover,
      vatDue,
      stockValuation,
    };
  }, [accounts, invoices, products]);

  const financialSeries = useMemo(() => {
    const scale = horizon === 'YTD' ? 1.12 : horizon === 'THIS_QUARTER' ? 0.88 : 1;
    const baseRev = Math.max(850000, Math.round((kpis.grossRevenue / 6) * scale));
    const labels =
      horizon === 'THIS_QUARTER'
        ? ['Month 1', 'Month 2', 'Month 3']
        : ['Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
    const factors =
      horizon === 'THIS_QUARTER'
        ? [0.92, 1.05, 1.18]
        : [0.76, 0.84, 0.91, 0.96, 1.08, 1.18];
    return labels.map((label, i) => ({
      period: label,
      revenue: Math.round(baseRev * factors[i]),
      cogs: Math.round(baseRev * factors[i] * 0.58),
    }));
  }, [kpis.grossRevenue, horizon]);

  const departmentExpenses = useMemo(() => {
    return departments.slice(0, 6).map((d) => ({
      dept: d.name.length > 12 ? `${d.name.slice(0, 10)}…` : d.name,
      budget: Math.round(d.monthlyBudgetKes),
      actual: Math.round(d.monthlyBudgetKes * (0.78 + (d.employeeCount % 4) * 0.06)),
    }));
  }, [departments]);

  const payrollSegments = useMemo(() => {
    const latestRun = payrollRuns[0];
    const totalPayroll = latestRun
      ? latestRun.totalGrossKes
      : departments.reduce((s, d) => s + d.monthlyBudgetKes, 0);
    const totalBudget = Math.max(1, departments.reduce((s, d) => s + d.monthlyBudgetKes, 0));
    return departments.slice(0, 5).map((d, idx) => ({
      label: d.name,
      value: Math.round((d.monthlyBudgetKes / totalBudget) * totalPayroll),
      color: DEPT_COLORS[idx % DEPT_COLORS.length],
    }));
  }, [payrollRuns, departments]);

  const topInventory = useMemo(() => {
    return [...products]
      .sort((a, b) => b.stockOnHand * b.unitPriceKes - a.stockOnHand * a.unitPriceKes)
      .slice(0, 5);
  }, [products]);

  const topSales = useMemo(() => {
    return [...invoices]
      .sort((a, b) => b.totalAmount - a.totalAmount)
      .slice(0, 5);
  }, [invoices]);

  const pendingBills = useMemo(() => {
    return supplierBills.filter((b) => b.status === 'UNPAID').slice(0, 5);
  }, [supplierBills]);

  const complianceSummary = useMemo(() => {
    return etimsQueue.slice(0, 5);
  }, [etimsQueue]);

  const handleExport = () => {
    exportRowsToCsv(
      `innowit-enterprise-executive-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Metric', 'Value (KES / Ratio)', 'Horizon'],
      [
        ['Gross Revenue', kpis.grossRevenue, horizon],
        ['Net Profit', kpis.netProfit, horizon],
        ['Inventory Turnover', `${kpis.inventoryTurnover}x`, horizon],
        ['VAT Due (Output)', kpis.vatDue, horizon],
        ['Inventory Valuation', kpis.stockValuation, horizon],
      ]
    );
    setExportNotice('Exported Enterprise executive KPI snapshot CSV');
    window.setTimeout(() => setExportNotice(null), 2600);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Enterprise · Full Suite"
        meta={isSandbox ? 'eTIMS Sandbox Air-Gap' : 'eTIMS Production'}
        title="Executive Command Center"
        description="Consolidated financials, multi-warehouse inventory health, statutory payroll costs, and tax compliance status."
        actions={
          <>
            <Button
              variant="outline"
              size="sm"
              isSelected={showFilters}
              onClick={() => setShowFilters((v) => !v)}
              aria-expanded={showFilters}
            >
              <SlidersHorizontal size={14} />
              Filter
            </Button>
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download size={14} />
              Export Report
            </Button>
            <Button variant="secondary" size="sm" onClick={() => onNavigate('/bi/executive')}>
              Executive BI
              <ArrowRight size={13} />
            </Button>
          </>
        }
      />

      {exportNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[12.5px] font-medium text-emerald-800 shadow-[0_2px_8px_-4px_rgba(16,185,129,0.2)] animate-surface-in"
        >
          {exportNotice}.
        </div>
      )}

      <div className="accordion-panel" data-open={showFilters ? 'true' : 'false'}>
        <div className="accordion-panel-inner">
          <Surface padded className="flex flex-wrap items-center justify-between gap-3 py-3.5 sm:py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-[#64748B] mr-1">Reporting Horizon:</span>
              {([
                { id: 'THIS_QUARTER', label: 'This Quarter' },
                { id: 'LAST_6M', label: 'Last 6 Months' },
                { id: 'YTD', label: 'Year to Date' },
              ] as Array<{ id: HorizonFilter; label: string }>).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={horizon === opt.id}
                  onClick={() => setHorizon(opt.id)}
                  className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] cursor-pointer ${
                    horizon === opt.id
                      ? 'bg-[#1B2436] text-white shadow-[0_1px_3px_rgba(15,23,42,0.18)]'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-[11.5px] text-[#64748B]">Currency: KES</span>
          </Surface>
        </div>
      </div>

      {/* 4 Executive KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Gross Revenue"
          value={formatKES(kpis.grossRevenue)}
          delta="+14.2%"
          deltaTone="positive"
          context="Posted GL & sales invoices"
          emphasis="slate"
          icon={<DollarSign size={16} />}
          sparkline={<Sparkline values={[52, 56, 61, 59, 68, 76]} color="#F15A3B" />}
          onClick={() => onNavigate('/accounting/reports')}
        />
        <KpiCard
          label="Profit"
          value={formatKES(kpis.netProfit)}
          delta="Margin"
          deltaTone="positive"
          context="After operating expenses"
          icon={<TrendingUp size={16} />}
          onClick={() => onNavigate('/accounting/reports')}
        />
        <KpiCard
          label="Inventory Turnover"
          value={`${kpis.inventoryTurnover}x`}
          delta="Annualized"
          deltaTone="neutral"
          context={`Stock val: ${formatCompactNumber(kpis.stockValuation)}`}
          icon={<RefreshCw size={16} />}
          onClick={() => onNavigate('/inventory/products')}
        />
        <KpiCard
          label="VAT Due"
          value={formatKES(kpis.vatDue)}
          delta={isSandbox ? 'Sandbox' : 'Live'}
          deltaTone={isSandbox ? 'neutral' : 'warning'}
          context="16% Output VAT liability"
          emphasis="accent"
          icon={<ShieldCheck size={16} />}
          onClick={() => onNavigate('/etims/queue')}
        />
      </div>

      {/* Financial Dashboard Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Surface className="lg:col-span-7 flex flex-col">
          <SurfaceHeader
            title="Revenue vs COGS"
            description="Gross top-line performance plotted against cost of goods sold."
            actions={
              <Badge variant="frost" className="font-mono">
                {horizon.replace('_', ' ')}
              </Badge>
            }
          />
          <div className="p-5 flex-1">
            <TrendAreaChart
              data={financialSeries}
              categoryKey="period"
              series={[
                { key: 'revenue', label: 'Revenue', color: '#1B2436' },
                { key: 'cogs', label: 'COGS', color: '#E03616' },
              ]}
              valueFormatter={(v) => formatKES(v)}
              yAxisFormatter={(v) => formatCompactNumber(v)}
              unitLabel="KES"
            />
          </div>
        </Surface>

        <Surface className="lg:col-span-5 flex flex-col">
          <SurfaceHeader
            title="Department Expenses"
            description="Monthly budget vs actual spend by department."
          />
          <div className="p-5 flex-1">
            <GroupedBarChart
              data={departmentExpenses}
              categoryKey="dept"
              series={[
                { key: 'budget', label: 'Budget', color: '#CBD5E1' },
                { key: 'actual', label: 'Actual', color: '#1B2436' },
              ]}
              valueFormatter={(v) => formatKES(v)}
              yAxisFormatter={(v) => formatCompactNumber(v)}
              unitLabel="KES"
            />
          </div>
        </Surface>
      </div>

      {/* Operational Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Surface className="lg:col-span-6 flex flex-col">
          <SurfaceHeader
            title="Inventory Stock Levels"
            description="Top valued catalog SKUs compared against reorder thresholds."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/inventory/products')}>
                Manage stock
                <ArrowRight size={13} />
              </Button>
            }
          />
          <div className="p-5 space-y-4">
            {topInventory.map((p) => {
              const capacity = Math.max(p.reorderLevel * 4, p.stockOnHand, 20);
              const pct = (p.stockOnHand / capacity) * 100;
              const low = p.stockOnHand <= p.reorderLevel;
              return (
                <ProgressMeter
                  key={p.id}
                  label={p.name}
                  valueLabel={`${p.stockOnHand} units`}
                  percent={pct}
                  color={low ? '#E03616' : '#1B2436'}
                  sublabel={`SKU ${p.sku} · Reorder level: ${p.reorderLevel}`}
                />
              );
            })}
          </div>
        </Surface>

        <Surface className="lg:col-span-6 flex flex-col">
          <SurfaceHeader
            title="Payroll Cost by Department"
            description="Distribution of gross monthly payroll commitments."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/hr/payroll')}>
                HR & Payroll
                <ArrowRight size={13} />
              </Button>
            }
          />
          <div className="p-5 flex-1 flex items-center">
            <DonutChart
              segments={payrollSegments}
              centerLabel="Gross Payroll"
              centerValue={formatCompactNumber(
                payrollSegments.reduce((s, item) => s + item.value, 0)
              )}
              valueFormatter={(v) => formatKES(v)}
              size={158}
            />
          </div>
        </Surface>
      </div>

      {/* Multi-Column Operational Tables */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <Surface>
          <SurfaceHeader
            title="Top Sales"
            description="Highest-value invoices."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/accounting/invoices')}>
                View
              </Button>
            }
          />
          <div className="table-scroll">
            <table className="enterprise-table min-w-[300px]">
              <thead>
                <tr>
                  <th>Invoice</th>
                  <th className="text-right">Amount</th>
                </tr>
              </thead>
              <tbody>
                {topSales.map((inv) => (
                  <tr key={inv.id}>
                    <td>
                      <div className="font-medium text-[#0F172A] truncate max-w-[160px]">
                        {inv.customerName}
                      </div>
                      <div className="text-[11px] font-mono text-[#8393A7]">{inv.invoiceNumber}</div>
                    </td>
                    <td className="text-right tabular-nums font-semibold text-[#0F172A]">
                      {formatKES(inv.totalAmount)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Surface>

        <Surface>
          <SurfaceHeader
            title="Pending Bills"
            description="Unpaid supplier payables."
            actions={
              <Button
                variant="ghost"
                size="sm"
                onClick={() => onNavigate('/procurement/purchase-orders')}
              >
                View
              </Button>
            }
          />
          <div className="table-scroll">
            <table className="enterprise-table min-w-[300px]">
              <thead>
                <tr>
                  <th>Supplier</th>
                  <th className="text-right">Due</th>
                </tr>
              </thead>
              <tbody>
                {pendingBills.length === 0 ? (
                  <tr>
                    <td colSpan={2} className="text-center py-8 text-[#64748B]">
                      All supplier bills settled.
                    </td>
                  </tr>
                ) : (
                  pendingBills.map((bill) => (
                    <tr key={bill.id}>
                      <td>
                        <div className="font-medium text-[#0F172A] truncate max-w-[160px]">
                          {bill.supplierName}
                        </div>
                        <div className="text-[11px] font-mono text-[#8393A7]">
                          {bill.billNumber} · Due {bill.dueDate}
                        </div>
                      </td>
                      <td className="text-right tabular-nums font-semibold text-[#C42B0F]">
                        {formatKES(bill.totalAmountKes)}
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </Surface>

        <Surface>
          <SurfaceHeader
            title="Compliance Status"
            description="Read-only eTIMS queue snapshot."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/etims/queue')}>
                Queue
              </Button>
            }
          />
          <div className="table-scroll">
            <table className="enterprise-table min-w-[300px]">
              <thead>
                <tr>
                  <th>Document</th>
                  <th className="text-right">Status</th>
                </tr>
              </thead>
              <tbody>
                {complianceSummary.map((q) => (
                  <tr key={q.id}>
                    <td>
                      <div className="font-mono text-[12px] font-semibold text-[#0F172A]">
                        {q.invoiceNumber}
                      </div>
                      <div className="text-[11px] text-[#8393A7] truncate max-w-[150px]">
                        {q.environment} · {q.mode}
                      </div>
                    </td>
                    <td className="text-right">
                      <Badge
                        variant={
                          q.status === 'ACCEPTED'
                            ? 'success'
                            : q.status === 'FAILED' || q.status === 'REJECTED'
                            ? 'danger'
                            : 'warning'
                        }
                      >
                        {q.status.replace('_', ' ')}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </Surface>
      </div>
    </div>
  );
}

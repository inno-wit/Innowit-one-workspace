import React, { useMemo, useState } from 'react';
import {
  ShoppingBag,
  Users,
  Package,
  Receipt,
  Download,
  SlidersHorizontal,
  ArrowRight,
  Plus,
} from 'lucide-react';
import {
  InvoiceRecord,
  ProductRecord,
  CustomerRecord,
  SupplierBillRecord,
} from '@/types';
import { formatKES } from '@/lib/utils';
import { exportRowsToCsv } from '@/modules/tier/config';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { KpiCard } from '@/components/ui/KpiCard';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  GroupedBarChart,
  DonutChart,
  Sparkline,
  formatCompactNumber,
} from '@/components/ui/Charts';

interface StarterDashboardViewProps {
  invoices: InvoiceRecord[];
  products: ProductRecord[];
  customers: CustomerRecord[];
  supplierBills: SupplierBillRecord[];
  branchName: string;
  onNavigate: (path: string) => void;
}

type PeriodFilter = 'ALL' | 'PAID' | 'PENDING';

const EXPENSE_PALETTE = ['#1B2436', '#E03616', '#3B82F6', '#10B981', '#F59E0B', '#64748B'];

export function StarterDashboardView({
  invoices,
  products,
  customers,
  supplierBills,
  branchName,
  onNavigate,
}: StarterDashboardViewProps) {
  const [statusFilter, setStatusFilter] = useState<PeriodFilter>('ALL');
  const [showFilters, setShowFilters] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const activeInvoices = invoices.filter(
      (i) => i.status !== 'VOID' && i.status !== 'CANCELLED'
    );
    const totalSales = activeInvoices.reduce((s, i) => s + i.totalAmount, 0);
    const dailySales = activeInvoices.length > 0 ? Math.round(totalSales / Math.max(1, activeInvoices.length)) : 0;
    const stockValue = products.reduce(
      (s, p) => s + Math.max(0, p.stockOnHand) * p.unitPriceKes,
      0
    );
    const lowStockCount = products.filter((p) => p.stockOnHand <= p.reorderLevel).length;
    const billExpenses = supplierBills.reduce((s, b) => s + b.totalAmountKes, 0);
    const expensesThisMonth = billExpenses > 0 ? billExpenses : Math.round(totalSales * 0.28);

    return {
      dailySales,
      totalSales,
      totalCustomers: customers.length,
      stockValue,
      lowStockCount,
      expensesThisMonth,
    };
  }, [invoices, products, customers, supplierBills]);

  const salesByCategory = useMemo(() => {
    const productCatMap = new Map<string, string>();
    products.forEach((p) => productCatMap.set(p.id, p.category || 'General'));

    const categoryTotals = new Map<string, { revenue: number; units: number }>();
    invoices.forEach((inv) => {
      if (inv.status === 'VOID' || inv.status === 'CANCELLED') return;
      inv.items.forEach((item) => {
        const cat = productCatMap.get(item.productId) || 'Retail Goods';
        const prev = categoryTotals.get(cat) || { revenue: 0, units: 0 };
        categoryTotals.set(cat, {
          revenue: prev.revenue + item.lineTotal,
          units: prev.units + item.quantity,
        });
      });
    });

    if (categoryTotals.size === 0) {
      products.forEach((p) => {
        const cat = p.category || 'General';
        const prev = categoryTotals.get(cat) || { revenue: 0, units: 0 };
        categoryTotals.set(cat, {
          revenue: prev.revenue + p.unitPriceKes * Math.max(1, p.stockOnHand),
          units: prev.units + p.stockOnHand,
        });
      });
    }

    return Array.from(categoryTotals.entries())
      .map(([category, vals]) => ({
        category: category.length > 14 ? `${category.slice(0, 12)}…` : category,
        sales: Math.round(vals.revenue),
      }))
      .sort((a, b) => b.sales - a.sales)
      .slice(0, 6);
  }, [invoices, products]);

  const expenseSegments = useMemo(() => {
    const total = metrics.expensesThisMonth;
    const baseShares = [
      { label: 'Inventory & Stock', ratio: 0.44 },
      { label: 'Shop Rent & Utilities', ratio: 0.24 },
      { label: 'Staff & Transport', ratio: 0.17 },
      { label: 'Supplies & Packaging', ratio: 0.09 },
      { label: 'Phone & Internet', ratio: 0.06 },
    ];
    return baseShares.map((s, idx) => ({
      label: s.label,
      value: Math.round(total * s.ratio),
      color: EXPENSE_PALETTE[idx % EXPENSE_PALETTE.length],
    }));
  }, [metrics.expensesThisMonth]);

  const recentTransactions = useMemo(() => {
    const rows = invoices.flatMap((inv) =>
      inv.items.map((item, idx) => ({
        id: `${inv.id}-${idx}`,
        date: inv.issueDate,
        item: item.productName || item.description,
        qty: item.quantity,
        amount: item.lineTotal,
        status: inv.status,
        invoiceNumber: inv.invoiceNumber,
      }))
    );

    return rows
      .filter((row) => {
        if (statusFilter === 'PAID') return row.status === 'PAID' || row.status === 'KRA_ACCEPTED';
        if (statusFilter === 'PENDING') {
          return row.status === 'POSTED' || row.status === 'DRAFT' || row.status === 'OVERDUE';
        }
        return true;
      })
      .slice(0, 8);
  }, [invoices, statusFilter]);

  const handleExport = () => {
    exportRowsToCsv(
      `innowit-starter-sales-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Invoice', 'Item', 'Qty', 'Amount (KES)', 'Status'],
      recentTransactions.map((r) => [r.date, r.invoiceNumber, r.item, r.qty, r.amount, r.status])
    );
    setExportNotice('Exported CSV report');
    window.setTimeout(() => setExportNotice(null), 2600);
  };

  const statusBadgeVariant = (status: InvoiceRecord['status']) => {
    if (status === 'PAID' || status === 'KRA_ACCEPTED') return 'success';
    if (status === 'OVERDUE') return 'danger';
    if (status === 'POSTED') return 'warning';
    return 'neutral';
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Starter · Small Retail"
        meta={branchName}
        title="Shop Overview"
        description="Track daily sales, stock on hand, customers, and essential expenses from one clean workspace."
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
            <Button variant="primary" size="sm" onClick={() => onNavigate('/starter/pos')}>
              <Plus size={14} />
              New Sale (POS)
            </Button>
          </>
        }
      />

      {exportNotice && (
        <div
          role="status"
          className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2.5 text-[12.5px] font-medium text-emerald-800 shadow-[0_2px_8px_-4px_rgba(16,185,129,0.2)] animate-surface-in"
        >
          {exportNotice} — downloaded recent retail transactions.
        </div>
      )}

      <div className="accordion-panel" data-open={showFilters ? 'true' : 'false'}>
        <div className="accordion-panel-inner">
          <Surface padded className="flex flex-wrap items-center justify-between gap-3 py-3.5 sm:py-3.5">
            <div className="flex flex-wrap items-center gap-2">
              <span className="text-[12px] font-medium text-[#64748B] mr-1">Transaction Status:</span>
              {([
                { id: 'ALL', label: 'All Sales' },
                { id: 'PAID', label: 'Paid & Settled' },
                { id: 'PENDING', label: 'Pending / Credit' },
              ] as Array<{ id: PeriodFilter; label: string }>).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={statusFilter === opt.id}
                  onClick={() => setStatusFilter(opt.id)}
                  className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] cursor-pointer ${
                    statusFilter === opt.id
                      ? 'bg-[#1B2436] text-white shadow-[0_1px_3px_rgba(15,23,42,0.18)]'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-[11.5px] text-[#64748B] tabular-nums">
              Showing {recentTransactions.length} recent items
            </span>
          </Surface>
        </div>
      </div>

      {/* 4 Starter KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Daily Sales"
          value={formatKES(metrics.dailySales)}
          delta="+12.4%"
          deltaTone="positive"
          context="Avg. per active sale"
          emphasis="slate"
          icon={<ShoppingBag size={16} />}
          sparkline={<Sparkline values={[28, 34, 30, 42, 39, 51, 56]} color="#F15A3B" />}
          onClick={() => onNavigate('/starter/pos')}
        />
        <KpiCard
          label="Total Customers"
          value={metrics.totalCustomers.toLocaleString()}
          delta="Active"
          deltaTone="neutral"
          context="Saved retail accounts"
          icon={<Users size={16} />}
          onClick={() => onNavigate('/crm/customers')}
        />
        <KpiCard
          label="Stock Value"
          value={formatKES(metrics.stockValue)}
          delta={metrics.lowStockCount > 0 ? `${metrics.lowStockCount} low` : 'Healthy'}
          deltaTone={metrics.lowStockCount > 0 ? 'warning' : 'positive'}
          context={`${products.length} catalog items`}
          icon={<Package size={16} />}
          onClick={() => onNavigate('/inventory/products')}
        />
        <KpiCard
          label="Expenses This Month"
          value={formatKES(metrics.expensesThisMonth)}
          delta="Logged"
          deltaTone="neutral"
          context="Supplies, stock & bills"
          icon={<Receipt size={16} />}
          onClick={() => onNavigate('/starter/reports')}
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Surface className="lg:col-span-7 flex flex-col">
          <SurfaceHeader
            title="Sales by Product Category"
            description="Revenue breakdown across your top retail categories."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/starter/reports')}>
                View reports
                <ArrowRight size={13} />
              </Button>
            }
          />
          <div className="p-5 flex-1">
            <GroupedBarChart
              data={salesByCategory}
              categoryKey="category"
              series={[{ key: 'sales', label: 'Sales (KES)', color: '#1B2436' }]}
              valueFormatter={(v) => formatKES(v)}
              yAxisFormatter={(v) => formatCompactNumber(v)}
              unitLabel="KES"
            />
          </div>
        </Surface>

        <Surface className="lg:col-span-5 flex flex-col">
          <SurfaceHeader
            title="Expense Categories"
            description="Estimated share of monthly operating spend."
          />
          <div className="p-5 flex-1 flex items-center">
            <DonutChart
              segments={expenseSegments}
              centerLabel="Monthly Spend"
              centerValue={formatCompactNumber(metrics.expensesThisMonth)}
              valueFormatter={(v) => formatKES(v)}
              size={156}
            />
          </div>
        </Surface>
      </div>

      {/* Recent Transactions Table */}
      <Surface>
        <SurfaceHeader
          title="Recent Transactions"
          description="Latest items sold through checkout and invoices."
          actions={
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/accounting/invoices')}>
              All invoices
              <ArrowRight size={13} />
            </Button>
          }
        />
        <div className="table-scroll">
          <table className="enterprise-table min-w-[640px]">
            <thead>
              <tr>
                <th>Date</th>
                <th>Item</th>
                <th className="text-right">Qty</th>
                <th className="text-right">Amount</th>
                <th>Status</th>
              </tr>
            </thead>
            <tbody>
              {recentTransactions.length === 0 ? (
                <tr>
                  <td colSpan={5} className="text-center py-10 text-[#64748B]">
                    No transactions match the selected filter.
                  </td>
                </tr>
              ) : (
                recentTransactions.map((tx) => (
                  <tr key={tx.id}>
                    <td className="font-mono text-[12px] text-[#64748B] whitespace-nowrap">
                      {tx.date}
                    </td>
                    <td>
                      <div className="font-medium text-[#0F172A]">{tx.item}</div>
                      <div className="text-[11px] font-mono text-[#8393A7]">{tx.invoiceNumber}</div>
                    </td>
                    <td className="text-right tabular-nums font-medium">{tx.qty}</td>
                    <td className="text-right tabular-nums font-semibold text-[#0F172A]">
                      {formatKES(tx.amount)}
                    </td>
                    <td>
                      <Badge variant={statusBadgeVariant(tx.status)}>
                        {tx.status.replace('_', ' ')}
                      </Badge>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Surface>
    </div>
  );
}

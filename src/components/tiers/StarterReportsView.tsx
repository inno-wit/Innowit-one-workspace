import React, { useMemo, useState } from 'react';
import {
  Download,
  Plus,
  TrendingUp,
  Receipt,
  Wallet,
  ShoppingBag,
} from 'lucide-react';
import { InvoiceRecord, ProductRecord } from '@/types';
import { formatKES } from '@/lib/utils';
import { exportRowsToCsv } from '@/modules/tier/config';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { KpiCard } from '@/components/ui/KpiCard';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { DonutChart, GroupedBarChart, formatCompactNumber } from '@/components/ui/Charts';

interface ExpenseEntry {
  id: string;
  date: string;
  description: string;
  category: 'Inventory' | 'Rent & Utilities' | 'Transport' | 'Packaging' | 'Internet & Phone';
  amount: number;
  method: 'M-Pesa' | 'Cash' | 'Bank';
}

const EXPENSE_STORAGE_KEY = 'innowit_starter_expenses_v1';

const DEFAULT_EXPENSES: ExpenseEntry[] = [
  { id: 'exp-1', date: '2026-12-02', description: 'Shop rent (December)', category: 'Rent & Utilities', amount: 45000, method: 'Bank' },
  { id: 'exp-2', date: '2026-12-05', description: 'Courier & delivery boda runs', category: 'Transport', amount: 6800, method: 'M-Pesa' },
  { id: 'exp-3', date: '2026-12-08', description: 'Branded bags & receipt rolls', category: 'Packaging', amount: 4200, method: 'Cash' },
  { id: 'exp-4', date: '2026-12-10', description: 'Shop fiber & business airtime', category: 'Internet & Phone', amount: 5500, method: 'M-Pesa' },
  { id: 'exp-5', date: '2026-12-14', description: 'Fast-moving retail restock', category: 'Inventory', amount: 68500, method: 'Bank' },
];

const CAT_COLORS: Record<ExpenseEntry['category'], string> = {
  Inventory: '#1B2436',
  'Rent & Utilities': '#E03616',
  Transport: '#3B82F6',
  Packaging: '#10B981',
  'Internet & Phone': '#F59E0B',
};

function loadStarterExpenses(): ExpenseEntry[] {
  try {
    const raw = window.localStorage.getItem(EXPENSE_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch {
    // Ignore storage issues
  }
  return DEFAULT_EXPENSES;
}

interface StarterReportsViewProps {
  invoices: InvoiceRecord[];
  products: ProductRecord[];
}

export function StarterReportsView({ invoices, products }: StarterReportsViewProps) {
  const [expenses, setExpenses] = useState<ExpenseEntry[]>(() => loadStarterExpenses());
  const [isAddOpen, setIsAddOpen] = useState(false);
  const [desc, setDesc] = useState('');
  const [amount, setAmount] = useState('');
  const [category, setCategory] = useState<ExpenseEntry['category']>('Packaging');
  const [method, setMethod] = useState<ExpenseEntry['method']>('M-Pesa');
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const summary = useMemo(() => {
    const totalSales = invoices
      .filter((i) => i.status !== 'VOID' && i.status !== 'CANCELLED')
      .reduce((s, i) => s + i.totalAmount, 0);
    const totalExpenses = expenses.reduce((s, e) => s + e.amount, 0);
    const netBalance = totalSales - totalExpenses;
    const paidInvoices = invoices.filter((i) => i.status === 'PAID' || i.status === 'KRA_ACCEPTED').length;
    return { totalSales, totalExpenses, netBalance, paidInvoices };
  }, [invoices, expenses]);

  const expenseSegments = useMemo(() => {
    const map = new Map<ExpenseEntry['category'], number>();
    expenses.forEach((e) => map.set(e.category, (map.get(e.category) || 0) + e.amount));
    return Array.from(map.entries()).map(([cat, value]) => ({
      label: cat,
      value,
      color: CAT_COLORS[cat],
    }));
  }, [expenses]);

  const categorySalesData = useMemo(() => {
    const catMap = new Map<string, string>();
    products.forEach((p) => catMap.set(p.id, p.category || 'General'));
    const totals = new Map<string, number>();
    invoices.forEach((inv) => {
      inv.items.forEach((li) => {
        const c = catMap.get(li.productId) || 'Retail Goods';
        totals.set(c, (totals.get(c) || 0) + li.lineTotal);
      });
    });
    return Array.from(totals.entries())
      .map(([cat, revenue]) => ({
        category: cat.length > 14 ? `${cat.slice(0, 12)}…` : cat,
        revenue: Math.round(revenue),
      }))
      .slice(0, 6);
  }, [invoices, products]);

  const handleSaveExpense = (e: React.FormEvent) => {
    e.preventDefault();
    const num = Number(amount);
    if (!desc.trim() || !Number.isFinite(num) || num <= 0) return;

    const next: ExpenseEntry = {
      id: `exp-${Date.now()}`,
      date: new Date().toISOString().slice(0, 10),
      description: desc.trim(),
      category,
      amount: Math.round(num),
      method,
    };
    const updated = [next, ...expenses];
    setExpenses(updated);
    try {
      window.localStorage.setItem(EXPENSE_STORAGE_KEY, JSON.stringify(updated));
    } catch {
      // Ignore storage issues
    }
    setDesc('');
    setAmount('');
    setIsAddOpen(false);
  };

  const handleExport = () => {
    exportRowsToCsv(
      `innowit-starter-expenses-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Date', 'Description', 'Category', 'Method', 'Amount (KES)'],
      expenses.map((e) => [e.date, e.description, e.category, e.method, e.amount])
    );
    setExportNotice('Exported expense & basic report CSV');
    window.setTimeout(() => setExportNotice(null), 2600);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Starter · Expenses & Reports"
        title="Basic Retail Reports"
        description="A simple profit snapshot comparing shop sales against everyday operating expenses."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download size={14} />
              Export Report
            </Button>
            <Button variant="primary" size="sm" onClick={() => setIsAddOpen(true)}>
              <Plus size={14} />
              Log Expense
            </Button>
          </>
        }
      />

      {exportNotice && (
        <div className="rounded-xl border border-emerald-200 bg-emerald-50 px-4 py-2 text-[12.5px] font-medium text-emerald-800">
          {exportNotice}.
        </div>
      )}

      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Total Sales"
          value={formatKES(summary.totalSales)}
          context="Active sales & invoices"
          emphasis="slate"
          icon={<TrendingUp size={16} />}
        />
        <KpiCard
          label="Total Expenses"
          value={formatKES(summary.totalExpenses)}
          context={`${expenses.length} recorded entries`}
          icon={<Receipt size={16} />}
        />
        <KpiCard
          label="Estimated Net"
          value={formatKES(summary.netBalance)}
          delta={summary.netBalance >= 0 ? 'Positive' : 'Deficit'}
          deltaTone={summary.netBalance >= 0 ? 'positive' : 'negative'}
          context="Sales minus logged expenses"
          icon={<Wallet size={16} />}
        />
        <KpiCard
          label="Paid Receipts"
          value={summary.paidInvoices.toLocaleString()}
          context={`Out of ${invoices.length} invoices`}
          icon={<ShoppingBag size={16} />}
        />
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Surface className="lg:col-span-6">
          <SurfaceHeader
            title="Sales by Category"
            description="Revenue contributed by each retail group."
          />
          <div className="p-5">
            <GroupedBarChart
              data={categorySalesData}
              categoryKey="category"
              series={[{ key: 'revenue', label: 'Revenue (KES)', color: '#1B2436' }]}
              valueFormatter={(v) => formatKES(v)}
              yAxisFormatter={(v) => formatCompactNumber(v)}
              unitLabel="KES"
            />
          </div>
        </Surface>

        <Surface className="lg:col-span-6">
          <SurfaceHeader
            title="Expense Breakdown"
            description="Where shop cash is going this month."
          />
          <div className="p-5">
            <DonutChart
              segments={expenseSegments}
              centerLabel="Expenses"
              centerValue={formatCompactNumber(summary.totalExpenses)}
              valueFormatter={(v) => formatKES(v)}
              size={156}
            />
          </div>
        </Surface>
      </div>

      <Surface>
        <SurfaceHeader
          title="Expense Log"
          description="Simple local expense register stored in this browser."
        />
        <div className="table-scroll">
          <table className="enterprise-table min-w-[640px]">
            <thead>
              <tr>
                <th>Date</th>
                <th>Description</th>
                <th>Category</th>
                <th>Method</th>
                <th className="text-right">Amount</th>
              </tr>
            </thead>
            <tbody>
              {expenses.map((exp) => (
                <tr key={exp.id}>
                  <td className="font-mono text-[12px] text-[#64748B]">{exp.date}</td>
                  <td className="font-medium text-[#0F172A]">{exp.description}</td>
                  <td>
                    <Badge variant="frost">{exp.category}</Badge>
                  </td>
                  <td className="text-[#475569]">{exp.method}</td>
                  <td className="text-right tabular-nums font-semibold text-[#0F172A]">
                    {formatKES(exp.amount)}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </Surface>

      <Modal
        isOpen={isAddOpen}
        onClose={() => setIsAddOpen(false)}
        title="Log Shop Expense"
        description="Record a simple operating expense to update your basic retail report."
        maxWidth="md"
      >
        <form onSubmit={handleSaveExpense} className="space-y-4">
          <div className="space-y-1.5">
            <label htmlFor="exp-desc" className="text-[12px] font-medium text-[#334155]">
              Description
            </label>
            <input
              id="exp-desc"
              type="text"
              required
              value={desc}
              onChange={(e) => setDesc(e.target.value)}
              placeholder="e.g. Delivery rider fuel"
              className="w-full h-9 rounded-lg border border-[#D8E2EC] px-3 text-[13px] focus:border-[#1B2436] focus:outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <label htmlFor="exp-cat" className="text-[12px] font-medium text-[#334155]">
                Category
              </label>
              <select
                id="exp-cat"
                value={category}
                onChange={(e) => setCategory(e.target.value as ExpenseEntry['category'])}
                className="w-full h-9 rounded-lg border border-[#D8E2EC] px-2.5 text-[13px] bg-white focus:border-[#1B2436] focus:outline-none"
              >
                <option value="Inventory">Inventory</option>
                <option value="Rent & Utilities">Rent & Utilities</option>
                <option value="Transport">Transport</option>
                <option value="Packaging">Packaging</option>
                <option value="Internet & Phone">Internet & Phone</option>
              </select>
            </div>

            <div className="space-y-1.5">
              <label htmlFor="exp-method" className="text-[12px] font-medium text-[#334155]">
                Payment Method
              </label>
              <select
                id="exp-method"
                value={method}
                onChange={(e) => setMethod(e.target.value as ExpenseEntry['method'])}
                className="w-full h-9 rounded-lg border border-[#D8E2EC] px-2.5 text-[13px] bg-white focus:border-[#1B2436] focus:outline-none"
              >
                <option value="M-Pesa">M-Pesa</option>
                <option value="Cash">Cash</option>
                <option value="Bank">Bank</option>
              </select>
            </div>
          </div>

          <div className="space-y-1.5">
            <label htmlFor="exp-amount" className="text-[12px] font-medium text-[#334155]">
              Amount (KES)
            </label>
            <input
              id="exp-amount"
              type="number"
              required
              min="1"
              step="1"
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
              placeholder="2500"
              className="w-full h-9 rounded-lg border border-[#D8E2EC] px-3 text-[13px] tabular-nums focus:border-[#1B2436] focus:outline-none"
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <Button type="button" variant="outline" onClick={() => setIsAddOpen(false)}>
              Cancel
            </Button>
            <Button type="submit" variant="primary">
              Save Expense
            </Button>
          </div>
        </form>
      </Modal>
    </div>
  );
}

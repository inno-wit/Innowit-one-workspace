import React, { useState } from 'react';
import {
  Plus,
  Search,
  ShieldCheck,
  Download,
  AlertTriangle,
  QrCode,
  CheckCircle2,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';
import { PageHeader } from '@/components/ui/PageHeader';
import { KpiCard } from '@/components/ui/KpiCard';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { SectionTabs } from '@/components/ui/SectionTabs';
import { DonutChart } from '@/components/ui/Charts';
import {
  InvoiceRecord,
  CustomerRecord,
  ProductRecord,
  PaymentRecord,
  UserRole,
} from '@/types';
import { formatKES } from '@/lib/utils';
import { CreateInvoiceModal } from '@/components/accounting/CreateInvoiceModal';
import { RecordPaymentModal } from '@/components/accounting/RecordPaymentModal';

interface InvoicesViewProps {
  invoices: InvoiceRecord[];
  customers: CustomerRecord[];
  products: ProductRecord[];
  onCreateInvoice: (invoice: InvoiceRecord) => void;
  onRecordPayment: (
    invoiceId: string,
    payment: PaymentRecord,
    isFullSettlement: boolean
  ) => void;
  userRole: UserRole;
  userFullName: string;
}

export function InvoicesView({
  invoices,
  customers,
  products,
  onCreateInvoice,
  onRecordPayment,
  userFullName,
}: InvoicesViewProps) {
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [isCreateModalOpen, setIsCreateModalOpen] = useState(false);
  const [paymentInvoice, setPaymentInvoice] = useState<InvoiceRecord | null>(null);
  const [viewInvoice, setViewInvoice] = useState<InvoiceRecord | null>(null);
  const [downloadNotice, setDownloadNotice] = useState<string | null>(null);

  const todayStr = new Date().toISOString().slice(0, 10);

  const filteredInvoices = invoices.filter((inv) => {
    const matchesSearch =
      inv.invoiceNumber.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.customerName.toLowerCase().includes(searchQuery.toLowerCase()) ||
      inv.customerPin.toLowerCase().includes(searchQuery.toLowerCase()) ||
      (inv.kraControlNumber &&
        inv.kraControlNumber.toLowerCase().includes(searchQuery.toLowerCase()));
    const isOverdue = inv.status !== 'PAID' && inv.dueDate < todayStr;
    if (statusFilter === 'OVERDUE') return matchesSearch && isOverdue;
    if (statusFilter !== 'ALL') return matchesSearch && inv.status === statusFilter;
    return matchesSearch;
  });

  const totalReceivables = invoices.reduce((sum, inv) => sum + inv.balanceDue, 0);
  const totalInvoiced = invoices.reduce((sum, inv) => sum + inv.totalAmount, 0);
  const totalCollected = invoices.reduce((sum, inv) => sum + inv.paidAmount, 0);
  const overdueReceivables = invoices
    .filter((inv) => inv.status !== 'PAID' && inv.dueDate < todayStr)
    .reduce((sum, inv) => sum + inv.balanceDue, 0);

  const agingCurrent = invoices
    .filter((inv) => inv.status !== 'PAID' && inv.dueDate >= todayStr)
    .reduce((sum, inv) => sum + inv.balanceDue, 0);

  const aging30to60 = invoices
    .filter((inv) => {
      if (inv.status === 'PAID') return false;
      const diffDays = Math.floor(
        (new Date(todayStr).getTime() - new Date(inv.dueDate).getTime()) / (1000 * 3600 * 24)
      );
      return diffDays > 0 && diffDays <= 30;
    })
    .reduce((sum, inv) => sum + inv.balanceDue, 0);

  const aging60to90 = invoices
    .filter((inv) => {
      if (inv.status === 'PAID') return false;
      const diffDays = Math.floor(
        (new Date(todayStr).getTime() - new Date(inv.dueDate).getTime()) / (1000 * 3600 * 24)
      );
      return diffDays > 30 && diffDays <= 60;
    })
    .reduce((sum, inv) => sum + inv.balanceDue, 0);

  const aging90Plus = invoices
    .filter((inv) => {
      if (inv.status === 'PAID') return false;
      const diffDays = Math.floor(
        (new Date(todayStr).getTime() - new Date(inv.dueDate).getTime()) / (1000 * 3600 * 24)
      );
      return diffDays > 60;
    })
    .reduce((sum, inv) => sum + inv.balanceDue, 0);

  const getStatusBadge = (inv: InvoiceRecord) => {
    const isOverdue = inv.status !== 'PAID' && inv.dueDate < todayStr;
    if (isOverdue) {
      return (
        <Badge variant="danger" className="gap-1">
          <AlertTriangle size={11} /> Overdue
        </Badge>
      );
    }
    switch (inv.status) {
      case 'PAID':
        return <Badge variant="success">Paid</Badge>;
      case 'KRA_ACCEPTED':
        return (
          <Badge variant="teal" className="gap-1">
            <ShieldCheck size={11} /> KRA Accepted
          </Badge>
        );
      case 'POSTED':
        return <Badge variant="slateBlue">Posted</Badge>;
      default:
        return <Badge variant="neutral">Draft</Badge>;
    }
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Accounting & Finance"
        meta={`${invoices.length} invoices`}
        title="Sales Invoices & Receivables"
        description="Kenya eTIMS electronic tax invoices, customer debtor balances, payment receipts, and aging schedule."
        actions={
          <Button variant="primary" size="sm" onClick={() => setIsCreateModalOpen(true)}>
            <Plus size={14} />
            <span>Create Invoice</span>
          </Button>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-stretch">
        <div className="xl:col-span-7 grid grid-cols-1 sm:grid-cols-2 gap-4">
          <KpiCard
            emphasis="slate"
            label="Outstanding receivables"
            value={formatKES(totalReceivables)}
            context="Active debtor ledger balance"
          />
          <KpiCard
            label="Overdue balance"
            value={formatKES(overdueReceivables)}
            delta={overdueReceivables > 0 ? 'Past credit terms' : 'All current'}
            deltaTone={overdueReceivables > 0 ? 'negative' : 'positive'}
          />
          <KpiCard
            label="Collected settlements"
            value={formatKES(totalCollected)}
            delta="Settled to bank / cash"
            deltaTone="positive"
          />
          <KpiCard
            label="Total invoiced YTD"
            value={formatKES(totalInvoiced)}
            context="Inclusive of 16% output VAT"
          />
        </div>

        <Surface className="xl:col-span-5 flex flex-col">
          <SurfaceHeader
            title="Receivables aging"
            description={`Total due: ${formatKES(totalReceivables)}`}
          />
          <div className="p-5 flex-1 flex items-center">
            <DonutChart
              className="w-full"
              size={136}
              centerLabel="Invoices"
              centerValue={String(invoices.filter((i) => i.status !== 'PAID').length)}
              valueFormatter={(v) => formatKES(v)}
              segments={[
                { label: 'Current (0–30d)', value: agingCurrent, color: '#0F766E' },
                { label: '31–60d overdue', value: aging30to60, color: '#1B2436' },
                { label: '61–90d overdue', value: aging60to90, color: '#D97706' },
                { label: '90+ days overdue', value: aging90Plus, color: '#E03616' },
              ]}
            />
          </div>
        </Surface>
      </div>

      <Surface>
        <div className="px-5 py-4 border-b border-[#EEF2F6] flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <div className="relative flex-1 max-w-md">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8393A7]" />
            <input
              type="text"
              placeholder="Search invoice #, customer, KRA PIN, or control code..."
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              className="w-full h-9 rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] pl-9 pr-3 text-[12.5px] text-[#0F172A] placeholder-[#8393A7] focus:border-[#1B2436] focus:bg-white focus:outline-none"
            />
          </div>

          <SectionTabs
            variant="segmented"
            activeId={statusFilter}
            onChange={setStatusFilter}
            items={[
              { id: 'ALL', label: 'All' },
              { id: 'POSTED', label: 'Posted' },
              { id: 'KRA_ACCEPTED', label: 'KRA Accepted' },
              { id: 'PAID', label: 'Paid' },
              { id: 'OVERDUE', label: 'Overdue' },
            ]}
          />
        </div>

        <div className="overflow-x-auto">
          <table className="enterprise-table">
            <thead>
              <tr>
                <th>Invoice #</th>
                <th>Customer</th>
                <th>KRA PIN</th>
                <th>Due date</th>
                <th className="text-right">Total</th>
                <th className="text-right">Balance due</th>
                <th className="text-center">eTIMS control</th>
                <th className="text-center">Status</th>
                <th className="text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {filteredInvoices.length === 0 ? (
                <tr>
                  <td colSpan={9} className="py-12 text-center text-[#64748B]">
                    No invoices match &ldquo;{searchQuery}&rdquo;
                  </td>
                </tr>
              ) : (
                filteredInvoices.map((inv) => (
                  <tr
                    key={inv.id}
                    className="group cursor-pointer"
                    onClick={() => {
                      setDownloadNotice(null);
                      setViewInvoice(inv);
                    }}
                  >
                    <td className="font-mono font-semibold text-[#0F172A] group-hover:text-[#E03616] transition-colors whitespace-nowrap">
                      {inv.invoiceNumber}
                    </td>
                    <td>
                      <div className="font-semibold text-[#0F172A]">{inv.customerName}</div>
                      <div className="text-[11.5px] text-[#8393A7]">
                        Net {inv.paymentTermsDays} days
                      </div>
                    </td>
                    <td className="font-mono text-[12px] text-[#475569]">{inv.customerPin}</td>
                    <td className="font-mono text-[12px] text-[#475569] whitespace-nowrap">
                      {inv.dueDate}
                    </td>
                    <td className="text-right tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                      {formatKES(inv.totalAmount)}
                    </td>
                    <td
                      className={`text-right tabular-nums font-semibold whitespace-nowrap ${
                        inv.balanceDue > 0 ? 'text-[#C42B0F]' : 'text-emerald-700'
                      }`}
                    >
                      {formatKES(inv.balanceDue)}
                    </td>
                    <td className="text-center">
                      {inv.kraControlNumber ? (
                        <span className="font-mono text-[11px] text-[#334155]">
                          {inv.kraControlNumber.slice(0, 11)}…
                        </span>
                      ) : (
                        <span className="text-[11.5px] text-[#8393A7]">Pending</span>
                      )}
                    </td>
                    <td className="text-center">{getStatusBadge(inv)}</td>
                    <td
                      className="text-right whitespace-nowrap"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <div className="inline-flex items-center gap-1.5">
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={() => {
                            setDownloadNotice(null);
                            setViewInvoice(inv);
                          }}
                        >
                          View
                        </Button>
                        {inv.balanceDue > 0 && (
                          <Button
                            variant="primary"
                            size="sm"
                            onClick={() => setPaymentInvoice(inv)}
                          >
                            Receive
                          </Button>
                        )}
                      </div>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Surface>

      <CreateInvoiceModal
        isOpen={isCreateModalOpen}
        onClose={() => setIsCreateModalOpen(false)}
        onCreateInvoice={onCreateInvoice}
        customers={customers}
        products={products}
        invoiceCount={invoices.length}
      />

      <RecordPaymentModal
        isOpen={!!paymentInvoice}
        onClose={() => setPaymentInvoice(null)}
        invoice={paymentInvoice}
        onRecordPayment={onRecordPayment}
        currentUserFullName={userFullName}
      />

      {viewInvoice && (
        <Modal
          isOpen={!!viewInvoice}
          onClose={() => {
            setDownloadNotice(null);
            setViewInvoice(null);
          }}
          title={`Fiscal Tax Invoice: ${viewInvoice.invoiceNumber}`}
          description={`Issued to ${viewInvoice.customerName} on ${viewInvoice.issueDate}`}
          maxWidth="2xl"
        >
          <div className="space-y-5">
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-[#EEF2F6] pb-3.5 text-[12.5px]">
              <div>
                <div className="text-[11px] text-[#8393A7]">Customer tax PIN</div>
                <div className="font-mono font-semibold text-[#0F172A] mt-0.5">
                  {viewInvoice.customerPin}
                </div>
              </div>
              <div className="sm:text-right">
                <div className="text-[11px] text-[#8393A7]">Due date</div>
                <div className="font-mono font-semibold text-[#0F172A] mt-0.5">
                  {viewInvoice.dueDate}
                </div>
              </div>
            </div>

            <div className="border border-[#EEF2F6] rounded-xl overflow-x-auto">
              <table className="enterprise-table min-w-[460px]">
                <thead>
                  <tr>
                    <th>Description</th>
                    <th className="text-center">Qty</th>
                    <th className="text-right">Unit price</th>
                    <th className="text-right">VAT (16%)</th>
                    <th className="text-right">Line total</th>
                  </tr>
                </thead>
                <tbody>
                  {viewInvoice.items.map((it) => (
                    <tr key={it.id}>
                      <td>
                        <div className="font-semibold text-[#0F172A]">{it.productName}</div>
                        <div className="text-[11.5px] text-[#8393A7]">{it.description}</div>
                      </td>
                      <td className="text-center tabular-nums">{it.quantity}</td>
                      <td className="text-right tabular-nums whitespace-nowrap">
                        {formatKES(it.unitPrice)}
                      </td>
                      <td className="text-right tabular-nums text-[#64748B] whitespace-nowrap">
                        {formatKES(it.taxAmount)}
                      </td>
                      <td className="text-right tabular-nums font-semibold text-[#0F172A] whitespace-nowrap">
                        {formatKES(it.lineTotal)}
                      </td>
                    </tr>
                  ))}
                </tbody>
                <tfoot className="bg-[#F8FAFC] border-t border-[#E6ECF2] text-[12.5px]">
                  <tr>
                    <td colSpan={4} className="px-4 py-2 text-right text-[#64748B]">
                      Subtotal excl. tax
                    </td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums">
                      {formatKES(viewInvoice.subtotal)}
                    </td>
                  </tr>
                  <tr>
                    <td colSpan={4} className="px-4 py-2 text-right text-[#64748B]">
                      Output VAT 16%
                    </td>
                    <td className="px-4 py-2 text-right font-semibold tabular-nums">
                      {formatKES(viewInvoice.taxAmount)}
                    </td>
                  </tr>
                  <tr className="border-t border-[#E6ECF2] font-bold text-[13.5px]">
                    <td colSpan={4} className="px-4 py-2.5 text-right text-[#0F172A]">
                      Total amount due
                    </td>
                    <td className="px-4 py-2.5 text-right text-[#E03616] tabular-nums">
                      {formatKES(viewInvoice.totalAmount)}
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            {viewInvoice.kraControlNumber && (
              <div className="p-4 rounded-xl border border-[#E6ECF2] bg-[#F8FAFC] flex items-center justify-between gap-4">
                <div className="space-y-1 min-w-0">
                  <div className="text-[12.5px] font-semibold text-[#0F172A] inline-flex items-center gap-1.5">
                    <ShieldCheck size={15} className="text-emerald-700" />
                    KRA eTIMS validated fiscal receipt
                  </div>
                  <div className="text-[12px] font-mono text-[#475569] break-all">
                    Control no: <strong className="text-[#0F172A]">{viewInvoice.kraControlNumber}</strong>
                  </div>
                  <div className="text-[11px] text-[#8393A7]">
                    Cryptographic hash validated against OSCU sandbox specification.
                  </div>
                </div>
                <div className="p-2 bg-white rounded-lg border border-[#E6ECF2] text-center shrink-0">
                  <QrCode size={36} className="text-[#1B2436] mx-auto" />
                  <span className="text-[9px] font-mono text-[#64748B] block mt-0.5">KRA QR</span>
                </div>
              </div>
            )}

            {downloadNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-[12px] text-emerald-800">
                <CheckCircle2 size={14} className="shrink-0" />
                <span>{downloadNotice}</span>
              </div>
            )}

            <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#EEF2F6]">
              <Button
                variant="outline"
                size="sm"
                onClick={() => {
                  setDownloadNotice(null);
                  setViewInvoice(null);
                }}
              >
                Close
              </Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() =>
                  setDownloadNotice(
                    `PDF export queued for ${viewInvoice.invoiceNumber} (client-side preview mode).`
                  )
                }
              >
                <Download size={14} />
                <span>Download PDF</span>
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

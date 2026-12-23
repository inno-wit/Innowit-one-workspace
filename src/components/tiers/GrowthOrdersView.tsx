import React, { useMemo, useState } from 'react';
import {
  ShoppingBag,
  Globe,
  Store,
  Clock,
  CheckCircle2,
  Download,
  Eye,
} from 'lucide-react';
import { SalesOrderRecord } from '@/types';
import { formatKES } from '@/lib/utils';
import { exportRowsToCsv } from '@/modules/tier/config';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { KpiCard } from '@/components/ui/KpiCard';
import { SectionTabs } from '@/components/ui/SectionTabs';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

interface GrowthOrdersViewProps {
  salesOrders: SalesOrderRecord[];
  onNavigate: (path: string) => void;
}

type OrderStatusTab = 'ALL' | 'PENDING' | 'DISPATCHED' | 'COMPLETED';
type ChannelType = 'ALL' | 'ONLINE' | 'IN_STORE';

interface EnrichedOrder extends SalesOrderRecord {
  channel: 'ONLINE' | 'IN_STORE';
  sourcePlatform: string;
}

export function GrowthOrdersView({ salesOrders, onNavigate }: GrowthOrdersViewProps) {
  const [statusTab, setStatusTab] = useState<OrderStatusTab>('ALL');
  const [channel, setChannel] = useState<ChannelType>('ALL');
  const [selectedOrder, setSelectedOrder] = useState<EnrichedOrder | null>(null);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const enrichedOrders = useMemo<EnrichedOrder[]>(() => {
    const platforms = ['Web Storefront', 'Instagram Shop', 'WhatsApp Catalog', 'In-Store POS'];
    return salesOrders.map((order, idx) => {
      const isOnline = idx % 3 !== 2;
      return {
        ...order,
        channel: isOnline ? 'ONLINE' : 'IN_STORE',
        sourcePlatform: isOnline ? platforms[idx % 3] : platforms[3],
      };
    });
  }, [salesOrders]);

  const counts = useMemo(() => {
    const pending = enrichedOrders.filter(
      (o) => o.status === 'DRAFT' || o.status === 'CONFIRMED' || o.status === 'PROCESSING'
    ).length;
    const dispatched = enrichedOrders.filter((o) => o.status === 'DISPATCHED').length;
    const completed = enrichedOrders.filter((o) => o.status === 'COMPLETED').length;
    const online = enrichedOrders.filter((o) => o.channel === 'ONLINE').length;
    const inStore = enrichedOrders.filter((o) => o.channel === 'IN_STORE').length;
    return { pending, dispatched, completed, online, inStore };
  }, [enrichedOrders]);

  const filteredOrders = useMemo(() => {
    return enrichedOrders.filter((o) => {
      const matchesChannel = channel === 'ALL' || o.channel === channel;
      if (!matchesChannel) return false;
      if (statusTab === 'PENDING') {
        return o.status === 'DRAFT' || o.status === 'CONFIRMED' || o.status === 'PROCESSING';
      }
      if (statusTab === 'DISPATCHED') return o.status === 'DISPATCHED';
      if (statusTab === 'COMPLETED') return o.status === 'COMPLETED';
      return true;
    });
  }, [enrichedOrders, statusTab, channel]);

  const statusVariant = (status: SalesOrderRecord['status']) => {
    if (status === 'COMPLETED') return 'success';
    if (status === 'DISPATCHED') return 'teal';
    if (status === 'CANCELLED') return 'danger';
    return 'warning';
  };

  const handleExport = () => {
    exportRowsToCsv(
      `innowit-growth-orders-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Order #', 'Customer', 'Channel', 'Source', 'Date', 'Total (KES)', 'Status'],
      filteredOrders.map((o) => [
        o.orderNumber,
        o.customerName,
        o.channel,
        o.sourcePlatform,
        o.orderDate,
        o.totalAmountKes,
        o.status,
      ])
    );
    setExportNotice('Exported omnichannel orders CSV');
    window.setTimeout(() => setExportNotice(null), 2600);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Growth · Omnichannel Fulfillment"
        title="e-Commerce Orders"
        description="Track online storefront, social commerce, and in-store pickup orders from one queue."
        actions={
          <>
            <Button variant="outline" size="sm" onClick={handleExport}>
              <Download size={14} />
              Export Report
            </Button>
            <Button variant="primary" size="sm" onClick={() => onNavigate('/starter/pos')}>
              New In-Store Sale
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
          label="Total Orders"
          value={enrichedOrders.length.toLocaleString()}
          context="Across all channels"
          emphasis="slate"
          icon={<ShoppingBag size={16} />}
        />
        <KpiCard
          label="Online Store Orders"
          value={counts.online.toLocaleString()}
          context="Web, Instagram & WhatsApp"
          icon={<Globe size={16} />}
        />
        <KpiCard
          label="Pending Fulfillment"
          value={counts.pending.toLocaleString()}
          delta={counts.pending > 0 ? 'Action' : 'Clear'}
          deltaTone={counts.pending > 0 ? 'warning' : 'positive'}
          context="Confirmed & packing"
          icon={<Clock size={16} />}
        />
        <KpiCard
          label="Completed Orders"
          value={counts.completed.toLocaleString()}
          delta="Delivered"
          deltaTone="positive"
          context={`${counts.inStore} in-store orders total`}
          icon={<CheckCircle2 size={16} />}
        />
      </div>

      <Surface>
        <SurfaceHeader
          title="Order Queue"
          description="Filter by fulfillment stage or originating sales channel."
          actions={
            <div className="flex items-center gap-1.5">
              {([
                { id: 'ALL', label: 'All' },
                { id: 'ONLINE', label: 'Online', icon: Globe },
                { id: 'IN_STORE', label: 'In-Store', icon: Store },
              ] as const).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  onClick={() => setChannel(opt.id)}
                  className={`inline-flex items-center gap-1.5 h-8 rounded-lg px-2.5 text-[12px] font-medium transition-colors cursor-pointer ${
                    channel === opt.id
                      ? 'bg-[#1B2436] text-white'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
          }
        />

        <div className="px-5 pt-3">
          <SectionTabs
            variant="underline"
            activeId={statusTab}
            onChange={(id) => setStatusTab(id as OrderStatusTab)}
            items={[
              { id: 'ALL', label: 'All Orders', count: enrichedOrders.length },
              { id: 'PENDING', label: 'Pending', count: counts.pending },
              { id: 'DISPATCHED', label: 'Dispatched', count: counts.dispatched },
              { id: 'COMPLETED', label: 'Completed', count: counts.completed },
            ]}
          />
        </div>

        <div className="table-scroll">
          <table className="enterprise-table min-w-[700px]">
            <thead>
              <tr>
                <th>Order</th>
                <th>Customer</th>
                <th>Channel</th>
                <th>Order Date</th>
                <th className="text-right">Total</th>
                <th>Status</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {filteredOrders.length === 0 ? (
                <tr>
                  <td colSpan={7} className="text-center py-10 text-[#64748B]">
                    No orders match the current filters.
                  </td>
                </tr>
              ) : (
                filteredOrders.map((order) => (
                  <tr key={order.id}>
                    <td className="font-mono text-[12px] font-semibold text-[#0F172A]">
                      {order.orderNumber}
                    </td>
                    <td>
                      <div className="font-medium text-[#0F172A]">{order.customerName}</div>
                      <div className="text-[11px] text-[#64748B]">
                        {order.items.length} line item{order.items.length === 1 ? '' : 's'}
                      </div>
                    </td>
                    <td>
                      <Badge variant={order.channel === 'ONLINE' ? 'frost' : 'neutral'}>
                        {order.sourcePlatform}
                      </Badge>
                    </td>
                    <td className="font-mono text-[12px] text-[#64748B]">{order.orderDate}</td>
                    <td className="text-right tabular-nums font-semibold text-[#0F172A]">
                      {formatKES(order.totalAmountKes)}
                    </td>
                    <td>
                      <Badge variant={statusVariant(order.status)}>
                        {order.status.replace('_', ' ')}
                      </Badge>
                    </td>
                    <td className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => setSelectedOrder(order)}
                      >
                        <Eye size={13} />
                        Details
                      </Button>
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </Surface>

      <Modal
        isOpen={Boolean(selectedOrder)}
        onClose={() => setSelectedOrder(null)}
        title={selectedOrder ? `Order ${selectedOrder.orderNumber}` : 'Order Details'}
        description={
          selectedOrder
            ? `${selectedOrder.customerName} · ${selectedOrder.sourcePlatform}`
            : undefined
        }
        maxWidth="lg"
      >
        {selectedOrder && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 text-[12px]">
              <div className="rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] p-2.5">
                <div className="text-[#64748B]">Order Date</div>
                <div className="font-semibold text-[#0F172A] mt-0.5 font-mono">
                  {selectedOrder.orderDate}
                </div>
              </div>
              <div className="rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] p-2.5">
                <div className="text-[#64748B]">Dispatch By</div>
                <div className="font-semibold text-[#0F172A] mt-0.5 font-mono">
                  {selectedOrder.expectedDispatchDate}
                </div>
              </div>
              <div className="rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] p-2.5">
                <div className="text-[#64748B]">Channel</div>
                <div className="font-semibold text-[#0F172A] mt-0.5">
                  {selectedOrder.sourcePlatform}
                </div>
              </div>
              <div className="rounded-lg border border-[#E6ECF2] bg-[#F8FAFC] p-2.5">
                <div className="text-[#64748B]">Status</div>
                <div className="mt-0.5">
                  <Badge variant={statusVariant(selectedOrder.status)}>
                    {selectedOrder.status}
                  </Badge>
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E6ECF2] overflow-hidden">
              <table className="enterprise-table">
                <thead>
                  <tr>
                    <th>Item</th>
                    <th className="text-right">Qty</th>
                    <th className="text-right">Unit Price</th>
                    <th className="text-right">Line Total</th>
                  </tr>
                </thead>
                <tbody>
                  {selectedOrder.items.map((item) => (
                    <tr key={item.id}>
                      <td>
                        <div className="font-medium text-[#0F172A]">{item.productName}</div>
                        <div className="text-[11px] font-mono text-[#8393A7]">{item.productSku}</div>
                      </td>
                      <td className="text-right tabular-nums">{item.quantity}</td>
                      <td className="text-right tabular-nums">{formatKES(item.unitPriceKes)}</td>
                      <td className="text-right tabular-nums font-semibold">
                        {formatKES(item.lineTotalKes)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="flex items-center justify-between pt-2 border-t border-[#EEF2F6]">
              <div className="text-[12px] text-[#64748B]">
                Sales Rep: <span className="font-medium text-[#0F172A]">{selectedOrder.salesRepName}</span>
              </div>
              <div className="text-[15px] font-bold text-[#0F172A] tabular-nums">
                Total: {formatKES(selectedOrder.totalAmountKes)}
              </div>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

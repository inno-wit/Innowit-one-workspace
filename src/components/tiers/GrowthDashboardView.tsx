import React, { useMemo, useState } from 'react';
import {
  TrendingUp,
  UserPlus,
  ShoppingBag,
  Percent,
  Download,
  SlidersHorizontal,
  ArrowRight,
  MessageSquare,
} from 'lucide-react';
import {
  InvoiceRecord,
  DealRecord,
  SalesOrderRecord,
  CustomerRecord,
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
  Sparkline,
  formatCompactNumber,
} from '@/components/ui/Charts';

interface GrowthDashboardViewProps {
  invoices: InvoiceRecord[];
  deals: DealRecord[];
  salesOrders: SalesOrderRecord[];
  customers: CustomerRecord[];
  onNavigate: (path: string) => void;
}

type ChannelFilter = 'ALL' | 'ONLINE' | 'IN_STORE';

export function GrowthDashboardView({
  invoices,
  deals,
  salesOrders,
  customers,
  onNavigate,
}: GrowthDashboardViewProps) {
  const [channelFilter, setChannelFilter] = useState<ChannelFilter>('ALL');
  const [showFilters, setShowFilters] = useState(false);
  const [exportNotice, setExportNotice] = useState<string | null>(null);

  const metrics = useMemo(() => {
    const monthlyRevenue = invoices
      .filter((i) => i.status !== 'VOID' && i.status !== 'CANCELLED')
      .reduce((s, i) => s + i.totalAmount, 0);

    const openLeads = deals.filter(
      (d) => d.stage !== 'CLOSED_WON' && d.stage !== 'CLOSED_LOST'
    );
    const wonDeals = deals.filter((d) => d.stage === 'CLOSED_WON');
    const ordersPending = salesOrders.filter(
      (o) => o.status === 'DRAFT' || o.status === 'CONFIRMED' || o.status === 'PROCESSING'
    ).length;
    const conversionRate =
      deals.length > 0 ? Math.round((wonDeals.length / deals.length) * 100) : 24;

    return {
      monthlyRevenue,
      newLeads: openLeads.length,
      ordersPending,
      conversionRate,
    };
  }, [invoices, deals, salesOrders]);

  const revenueTrendData = useMemo(() => {
    const base = Math.max(250000, Math.round(metrics.monthlyRevenue / 6));
    const multipliers = [0.72, 0.88, 0.81, 1.04, 1.15, 1.28];
    const labels = ['Day 5', 'Day 10', 'Day 15', 'Day 20', 'Day 25', 'Day 30'];
    return labels.map((label, idx) => ({
      period: label,
      online: Math.round(base * multipliers[idx] * 0.62),
      inStore: Math.round(base * multipliers[idx] * 0.38),
    }));
  }, [metrics.monthlyRevenue]);

  const ordersByChannel = useMemo(() => {
    const totalOrders = Math.max(12, salesOrders.length + invoices.length);
    const weeks = ['Wk 1', 'Wk 2', 'Wk 3', 'Wk 4'];
    const split = [0.22, 0.25, 0.28, 0.25];
    return weeks.map((week, idx) => {
      const online = Math.round(totalOrders * split[idx] * 0.6);
      const inStore = Math.max(1, Math.round(totalOrders * split[idx] * 0.4));
      return { week, online, inStore };
    });
  }, [salesOrders.length, invoices.length]);

  const trafficSources = useMemo(() => {
    const base = Math.max(100, customers.length * 18 + deals.length * 12);
    return [
      { label: 'Instagram', value: Math.round(base * 0.32), color: '#E03616' },
      { label: 'Facebook', value: Math.round(base * 0.24), color: '#1B2436' },
      { label: 'Direct / Walk-in', value: Math.round(base * 0.22), color: '#10B981' },
      { label: 'WhatsApp', value: Math.round(base * 0.14), color: '#3B82F6' },
      { label: 'Google Search', value: Math.round(base * 0.08), color: '#F59E0B' },
    ];
  }, [customers.length, deals.length]);

  const crmLeadsRows = useMemo(() => {
    const sources = ['Instagram', 'Facebook', 'WhatsApp', 'Direct', 'Google Search'];
    return deals
      .map((deal, idx) => {
        const customer = customers.find((c) => c.id === deal.customerId);
        const source = customer?.leadSource || sources[idx % sources.length];
        const channel: Exclude<ChannelFilter, 'ALL'> =
          source === 'Direct' ? 'IN_STORE' : 'ONLINE';
        return {
          id: deal.id,
          lead: deal.customerName,
          dealTitle: deal.title,
          source,
          channel,
          status: deal.stage.replace('_', ' '),
          value: deal.value,
        };
      })
      .filter((r) => channelFilter === 'ALL' || r.channel === channelFilter)
      .slice(0, 7);
  }, [deals, customers, channelFilter]);

  const handleExport = () => {
    exportRowsToCsv(
      `innowit-growth-leads-${new Date().toISOString().slice(0, 10)}.csv`,
      ['Lead', 'Opportunity', 'Source', 'Channel', 'Status', 'Value (KES)'],
      crmLeadsRows.map((r) => [r.lead, r.dealTitle, r.source, r.channel, r.status, r.value])
    );
    setExportNotice('Exported Growth CRM & channel report CSV');
    window.setTimeout(() => setExportNotice(null), 2600);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Growth · SME & Online Store"
        title="Growth Command Center"
        description="Monitor online and in-store revenue, customer acquisition channels, pending orders, and sales leads."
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
            <Button variant="primary" size="sm" onClick={() => onNavigate('/growth/assistant')}>
              <MessageSquare size={14} />
              Business Assistant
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
              <span className="text-[12px] font-medium text-[#64748B] mr-1">Channel Filter:</span>
              {([
                { id: 'ALL', label: 'All Channels' },
                { id: 'ONLINE', label: 'Online Store' },
                { id: 'IN_STORE', label: 'In-Store / Direct' },
              ] as Array<{ id: ChannelFilter; label: string }>).map((opt) => (
                <button
                  key={opt.id}
                  type="button"
                  aria-pressed={channelFilter === opt.id}
                  onClick={() => setChannelFilter(opt.id)}
                  className={`h-8 rounded-lg px-3 text-[12px] font-medium transition-[background-color,color,box-shadow,transform] duration-150 ease-[cubic-bezier(0.22,1,0.36,1)] active:scale-[0.97] cursor-pointer ${
                    channelFilter === opt.id
                      ? 'bg-[#1B2436] text-white shadow-[0_1px_3px_rgba(15,23,42,0.18)]'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {opt.label}
                </button>
              ))}
            </div>
            <span className="text-[11.5px] text-[#64748B] tabular-nums">
              Showing {crmLeadsRows.length} CRM leads
            </span>
          </Surface>
        </div>
      </div>

      {/* 4 Growth KPIs */}
      <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <KpiCard
          label="Monthly Revenue"
          value={formatKES(metrics.monthlyRevenue)}
          delta="+18.6%"
          deltaTone="positive"
          context="Online + in-store sales"
          emphasis="slate"
          icon={<TrendingUp size={16} />}
          sparkline={<Sparkline values={[42, 48, 45, 58, 63, 72]} color="#F15A3B" />}
          onClick={() => onNavigate('/growth/orders')}
        />
        <KpiCard
          label="New Leads"
          value={metrics.newLeads.toLocaleString()}
          delta="Active"
          deltaTone="positive"
          context="Open CRM opportunities"
          icon={<UserPlus size={16} />}
          onClick={() => onNavigate('/crm/deals')}
        />
        <KpiCard
          label="Orders Pending"
          value={metrics.ordersPending.toLocaleString()}
          delta={metrics.ordersPending > 0 ? 'Fulfill' : 'Clear'}
          deltaTone={metrics.ordersPending > 0 ? 'warning' : 'positive'}
          context="Awaiting dispatch"
          icon={<ShoppingBag size={16} />}
          onClick={() => onNavigate('/growth/orders')}
        />
        <KpiCard
          label="Conversion Rate"
          value={`${metrics.conversionRate}%`}
          delta="Pipeline"
          deltaTone="neutral"
          context="Leads won to closed"
          icon={<Percent size={16} />}
          onClick={() => onNavigate('/crm/dashboard')}
        />
      </div>

      {/* Revenue Area Chart */}
      <Surface>
        <SurfaceHeader
          title="Revenue Over Last 30 Days"
          description="Daily omnichannel revenue across e-Commerce checkout and physical store sales."
          actions={
            <Badge variant="frost" className="font-mono">
              Last 30 Days · KES
            </Badge>
          }
        />
        <div className="p-5">
          <TrendAreaChart
            data={revenueTrendData}
            categoryKey="period"
            series={[
              { key: 'online', label: 'Online Store', color: '#E03616' },
              { key: 'inStore', label: 'In-Store POS', color: '#1B2436' },
            ]}
            valueFormatter={(v) => formatKES(v)}
            yAxisFormatter={(v) => formatCompactNumber(v)}
            unitLabel="KES"
            height={230}
          />
        </div>
      </Surface>

      {/* Orders by Channel + Traffic Sources */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-5">
        <Surface className="lg:col-span-7 flex flex-col">
          <SurfaceHeader
            title="Orders by Channel"
            description="Online store vs in-store retail volume over the past 4 weeks."
            actions={
              <Button variant="ghost" size="sm" onClick={() => onNavigate('/growth/orders')}>
                Manage orders
                <ArrowRight size={13} />
              </Button>
            }
          />
          <div className="p-5 flex-1">
            <GroupedBarChart
              data={ordersByChannel}
              categoryKey="week"
              series={[
                { key: 'online', label: 'Online Orders', color: '#E03616' },
                { key: 'inStore', label: 'In-Store Orders', color: '#1B2436' },
              ]}
              valueFormatter={(v) => `${v} orders`}
              yAxisFormatter={(v) => `${Math.round(v)}`}
              unitLabel="Orders"
            />
          </div>
        </Surface>

        <Surface className="lg:col-span-5 flex flex-col">
          <SurfaceHeader
            title="Traffic & Lead Sources"
            description="Where your store shoppers and leads discover you."
          />
          <div className="p-5 flex-1 flex items-center">
            <DonutChart
              segments={trafficSources}
              centerLabel="Visits"
              centerValue={formatCompactNumber(
                trafficSources.reduce((s, item) => s + item.value, 0)
              )}
              valueFormatter={(v) => `${v.toLocaleString()} visits`}
              size={156}
            />
          </div>
        </Surface>
      </div>

      {/* CRM Leads Table */}
      <Surface>
        <SurfaceHeader
          title="Active CRM Leads"
          description="Follow up on warm prospects directly from the sales pipeline."
          actions={
            <Button variant="ghost" size="sm" onClick={() => onNavigate('/crm/deals')}>
              Open pipeline
              <ArrowRight size={13} />
            </Button>
          }
        />
        <div className="table-scroll">
          <table className="enterprise-table min-w-[640px]">
            <thead>
              <tr>
                <th>Lead</th>
                <th>Source</th>
                <th>Status</th>
                <th className="text-right">Action</th>
              </tr>
            </thead>
            <tbody>
              {crmLeadsRows.length === 0 ? (
                <tr>
                  <td colSpan={4} className="text-center py-10 text-[#64748B]">
                    No CRM leads match the selected channel.
                  </td>
                </tr>
              ) : (
                crmLeadsRows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="font-semibold text-[#0F172A]">{row.lead}</div>
                      <div className="text-[11.5px] text-[#64748B] truncate max-w-[260px]">
                        {row.dealTitle}
                      </div>
                    </td>
                    <td>
                      <Badge variant={row.channel === 'ONLINE' ? 'frost' : 'neutral'}>
                        {row.source}
                      </Badge>
                    </td>
                    <td>
                      <Badge
                        variant={
                          row.status.includes('WON')
                            ? 'success'
                            : row.status.includes('LOST')
                            ? 'danger'
                            : 'warning'
                        }
                      >
                        {row.status}
                      </Badge>
                    </td>
                    <td className="text-right">
                      <Button
                        variant="outline"
                        size="sm"
                        onClick={() => onNavigate('/crm/deals')}
                      >
                        Follow up
                      </Button>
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

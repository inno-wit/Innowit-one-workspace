import React, { useState, useRef, useEffect } from 'react';
import {
  Send,
  Sparkles,
  Package,
  TrendingUp,
  Users,
  ShoppingBag,
  ArrowRight,
  RotateCcw,
} from 'lucide-react';
import {
  Account,
  CustomerRecord,
  DealRecord,
  InvoiceRecord,
  ProductRecord,
  SalesOrderRecord,
} from '@/types';
import { formatKES } from '@/lib/utils';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';

interface BusinessAssistantViewProps {
  products: ProductRecord[];
  invoices: InvoiceRecord[];
  customers: CustomerRecord[];
  deals: DealRecord[];
  salesOrders: SalesOrderRecord[];
  accounts: Account[];
  onNavigate: (path: string) => void;
}

interface ChatMessage {
  id: string;
  sender: 'USER' | 'ASSISTANT';
  text: string;
  timestamp: string;
  highlights?: Array<{ label: string; value: string }>;
  cta?: { label: string; href: string };
}

const SUGGESTED_PROMPTS = [
  'Which items are low on stock?',
  'Summarize my sales & overdue invoices',
  'How is my CRM pipeline performing?',
  'How many orders are pending dispatch?',
  'Show my top customers by revenue',
];

export function BusinessAssistantView({
  products,
  invoices,
  customers,
  deals,
  salesOrders,
  accounts,
  onNavigate,
}: BusinessAssistantViewProps) {
  const createWelcomeMessage = (): ChatMessage => ({
    id: 'welcome',
    sender: 'ASSISTANT',
    timestamp: 'Just now',
    text: 'Welcome to your Business Assistant. Ask about low stock items, sales totals, pending orders, overdue invoices, or top customers — I analyze your live workspace data locally without sending anything to external services.',
    highlights: [
      { label: 'Active Invoices', value: String(invoices.length) },
      { label: 'Catalog SKUs', value: String(products.length) },
      { label: 'Open Deals', value: String(deals.filter((d) => d.stage !== 'CLOSED_WON' && d.stage !== 'CLOSED_LOST').length) },
    ],
  });

  const [messages, setMessages] = useState<ChatMessage[]>([createWelcomeMessage()]);
  const [input, setInput] = useState('');
  const endRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    endRef.current?.scrollIntoView({ behavior: 'smooth' });
  }, [messages]);

  const answerQuery = (query: string): ChatMessage => {
    const q = query.toLowerCase();
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

    if (q.includes('stock') || q.includes('inventory') || q.includes('low')) {
      const low = products.filter((p) => p.stockOnHand <= p.reorderLevel);
      const totalVal = products.reduce((s, p) => s + Math.max(0, p.stockOnHand) * p.unitPriceKes, 0);
      return {
        id: `a-${Date.now()}`,
        sender: 'ASSISTANT',
        timestamp: nowTime,
        text:
          low.length > 0
            ? `Found ${low.length} item${low.length === 1 ? '' : 's'} at or below reorder threshold: ${low
                .slice(0, 4)
                .map((p) => `${p.name} (${p.stockOnHand} left)`)
                .join(', ')}. Consider creating a restock order soon.`
            : 'All catalog items are currently above their reorder levels. Stock health looks strong.',
        highlights: [
          { label: 'Low Stock SKUs', value: String(low.length) },
          { label: 'Total Catalog', value: String(products.length) },
          { label: 'Stock Value', value: formatKES(totalVal) },
        ],
        cta: { label: 'Open Inventory', href: '/inventory/products' },
      };
    }

    if (q.includes('overdue') || q.includes('invoice') || q.includes('sale') || q.includes('revenue')) {
      const active = invoices.filter((i) => i.status !== 'VOID' && i.status !== 'CANCELLED');
      const totalSales = active.reduce((s, i) => s + i.totalAmount, 0);
      const paid = active.reduce((s, i) => s + i.paidAmount, 0);
      const unpaid = active.reduce((s, i) => s + i.balanceDue, 0);
      const overdueCount = active.filter((i) => i.status === 'OVERDUE').length;
      const vatAcc = accounts.find((a) => a.accountNumber === '2020');
      return {
        id: `a-${Date.now()}`,
        sender: 'ASSISTANT',
        timestamp: nowTime,
        text: `You have ${active.length} active sales invoices totaling ${formatKES(totalSales)}. Collected payments stand at ${formatKES(paid)}, with ${formatKES(unpaid)} still receivable${overdueCount > 0 ? ` (${overdueCount} marked overdue)` : ''}.`,
        highlights: [
          { label: 'Total Sales', value: formatKES(totalSales) },
          { label: 'Receivables Due', value: formatKES(unpaid) },
          { label: 'Output VAT', value: formatKES(vatAcc?.balance || 0) },
        ],
        cta: { label: 'View Sales Invoices', href: '/accounting/invoices' },
      };
    }

    if (q.includes('crm') || q.includes('deal') || q.includes('lead') || q.includes('pipeline')) {
      const openDeals = deals.filter((d) => d.stage !== 'CLOSED_WON' && d.stage !== 'CLOSED_LOST');
      const wonDeals = deals.filter((d) => d.stage === 'CLOSED_WON');
      const pipelineValue = openDeals.reduce((s, d) => s + d.value, 0);
      const winRate = deals.length > 0 ? Math.round((wonDeals.length / deals.length) * 100) : 0;
      return {
        id: `a-${Date.now()}`,
        sender: 'ASSISTANT',
        timestamp: nowTime,
        text: `Your CRM pipeline holds ${openDeals.length} active opportunities worth ${formatKES(pipelineValue)}. So far ${wonDeals.length} deal${wonDeals.length === 1 ? ' is' : 's are'} closed-won (${winRate}% conversion rate).`,
        highlights: [
          { label: 'Open Deals', value: String(openDeals.length) },
          { label: 'Pipeline Value', value: formatKES(pipelineValue) },
          { label: 'Win Rate', value: `${winRate}%` },
        ],
        cta: { label: 'Open Deals Pipeline', href: '/crm/deals' },
      };
    }

    if (q.includes('order') || q.includes('dispatch') || q.includes('ecommerce') || q.includes('pending')) {
      const pending = salesOrders.filter(
        (o) => o.status === 'DRAFT' || o.status === 'CONFIRMED' || o.status === 'PROCESSING'
      );
      const dispatched = salesOrders.filter((o) => o.status === 'DISPATCHED');
      const orderVal = pending.reduce((s, o) => s + o.totalAmountKes, 0);
      return {
        id: `a-${Date.now()}`,
        sender: 'ASSISTANT',
        timestamp: nowTime,
        text: `There are currently ${pending.length} orders pending fulfillment (worth ${formatKES(orderVal)}) and ${dispatched.length} already dispatched across your online and in-store channels.`,
        highlights: [
          { label: 'Pending Orders', value: String(pending.length) },
          { label: 'Dispatched', value: String(dispatched.length) },
          { label: 'Pending Value', value: formatKES(orderVal) },
        ],
        cta: { label: 'Manage e-Commerce Orders', href: '/growth/orders' },
      };
    }

    if (q.includes('customer') || q.includes('top') || q.includes('client')) {
      const top = [...customers].sort((a, b) => b.totalRevenueKes - a.totalRevenueKes).slice(0, 3);
      return {
        id: `a-${Date.now()}`,
        sender: 'ASSISTANT',
        timestamp: nowTime,
        text:
          top.length > 0
            ? `Your top customers by lifetime revenue are ${top
                .map((c) => `${c.name} (${formatKES(c.totalRevenueKes)})`)
                .join(', ')}.`
            : 'No customer revenue records are available yet.',
        highlights: top.map((c) => ({
          label: c.name.length > 18 ? `${c.name.slice(0, 16)}…` : c.name,
          value: formatKES(c.totalRevenueKes),
        })),
        cta: { label: 'Open Customer Directory', href: '/crm/customers' },
      };
    }

    return {
      id: `a-${Date.now()}`,
      sender: 'ASSISTANT',
      timestamp: nowTime,
      text: 'I can look up live workspace figures for low stock items, sales & overdue invoices, CRM pipeline performance, pending e-Commerce orders, and top customers. Try one of the quick prompts below.',
    };
  };

  const handleSend = (rawText?: string) => {
    const text = (rawText ?? input).trim();
    if (!text) return;
    const nowTime = new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const userMsg: ChatMessage = {
      id: `u-${Date.now()}`,
      sender: 'USER',
      text,
      timestamp: nowTime,
    };
    const reply = answerQuery(text);
    setMessages((prev) => [...prev, userMsg, reply]);
    setInput('');
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Growth · Business Assistant"
        title="Business Assistant"
        description="Ask plain-language questions about your stock, sales, orders, and leads."
        meta="Simulated Local Mode · No External API"
        actions={
          <Button variant="outline" size="sm" onClick={() => setMessages([createWelcomeMessage()])}>
            <RotateCcw size={14} />
            Reset Chat
          </Button>
        }
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Chat Workspace */}
        <Surface className="xl:col-span-8 flex flex-col h-[calc(100dvh-16rem)] min-h-[460px] max-h-[680px]">
          <SurfaceHeader
            title="Live Workspace Insights"
            description="Answers are computed deterministically from your current browser state."
            actions={<Badge variant="slateBlue">Local Engine</Badge>}
          />

          {/* Messages */}
          <div className="flex-1 overflow-y-auto p-5 space-y-4 bg-[#F8FAFC]/60">
            {messages.map((msg) => {
              const isUser = msg.sender === 'USER';
              return (
                <div
                  key={msg.id}
                  className={`flex ${isUser ? 'justify-end' : 'justify-start'}`}
                >
                  <div
                    className={`max-w-[90%] sm:max-w-[82%] rounded-2xl px-4 py-3 text-[13px] leading-relaxed shadow-[0_1px_2px_rgba(15,23,42,0.04)] ${
                      isUser
                        ? 'bg-[#1B2436] text-white'
                        : 'bg-white border border-[#E6ECF2] text-[#1E293B]'
                    }`}
                  >
                    <div className="flex items-center justify-between gap-4 mb-1">
                      <span
                        className={`text-[10.5px] font-semibold flex items-center gap-1.5 ${
                          isUser ? 'text-slate-300' : 'text-[#E03616]'
                        }`}
                      >
                        {!isUser && <Sparkles size={11} />}
                        {isUser ? 'You' : 'Innowit Assistant'}
                      </span>
                      <span
                        className={`text-[10px] font-mono ${
                          isUser ? 'text-slate-400' : 'text-[#94A3B8]'
                        }`}
                      >
                        {msg.timestamp}
                      </span>
                    </div>

                    <p>{msg.text}</p>

                    {msg.highlights && msg.highlights.length > 0 && (
                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2 mt-3 pt-3 border-t border-[#EEF2F6]">
                        {msg.highlights.map((h) => (
                          <div
                            key={h.label}
                            className="rounded-lg bg-[#F8FAFC] border border-[#E6ECF2] px-2.5 py-2"
                          >
                            <div className="text-[10.5px] text-[#64748B] truncate">{h.label}</div>
                            <div className="text-[12.5px] font-bold text-[#0F172A] tabular-nums mt-0.5 truncate">
                              {h.value}
                            </div>
                          </div>
                        ))}
                      </div>
                    )}

                    {msg.cta && (
                      <div className="mt-3">
                        <button
                          type="button"
                          onClick={() => onNavigate(msg.cta!.href)}
                          className="inline-flex items-center gap-1 text-[12px] font-semibold text-[#E03616] hover:text-[#C42B0F] cursor-pointer"
                        >
                          {msg.cta.label}
                          <ArrowRight size={13} />
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              );
            })}
            <div ref={endRef} />
          </div>

          {/* Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              handleSend();
            }}
            className="p-3.5 border-t border-[#EEF2F6] bg-white flex items-center gap-2"
          >
            <input
              type="text"
              value={input}
              onChange={(e) => setInput(e.target.value)}
              placeholder="Ask about low stock, sales totals, pending orders, or top customers..."
              className="flex-1 h-10 rounded-xl border border-[#D8E2EC] bg-[#F8FAFC] px-3.5 text-[13px] text-[#0F172A] placeholder:text-[#8393A7] focus:border-[#1B2436] focus:bg-white focus:outline-none min-w-0"
            />
            <Button type="submit" variant="primary" size="md" disabled={!input.trim()}>
              <Send size={14} />
              <span className="hidden sm:inline">Ask</span>
            </Button>
          </form>
        </Surface>

        {/* Suggested Prompts & Snapshot */}
        <div className="xl:col-span-4 space-y-5">
          <Surface padded className="space-y-3">
            <h3 className="text-[13.5px] font-semibold text-[#0F172A]">Quick Prompts</h3>
            <p className="text-[12px] text-[#64748B]">
              Click any question below for an instant summary from your live store records.
            </p>
            <div className="space-y-2 pt-1">
              {SUGGESTED_PROMPTS.map((prompt) => (
                <button
                  key={prompt}
                  type="button"
                  onClick={() => handleSend(prompt)}
                  className="w-full text-left rounded-xl border border-[#E6ECF2] bg-[#F8FAFC] hover:bg-white hover:border-[#C2D0DE] px-3.5 py-2.5 text-[12.5px] font-medium text-[#1E293B] transition-colors cursor-pointer flex items-center justify-between gap-2"
                >
                  <span>{prompt}</span>
                  <ArrowRight size={13} className="text-[#94A3B8] shrink-0" />
                </button>
              ))}
            </div>
          </Surface>

          <Surface padded className="space-y-3">
            <h3 className="text-[13.5px] font-semibold text-[#0F172A]">Connected Local Data</h3>
            <div className="space-y-2.5 text-[12.5px]">
              <div className="flex items-center justify-between text-[#475569]">
                <span className="inline-flex items-center gap-2">
                  <Package size={14} className="text-[#1B2436]" /> Inventory Items
                </span>
                <span className="font-semibold text-[#0F172A] tabular-nums">{products.length}</span>
              </div>
              <div className="flex items-center justify-between text-[#475569]">
                <span className="inline-flex items-center gap-2">
                  <TrendingUp size={14} className="text-[#E03616]" /> Sales Invoices
                </span>
                <span className="font-semibold text-[#0F172A] tabular-nums">{invoices.length}</span>
              </div>
              <div className="flex items-center justify-between text-[#475569]">
                <span className="inline-flex items-center gap-2">
                  <Users size={14} className="text-[#1B2436]" /> Customers & Leads
                </span>
                <span className="font-semibold text-[#0F172A] tabular-nums">
                  {customers.length} / {deals.length}
                </span>
              </div>
              <div className="flex items-center justify-between text-[#475569]">
                <span className="inline-flex items-center gap-2">
                  <ShoppingBag size={14} className="text-[#1B2436]" /> e-Commerce Orders
                </span>
                <span className="font-semibold text-[#0F172A] tabular-nums">
                  {salesOrders.length}
                </span>
              </div>
            </div>
            <p className="text-[11px] text-[#8393A7] pt-2 border-t border-[#F1F5F9]">
              Simulated local assistant — zero external API calls or LLM keys required.
            </p>
          </Surface>
        </div>
      </div>
    </div>
  );
}

import React, { useMemo, useState } from 'react';
import {
  Search,
  Plus,
  Minus,
  Trash2,
  ShoppingCart,
  CheckCircle2,
  CreditCard,
  Smartphone,
  Banknote,
  Receipt,
} from 'lucide-react';
import { CustomerRecord, InvoiceLineItem, InvoiceRecord, ProductRecord } from '@/types';
import { formatKES } from '@/lib/utils';
import { PageHeader } from '@/components/ui/PageHeader';
import { Surface, SurfaceHeader } from '@/components/ui/Surface';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { Modal } from '@/components/ui/Modal';

interface StarterPosViewProps {
  products: ProductRecord[];
  customers: CustomerRecord[];
  branchName: string;
  onCreateInvoice: (invoice: InvoiceRecord) => void;
}

interface CartItem {
  product: ProductRecord;
  qty: number;
}

type PaymentTender = 'CASH' | 'MPESA_DEMO' | 'CARD_DEMO';

export function StarterPosView({
  products,
  customers,
  branchName,
  onCreateInvoice,
}: StarterPosViewProps) {
  const [search, setSearch] = useState('');
  const [categoryFilter, setCategoryFilter] = useState('ALL');
  const [cart, setCart] = useState<CartItem[]>([]);
  const [selectedCustomerId, setSelectedCustomerId] = useState<string>(
    customers[0]?.id || 'walk-in'
  );
  const [tender, setTender] = useState<PaymentTender>('MPESA_DEMO');
  const [receiptInvoice, setReceiptInvoice] = useState<InvoiceRecord | null>(null);

  const categories = useMemo(() => {
    const unique = Array.from(new Set(products.map((p) => p.category || 'General')));
    return ['ALL', ...unique];
  }, [products]);

  const filteredProducts = useMemo(() => {
    const q = search.trim().toLowerCase();
    return products.filter((p) => {
      const matchesCat = categoryFilter === 'ALL' || (p.category || 'General') === categoryFilter;
      const matchesQuery =
        !q ||
        p.name.toLowerCase().includes(q) ||
        p.sku.toLowerCase().includes(q) ||
        (p.category || '').toLowerCase().includes(q);
      return matchesCat && matchesQuery;
    });
  }, [products, search, categoryFilter]);

  const addToCart = (product: ProductRecord) => {
    setCart((prev) => {
      const existing = prev.find((c) => c.product.id === product.id);
      if (existing) {
        return prev.map((c) =>
          c.product.id === product.id ? { ...c, qty: c.qty + 1 } : c
        );
      }
      return [...prev, { product, qty: 1 }];
    });
  };

  const updateQty = (productId: string, delta: number) => {
    setCart((prev) =>
      prev
        .map((c) => (c.product.id === productId ? { ...c, qty: c.qty + delta } : c))
        .filter((c) => c.qty > 0)
    );
  };

  const removeFromCart = (productId: string) => {
    setCart((prev) => prev.filter((c) => c.product.id !== productId));
  };

  const totals = useMemo(() => {
    let subtotal = 0;
    let tax = 0;
    cart.forEach(({ product, qty }) => {
      const lineSub = product.unitPriceKes * qty;
      const lineTax = Math.round(lineSub * (product.vatRate || 0));
      subtotal += lineSub;
      tax += lineTax;
    });
    return { subtotal, tax, total: subtotal + tax, itemCount: cart.reduce((s, c) => s + c.qty, 0) };
  }, [cart]);

  const handleCheckout = () => {
    if (cart.length === 0) return;

    const customer = customers.find((c) => c.id === selectedCustomerId);
    const today = new Date().toISOString().slice(0, 10);
    const invNumber = `POS-${Date.now().toString().slice(-6)}`;

    const items: InvoiceLineItem[] = cart.map(({ product, qty }, idx) => {
      const lineSub = product.unitPriceKes * qty;
      const taxRate = product.vatRate || 0;
      const taxAmount = Math.round(lineSub * taxRate);
      return {
        id: `pos_li_${Date.now()}_${idx}`,
        productId: product.id,
        productName: product.name,
        description: product.name,
        quantity: qty,
        unitPrice: product.unitPriceKes,
        taxRate,
        taxClassification:
          taxRate > 0 ? 'STANDARD_16' : product.taxCode === 'B' ? 'ZERO_RATED_0' : 'EXEMPT',
        taxAmount,
        lineTotal: lineSub + taxAmount,
      };
    });

    const newInvoice: InvoiceRecord = {
      id: `inv_pos_${Date.now()}`,
      invoiceNumber: invNumber,
      customerId: customer?.id || 'walk-in',
      customerName: customer?.name || 'Walk-in Retail Customer',
      customerPin: customer?.kraPin || 'P000000000A',
      issueDate: today,
      dueDate: today,
      paymentTermsDays: 0,
      status: 'PAID',
      items,
      subtotal: totals.subtotal,
      taxableAmount: totals.subtotal,
      taxAmount: totals.tax,
      totalAmount: totals.total,
      paidAmount: totals.total,
      balanceDue: 0,
      payments: [
        {
          id: `pay_pos_${Date.now()}`,
          invoiceId: `inv_pos_${Date.now()}`,
          invoiceNumber: invNumber,
          customerName: customer?.name || 'Walk-in Retail Customer',
          paymentNumber: `RCP-${Date.now().toString().slice(-5)}`,
          date: today,
          amount: totals.total,
          paymentMethod: tender === 'CASH' ? 'CASH' : tender === 'MPESA_DEMO' ? 'M-PESA' : 'BANK_TRANSFER',
          referenceCode: tender === 'CASH' ? 'CASH-DRAWER' : `DEMO-${Date.now().toString().slice(-6)}`,
          recordedBy: 'POS Cashier',
          notes: 'Simulated local POS checkout (no live payment gateway)',
        },
      ],
      createdAt: new Date().toISOString(),
    };

    onCreateInvoice(newInvoice);
    setReceiptInvoice(newInvoice);
    setCart([]);
  };

  return (
    <div className="space-y-6">
      <PageHeader
        kicker="Starter · Point of Sale"
        meta={branchName}
        title="POS Checkout"
        description="Tap products to build a basket, pick a customer, and complete a local retail sale receipt."
      />

      <div className="grid grid-cols-1 xl:grid-cols-12 gap-5 items-start">
        {/* Product Catalog */}
        <Surface className="xl:col-span-8">
          <div className="p-4 border-b border-[#EEF2F6] flex flex-col sm:flex-row sm:items-center gap-3">
            <div className="relative flex-1 min-w-0">
              <Search
                size={15}
                className="absolute left-3 top-1/2 -translate-y-1/2 text-[#8393A7]"
              />
              <input
                type="text"
                value={search}
                onChange={(e) => setSearch(e.target.value)}
                placeholder="Search products by name, SKU, or category..."
                className="w-full h-9 rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] pl-9 pr-3 text-[13px] text-[#0F172A] placeholder:text-[#8393A7] focus:border-[#1B2436] focus:bg-white focus:outline-none"
              />
            </div>
            <div className="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => setCategoryFilter(cat)}
                  className={`h-8 rounded-lg px-2.5 text-[12px] font-medium whitespace-nowrap shrink-0 transition-colors cursor-pointer ${
                    categoryFilter === cat
                      ? 'bg-[#1B2436] text-white'
                      : 'bg-[#F1F5F9] text-[#475569] hover:bg-[#E2E8F0] hover:text-[#0F172A]'
                  }`}
                >
                  {cat === 'ALL' ? 'All Items' : cat}
                </button>
              ))}
            </div>
          </div>

          <div className="p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3">
            {filteredProducts.map((product) => {
              const inCart = cart.find((c) => c.product.id === product.id);
              const lowStock = product.stockOnHand <= product.reorderLevel;
              return (
                <button
                  key={product.id}
                  type="button"
                  onClick={() => addToCart(product)}
                  className={`text-left rounded-xl border p-3.5 transition-all cursor-pointer flex flex-col justify-between gap-2.5 ${
                    inCart
                      ? 'border-[#E03616]/40 bg-[#E03616]/[0.03] shadow-sm'
                      : 'border-[#E6ECF2] bg-white hover:border-[#C2D0DE] hover:bg-[#F8FAFC]'
                  }`}
                >
                  <div className="space-y-1">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[10.5px] font-mono text-[#8393A7] truncate">
                        {product.sku}
                      </span>
                      <Badge variant={lowStock ? 'warning' : 'frost'}>
                        {product.stockOnHand} in stock
                      </Badge>
                    </div>
                    <div className="text-[13px] font-semibold text-[#0F172A] leading-snug line-clamp-2">
                      {product.name}
                    </div>
                    <div className="text-[11px] text-[#64748B]">{product.category}</div>
                  </div>
                  <div className="flex items-center justify-between pt-2 border-t border-[#F1F5F9]">
                    <span className="text-[13.5px] font-bold text-[#0F172A] tabular-nums">
                      {formatKES(product.unitPriceKes)}
                    </span>
                    <span className="inline-flex items-center gap-1 text-[11.5px] font-semibold text-[#E03616]">
                      {inCart ? `In basket (${inCart.qty})` : 'Add'}
                      <Plus size={13} />
                    </span>
                  </div>
                </button>
              );
            })}
            {filteredProducts.length === 0 && (
              <div className="col-span-full py-12 text-center text-sm text-[#64748B]">
                No products match your search.
              </div>
            )}
          </div>
        </Surface>

        {/* Cart & Checkout */}
        <Surface className="xl:col-span-4 xl:sticky xl:top-4">
          <SurfaceHeader
            title="Current Sale"
            description={`${totals.itemCount} item${totals.itemCount === 1 ? '' : 's'} in basket`}
            actions={
              cart.length > 0 ? (
                <Button variant="ghost" size="sm" onClick={() => setCart([])}>
                  Clear
                </Button>
              ) : undefined
            }
          />
          <div className="p-4 space-y-4">
            {/* Customer selector */}
            <div className="space-y-1.5">
              <label
                htmlFor="pos-customer"
                className="text-[11.5px] font-medium text-[#64748B]"
              >
                Customer
              </label>
              <select
                id="pos-customer"
                value={selectedCustomerId}
                onChange={(e) => setSelectedCustomerId(e.target.value)}
                className="w-full h-9 rounded-lg border border-[#D8E2EC] bg-white px-2.5 text-[12.5px] text-[#0F172A] focus:border-[#1B2436] focus:outline-none"
              >
                <option value="walk-in">Walk-in Retail Customer</option>
                {customers.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>
            </div>

            {/* Cart items */}
            <div className="space-y-2 max-h-64 overflow-y-auto pr-1">
              {cart.length === 0 ? (
                <div className="py-10 text-center space-y-2 text-[#8393A7]">
                  <ShoppingCart size={24} className="mx-auto opacity-50" />
                  <p className="text-[12.5px]">Tap a product card to start a sale.</p>
                </div>
              ) : (
                cart.map(({ product, qty }) => (
                  <div
                    key={product.id}
                    className="flex items-center justify-between gap-2 rounded-lg border border-[#EEF2F6] bg-[#F8FAFC] p-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-[12.5px] font-semibold text-[#0F172A] truncate">
                        {product.name}
                      </div>
                      <div className="text-[11px] text-[#64748B] tabular-nums">
                        {formatKES(product.unitPriceKes)} each
                      </div>
                    </div>
                    <div className="flex items-center gap-1 shrink-0">
                      <button
                        type="button"
                        onClick={() => updateQty(product.id, -1)}
                        aria-label={`Decrease quantity of ${product.name}`}
                        className="h-7 w-7 rounded-md border border-[#D8E2EC] bg-white flex items-center justify-center text-[#475569] hover:bg-[#EDF2F7] cursor-pointer"
                      >
                        <Minus size={12} />
                      </button>
                      <span className="w-6 text-center text-[12px] font-semibold tabular-nums">
                        {qty}
                      </span>
                      <button
                        type="button"
                        onClick={() => updateQty(product.id, 1)}
                        aria-label={`Increase quantity of ${product.name}`}
                        className="h-7 w-7 rounded-md border border-[#D8E2EC] bg-white flex items-center justify-center text-[#475569] hover:bg-[#EDF2F7] cursor-pointer"
                      >
                        <Plus size={12} />
                      </button>
                      <button
                        type="button"
                        onClick={() => removeFromCart(product.id)}
                        aria-label={`Remove ${product.name}`}
                        className="h-7 w-7 rounded-md flex items-center justify-center text-[#94A3B8] hover:text-[#C42B0F] hover:bg-rose-50 cursor-pointer ml-0.5"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>

            {/* Simulated payment method */}
            <div className="space-y-1.5">
              <div className="flex items-center justify-between">
                <span className="text-[11.5px] font-medium text-[#64748B]">Payment Method</span>
                <span className="text-[10.5px] text-[#8393A7]">Demo / Local only</span>
              </div>
              <div className="grid grid-cols-3 gap-2">
                {([
                  { id: 'MPESA_DEMO', label: 'M-Pesa', icon: Smartphone },
                  { id: 'CASH', label: 'Cash', icon: Banknote },
                  { id: 'CARD_DEMO', label: 'Card', icon: CreditCard },
                ] as const).map((m) => {
                  const Icon = m.icon;
                  const active = tender === m.id;
                  return (
                    <button
                      key={m.id}
                      type="button"
                      onClick={() => setTender(m.id)}
                      className={`flex flex-col items-center gap-1 rounded-lg border py-2 text-[11.5px] font-medium transition-colors cursor-pointer ${
                        active
                          ? 'border-[#1B2436] bg-[#1B2436] text-white'
                          : 'border-[#E6ECF2] bg-white text-[#475569] hover:bg-[#F8FAFC]'
                      }`}
                    >
                      <Icon size={14} />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Totals */}
            <div className="space-y-1.5 border-t border-[#EEF2F6] pt-3 text-[12.5px]">
              <div className="flex justify-between text-[#64748B]">
                <span>Subtotal</span>
                <span className="tabular-nums">{formatKES(totals.subtotal)}</span>
              </div>
              <div className="flex justify-between text-[#64748B]">
                <span>VAT (where applicable)</span>
                <span className="tabular-nums">{formatKES(totals.tax)}</span>
              </div>
              <div className="flex justify-between text-[15px] font-bold text-[#0F172A] pt-1.5 border-t border-[#F1F5F9]">
                <span>Total Due</span>
                <span className="tabular-nums">{formatKES(totals.total)}</span>
              </div>
            </div>

            <Button
              variant="primary"
              size="lg"
              className="w-full"
              disabled={cart.length === 0}
              onClick={handleCheckout}
            >
              <Receipt size={16} />
              Complete Sale
            </Button>
          </div>
        </Surface>
      </div>

      {/* Inline Receipt Modal */}
      <Modal
        isOpen={Boolean(receiptInvoice)}
        onClose={() => setReceiptInvoice(null)}
        title="Sale Recorded"
        description="A local receipt and sales invoice have been added to your workspace."
        maxWidth="md"
      >
        {receiptInvoice && (
          <div className="space-y-4">
            <div className="flex items-center gap-3 rounded-xl border border-emerald-200 bg-emerald-50 p-3.5 text-emerald-900">
              <CheckCircle2 size={20} className="text-emerald-600 shrink-0" />
              <div>
                <div className="text-[13px] font-semibold">
                  Receipt {receiptInvoice.invoiceNumber}
                </div>
                <div className="text-[11.5px] text-emerald-700">
                  {receiptInvoice.customerName} · {receiptInvoice.issueDate}
                </div>
              </div>
            </div>

            <div className="rounded-xl border border-[#E6ECF2] bg-[#F8FAFC] divide-y divide-[#EEF2F6]">
              {receiptInvoice.items.map((item) => (
                <div
                  key={item.id}
                  className="flex items-center justify-between px-3.5 py-2 text-[12.5px]"
                >
                  <div>
                    <div className="font-medium text-[#0F172A]">{item.productName}</div>
                    <div className="text-[11px] text-[#64748B]">
                      {item.quantity} × {formatKES(item.unitPrice)}
                    </div>
                  </div>
                  <div className="font-semibold text-[#0F172A] tabular-nums">
                    {formatKES(item.lineTotal)}
                  </div>
                </div>
              ))}
              <div className="flex items-center justify-between px-3.5 py-2.5 text-[13.5px] font-bold text-[#0F172A] bg-white">
                <span>Total Paid (Simulated)</span>
                <span className="tabular-nums">{formatKES(receiptInvoice.totalAmount)}</span>
              </div>
            </div>

            <div className="flex justify-end">
              <Button variant="secondary" onClick={() => setReceiptInvoice(null)}>
                Start Next Sale
              </Button>
            </div>
          </div>
        )}
      </Modal>
    </div>
  );
}

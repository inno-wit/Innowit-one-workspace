import React, { useState, useCallback, useEffect } from 'react';
import {
  PackageCheck,
  Truck,
  FileText,
  Search,
  X,
  AlertCircle,
  CheckCircle2,
  Loader2,
  ChevronLeft,
  Warehouse,
  Package,
  CreditCard,
  AlertTriangle,
  Eye,
} from 'lucide-react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import { formatKES } from '@/lib/utils';
import { hasPermission } from '@/modules/auth/rbac';
import { UserRole } from '@/types';
import { apiClient, ApiError } from '@/services/api/apiClient';
import { getAccessToken } from '@/utils/auth';

// ============================================================
// Type Definitions — matched to server/routes/sales.ts responses
// ============================================================

export interface SalesOrderItem {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  totalAmount: number;
  description: string | null;
  product: {
    id: string;
    sku: string;
    name: string;
  };
}

export interface SalesOrderAllocation {
  id: string;
  salesOrderId: string;
  salesOrderLineId: string;
  productId: string;
  quantity: number;
  allocatedBy: string;
  allocatedAt: string;
  product: {
    id: string;
    sku: string;
    name: string;
  };
}

export interface ShipmentLine {
  id: string;
  shipmentId: string;
  salesOrderId: string;
  productId: string;
  quantity: number;
  batchId: string | null;
  serialNumbers: string[];
  product: {
    id: string;
    sku: string;
    name: string;
  };
}

export interface Shipment {
  id: string;
  organizationId: string;
  salesOrderId: string;
  warehouseId: string;
  shipmentNumber: string;
  referenceDocument: string | null;
  notes: string | null;
  trackingNumber: string | null;
  carrier: string | null;
  shippedBy: string;
  shippedAt: string;
  status: 'DRAFT' | 'POSTED' | 'CANCELLED';
  idempotencyKey: string | null;
  payloadHash: string | null;
  lines: ShipmentLine[];
  salesOrder?: {
    customer: { id: string; name: string };
  };
}

export interface SalesOrder {
  id: string;
  organizationId: string;
  customerId: string;
  warehouseId: string;
  orderNumber: string;
  totalAmount: number;
  orderStatus:
    | 'DRAFT'
    | 'APPROVED'
    | 'PARTIALLY_ALLOCATED'
    | 'ALLOCATED'
    | 'PARTIALLY_SHIPPED'
    | 'SHIPPED'
    | 'INVOICED'
    | 'CLOSED'
    | 'CANCELLED';
  expectedDate: string | null;
  notes: string | null;
  createdBy: string;
  approvedBy: string | null;
  approvedAt: string | null;
  createdAt: string;
  updatedAt: string;
  customer: {
    id: string;
    name: string;
    customerCode: string;
  };
  items: SalesOrderItem[];
  allocations: SalesOrderAllocation[];
  shipments: Shipment[];
  /**
   * AR posting requires an existing SalesInvoice (created in the Sales Invoices
   * module). The server returns the linked invoice here so the UI never invents
   * one or posts a shipment id where an invoice id is expected.
   */
  invoice?: {
    id: string;
    invoiceNumber: string;
    status: string;
    totalAmount: string | number;
  } | null;
}

export interface SalesOrdersResponse {
  success: boolean;
  data: SalesOrder[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    pages: number;
  };
}

export interface SalesOrderResponse {
  success: boolean;
  data: SalesOrder;
}

export interface AllocateRequestLine {
  productId: string;
  quantity: number;
}

export interface AllocateRequest {
  lines: AllocateRequestLine[];
  warehouseId: string;
}

export interface AllocateResponse {
  success: boolean;
  data: {
    allocations: SalesOrderAllocation[];
    reservations: any[];
  };
}

export interface ShipRequestLine {
  productId: string;
  quantity: number;
  batchId?: string;
  serialNumbers?: string[];
}

export interface ShipRequest {
  lines: ShipRequestLine[];
  referenceDocument?: string;
  notes?: string;
  trackingNumber?: string;
  carrier?: string;
  idempotencyKey?: string;
}

export interface ShipResponse {
  success: boolean;
  data: {
    shipment: Shipment;
    inventoryMovements: any[];
  };
}

export interface PostInvoiceRequest {
  invoiceId: string;
  ipAddress?: string;
}

export interface PostInvoiceResponse {
  success: boolean;
  data: {
    journalEntryId: string;
  };
}

// ============================================================
// Status Configuration
// ============================================================

const FULFILLMENT_STATUSES = [
  { value: 'ALL', label: 'All Statuses' },
  { value: 'APPROVED', label: 'Approved' },
  { value: 'PARTIALLY_ALLOCATED', label: 'Partially Allocated' },
  { value: 'ALLOCATED', label: 'Fully Allocated' },
  { value: 'PARTIALLY_SHIPPED', label: 'Partially Shipped' },
  { value: 'SHIPPED', label: 'Shipped' },
  { value: 'INVOICED', label: 'Invoiced' },
  { value: 'CLOSED', label: 'Closed' },
  { value: 'CANCELLED', label: 'Cancelled' },
] as const;

type FulfillmentStatusValue = typeof FULFILLMENT_STATUSES[number]['value'];

type SalesOrderStatus = SalesOrder['orderStatus'];

const STATUS_BADGE_VARIANT: Record<SalesOrderStatus, 'neutral' | 'slateBlue' | 'frost' | 'warning' | 'success' | 'danger'> = {
  DRAFT: 'neutral',
  APPROVED: 'slateBlue',
  PARTIALLY_ALLOCATED: 'warning',
  ALLOCATED: 'frost',
  PARTIALLY_SHIPPED: 'warning',
  SHIPPED: 'frost',
  INVOICED: 'success',
  CLOSED: 'neutral',
  CANCELLED: 'danger',
};

const STATUS_ICON: Record<SalesOrderStatus, React.ReactNode> = {
  DRAFT: <Package size={12} className="text-slate-500" />,
  APPROVED: <CheckCircle2 size={12} className="text-sky-600" />,
  PARTIALLY_ALLOCATED: <Package size={12} className="text-amber-600" />,
  ALLOCATED: <PackageCheck size={12} className="text-sky-600" />,
  PARTIALLY_SHIPPED: <Truck size={12} className="text-amber-600" />,
  SHIPPED: <Truck size={12} className="text-sky-600" />,
  INVOICED: <FileText size={12} className="text-emerald-600" />,
  CLOSED: <CheckCircle2 size={12} className="text-slate-500" />,
  CANCELLED: <AlertTriangle size={12} className="text-red-600" />,
};

// ============================================================
// Helper Functions
// ============================================================

function getStatusBadgeVariant(status: SalesOrderStatus) {
  return STATUS_BADGE_VARIANT[status];
}

function getStatusIcon(status: SalesOrderStatus) {
  return STATUS_ICON[status];
}

function computeLineFulfillment(item: SalesOrderItem, order: SalesOrder) {
  const allocated = order.allocations
    .filter((a) => a.productId === item.productId)
    .reduce((sum, a) => sum + a.quantity, 0);
  const shipped = order.shipments
    .flatMap((s) => s.lines)
    .filter((l) => l.productId === item.productId)
    .reduce((sum, l) => sum + l.quantity, 0);
  return { ordered: item.quantity, allocated, shipped };
}

// ============================================================
// API Helper — uses fetch directly since apiClient.request is private
// ============================================================

const API_BASE = import.meta.env.VITE_API_URL || 'http://localhost:3001/api';

async function apiRequest<T>(endpoint: string, options: RequestInit = {}): Promise<T> {
  const token = getAccessToken();
  const headers: HeadersInit = {
    'Content-Type': 'application/json',
    ...options.headers,
  };

  if (token) {
    (headers as Record<string, string>)['Authorization'] = `Bearer ${token}`;
  }

  const response = await fetch(`${API_BASE}${endpoint}`, {
    ...options,
    headers,
  });

  if (!response.ok) {
    const error = await response.json().catch(() => ({
      error: 'Request failed',
      code: 'REQUEST_FAILED',
    }));
    throw new ApiError(response.status, error.code, error.error, error.details);
  }

  if (response.status === 204) {
    return undefined as T;
  }

  return response.json();
}

// ============================================================
// SalesFulfillmentView Component
// ============================================================

interface SalesFulfillmentViewProps {
  userRole: UserRole;
}

export function SalesFulfillmentView({ userRole }: SalesFulfillmentViewProps) {
  // ---- Data State ----
  const [orders, setOrders] = useState<SalesOrder[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedOrder, setSelectedOrder] = useState<SalesOrder | null>(null);
  const [detailLoading, setDetailLoading] = useState(false);

  // ---- Filter State ----
  const [statusFilter, setStatusFilter] = useState<FulfillmentStatusValue>('ALL');
  const [searchTerm, setSearchTerm] = useState('');

  // ---- Mutation State ----
  const [allocatingOrderId, setAllocatingOrderId] = useState<string | null>(null);
  const [shippingOrderId, setShippingOrderId] = useState<string | null>(null);
  const [invoicingOrderId, setInvoicingOrderId] = useState<string | null>(null);
  const [actionError, setActionError] = useState<string | null>(null);

  // ---- Permission Checks ----
  const canAllocate = hasPermission(userRole, 'SALES', 'UPDATE') || hasPermission(userRole, 'INVENTORY', 'UPDATE');
  const canShip = hasPermission(userRole, 'SALES', 'UPDATE') || hasPermission(userRole, 'INVENTORY', 'UPDATE');
  const canInvoice = hasPermission(userRole, 'SALES', 'POST_GL') || hasPermission(userRole, 'ACCOUNTING', 'POST_GL');
  const canView = hasPermission(userRole, 'SALES', 'VIEW');

  // ---- Fetch Orders ----
  const fetchOrders = useCallback(async () => {
    if (!canView) return;
    setLoading(true);
    setError(null);
    try {
      const params: Record<string, string> = { page: '1', limit: '50' };
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (searchTerm) params.search = searchTerm;

      const query = new URLSearchParams(params).toString();
      const res = await apiRequest<SalesOrdersResponse>(`/sales/orders?${query}`);
      setOrders(res.data);
    } catch (e) {
      if (e instanceof ApiError) {
        setError(e.message);
      } else {
        setError('Failed to load sales orders');
      }
    } finally {
      setLoading(false);
    }
  }, [canView, statusFilter, searchTerm]);

  useEffect(() => {
    fetchOrders();
  }, [fetchOrders]);

  // ---- Fetch Order Detail ----
  const fetchOrderDetail = useCallback(async (orderId: string) => {
    setDetailLoading(true);
    try {
      const res = await apiRequest<SalesOrderResponse>(`/sales/orders/${orderId}`);
      setSelectedOrder(res.data);
    } catch (e) {
      if (e instanceof ApiError) {
        setActionError(e.message);
      } else {
        setActionError('Failed to load order details');
      }
    } finally {
      setDetailLoading(false);
    }
  }, []);

  const handleOrderClick = useCallback(
    (order: SalesOrder) => {
      setSelectedOrder(order);
      fetchOrderDetail(order.id);
    },
    [fetchOrderDetail]
  );

  const closeDetail = useCallback(() => {
    setSelectedOrder(null);
    setActionError(null);
  }, []);

  // ---- Mutations ----

  const handleAllocate = async (order: SalesOrder) => {
    if (!canAllocate) return;
    const unallocatedItems = order.items.filter((item) => {
      const { allocated } = computeLineFulfillment(item, order);
      return allocated < item.quantity;
    });

    if (unallocatedItems.length === 0) {
      setActionError('All items already fully allocated');
      return;
    }

    const lines = unallocatedItems.map((item) => {
      const { allocated } = computeLineFulfillment(item, order);
      return { productId: item.productId, quantity: item.quantity - allocated };
    });

    setAllocatingOrderId(order.id);
    setActionError(null);

    try {
      const payload: AllocateRequest = { lines, warehouseId: order.warehouseId };
      await apiRequest<AllocateResponse>(`/sales/orders/${order.id}/allocate`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await fetchOrders();
      await fetchOrderDetail(order.id);
    } catch (e) {
      if (e instanceof ApiError) {
        setActionError(e.message);
      } else {
        setActionError('Allocation failed');
      }
    } finally {
      setAllocatingOrderId(null);
    }
  };

  const handleShip = async (order: SalesOrder) => {
    if (!canShip) return;
    const unshippedItems = order.items.filter((item) => {
      const { shipped } = computeLineFulfillment(item, order);
      return shipped < item.quantity;
    });

    if (unshippedItems.length === 0) {
      setActionError('All items already fully shipped');
      return;
    }

    const lines = unshippedItems.map((item) => {
      const { shipped } = computeLineFulfillment(item, order);
      return { productId: item.productId, quantity: item.quantity - shipped };
    });

    setShippingOrderId(order.id);
    setActionError(null);

    try {
      const payload: ShipRequest = { lines };
      await apiRequest<ShipResponse>(`/sales/orders/${order.id}/ship`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await fetchOrders();
      await fetchOrderDetail(order.id);
    } catch (e) {
      if (e instanceof ApiError) {
        setActionError(e.message);
      } else {
        setActionError('Shipment failed');
      }
    } finally {
      setShippingOrderId(null);
    }
  };

  const handlePostInvoice = async (order: SalesOrder) => {
    if (!canInvoice) return;

    if (order.orderStatus === 'INVOICED' || order.orderStatus === 'CLOSED' || order.orderStatus === 'CANCELLED') {
      setActionError('Order already invoiced, closed, or cancelled');
      return;
    }

    if (!order.invoice) {
      setActionError(
        'No sales invoice exists for this order. Create it in Accounting > Sales Invoices first, then post the AR entry here.'
      );
      return;
    }

    const postedShipment = [...order.shipments]
      .filter((s) => s.status === 'POSTED')
      .sort((a, b) => new Date(b.shippedAt).getTime() - new Date(a.shippedAt).getTime())[0];

    if (!postedShipment) {
      setActionError('No posted shipment found to invoice');
      return;
    }

    if (
      !window.confirm(
        `Post AR for invoice ${order.invoice.invoiceNumber} (shipment ${postedShipment.shipmentNumber})? This creates a general ledger entry.`
      )
    ) {
      return;
    }

    setInvoicingOrderId(order.id);
    setActionError(null);

    try {
      const payload: PostInvoiceRequest = { invoiceId: order.invoice.id };
      await apiRequest<PostInvoiceResponse>(`/sales/orders/${order.id}/post-invoice`, {
        method: 'POST',
        body: JSON.stringify(payload),
      });
      await fetchOrders();
      await fetchOrderDetail(order.id);
    } catch (e) {
      if (e instanceof ApiError) {
        setActionError(e.message);
      } else {
        setActionError('Invoice posting failed');
      }
    } finally {
      setInvoicingOrderId(null);
    }
  };

  // ---- Render Helpers ----

  const filteredOrders = orders.filter((order) => {
    const matchesStatus = statusFilter === 'ALL' || order.orderStatus === statusFilter;
    const matchesSearch =
      order.orderNumber.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.customer.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
      order.customer.customerCode.toLowerCase().includes(searchTerm.toLowerCase());
    return matchesStatus && matchesSearch;
  });

  const isOrderFullyAllocated = (order: SalesOrder) =>
    order.items.every((item) => computeLineFulfillment(item, order).allocated >= item.quantity);

  const isOrderFullyShipped = (order: SalesOrder) =>
    order.items.every((item) => computeLineFulfillment(item, order).shipped >= item.quantity);

  const hasUnallocated = (order: SalesOrder) =>
    order.items.some((item) => computeLineFulfillment(item, order).allocated < item.quantity);

  const hasUnshipped = (order: SalesOrder) =>
    order.items.some((item) => computeLineFulfillment(item, order).shipped < item.quantity);

  // ============================================================
  // Render
  // ============================================================

  if (!canView) {
    return (
      <div className="space-y-6">
        <div className="rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          Insufficient permissions to view Sales Fulfillment. Required: SALES:VIEW
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Loading / Error / Empty States */}
      {loading && (
        <div role="status" className="rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] px-4 py-3 text-xs text-[#334155]">
          Loading fulfillment queue from backend...
        </div>
      )}
      {!loading && error && (
        <div role="alert" className="flex items-center justify-between gap-3 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
          <span>Failed to load fulfillment data: {error}</span>
          <Button variant="outline" size="sm" onClick={fetchOrders} className="bg-white text-xs">
            Retry
          </Button>
        </div>
      )}
      {!loading && !error && orders.length === 0 && (
        <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-white px-4 py-3 text-xs text-[#64748B]">
          No sales orders found. Create a sales order to begin fulfillment.
        </div>
      )}

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 border-b border-[#D8E2EC] pb-5">
        <div>
          <div className="flex items-center gap-2.5">
            <h1 className="text-xl font-bold tracking-tight text-[#0F172A] flex items-center gap-2.5">
              <PackageCheck className="text-[#00B3C8]" size={22} />
              Sales Fulfillment Workspace
            </h1>
            <Badge variant="slateBlue">Phase 5.4</Badge>
          </div>
          <p className="mt-1 text-xs text-[#54657E]">
            Order → Reserve/Allocate → Pick/Pack/Ship → Invoice Linkage. Real-time inventory reservations and shipment tracking.
          </p>
        </div>
      </div>

      {/* KPI Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
        <div className="rounded-xl border border-[#D8E2EC] bg-white p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-[#54657E] uppercase tracking-wider">
            Orders in Queue
          </span>
          <div className="mt-1 text-lg font-bold text-[#0F172A] font-mono tabular-nums">
            {filteredOrders.length}
          </div>
          <span className="text-[10px] text-[#64748B]">
            {orders.length} total | {statusFilter !== 'ALL' ? `Filtered: ${statusFilter}` : 'All statuses'}
          </span>
        </div>

        <div className="rounded-xl border border-[#D8E2EC] bg-white p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-[#54657E] uppercase tracking-wider">
            Awaiting Allocation
          </span>
          <div className="mt-1 text-lg font-bold font-mono tabular-nums flex items-center gap-2">
            {filteredOrders.filter((o) => hasUnallocated(o) && o.orderStatus !== 'CANCELLED').length > 0 ? (
              <span className="text-[#E8631A] flex items-center gap-1.5">
                <Package size={16} /> {filteredOrders.filter((o) => hasUnallocated(o)).length} Need Stock
              </span>
            ) : (
              <span className="text-emerald-700 flex items-center gap-1.5">
                <CheckCircle2 size={16} className="text-emerald-600" /> All Allocated
              </span>
            )}
          </div>
          <span className="text-[10px] text-[#64748B]">INVENTORY_MANAGER / SALES_MANAGER</span>
        </div>

        <div className="rounded-xl border border-[#D8E2EC] bg-white p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-[#54657E] uppercase tracking-wider">
            Ready to Ship
          </span>
          <div className="mt-1 text-lg font-bold text-[#1B2436] font-mono tabular-nums">
            {filteredOrders.filter((o) => isOrderFullyAllocated(o) && hasUnshipped(o) && o.orderStatus !== 'CANCELLED').length}
          </div>
          <span className="text-[10px] text-[#64748B]">Allocated, not yet shipped</span>
        </div>

        <div className="rounded-xl border border-[#D8E2EC] bg-white p-4 shadow-xs">
          <span className="text-[11px] font-semibold text-[#54657E] uppercase tracking-wider">
            Awaiting Invoice
          </span>
          <div className="mt-1 text-lg font-bold text-emerald-800 font-mono tabular-nums">
            {filteredOrders.filter((o) => o.orderStatus === 'SHIPPED' || o.orderStatus === 'PARTIALLY_SHIPPED').length}
          </div>
          <span className="text-[10px] text-[#64748B]">FINANCE_MANAGER posts AR</span>
        </div>
      </div>

      {/* Filters & Search */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3">
        <div className="flex items-center gap-2 flex-wrap">
          <select
            value={statusFilter}
            onChange={(e) => setStatusFilter(e.target.value as FulfillmentStatusValue)}
            className="rounded-lg border border-[#D8E2EC] bg-white px-3 py-1.5 text-xs text-[#0F172A] focus:border-[#00B3C8] focus:outline-none w-48"
          >
            {FULFILLMENT_STATUSES.map((s) => (
              <option key={s.value} value={s.value}>
                {s.label}
              </option>
            ))}
          </select>
          <div className="relative w-72">
            <Search size={14} className="absolute left-3 top-1/2 -translate-y-1/2 text-[#64748B]" />
            <input
              type="text"
              placeholder="Search order #, customer..."
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="w-full rounded-lg border border-[#D8E2EC] bg-white pl-9 pr-3 py-1.5 text-xs text-[#0F172A] placeholder:text-[#64748B] focus:border-[#00B3C8] focus:outline-none"
            />
          </div>
        </div>
        <span className="text-xs text-[#54657E]">
          Showing {filteredOrders.length} of {orders.length} orders
        </span>
      </div>

      {/* Orders Table */}
      <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
        <div className="overflow-x-auto">
          <table className="w-full text-left text-xs">
            <thead className="border-b border-[#D8E2EC] bg-[#E8EEF5] text-[11px] font-bold text-[#334155] uppercase tracking-wider">
              <tr>
                <th className="py-3 px-4 w-36">Order #</th>
                <th className="py-3 px-4 w-28">Order Date</th>
                <th className="py-3 px-4">Customer</th>
                <th className="py-3 px-4 w-32">Warehouse</th>
                <th className="py-3 px-4 text-right w-36">Order Value</th>
                <th className="py-3 px-4 text-center w-32">Fulfillment Status</th>
                <th className="py-3 px-4 text-center w-32">Allocation</th>
                <th className="py-3 px-4 text-center w-28">Shipment</th>
                <th className="py-3 px-4 text-right w-56">Actions</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-[#D8E2EC] text-[#334155]">
              {filteredOrders.map((order) => {
                const fulfillment = order.items.map((item) => computeLineFulfillment(item, order));
                const totalOrdered = fulfillment.reduce((s, f) => s + f.ordered, 0);
                const totalAllocated = fulfillment.reduce((s, f) => s + f.allocated, 0);
                const totalShipped = fulfillment.reduce((s, f) => s + f.shipped, 0);
                const allocPct = totalOrdered > 0 ? Math.round((totalAllocated / totalOrdered) * 100) : 0;
                const shipPct = totalOrdered > 0 ? Math.round((totalShipped / totalOrdered) * 100) : 0;

                const isSelected = selectedOrder?.id === order.id;

                return (
                  <tr
                    key={order.id}
                    className={`hover:bg-[#F8FAFC] cursor-pointer transition-colors ${isSelected ? 'bg-[#EFF8FF]' : ''}`}
                    onClick={() => handleOrderClick(order)}
                  >
                    <td className="py-3 px-4 font-mono font-bold text-[#0F172A]">{order.orderNumber}</td>
                    <td className="py-3 px-4 font-mono text-[11px] text-[#54657E]">
                      {order.createdAt.split('T')[0]}
                    </td>
                    <td className="py-3 px-4">
                      <div className="font-semibold text-[#0F172A]">{order.customer.name}</div>
                      <div className="text-[10px] text-[#64748B] font-mono">{order.customer.customerCode}</div>
                    </td>
                    <td className="py-3 px-4 text-xs text-[#334155] flex items-center gap-1.5">
                      <Warehouse size={12} className="text-[#64748B]" />
                      {order.warehouseId.slice(0, 8)}...
                    </td>
                    <td className="py-3 px-4 text-right font-mono font-bold text-[#0F172A] tabular-nums">
                      {formatKES(order.totalAmount)}
                    </td>
                    <td className="py-3 px-4 text-center">
                      <Badge
                        variant={getStatusBadgeVariant(order.orderStatus)}
                        className="text-[10px] flex items-center justify-center gap-1"
                      >
                        {getStatusIcon(order.orderStatus)}
                        {order.orderStatus}
                      </Badge>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="w-24 h-3 bg-[#E8EEF5] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#00B3C8] transition-all"
                            style={{ width: `${allocPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-[#54657E] font-mono tabular-nums">
                          {allocPct}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-center">
                      <div className="flex items-center justify-center gap-1.5">
                        <div className="w-24 h-3 bg-[#E8EEF5] rounded-full overflow-hidden">
                          <div
                            className="h-full bg-[#E8631A] transition-all"
                            style={{ width: `${shipPct}%` }}
                          />
                        </div>
                        <span className="text-[10px] text-[#54657E] font-mono tabular-nums">
                          {shipPct}%
                        </span>
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="flex items-center justify-end gap-1.5">
                        {/* Allocate Action */}
                        {hasUnallocated(order) &&
                          order.orderStatus !== 'CANCELLED' &&
                          order.orderStatus !== 'CLOSED' &&
                          canAllocate && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleAllocate(order);
                              }}
                              disabled={allocatingOrderId === order.id}
                              className="h-7 px-2 text-[11px] border-[#00B3C8] text-[#00B3C8] hover:bg-[#EFF8FF] flex items-center gap-1"
                            >
                              {allocatingOrderId === order.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <Package size={12} />
                              )}
                              Allocate
                            </Button>
                          )}

                        {/* Ship Action */}
                        {isOrderFullyAllocated(order) &&
                          hasUnshipped(order) &&
                          order.orderStatus !== 'CANCELLED' &&
                          order.orderStatus !== 'CLOSED' &&
                          canShip && (
                            <Button
                              variant="primary"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handleShip(order);
                              }}
                              disabled={shippingOrderId === order.id}
                              className="h-7 px-2 text-[11px] flex items-center gap-1"
                            >
                              {shippingOrderId === order.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <Truck size={12} />
                              )}
                              Ship
                            </Button>
                          )}

                        {/* Post Invoice Action — requires an existing SalesInvoice */}
                        {(order.orderStatus === 'SHIPPED' || order.orderStatus === 'PARTIALLY_SHIPPED') &&
                          canInvoice && (
                            <Button
                              variant="outline"
                              size="sm"
                              onClick={(e) => {
                                e.stopPropagation();
                                handlePostInvoice(order);
                              }}
                              disabled={invoicingOrderId === order.id || !order.invoice}
                              title={
                                order.invoice
                                  ? `Post AR for invoice ${order.invoice.invoiceNumber}`
                                  : 'No sales invoice yet — create it in Accounting > Sales Invoices'
                              }
                              className="h-7 px-2 text-[11px] border-emerald-600 text-emerald-700 hover:bg-emerald-50 disabled:border-slate-200 disabled:text-slate-400 flex items-center gap-1"
                            >
                              {invoicingOrderId === order.id ? (
                                <Loader2 size={12} className="animate-spin" />
                              ) : (
                                <FileText size={12} />
                              )}
                              {order.invoice ? 'Post Invoice' : 'No Invoice'}
                            </Button>
                          )}

                        {/* View Detail Indicator */}
                        <Button
                          variant="ghost"
                          size="sm"
                          onClick={(e) => {
                            e.stopPropagation();
                            handleOrderClick(order);
                          }}
                          className="h-7 px-2 text-[11px] flex items-center gap-1"
                        >
                          <Eye size={12} />
                          View
                        </Button>
                      </div>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </div>

      {/* Order Detail Drawer */}
      {selectedOrder && (
        <div
          className="fixed inset-0 z-50 flex"
          role="dialog"
          aria-modal="true"
          aria-labelledby="order-detail-title"
        >
          <div
            className="fixed inset-0 bg-black/30"
            onClick={closeDetail}
            aria-hidden="true"
          />
          <div className="ml-auto w-full max-w-4xl bg-white shadow-2xl h-full flex flex-col overflow-hidden">
            {/* Drawer Header */}
            <div className="flex items-center justify-between p-4 border-b border-[#D8E2EC] bg-[#F8FAFC]">
              <div className="flex items-center gap-3">
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={closeDetail}
                  className="p-1.5"
                  aria-label="Close order detail"
                >
                  <ChevronLeft size={20} />
                </Button>
                <div>
                  <h2 id="order-detail-title" className="font-bold text-sm text-[#0F172A]">
                    {selectedOrder.orderNumber}
                  </h2>
                  <p className="text-[11px] text-[#54657E]">
                    {selectedOrder.customer.name} • {selectedOrder.customer.customerCode}
                  </p>
                </div>
              </div>
              <div className="flex items-center gap-2">
                <Badge variant={getStatusBadgeVariant(selectedOrder.orderStatus)} className="text-[10px]">
                  {getStatusIcon(selectedOrder.orderStatus)}
                  {selectedOrder.orderStatus}
                </Badge>
                <Button
                  variant="ghost"
                  size="sm"
                  onClick={closeDetail}
                  className="p-1.5"
                  aria-label="Close order detail"
                >
                  <X size={20} />
                </Button>
              </div>
            </div>

            {/* Drawer Content */}
            <div className="flex-1 overflow-y-auto p-4 space-y-4" style={{ maxHeight: 'calc(100vh - 120px)' }}>
              {/* Error Banner */}
              {actionError && (
                <div role="alert" className="flex items-center gap-2 rounded-lg border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-800">
                  <AlertCircle size={14} />
                  <span>{actionError}</span>
                  <Button variant="ghost" size="sm" onClick={() => setActionError(null)} className="ml-auto p-0.5">
                    <X size={12} />
                  </Button>
                </div>
              )}

              {/* Order Summary */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div className="rounded-lg border border-[#D8E2EC] bg-white p-3">
                  <span className="text-[10px] font-semibold text-[#54657E] uppercase tracking-wider">
                    Order Value
                  </span>
                  <div className="mt-0.5 text-lg font-bold text-[#0F172A] font-mono tabular-nums">
                    {formatKES(selectedOrder.totalAmount)}
                  </div>
                </div>
                <div className="rounded-lg border border-[#D8E2EC] bg-white p-3">
                  <span className="text-[10px] font-semibold text-[#54657E] uppercase tracking-wider">
                    Lines
                  </span>
                  <div className="mt-0.5 text-lg font-bold text-[#0F172A] font-mono tabular-nums">
                    {selectedOrder.items.length}
                  </div>
                </div>
                <div className="rounded-lg border border-[#D8E2EC] bg-white p-3">
                  <span className="text-[10px] font-semibold text-[#54657E] uppercase tracking-wider">
                    Warehouse
                  </span>
                  <div className="mt-0.5 text-sm font-medium text-[#334155] flex items-center gap-1.5">
                    <Warehouse size={14} className="text-[#64748B]" />
                    {selectedOrder.warehouseId.slice(0, 8)}...
                  </div>
                </div>
              </div>

              {/* Line Items Table */}
              <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
                <div className="p-3 bg-[#E8EEF5] border-b border-[#D8E2EC] flex items-center justify-between">
                  <h3 className="text-xs font-bold text-[#1B2436] uppercase tracking-wider">Line Items & Fulfillment</h3>
                  <span className="text-[11px] text-[#54657E]">{selectedOrder.items.length} lines</span>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full text-left text-xs">
                    <thead className="border-b border-[#D8E2EC] bg-[#F8FAFC] text-[11px] font-semibold text-[#54657E]">
                      <tr>
                        <th className="py-2.5 px-3 w-24">SKU</th>
                        <th className="py-2.5 px-3">Product</th>
                        <th className="py-2.5 px-3 text-right w-24">Ordered</th>
                        <th className="py-2.5 px-3 text-right w-24">Allocated</th>
                        <th className="py-2.5 px-3 text-right w-24">Shipped</th>
                        <th className="py-2.5 px-3 text-right w-24">Remaining</th>
                        <th className="py-2.5 px-3 text-right w-32">Unit Price</th>
                        <th className="py-2.5 px-3 text-right w-32">Line Total</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#D8E2EC] text-[#334155]">
                      {selectedOrder.items.map((item) => {
                        const { ordered, allocated, shipped } = computeLineFulfillment(item, selectedOrder);
                        const remaining = ordered - shipped;
                        const allocPct = ordered > 0 ? Math.round((allocated / ordered) * 100) : 0;
                        const shipPct = ordered > 0 ? Math.round((shipped / ordered) * 100) : 0;
                        return (
                          <tr key={item.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-3 font-mono text-[#0F172A]">{item.product.sku}</td>
                            <td className="py-2.5 px-3 font-medium text-[#0F172A]">{item.product.name}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums">{ordered}</td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <div className="w-20 h-2 bg-[#E8EEF5] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#00B3C8] transition-all"
                                    style={{ width: `${allocPct}%` }}
                                  />
                                </div>
                                <span className="text-[10px] text-[#54657E] font-mono">{allocated}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right">
                              <div className="flex items-center justify-end gap-1.5">
                                <div className="w-20 h-2 bg-[#E8EEF5] rounded-full overflow-hidden">
                                  <div
                                    className="h-full bg-[#E8631A] transition-all"
                                    style={{ width: `${shipPct}%` }}
                                  />
                                </div>
                                <span className="text-[10px] text-[#54657E] font-mono">{shipped}</span>
                              </div>
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0F172A]">
                              {remaining}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums text-[#334155]">
                              {formatKES(item.unitPrice)}
                            </td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#0F172A]">
                              {formatKES(item.totalAmount)}
                            </td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Allocations Section */}
              {selectedOrder.allocations.length > 0 && (
                <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
                  <div className="p-3 bg-[#E8EEF5] border-b border-[#D8E2EC] flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[#1B2436] uppercase tracking-wider flex items-center gap-1.5">
                      <Package size={12} />
                      Stock Allocations & Reservations
                    </h3>
                    <span className="text-[11px] text-[#54657E]">{selectedOrder.allocations.length} allocations</span>
                  </div>
                  <div className="overflow-x-auto">
                    <table className="w-full text-left text-xs">
                      <thead className="border-b border-[#D8E2EC] bg-[#F8FAFC] text-[11px] font-semibold text-[#54657E]">
                        <tr>
                          <th className="py-2.5 px-3 w-24">SKU</th>
                          <th className="py-2.5 px-3">Product</th>
                          <th className="py-2.5 px-3 text-right w-24">Qty Reserved</th>
                          <th className="py-2.5 px-3 w-36">Allocated At</th>
                          <th className="py-2.5 px-3 w-28">Allocated By</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-[#D8E2EC] text-[#334155]">
                        {selectedOrder.allocations.map((alloc) => (
                          <tr key={alloc.id} className="hover:bg-[#F8FAFC]">
                            <td className="py-2.5 px-3 font-mono text-[#0F172A]">{alloc.product.sku}</td>
                            <td className="py-2.5 px-3 font-medium text-[#0F172A]">{alloc.product.name}</td>
                            <td className="py-2.5 px-3 text-right font-mono tabular-nums font-bold text-[#00B3C8]">
                              {alloc.quantity}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#54657E]">
                              {new Date(alloc.allocatedAt).toLocaleString()}
                            </td>
                            <td className="py-2.5 px-3 text-[11px] text-[#54657E]">{alloc.allocatedBy.slice(0, 8)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                </div>
              )}

              {/* Shipments Section */}
              {selectedOrder.shipments.length > 0 && (
                <div className="rounded-xl border border-[#D8E2EC] bg-white overflow-hidden shadow-xs">
                  <div className="p-3 bg-[#E8EEF5] border-b border-[#D8E2EC] flex items-center justify-between">
                    <h3 className="text-xs font-bold text-[#1B2436] uppercase tracking-wider flex items-center gap-1.5">
                      <Truck size={12} />
                      Shipments & Dispatch Records
                    </h3>
                    <span className="text-[11px] text-[#54657E]">{selectedOrder.shipments.length} shipments</span>
                  </div>
                  <div className="divide-y divide-[#D8E2EC] p-3 space-y-3">
                    {selectedOrder.shipments.map((shipment) => (
                      <div key={shipment.id} className="rounded-lg border border-[#D8E2EC] bg-[#F8FAFC] p-3 space-y-2">
                        <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
                          <div className="flex items-center gap-2">
                            <span className="font-mono font-bold text-[#0F172A]">{shipment.shipmentNumber}</span>
                            <Badge
                              variant={
                                shipment.status === 'POSTED'
                                  ? 'frost'
                                  : shipment.status === 'CANCELLED'
                                  ? 'danger'
                                  : 'neutral'
                              }
                              className="text-[10px]"
                            >
                              {shipment.status}
                            </Badge>
                          </div>
                          <div className="flex items-center gap-2 text-[11px] text-[#54657E]">
                            <span>Shipped: {new Date(shipment.shippedAt).toLocaleString()}</span>
                            {shipment.trackingNumber && (
                              <span className="flex items-center gap-1 font-mono">
                                <CreditCard size={12} />
                                {shipment.trackingNumber}
                              </span>
                            )}
                            {shipment.carrier && <span>{shipment.carrier}</span>}
                          </div>
                        </div>
                        {shipment.notes && (
                          <p className="text-[11px] text-[#54657E] bg-white p-2 rounded border border-[#D8E2EC]">
                            {shipment.notes}
                          </p>
                        )}
                        <div className="overflow-x-auto">
                          <table className="w-full text-left text-[11px]">
                            <thead>
                              <tr className="text-[10px] font-semibold text-[#54657E] uppercase tracking-wider border-b border-[#D8E2EC]">
                                <th className="py-1.5 px-2 w-24">SKU</th>
                                <th className="py-1.5 px-2">Product</th>
                                <th className="py-1.5 px-2 text-right w-24">Qty Shipped</th>
                                <th className="py-1.5 px-2 w-28">Batch</th>
                                <th className="py-1.5 px-2">Serial Numbers</th>
                              </tr>
                            </thead>
                            <tbody className="divide-y divide-[#D8E2EC] text-[#334155]">
                              {shipment.lines.map((line) => (
                                <tr key={line.id} className="hover:bg-white">
                                  <td className="py-1.5 px-2 font-mono text-[#0F172A]">{line.product.sku}</td>
                                  <td className="py-1.5 px-2 font-medium text-[#0F172A]">{line.product.name}</td>
                                  <td className="py-1.5 px-2 text-right font-mono tabular-nums font-bold text-[#E8631A]">
                                    {line.quantity}
                                  </td>
                                  <td className="py-1.5 px-2 text-[11px] text-[#54657E] font-mono">
                                    {line.batchId || '—'}
                                  </td>
                                  <td className="py-1.5 px-2 text-[11px] text-[#54657E] font-mono">
                                    {line.serialNumbers.length > 0
                                      ? line.serialNumbers.join(', ')
                                      : '—'}
                                  </td>
                                </tr>
                              ))}
                            </tbody>
                          </table>
                        </div>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* Linked AR Invoice */}
              <div className="rounded-lg border border-[#D8E2EC] bg-white p-3">
                <div className="flex items-center justify-between">
                  <h4 className="text-[12px] font-semibold uppercase tracking-wide text-[#54657E] flex items-center gap-1.5">
                    <FileText size={12} />
                    Accounts Receivable Invoice
                  </h4>
                  {selectedOrder.invoice ? (
                    <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[10px] font-semibold uppercase text-emerald-700">
                      {selectedOrder.invoice.status}
                    </span>
                  ) : (
                    <span className="rounded-full bg-slate-100 px-2 py-0.5 text-[10px] font-semibold uppercase text-slate-500">
                      Not created
                    </span>
                  )}
                </div>
                {selectedOrder.invoice ? (
                  <div className="mt-2 grid grid-cols-2 gap-2 text-[12px]">
                    <div>
                      <span className="text-[#54657E]">Invoice number</span>
                      <p className="font-mono font-semibold text-[#0F172A]">
                        {selectedOrder.invoice.invoiceNumber}
                      </p>
                    </div>
                    <div>
                      <span className="text-[#54657E]">Invoice total</span>
                      <p className="font-mono font-semibold text-[#0F172A]">
                        {typeof selectedOrder.invoice.totalAmount === 'number'
                          ? selectedOrder.invoice.totalAmount.toFixed(2)
                          : selectedOrder.invoice.totalAmount}
                      </p>
                    </div>
                  </div>
                ) : (
                  <p className="mt-2 text-[12px] text-[#54657E]">
                    AR posting requires a sales invoice. Create it in Accounting &gt; Sales Invoices,
                    then post it from this order.
                  </p>
                )}
              </div>

              {selectedOrder.allocations.length === 0 && selectedOrder.shipments.length === 0 && (
                <div className="rounded-lg border border-dashed border-[#CBD5E1] bg-white px-4 py-6 text-center text-xs text-[#64748B]">
                  <PackageCheck size={32} className="mx-auto text-[#CBD5E1] mb-2" />
                  <p>No allocations or shipments yet.</p>
                  <p className="mt-1">Use <strong>Allocate</strong> to reserve stock, then <strong>Ship</strong> to dispatch.</p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
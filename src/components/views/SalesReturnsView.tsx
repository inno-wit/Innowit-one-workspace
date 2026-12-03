import React, { useState, useCallback, useEffect, FormEvent, ChangeEvent } from 'react';
import { Button } from '@/components/ui/Button';
import { Badge } from '@/components/ui/Badge';
import {
  Search,
  Plus,
  Eye,
  RotateCcw,
  AlertCircle,
  CheckCircle,
  XCircle,
  Package,
  Loader2,
  ChevronDown,
  ChevronUp,
  Filter,
} from 'lucide-react';
import { apiClient, ApiError } from '@/services/api/apiClient';
import { hasPermission } from '@/modules/auth/rbac';
import type { UserRole } from '@/types';

type ReturnStatus = 'DRAFT' | 'PENDING_INSPECTION' | 'INSPECTED' | 'APPROVED' | 'REJECTED' | 'RESTOCKED' | 'QUARANTINED' | 'CANCELLED';

const STATUS_LABELS: Record<ReturnStatus, string> = {
  DRAFT: 'Draft',
  PENDING_INSPECTION: 'Pending Inspection',
  INSPECTED: 'Inspected',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  RESTOCKED: 'Restocked',
  QUARANTINED: 'Quarantined',
  CANCELLED: 'Cancelled',
};

const STATUS_COLORS: Record<ReturnStatus, string> = {
  DRAFT: 'bg-slate-100 text-slate-700',
  PENDING_INSPECTION: 'bg-amber-100 text-amber-700',
  INSPECTED: 'bg-blue-100 text-blue-700',
  APPROVED: 'bg-emerald-100 text-emerald-700',
  REJECTED: 'bg-red-100 text-red-700',
  RESTOCKED: 'bg-teal-100 text-teal-700',
  QUARANTINED: 'bg-orange-100 text-orange-700',
  CANCELLED: 'bg-slate-200 text-slate-500',
};

interface SalesReturnLine {
  id: string;
  salesOrderLineId: string | null;
  salesInvoiceLineId: string | null;
  productId: string;
  quantity: string;
  unitPrice: string;
  taxRate: string;
  condition: string;
  disposition: string;
  batchId: string | null;
  serialNumbers: string[];
  notes: string | null;
  restockQuantity: string;
  quarantineQuantity: string;
  scrapQuantity: string;
  product: {
    id: string;
    sku: string;
    name: string;
    isBatchTracked: boolean;
    isSerialTracked: boolean;
  };
}

interface SalesReturn {
  id: string;
  organizationId: string;
  returnNumber: string;
  salesOrderId: string | null;
  salesInvoiceId: string | null;
  shipmentId: string | null;
  customerId: string;
  warehouseId: string;
  reason: string;
  status: ReturnStatus;
  totalAmount: string;
  taxAmount: string;
  creditNoteId: string | null;
  receivedAt: string | null;
  inspectedAt: string | null;
  inspectedBy: string | null;
  notes: string | null;
  createdBy: string | null;
  createdAt: string;
  updatedAt: string;
  customer: { id: string; name: string; customerCode: string };
  warehouse: { id: string; name: string; code: string };
  salesOrder: { id: string; orderNumber: string } | null;
  salesInvoice: { id: string; invoiceNumber: string } | null;
  shipment: { id: string; shipmentNumber: string } | null;
  creditNote: { id: string; creditNoteNumber: string; status: string } | null;
  lines?: SalesReturnLine[];
  _count?: { lines: number };
}

interface SalesReturnsResponse {
  data: SalesReturn[];
  pagination: {
    page: number;
    limit: number;
    total: number;
    totalPages: number;
  };
}

interface CreateSalesReturnData {
  salesOrderId?: string;
  salesInvoiceId?: string;
  shipmentId?: string;
  customerId: string;
  warehouseId: string;
  reason: string;
  lines: Array<{
    salesOrderLineId?: string;
    salesInvoiceLineId?: string;
    productId: string;
    quantity: number;
    unitPrice: number;
    taxRate?: number;
    condition: 'ACCEPTABLE' | 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'MISSING_COMPONENTS';
    disposition: 'RESTOCK' | 'QUARANTINE' | 'SCRAP' | 'RETURN_TO_SUPPLIER';
    batchId?: string;
    serialNumbers?: string[];
    notes?: string;
  }>;
  notes?: string;
}

interface NewReturnLine {
  salesOrderLineId?: string;
  salesInvoiceLineId?: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  taxRate: number;
  condition: 'ACCEPTABLE' | 'DAMAGED' | 'EXPIRED' | 'WRONG_ITEM' | 'MISSING_COMPONENTS';
  disposition: 'RESTOCK' | 'QUARANTINE' | 'SCRAP' | 'RETURN_TO_SUPPLIER';
  batchId?: string;
  serialNumbers: string[];
  notes?: string;
}

export function SalesReturnsView({ userRole }: { userRole: string }) {
  const role = userRole as UserRole;

  const [returns, setReturns] = useState<SalesReturn[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pagination, setPagination] = useState({ page: 1, limit: 50, total: 0, totalPages: 0 });

  const [statusFilter, setStatusFilter] = useState<ReturnStatus | 'ALL'>('ALL');
  const [searchTerm, setSearchTerm] = useState('');
  const [customerIdFilter, setCustomerIdFilter] = useState('');

  const [showCreateModal, setShowCreateModal] = useState(false);
  const [showDetailModal, setShowDetailModal] = useState<SalesReturn | null>(null);
  const [creating, setCreating] = useState(false);
  const [createError, setCreateError] = useState<string | null>(null);

  const [newReturn, setNewReturn] = useState<Partial<CreateSalesReturnData>>({
    customerId: '',
    warehouseId: '',
    reason: '',
    notes: '',
    lines: [],
  });

  const [customers, setCustomers] = useState<Array<{ id: string; name: string; customerCode: string }>>([]);
  const [warehouses, setWarehouses] = useState<Array<{ id: string; name: string; code: string }>>([]);
  const [products, setProducts] = useState<Array<{ id: string; sku: string; name: string }>>([]);
  const [salesOrders, setSalesOrders] = useState<Array<{ id: string; orderNumber: string; customerId: string; warehouseId: string }>>([]);

  const canCreate = hasPermission(role, 'SALES', 'CREATE') || hasPermission(role, 'INVENTORY', 'CREATE');
  const canApprove = hasPermission(role, 'SALES', 'APPROVE') || hasPermission(role, 'ACCOUNTING', 'APPROVE');
  const canInspect = hasPermission(role, 'SALES', 'APPROVE') || hasPermission(role, 'INVENTORY', 'APPROVE') || hasPermission(role, 'ACCOUNTING', 'APPROVE');
  const canLinkCN = hasPermission(role, 'ACCOUNTING', 'APPROVE');

  const fetchReturns = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const params: any = { page: pagination.page, limit: pagination.limit };
      if (statusFilter !== 'ALL') params.status = statusFilter;
      if (searchTerm) params.search = searchTerm;
      if (customerIdFilter) params.customerId = customerIdFilter;

      const result = await apiClient.getSalesReturns(params);
      setReturns(result.data);
      setPagination(result.pagination);
    } catch (e) {
      const msg = e instanceof ApiError ? e.message : 'Failed to fetch sales returns';
      setError(msg);
    } finally {
      setLoading(false);
    }
  }, [pagination.page, pagination.limit, statusFilter, searchTerm, customerIdFilter]);

  const fetchReferenceData = useCallback(async () => {
    try {
      const [custRes, whRes, prodRes, soRes] = await Promise.all([
        apiClient.getCustomers({ limit: 500 }),
        apiClient.getWarehouses({ limit: 500 }),
        apiClient.getProducts({ limit: 500 }),
        apiClient.getSalesOrders({ limit: 200 }),
      ]);
      setCustomers(custRes.data || []);
      setWarehouses(whRes.data || []);
      setProducts(prodRes.data || []);
      setSalesOrders(soRes.data || []);
    } catch (e) {
      console.error('Failed to fetch reference data', e);
    }
  }, []);

  useEffect(() => {
    fetchReferenceData();
  }, [fetchReferenceData]);

  useEffect(() => {
    fetchReturns();
  }, [fetchReturns]);

  const handlePageChange = (page: number) => {
    setPagination((prev) => ({ ...prev, page }));
  };

  const handleCreateReturn = async (e: FormEvent) => {
    e.preventDefault();
    if (!newReturn.customerId || !newReturn.warehouseId || !newReturn.reason || !newReturn.lines || newReturn.lines.length === 0) {
      setCreateError('All required fields must be filled and at least one line is required');
      return;
    }
    if (!newReturn.salesOrderId && !newReturn.salesInvoiceId && !newReturn.shipmentId) {
      setCreateError('Please select a referenced Sales Order');
      return;
    }
    for (const line of newReturn.lines) {
      if (!line.productId || line.quantity <= 0 || !line.condition || !line.disposition) {
        setCreateError('Each line must have product, quantity > 0, condition, and disposition');
        return;
      }
    }

    setCreating(true);
    setCreateError(null);
    try {
      await apiClient.createSalesReturn(newReturn as CreateSalesReturnData);
      setShowCreateModal(false);
      setNewReturn({ customerId: '', warehouseId: '', reason: '', notes: '', lines: [] });
      fetchReturns();
    } catch (e) {
      setCreateError(e instanceof ApiError ? e.message : 'Failed to create sales return');
    } finally {
      setCreating(false);
    }
  };

  const handleAddLine = () => {
    const newLine: NewReturnLine = {
      productId: '',
      quantity: 1,
      unitPrice: 0,
      taxRate: 16,
      condition: 'ACCEPTABLE',
      disposition: 'RESTOCK',
      serialNumbers: [],
      notes: '',
    };
    setNewReturn((prev) => ({
      ...prev,
      lines: [...(prev.lines || []), newLine],
    }));
  };

  const handleRemoveLine = (index: number) => {
    setNewReturn((prev) => ({
      ...prev,
      lines: (prev.lines || []).filter((_, i) => i !== index),
    }));
  };

  const handleLineChange = (index: number, field: string, value: any) => {
    setNewReturn((prev) => ({
      ...prev,
      lines: (prev.lines || []).map((line, i) => (i === index ? { ...line, [field]: value } : line)),
    }));
  };

  const handleOpenDetail = async (ret: SalesReturn) => {
    setShowDetailModal(ret);
    try {
      const full = await apiClient.getSalesReturn(ret.id);
      setShowDetailModal(full.data);
    } catch (e) {
      console.error('Failed to load return details', e);
    }
  };

  const handleSubmitReturn = async (id: string) => {
    if (!window.confirm('Submit this return for inspection?')) return;
    try {
      await apiClient.submitSalesReturn(id);
      fetchReturns();
    } catch (e) {
      alert(e instanceof ApiError ? e.message : 'Failed to submit return');
    }
  };

  const handleApproveReturn = async (id: string) => {
    if (!window.confirm('Approve this return and create inventory movements?')) return;
    try {
      await apiClient.approveSalesReturn(id);
      fetchReturns();
    } catch (e) {
      alert(e instanceof ApiError ? e.message : 'Failed to approve return');
    }
  };

  const handleCancelReturn = async (id: string) => {
    if (!window.confirm('Cancel this return? This cannot be undone.')) return;
    try {
      await apiClient.cancelSalesReturn(id);
      fetchReturns();
    } catch (e) {
      alert(e instanceof ApiError ? e.message : 'Failed to cancel return');
    }
  };

  const formatDate = (dateStr: string | null) => {
    if (!dateStr) return '—';
    const d = new Date(dateStr);
    return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString();
  };

  const formatCurrency = (val: string) => {
    const n = Number(val);
    return Number.isNaN(n) ? '—' : n.toLocaleString('en-KE', { style: 'currency', currency: 'KES', minimumFractionDigits: 2 });
  };

  const filteredReturns = returns;

  return (
    <div className="flex flex-col h-full p-6 bg-[#F8FAFC]">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4 mb-6">
        <div>
          <h1 className="text-2xl font-semibold text-[#0F172A]">Sales Returns &amp; RMA</h1>
          <p className="text-sm text-[#64748B] mt-1">
            Manage customer returns, inspections, restocking, and credit note linkage
          </p>
        </div>
        {canCreate && (
          <Button onClick={() => setShowCreateModal(true)} className="h-10 px-4 gap-2" disabled={creating}>
            <Plus size={16} /> New Return
          </Button>
        )}
      </div>

      {/* Filters */}
      <div className="flex flex-wrap gap-4 mb-4 bg-white rounded-lg border border-[#E2E8F0] p-4">
        <div className="flex-1 min-w-[250px]">
          <label className="block text-xs font-medium text-[#64748B] mb-1">Search</label>
          <div className="relative">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 text-slate-400" size={16} />
            <input
              type="text"
              placeholder="Return number, reason, customer..."
              value={searchTerm}
              onChange={(e: ChangeEvent<HTMLInputElement>) => setSearchTerm(e.target.value)}
              className="w-full pl-10 pr-4 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] placeholder-[#9CA3AF] focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
            />
          </div>
        </div>
        <div className="min-w-[180px]">
          <label className="block text-xs font-medium text-[#64748B] mb-1">Status</label>
          <select
            value={statusFilter}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => setStatusFilter(e.target.value as ReturnStatus | 'ALL')}
            className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
          >
            <option value="ALL">All Statuses</option>
            <option value="DRAFT">Draft</option>
            <option value="PENDING_INSPECTION">Pending Inspection</option>
            <option value="INSPECTED">Inspected</option>
            <option value="APPROVED">Approved</option>
            <option value="REJECTED">Rejected</option>
            <option value="RESTOCKED">Restocked</option>
            <option value="QUARANTINED">Quarantined</option>
            <option value="CANCELLED">Cancelled</option>
          </select>
        </div>
        <div className="min-w-[180px]">
          <label className="block text-xs font-medium text-[#64748B] mb-1">Customer</label>
          <select
            value={customerIdFilter}
            onChange={(e: ChangeEvent<HTMLSelectElement>) => setCustomerIdFilter(e.target.value)}
            className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
          >
            <option value="">All Customers</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.name} ({c.customerCode})
              </option>
            ))}
          </select>
        </div>
      </div>

      {/* Returns Table */}
      <div className="flex-1 min-h-0 bg-white rounded-lg border border-[#E2E8F0] overflow-hidden">
        {loading && (
          <div className="flex items-center justify-center h-64">
            <Loader2 size={24} className="animate-spin text-[#00B3C8]" />
          </div>
        )}

        {error && (
          <div className="p-4 bg-red-50 border-b border-red-200 text-red-700 flex items-center gap-2">
            <AlertCircle size={16} />
            {error}
          </div>
        )}

        {!loading && !error && (
          <div className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead>
                <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-40">Return #</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151]">Customer</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-36">Status</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-40">Warehouse</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-32">Lines</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-40">Total</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-40">Created</th>
                  <th className="px-4 py-3 text-left font-medium text-[#374151] w-56">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-[#E2E8F0]">
                {filteredReturns.length === 0 ? (
                  <tr>
                    <td colSpan={8} className="px-4 py-12 text-center text-[#64748B]">
                      <Package size={32} className="mx-auto text-[#CBD5E1] mb-2" />
                      <p>No sales returns found</p>
                      <p className="text-sm mt-1">Create a new return or adjust filters</p>
                    </td>
                  </tr>
                ) : (
                  filteredReturns.map((ret) => (
                    <tr key={ret.id} className="hover:bg-[#F8FAFC]">
                      <td className="px-4 py-3 font-mono font-medium text-[#0F172A]">{ret.returnNumber}</td>
                      <td className="px-4 py-3 font-medium text-[#0F172A]">
                        {ret.customer.name}
                        <span className="text-slate-400 ml-2 text-xs">({ret.customer.customerCode})</span>
                      </td>
                      <td className="px-4 py-3">
                        <Badge className={STATUS_COLORS[ret.status]}>
                          {STATUS_LABELS[ret.status]}
                        </Badge>
                      </td>
                      <td className="px-4 py-3 text-sm text-[#334155]">{ret.warehouse.name} ({ret.warehouse.code})</td>
                      <td className="px-4 py-3 text-sm text-[#334155]">{ret._count?.lines ?? ret.lines?.length ?? 0}</td>
                      <td className="px-4 py-3 font-mono tabular-nums text-[#0F172A]">{formatCurrency(ret.totalAmount)}</td>
                      <td className="px-4 py-3 text-sm text-[#54657E] font-mono">{formatDate(ret.createdAt)}</td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-1">
                          <Button
                            variant="ghost"
                            size="sm"
                            onClick={() => handleOpenDetail(ret)}
                            title="View Details"
                          >
                            <Eye size={14} />
                          </Button>
                          {ret.status === 'DRAFT' && canCreate && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleSubmitReturn(ret.id)}
                              title="Submit for Inspection"
                              disabled={ret.status !== 'DRAFT'}
                            >
                              <RotateCcw size={14} />
                            </Button>
                          )}
                          {ret.status === 'INSPECTED' && canApprove && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleApproveReturn(ret.id)}
                              title="Approve Return"
                              className="text-emerald-600 hover:bg-emerald-50"
                            >
                              <CheckCircle size={14} />
                            </Button>
                          )}
                          {(ret.status === 'DRAFT' || ret.status === 'PENDING_INSPECTION') && canCreate && (
                            <Button
                              variant="ghost"
                              size="sm"
                              onClick={() => handleCancelReturn(ret.id)}
                              title="Cancel Return"
                              className="text-red-600 hover:bg-red-50"
                            >
                              <XCircle size={14} />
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
        )}

        {/* Pagination */}
        {!loading && pagination.totalPages > 1 && (
          <div className="flex items-center justify-between px-4 py-3 border-t border-[#E2E8F0] bg-[#F8FAFC]">
            <span className="text-sm text-[#64748B]">
              Page {pagination.page} of {pagination.totalPages} — {pagination.total} returns
            </span>
            <div className="flex gap-2">
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(pagination.page - 1)}
                disabled={pagination.page === 1}
              >
                Previous
              </Button>
              <Button
                variant="outline"
                size="sm"
                onClick={() => handlePageChange(pagination.page + 1)}
                disabled={pagination.page === pagination.totalPages}
              >
                Next
              </Button>
            </div>
          </div>
        )}
      </div>

      {/* Create Return Modal */}
      {showCreateModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-4 border-b border-[#E2E8F0] sticky top-0 bg-white z-10">
              <h2 className="text-lg font-semibold text-[#0F172A]">Create Sales Return</h2>
              <Button variant="ghost" size="sm" onClick={() => setShowCreateModal(false)}>
                <XCircle size={20} />
              </Button>
            </div>

            <form onSubmit={handleCreateReturn} className="p-4 space-y-6">
              {createError && (
                <div className="p-3 bg-red-50 border border-red-200 rounded-lg text-red-700 text-sm flex items-center gap-2">
                  <AlertCircle size={16} />
                  {createError}
                </div>
              )}

              <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-medium text-[#374151] mb-1">Customer *</label>
                  <select
                    value={newReturn.customerId || ''}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setNewReturn({ ...newReturn, customerId: e.target.value })}
                    className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                    required
                  >
                    <option value="">Select customer</option>
                    {customers.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name} ({c.customerCode})
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-sm font-medium text-[#374151] mb-1">Warehouse *</label>
                  <select
                    value={newReturn.warehouseId || ''}
                    onChange={(e: ChangeEvent<HTMLSelectElement>) => setNewReturn({ ...newReturn, warehouseId: e.target.value })}
                    className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                    required
                  >
                    <option value="">Select warehouse</option>
                    {warehouses.map((w) => (
                      <option key={w.id} value={w.id}>
                        {w.name} ({w.code})
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#374151] mb-1">Sales Order *</label>
                <select
                  value={newReturn.salesOrderId || ''}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => {
                    const so = salesOrders.find((o) => o.id === e.target.value);
                    setNewReturn({
                      ...newReturn,
                      salesOrderId: e.target.value || undefined,
                      customerId: so ? so.customerId : newReturn.customerId,
                      warehouseId: so && so.warehouseId ? so.warehouseId : newReturn.warehouseId,
                    });
                  }}
                  className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                  required
                >
                  <option value="">Select sales order</option>
                  {salesOrders
                    .filter((o) => !newReturn.customerId || o.customerId === newReturn.customerId)
                    .map((o) => (
                      <option key={o.id} value={o.id}>
                        {o.orderNumber}
                      </option>
                    ))}
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#374151] mb-1">Reason for Return *</label>
                <select
                  value={newReturn.reason || ''}
                  onChange={(e: ChangeEvent<HTMLSelectElement>) => setNewReturn({ ...newReturn, reason: e.target.value })}
                  className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                  required
                >
                  <option value="">Select reason</option>
                  <option value="Damaged in transit">Damaged in transit</option>
                  <option value="Wrong item shipped">Wrong item shipped</option>
                  <option value="Customer ordered incorrectly">Customer ordered incorrectly</option>
                  <option value="Product defective">Product defective</option>
                  <option value="Expired / near expiry">Expired / near expiry</option>
                  <option value="Missing components">Missing components</option>
                  <option value="Quality complaint">Quality complaint</option>
                  <option value="Other">Other</option>
                </select>
              </div>

              <div>
                <label className="block text-sm font-medium text-[#374151] mb-1">Notes</label>
                <input
                  type="text"
                  value={newReturn.notes || ''}
                  onChange={(e: ChangeEvent<HTMLInputElement>) => setNewReturn({ ...newReturn, notes: e.target.value })}
                  placeholder="Additional notes..."
                  className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                />
              </div>

              <div className="border-t border-[#E2E8F0] pt-4">
                <div className="flex items-center justify-between mb-3">
                  <h3 className="font-medium text-[#0F172A]">Return Lines</h3>
                  <Button type="button" variant="outline" size="sm" onClick={handleAddLine}>
                    <Plus size={14} className="mr-1" /> Add Line
                  </Button>
                </div>

                {(!newReturn.lines || newReturn.lines.length === 0) ? (
                  <p className="text-sm text-[#64748B] text-center py-8">No lines added yet. Click "Add Line" to start.</p>
                ) : (
                  <div className="space-y-3">
                    {(newReturn.lines || []).map((line, idx) => (
                      <div key={idx} className="bg-[#F8FAFC] border border-[#E2E8F0] rounded-lg p-4 space-y-3">
                        <div className="flex items-center justify-between">
                          <span className="font-medium text-[#0F172A]">Line {idx + 1}</span>
                          {(newReturn.lines || []).length > 1 && (
                            <Button type="button" variant="ghost" size="sm" className="text-red-600" onClick={() => handleRemoveLine(idx)}>
                              <XCircle size={16} />
                            </Button>
                          )}
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Product *</label>
                            <select
                              value={line.productId || ''}
                              onChange={(e: ChangeEvent<HTMLSelectElement>) => handleLineChange(idx, 'productId', e.target.value)}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                              required
                            >
                              <option value="">Select product</option>
                              {products.map((p) => (
                                <option key={p.id} value={p.id}>
                                  {p.name} ({p.sku})
                                </option>
                              ))}
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Quantity *</label>
                            <input
                              type="number"
                              min="1"
                              step="1"
                              value={line.quantity}
                              onChange={(e: ChangeEvent<HTMLInputElement>) => handleLineChange(idx, 'quantity', Number(e.target.value))}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                              required
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Unit Price *</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.unitPrice}
                              onChange={(e: ChangeEvent<HTMLInputElement>) => handleLineChange(idx, 'unitPrice', Number(e.target.value))}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                              required
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Tax Rate %</label>
                            <input
                              type="number"
                              min="0"
                              step="0.01"
                              value={line.taxRate || 16}
                              onChange={(e: ChangeEvent<HTMLInputElement>) => handleLineChange(idx, 'taxRate', Number(e.target.value))}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                            />
                          </div>
                        </div>

                        <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Condition *</label>
                            <select
                              value={line.condition || ''}
                              onChange={(e: ChangeEvent<HTMLSelectElement>) => handleLineChange(idx, 'condition', e.target.value)}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                              required
                            >
                              <option value="">Select condition</option>
                              <option value="ACCEPTABLE">Acceptable</option>
                              <option value="DAMAGED">Damaged</option>
                              <option value="EXPIRED">Expired</option>
                              <option value="WRONG_ITEM">Wrong Item</option>
                              <option value="MISSING_COMPONENTS">Missing Components</option>
                            </select>
                          </div>
                          <div>
                            <label className="block text-xs font-medium text-[#64748B] mb-1">Disposition *</label>
                            <select
                              value={line.disposition || ''}
                              onChange={(e: ChangeEvent<HTMLSelectElement>) => handleLineChange(idx, 'disposition', e.target.value)}
                              className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                              required
                            >
                              <option value="">Select disposition</option>
                              <option value="RESTOCK">Restock</option>
                              <option value="QUARANTINE">Quarantine</option>
                              <option value="SCRAP">Scrap</option>
                              <option value="RETURN_TO_SUPPLIER">Return to Supplier</option>
                            </select>
                          </div>
                        </div>

                        <div>
                          <label className="block text-xs font-medium text-[#64748B] mb-1">Notes</label>
                          <input
                            type="text"
                            value={line.notes || ''}
                            onChange={(e: ChangeEvent<HTMLInputElement>) => handleLineChange(idx, 'notes', e.target.value)}
                            placeholder="Line notes..."
                            className="w-full px-3 py-2 border border-[#D1D5DB] rounded-lg text-sm text-[#1F2937] bg-white focus:outline-none focus:ring-2 focus:ring-[#00B3C8] focus:border-transparent"
                          />
                        </div>
                      </div>
                    ))}
                  </div>
                )}
              </div>

              <div className="flex justify-end gap-3 border-t border-[#E2E8F0] pt-4 sticky bottom-0 bg-white">
                <Button type="button" variant="outline" onClick={() => setShowCreateModal(false)} disabled={creating}>
                  Cancel
                </Button>
                <Button type="submit" disabled={creating}>
                  {creating ? <Loader2 size={16} className="animate-spin mr-1" /> : ''} Create Return
                </Button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Detail Modal */}
      {showDetailModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4">
          <div className="bg-white rounded-xl shadow-xl w-full max-w-4xl max-h-[90vh] overflow-y-auto">
            <div className="flex items-center justify-between p-4 border-b border-[#E2E8F0] sticky top-0 bg-white z-10">
              <div>
                <h2 className="text-lg font-semibold text-[#0F172A]">{showDetailModal.returnNumber}</h2>
                <p className="text-sm text-[#64748B]">{showDetailModal.customer.name} · {showDetailModal.warehouse.name}</p>
              </div>
              <div className="flex items-center gap-2">
                <Badge className={STATUS_COLORS[showDetailModal.status]}>
                  {STATUS_LABELS[showDetailModal.status]}
                </Badge>
                <Button variant="ghost" size="sm" onClick={() => setShowDetailModal(null)}>
                  <XCircle size={20} />
                </Button>
              </div>
            </div>

            <div className="p-4 space-y-6">
              {/* Header Info */}
              <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-4 text-sm">
                <div><span className="text-[#64748B]">Return Date</span><p className="font-medium">{formatDate(showDetailModal.createdAt)}</p></div>
                <div><span className="text-[#64748B]">Status</span><p className="font-medium">{STATUS_LABELS[showDetailModal.status]}</p></div>
                <div><span className="text-[#64748B]">Total Amount</span><p className="font-medium font-mono">{formatCurrency(showDetailModal.totalAmount)}</p></div>
                <div><span className="text-[#64748B]">Tax Amount</span><p className="font-medium font-mono">{formatCurrency(showDetailModal.taxAmount)}</p></div>
                {showDetailModal.salesOrder && (
                  <div className="md:col-span-2"><span className="text-[#64748B]">Sales Order</span><p className="font-medium">{showDetailModal.salesOrder.orderNumber}</p></div>
                )}
                {showDetailModal.salesInvoice && (
                  <div className="md:col-span-2"><span className="text-[#64748B]">Sales Invoice</span><p className="font-medium">{showDetailModal.salesInvoice.invoiceNumber}</p></div>
                )}
                {showDetailModal.shipment && (
                  <div className="md:col-span-2"><span className="text-[#64748B]">Shipment</span><p className="font-medium">{showDetailModal.shipment.shipmentNumber}</p></div>
                )}
                {showDetailModal.creditNote && (
                  <div className="md:col-span-2"><span className="text-[#64748B]">Credit Note</span><p className="font-medium">{showDetailModal.creditNote.creditNoteNumber}</p></div>
                )}
              </div>

              {/* Lines Table */}
              <div>
                <h3 className="font-medium text-[#0F172A] mb-3">Return Lines</h3>
                <div className="overflow-x-auto">
                  <table className="w-full text-sm">
                    <thead>
                      <tr className="bg-[#F8FAFC] border-b border-[#E2E8F0]">
                        <th className="px-4 py-2 text-left font-medium text-[#374151]">Product</th>
                        <th className="px-4 py-2 text-right font-medium text-[#374151]">Qty</th>
                        <th className="px-4 py-2 text-right font-medium text-[#374151]">Unit Price</th>
                        <th className="px-4 py-2 text-left font-medium text-[#374151]">Condition</th>
                        <th className="px-4 py-2 text-left font-medium text-[#374151]">Disposition</th>
                        <th className="px-4 py-2 text-right font-medium text-[#374151]">Restock</th>
                        <th className="px-4 py-2 text-right font-medium text-[#374151]">Quarantine</th>
                        <th className="px-4 py-2 text-right font-medium text-[#374151]">Scrap</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-[#E2E8F0]">
                      {(showDetailModal.lines || []).map((line) => (
                        <tr key={line.id} className="hover:bg-[#F8FAFC]">
                          <td className="px-4 py-3 font-medium text-[#0F172A]">{line.product.name} <span className="text-slate-400 ml-1">({line.product.sku})</span></td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{Number(line.quantity).toLocaleString()}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums">{formatCurrency(line.unitPrice)}</td>
                          <td className="px-4 py-3"><Badge className="bg-blue-100 text-blue-700">{line.condition}</Badge></td>
                          <td className="px-4 py-3"><Badge className="bg-amber-100 text-amber-700">{line.disposition}</Badge></td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-emerald-600">{Number(line.restockQuantity).toLocaleString()}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-amber-600">{Number(line.quarantineQuantity).toLocaleString()}</td>
                          <td className="px-4 py-3 text-right font-mono tabular-nums text-red-600">{Number(line.scrapQuantity).toLocaleString()}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex flex-wrap gap-2 border-t border-[#E2E8F0] pt-4">
                {showDetailModal.status === 'DRAFT' && canCreate && (
                  <Button onClick={() => { setShowDetailModal(null); setTimeout(() => handleSubmitReturn(showDetailModal.id), 100); }}>
                    <RotateCcw size={14} className="mr-1" /> Submit for Inspection
                  </Button>
                )}
                {showDetailModal.status === 'INSPECTED' && canApprove && (
                  <Button variant="primary" className="bg-emerald-600 hover:bg-emerald-700" onClick={() => { setShowDetailModal(null); setTimeout(() => handleApproveReturn(showDetailModal.id), 100); }}>
                    <CheckCircle size={14} className="mr-1" /> Approve Return
                  </Button>
                )}
                {(showDetailModal.status === 'DRAFT' || showDetailModal.status === 'PENDING_INSPECTION') && canCreate && (
                  <Button variant="destructive" onClick={() => { setShowDetailModal(null); setTimeout(() => handleCancelReturn(showDetailModal.id), 100); }}>
                    <XCircle size={14} className="mr-1" /> Cancel
                  </Button>
                )}
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
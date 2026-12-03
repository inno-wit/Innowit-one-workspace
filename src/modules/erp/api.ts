import { apiClient } from '@/services/api/apiClient';

/**
 * ERP API Data Layer
 *
 * Typed wrappers around apiClient for Phase 5 ERP screens.
 * All methods return the backend response shape directly.
 * No localStorage fallback — demo mode only via VITE_ERP_DEMO_MODE.
 */

const DEMO_MODE = import.meta.env.VITE_ERP_DEMO_MODE === 'true';

export interface ApiState<T> {
  data: T | null;
  loading: boolean;
  error: Error | null;
  empty: boolean;
}

export function createInitialState<T>(): ApiState<T> {
  return { data: null, loading: true, error: null, empty: false };
}

// ============================================================
// PRODUCTS
// ============================================================

export async function fetchProducts(params?: {
  page?: number;
  limit?: number;
  search?: string;
  lowStock?: boolean;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getProducts(params);
}

export async function fetchProduct(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getProduct(id);
}

export async function createProduct(data: Parameters<typeof apiClient.createProduct>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createProduct(data);
}

export async function updateProduct(id: string, data: Parameters<typeof apiClient.updateProduct>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateProduct(id, data);
}

export async function deleteProduct(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteProduct(id);
}

// ============================================================
// WAREHOUSES
// ============================================================

export async function fetchWarehouses(params?: {
  page?: number;
  limit?: number;
  search?: string;
  branchId?: string;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getWarehouses(params);
}

export async function fetchWarehouse(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getWarehouse(id);
}

export async function createWarehouse(data: Parameters<typeof apiClient.createWarehouse>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createWarehouse(data);
}

export async function updateWarehouse(id: string, data: Parameters<typeof apiClient.updateWarehouse>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateWarehouse(id, data);
}

export async function deleteWarehouse(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteWarehouse(id);
}

// ============================================================
// INVENTORY — Stock Levels & Movements
// ============================================================

export async function fetchStockLevels(params?: {
  page?: number;
  limit?: number;
  productId?: string;
  warehouseId?: string;
  lowStock?: boolean;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0 } };
  return apiClient.getStockLevels(params);
}

export async function fetchStockMovements(params?: {
  page?: number;
  limit?: number;
  productId?: string;
  warehouseId?: string;
  movementType?: 'RECEIPT' | 'ISSUE' | 'TRANSFER' | 'ADJUSTMENT' | 'RETURN';
  fromDate?: string;
  toDate?: string;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getStockMovements(params);
}

export async function fetchStockMovement(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getStockMovement(id);
}

export async function createStockMovement(data: Parameters<typeof apiClient.createStockMovement>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createStockMovement(data);
}

export async function transferStock(data: Parameters<typeof apiClient.transferStock>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.transferStock(data);
}

export async function reserveStock(data: Parameters<typeof apiClient.reserveStock>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.reserveStock(data);
}

export async function releaseReservation(reservationId: string, releaseReason: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.releaseReservation(reservationId, releaseReason);
}

export async function fetchInventoryValuation(productId: string, warehouseId: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getInventoryValuation(productId, warehouseId);
}

export async function generateReorderSuggestions() {
  if (DEMO_MODE) return { data: [] };
  return apiClient.generateReorderSuggestions();
}

// ============================================================
// SALES ORDERS
// ============================================================

export async function fetchSalesOrders(params?: {
  page?: number;
  limit?: number;
  search?: string;
  status?: 'DRAFT' | 'CONFIRMED' | 'PROCESSING' | 'DISPATCHED' | 'COMPLETED' | 'CANCELLED';
  customerId?: string;
  branchId?: string;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getSalesOrders(params);
}

export async function fetchSalesOrder(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getSalesOrder(id);
}

export async function createSalesOrder(data: Parameters<typeof apiClient.createSalesOrder>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createSalesOrder(data);
}

export async function updateSalesOrder(id: string, data: Parameters<typeof apiClient.updateSalesOrder>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateSalesOrder(id, data);
}

export async function deleteSalesOrder(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteSalesOrder(id);
}

export async function dispatchSalesOrder(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.dispatchSalesOrder(id);
}

// ============================================================
// PURCHASE ORDERS
// ============================================================

export async function fetchPurchaseOrders(params?: {
  page?: number;
  limit?: number;
  search?: string;
  supplierId?: string;
  branchId?: string;
  isApproved?: boolean;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getPurchaseOrders(params);
}

export async function fetchPurchaseOrder(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getPurchaseOrder(id);
}

export async function createPurchaseOrder(data: Parameters<typeof apiClient.createPurchaseOrder>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createPurchaseOrder(data);
}

export async function updatePurchaseOrder(id: string, data: Parameters<typeof apiClient.updatePurchaseOrder>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updatePurchaseOrder(id, data);
}

export async function approvePurchaseOrder(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.approvePurchaseOrder(id);
}

export async function deletePurchaseOrder(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deletePurchaseOrder(id);
}

// ============================================================
// SUPPLIERS
// ============================================================

export async function fetchSuppliers(params?: {
  page?: number;
  limit?: number;
  search?: string;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getSuppliers(params);
}

export async function fetchSupplier(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getSupplier(id);
}

export async function createSupplier(data: Parameters<typeof apiClient.createSupplier>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createSupplier(data);
}

export async function updateSupplier(id: string, data: Parameters<typeof apiClient.updateSupplier>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateSupplier(id, data);
}

export async function deleteSupplier(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteSupplier(id);
}

// ============================================================
// PROCUREMENT — GRN & Three-Way Match
// ============================================================

export async function fetchGRNs() {
  if (DEMO_MODE) return { success: true, data: [] };
  return apiClient.getGRNs();
}

export async function createGRN(data: Parameters<typeof apiClient.createGRN>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createGRN(data);
}

export async function approveGRN(grnId: string, itemApprovals: Parameters<typeof apiClient.approveGRN>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.approveGRN(grnId, itemApprovals);
}

export async function runThreeWayMatch(data: Parameters<typeof apiClient.runThreeWayMatch>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.runThreeWayMatch(data);
}

// ============================================================
// DEPARTMENTS
// ============================================================

export async function fetchDepartments(params?: {
  page?: number;
  limit?: number;
  search?: string;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 50, total: 0, totalPages: 0 } };
  return apiClient.getDepartments(params);
}

export async function fetchDepartment(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getDepartment(id);
}

export async function createDepartment(data: Parameters<typeof apiClient.createDepartment>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createDepartment(data);
}

export async function updateDepartment(id: string, data: Parameters<typeof apiClient.updateDepartment>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateDepartment(id, data);
}

export async function deleteDepartment(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteDepartment(id);
}

// ============================================================
// EMPLOYEES
// ============================================================

export async function fetchEmployees(params?: {
  page?: number;
  limit?: number;
  search?: string;
  departmentId?: string;
  isActive?: boolean;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getEmployees(params);
}

export async function fetchEmployee(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getEmployee(id);
}

export async function createEmployee(data: Parameters<typeof apiClient.createEmployee>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createEmployee(data);
}

export async function updateEmployee(id: string, data: Parameters<typeof apiClient.updateEmployee>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.updateEmployee(id, data);
}

export async function deleteEmployee(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.deleteEmployee(id);
}

// ============================================================
// PAYROLL
// ============================================================

export async function fetchPayrollRuns(params?: {
  page?: number;
  limit?: number;
  year?: number;
  isApproved?: boolean;
}) {
  if (DEMO_MODE) return { data: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } };
  return apiClient.getPayrollRuns(params);
}

export async function fetchPayrollRun(id: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getPayrollRun(id);
}

export async function createPayrollRun(data: Parameters<typeof apiClient.createPayrollRun>[0]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createPayrollRun(data);
}

export async function createPayslips(payrollRunId: string, payslips: Parameters<typeof apiClient.createPayslips>[1]) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.createPayslips(payrollRunId, payslips);
}

export async function approvePayrollRun(id: string) {
  if (DEMO_MODE) throw new Error('Demo mode: mutations disabled');
  return apiClient.approvePayrollRun(id);
}

export async function fetchPayslip(payrollRunId: string, employeeId: string) {
  if (DEMO_MODE) return { data: null };
  return apiClient.getPayslip(payrollRunId, employeeId);
}
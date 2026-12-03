import { useState, useEffect, useCallback } from 'react';
import * as erpApi from './api';

export type { ApiState } from './api';

/**
 * Generic hook for API-backed list data with pagination
 */
export function useErpList<T>(
  fetcher: (params?: any) => Promise<{ data: T[]; pagination: any }>,
  initialParams?: any,
  deps: any[] = []
) {
  const [state, setState] = useState<{
    data: T[];
    pagination: any;
    loading: boolean;
    error: Error | null;
    empty: boolean;
  }>({
    data: [],
    pagination: null,
    loading: true,
    error: null,
    empty: false,
  });

  const load = useCallback(async (params = initialParams) => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await fetcher(params);
      setState({
        data: result.data,
        pagination: result.pagination,
        loading: false,
        error: null,
        empty: result.data.length === 0,
      });
    } catch (err) {
      setState((prev) => ({
        ...prev,
        loading: false,
        error: err instanceof Error ? err : new Error(String(err)),
        empty: true,
      }));
    }
  }, [fetcher, initialParams]);

  useEffect(() => {
    load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);

  return { ...state, refetch: load };
}

/**
 * Generic hook for API-backed single item
 */
export function useErpItem<T>(
  fetcher: (id: string) => Promise<{ data: T }>,
  id: string | null
) {
  const [state, setState] = useState<{
    data: T | null;
    loading: boolean;
    error: Error | null;
  }>({ data: null, loading: !!id, error: null });

  useEffect(() => {
    if (!id) {
      setState({ data: null, loading: false, error: null });
      return;
    }
    let cancelled = false;
    setState((prev) => ({ ...prev, loading: true, error: null }));
    fetcher(id)
      .then((result) => {
        if (!cancelled) setState({ data: result.data, loading: false, error: null });
      })
      .catch((err) => {
        if (!cancelled) setState({ data: null, loading: false, error: err instanceof Error ? err : new Error(String(err)) });
      });
    return () => { cancelled = true; };
  }, [fetcher, id]);

  return state;
}

/**
 * Generic mutation hook
 */
export function useErpMutation<TArgs, TResult>(
  mutator: (args: TArgs) => Promise<TResult>
) {
  const [state, setState] = useState<{
    loading: boolean;
    error: Error | null;
    result: TResult | null;
  }>({ loading: false, error: null, result: null });

  const execute = useCallback(async (args: TArgs) => {
    setState({ loading: true, error: null, result: null });
    try {
      const result = await mutator(args);
      setState({ loading: false, error: null, result });
      return result;
    } catch (err) {
      const error = err instanceof Error ? err : new Error(String(err));
      setState({ loading: false, error, result: null });
      throw error;
    }
  }, [mutator]);

  return { ...state, execute };
}

/**
 * Inventory-specific composite hooks
 */
export function useInventoryCatalog(params?: { search?: string; lowStock?: boolean }) {
  return useErpList(erpApi.fetchProducts, { page: 1, limit: 100, ...params }, [params?.search, params?.lowStock]);
}

export function useWarehouses(params?: { search?: string; branchId?: string }) {
  return useErpList(erpApi.fetchWarehouses, { page: 1, limit: 50, ...params }, [params?.search, params?.branchId]);
}

export function useStockLevels(params?: { productId?: string; warehouseId?: string; lowStock?: boolean }) {
  return useErpList(erpApi.fetchStockLevels, { page: 1, limit: 100, ...params }, [params?.productId, params?.warehouseId, params?.lowStock]);
}

export function useStockMovements(params?: { productId?: string; warehouseId?: string; movementType?: string }) {
  return useErpList(erpApi.fetchStockMovements, { page: 1, limit: 50, ...params }, [params?.productId, params?.warehouseId, params?.movementType]);
}

export function useCreateStockMovement() {
  return useErpMutation(erpApi.createStockMovement);
}

export function useTransferStock() {
  return useErpMutation(erpApi.transferStock);
}

export function useCreateProduct() {
  return useErpMutation(erpApi.createProduct);
}

export function useCreateWarehouse() {
  return useErpMutation(erpApi.createWarehouse);
}

/**
 * Procurement-specific composite hooks
 */
export function usePurchaseOrders(params?: { status?: string; search?: string }) {
  return useErpList(erpApi.fetchPurchaseOrders, { page: 1, limit: 50, ...params }, [params?.status, params?.search]);
}

export function useSuppliers(params?: { search?: string }) {
  return useErpList(erpApi.fetchSuppliers, { page: 1, limit: 50, ...params }, [params?.search]);
}

export function useGRNs() {
  const [state, setState] = useState<{ data: any[]; loading: boolean; error: Error | null }>({
    data: [], loading: true, error: null,
  });

  const load = useCallback(async () => {
    setState((prev) => ({ ...prev, loading: true, error: null }));
    try {
      const result = await erpApi.fetchGRNs();
      setState({ data: result.data ?? [], loading: false, error: null });
    } catch (err) {
      setState({ data: [], loading: false, error: err instanceof Error ? err : new Error(String(err)) });
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  return { ...state, refetch: load };
}

export function useCreatePurchaseOrder() {
  return useErpMutation(erpApi.createPurchaseOrder);
}

export function useApprovePurchaseOrder() {
  return useErpMutation(erpApi.approvePurchaseOrder);
}

export function useCreateSupplier() {
  return useErpMutation(erpApi.createSupplier);
}

export function useCreateGRN() {
  return useErpMutation(erpApi.createGRN);
}

export function useApproveGRN() {
  return useErpMutation(({ grnId, itemApprovals }: { grnId: string; itemApprovals: any }) => erpApi.approveGRN(grnId, itemApprovals));
}

export function useSalesOrders(params?: { status?: string; search?: string }) {
  return useErpList(erpApi.fetchSalesOrders, { page: 1, limit: 50, ...params }, [params?.status, params?.search]);
}

export function useCreateSalesOrder() {
  return useErpMutation(erpApi.createSalesOrder);
}

/**
 * HR/Payroll-specific composite hooks
 */
export function useDepartments(params?: { search?: string }) {
  return useErpList(erpApi.fetchDepartments, { page: 1, limit: 50, ...params }, [params?.search]);
}

export function useEmployees(params?: { departmentId?: string; search?: string; isActive?: boolean }) {
  return useErpList(erpApi.fetchEmployees, { page: 1, limit: 50, ...params }, [params?.departmentId, params?.search, params?.isActive]);
}

export function usePayrollRuns(params?: { year?: number; isApproved?: boolean }) {
  return useErpList(erpApi.fetchPayrollRuns, { page: 1, limit: 20, ...params }, [params?.year, params?.isApproved]);
}

export function useCreateEmployee() {
  return useErpMutation(erpApi.createEmployee);
}

export function useCreatePayrollRun() {
  return useErpMutation(erpApi.createPayrollRun);
}

export function useCreatePayslips() {
  return useErpMutation(({ payrollRunId, payslips }: { payrollRunId: string; payslips: any }) => erpApi.createPayslips(payrollRunId, payslips));
}

export function useApprovePayrollRun() {
  return useErpMutation(erpApi.approvePayrollRun);
}

export function usePayslip(payrollRunId: string | null, employeeId: string | null) {
  return useErpItem(
    (_id: string) => erpApi.fetchPayslip(payrollRunId!, employeeId!),
    payrollRunId && employeeId ? `${payrollRunId}:${employeeId}` : null
  );
}
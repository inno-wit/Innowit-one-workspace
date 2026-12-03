# Phase 5 ERP Endpoint Map — Innowit One

**Generated:** 2026-12-01  
**Branch:** `work/innowit-one-build`  
**Commit:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`

---

## Overview

This document maps the three Phase 5 ERP screens (`InventoryView`, `ProcurementView`, `HrPayrollView`) to the **real backend endpoints** that exist in `server/routes/`. No invented paths — only what is implemented.

For each screen, the table lists:
- **Data Need** — what the UI requires
- **Existing Endpoint** — the exact HTTP method + path (or `MISSING IN BACKEND`)
- **Auth Roles** — roles allowed by `authorize()` middleware
- **Request/Response Shape** — key payload fields (from Zod schemas)
- **Notes** — branch scoping, idempotency, service-layer delegation

---

## 1. InventoryView (`/inventory`)

| Data Need | Existing Endpoint | Method | Auth Roles | Request/Response Shape | Notes |
|-----------|-------------------|--------|------------|------------------------|-------|
| **Product catalog list** | `/api/products` | GET | All authenticated (tenant-scoped) | Query: `page`, `limit`, `search`, `lowStock`<br>Response: `{ data: Product[], pagination }` | Includes `stockLevels` with warehouse info; `_count` for movements/invoiceItems/orderItems |
| **Single product detail** | `/api/products/:id` | GET | All authenticated (tenant-scoped) | Params: `id` (uuid)<br>Response: `{ data: Product }` | Includes stockLevels, movements (20), counts |
| **Create product** | `/api/products` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER` | Body: `sku`, `barcode?`, `name`, `description?`, `uom?`, `costPrice`, `sellingPrice`, `taxClassification?`, `reorderLevel?` | Tenant-scoped SKU/barcode uniqueness |
| **Update product** | `/api/products/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER` | Params: `id` (uuid)<br>Body: partial of create | Tenant-scoped uniqueness on change |
| **Delete product** | `/api/products/:id` | DELETE | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER` | Params: `id` (uuid) | Blocks if movements/invoiceItems/orderItems exist |
| **Warehouse list** | `/api/warehouses` | GET | All authenticated (cross-branch for `SUPER_ADMIN`, `ADMIN`, `EXECUTIVE`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER`) | Query: `page`, `limit`, `search`, `branchId?`<br>Response: `{ data: Warehouse[], pagination }` | Non-cross-branch roles see only their branch |
| **Single warehouse detail** | `/api/warehouses/:id` | GET | All authenticated (cross-branch for same roles) | Params: `id` (uuid)<br>Response: `{ data: Warehouse }` | Includes stockLevels with product info |
| **Create warehouse** | `/api/warehouses` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER` | Body: `branchId`, `name`, `code`, `location?` | Branch-scoped code uniqueness |
| **Update warehouse** | `/api/warehouses/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER` | Params: `id` (uuid)<br>Body: partial of create | Branch-scoped code uniqueness on change |
| **Delete warehouse** | `/api/warehouses/:id` | DELETE | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER` | Params: `id` (uuid) | Blocks if stockLevels/movements exist |
| **Stock levels (bin allocations)** | `/api/inventory/stock-levels` | GET | All authenticated (cross-branch for same roles) | Query: `page`, `limit`, `productId?`, `warehouseId?`, `lowStock?`<br>Response: `{ data: WarehouseStock[], pagination }` | Includes product & warehouse details; `lowStock` filter uses raw query |
| **Stock movements ledger** | `/api/inventory/movements` | GET | All authenticated (cross-branch for same roles) | Query: `page`, `limit`, `productId?`, `warehouseId?`, `movementType?`, `fromDate?`, `toDate?`<br>Response: `{ data: StockMovement[], pagination }` | Includes product & warehouse; ordered desc by timestamp |
| **Single movement detail** | `/api/inventory/movements/:id` | GET | All authenticated (cross-branch for same roles) | Params: `id` (uuid)<br>Response: `{ data: StockMovement }` | |
| **Create stock movement (receipt/issue/adjustment/return)** | `/api/inventory/movements` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER` | Body: `productId`, `warehouseId`, `movementType` (RECEIPT\|ISSUE\|ADJUSTMENT\|RETURN), `quantity` (>0), `unitCost?`, `referenceDocument?`, `notes?`, `idempotencyKey?`<br>Response: `{ data: movement, stockLevel }` | Delegates to `inventoryService.createStockMovement` with idempotency; blocks TRANSFER type |
| **Transfer stock between warehouses** | `/api/inventory/transfer` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER` | Body: `productId`, `fromWarehouseId`, `toWarehouseId`, `quantity` (>0), `unitCost?`, `referenceDocument?`, `notes?`, `idempotencyKey?`<br>Response: `{ data: { outMovement, inMovement }, fromStockLevel, toStockLevel }` | Delegates to `inventoryService.transferStock` with idempotency |
| **Reserve stock** | `/api/inventory/reserve` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `SALES_MANAGER` | Body: `sourceType` (enum), `sourceDocumentId`, `sourceLineId?`, `productId`, `warehouseId`, `binId?`, `quantity` (>0), `idempotencyKey?` | Delegates to `inventoryService.reserveStock` |
| **Release reservation** | `/api/inventory/reservations/:id/release` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `SALES_MANAGER` | Params: `id` (uuid)<br>Body: `releaseReason` | Delegates to `inventoryService.releaseReservation` |
| **Inventory valuation** | `/api/inventory/valuation` | GET | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `FINANCE_MANAGER`, `ACCOUNTANT` | Query: `productId`, `warehouseId` (both required)<br>Response: `{ data: ValuationResult }` | Delegates to `inventoryService.getValuation` |
| **Generate reorder suggestions** | `/api/inventory/reorder-suggestions/generate` | POST | `SUPER_ADMIN`, `ADMIN`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER` | Body: none<br>Response: `{ data: ReorderSuggestion[] }` | Delegates to `inventoryService.generateReorderSuggestions` |
| **Fixed assets list** | **MISSING IN BACKEND** | — | — | — | No `/api/fixed-assets` or `/api/assets` routes exist. Frontend uses local seed only. |
| **Create fixed asset** | **MISSING IN BACKEND** | — | — | — | No backend endpoint. |
| **Inventory KPIs (total value, low stock count)** | **MISSING IN BACKEND** | — | — | — | Computed client-side from product list + stock levels. No dedicated endpoint. |

---

## 2. ProcurementView (`/procurement`)

| Data Need | Existing Endpoint | Method | Auth Roles | Request/Response Shape | Notes |
|-----------|-------------------|--------|------------|------------------------|-------|
| **Purchase order list** | `/api/purchase-orders` | GET | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `FINANCE_MANAGER` | Query: `page`, `limit`, `search`, `supplierId?`, `branchId?`, `isApproved?`<br>Response: `{ data: PurchaseOrder[], pagination }` | Cross-branch for `SUPER_ADMIN`, `ADMIN`, `EXECUTIVE`, `FINANCE_MANAGER` |
| **Single PO detail** | `/api/purchase-orders/:id` | GET | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `FINANCE_MANAGER` | Params: `id` (uuid)<br>Response: `{ data: PurchaseOrder }` | Includes branch & supplier |
| **Create purchase order** | `/api/purchase-orders` | POST | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER` | Body: `branchId`, `supplierId`, `poNumber`, `orderDate` (ISO), `totalAmount`, `isApproved?`<br>Response: `{ data: PurchaseOrder }` | Validates branch & supplier; tenant-scoped PO number uniqueness |
| **Update purchase order** | `/api/purchase-orders/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER` | Params: `id` (uuid)<br>Body: partial of create | Validates branch/supplier if changing |
| **Approve purchase order** | `/api/purchase-orders/:id/approve` | POST | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `FINANCE_MANAGER` | Params: `id` (uuid)<br>Response: `{ data: PurchaseOrder, message }` | Sets `isApproved: true`; blocks if already approved |
| **Delete purchase order** | `/api/purchase-orders/:id` | DELETE | `SUPER_ADMIN`, `ADMIN` | Params: `id` (uuid) | Blocks if already approved |
| **Supplier list** | `/api/suppliers` | GET | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `FINANCE_MANAGER` | Query: `page`, `limit`, `search`<br>Response: `{ data: Supplier[], pagination }` | Includes `_count.purchaseOrders` |
| **Single supplier detail** | `/api/suppliers/:id` | GET | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `FINANCE_MANAGER` | Params: `id` (uuid)<br>Response: `{ data: Supplier }` | Includes recent POs (20) |
| **Create supplier** | `/api/suppliers` | POST | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER` | Body: `name`, `kraPin?`, `email?`, `phone?`, `paymentTermsDays?`<br>Response: `{ data: Supplier }` | Auto-sets `organizationId` |
| **Update supplier** | `/api/suppliers/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER` | Params: `id` (uuid)<br>Body: partial of create | |
| **Delete supplier** | `/api/suppliers/:id` | DELETE | `SUPER_ADMIN`, `ADMIN` | Params: `id` (uuid) | Blocks if purchaseOrders exist |
| **Goods receipt notes (GRN) list** | `/api/procurement/grns` | GET | `SUPER_ADMIN`, `ADMIN`, `FINANCE_MANAGER`, `PROCUREMENT_OFFICER`, `INVENTORY_MANAGER` | No pagination (returns all)<br>Response: `{ success: true, data: GRN[] }` | Includes items, supplier, PO |
| **Create GRN** | `/api/procurement/grns` | POST | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `INVENTORY_MANAGER` | Body: `branchId?`, `purchaseOrderId`, `supplierId`, `receivedDate`, `warehouseId`, `notes?`, `items[]` (with `purchaseOrderItemId?`, `productId`, `orderedQty`, `receivedQty`, `acceptedQty`, `rejectedQty`, `unitCost`, `landedCost?`, `batchId?`, `serialNumbers?`, `expiryDate?`, `binId?`)<br>Response: `{ success: true, data: GRNResult }` | Delegates to `procurementService.createGRN` with idempotency; requires `branchId` (from body or user) |
| **Approve GRN** | `/api/procurement/grns/:id/approve` | POST | `SUPER_ADMIN`, `ADMIN`, `PROCUREMENT_OFFICER`, `INVENTORY_MANAGER` | Params: `id` (uuid)<br>Body: `itemApprovals[]` (grnItemId, acceptedQty, rejectedQty, inspectionStatus, rejectionReason?)<br>Response: `{ success: true, data: GRN }` | Delegates to `procurementService.approveGRN` |
| **Sales order list** | `/api/sales-orders` | GET | All authenticated (cross-branch for `SUPER_ADMIN`, `ADMIN`, `EXECUTIVE`, `SALES_MANAGER`, `FINANCE_MANAGER`) | Query: `page`, `limit`, `search`, `status?`, `customerId?`, `branchId?`<br>Response: `{ data: SalesOrder[], pagination }` | Includes customer, quotation, items, invoice, counts |
| **Single sales order detail** | `/api/sales-orders/:id` | GET | All authenticated (cross-branch for same roles) | Params: `id` (uuid)<br>Response: `{ data: SalesOrder }` | Includes customer, quotation, items with product, invoice |
| **Create sales order** | `/api/sales-orders` | POST | `SUPER_ADMIN`, `ADMIN`, `SALES_MANAGER`, `SALES_REP` | Body: `quotationId?`, `customerId`, `orderNumber`, `totalAmount`, `items[]` (productId, quantity, unitPrice, taxRate?)<br>Response: `{ data: SalesOrder }` | Reserves stock in customer's branch warehouse; tenant-scoped orderNumber uniqueness |
| **Update sales order** | `/api/sales-orders/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `SALES_MANAGER`, `SALES_REP` | Params: `id` (uuid)<br>Body: partial of create (including items[]) | Releases old reservations, creates new ones; blocks if invoiced |
| **Delete sales order** | `/api/sales-orders/:id` | DELETE | `SUPER_ADMIN`, `ADMIN`, `SALES_MANAGER` | Params: `id` (uuid) | Releases stock reservations; blocks if invoiced |
| **Dispatch sales order** | `/api/sales-orders/:id/dispatch` | POST | `SUPER_ADMIN`, `ADMIN`, `SALES_MANAGER`, `SALES_REP` | Params: `id` (uuid)<br>Response: `{ data: SalesOrder, message }` | Sets status to `DISPATCHED`; invoice created separately |
| **Quotation list** | `/api/quotations` | GET | (Not inspected — mounted at `/api/quotations` in index.ts) | — | Separate router file exists; not reviewed for this map. |
| **Branches list** | `/api/branches` | GET | (Mounted at `/api/branches` — not inspected) | — | Used for PO branch selection. |
| **Customers list** | `/api/customers` | GET | (Mounted at `/api/customers` — not inspected) | — | Used for sales order customer selection. |
| **Three-way match** | `/api/procurement/three-way-match` | POST | `SUPER_ADMIN`, `ADMIN`, `FINANCE_MANAGER`, `ACCOUNTANT`, `PROCUREMENT_OFFICER` | Body: `supplierBillId`, `purchaseOrderId`, `grnId`, `priceTolerance?`, `qtyTolerance?`<br>Response: `{ success: true, data: MatchResult }` | Delegates to `procurementService.runThreeWayMatch` with idempotency |
| **Purchase requisitions** | `/api/procurement/requisitions` | GET/POST | Various (see procurement.ts) | — | Full requisition→RFQ→quote→award workflow exists but not directly used by current ProcurementView. |
| **Supplier bills list** | `/api/suppliers/bills` | GET | (Mounted at `/api/suppliers/bills` via accounting routes — not inspected) | — | Separate AP routes; not directly used by current ProcurementView. |

---

## 3. HrPayrollView (`/hr`)

| Data Need | Existing Endpoint | Method | Auth Roles | Request/Response Shape | Notes |
|-----------|-------------------|--------|------------|------------------------|-------|
| **Department list** | `/api/departments` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `EXECUTIVE` | Query: `page`, `limit`, `search`<br>Response: `{ data: Department[], pagination }` | Includes `_count.employees` |
| **Single department detail** | `/api/departments/:id` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `EXECUTIVE` | Params: `id` (uuid)<br>Response: `{ data: Department }` | Includes employees with user info |
| **Create department** | `/api/departments` | POST | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Body: `name`<br>Response: `{ data: Department }` | Auto-sets `organizationId` |
| **Update department** | `/api/departments/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Params: `id` (uuid)<br>Body: partial of create | |
| **Delete department** | `/api/departments/:id` | DELETE | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Params: `id` (uuid) | Blocks if employees exist |
| **Employee list** | `/api/employees` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `EXECUTIVE` | Query: `page`, `limit`, `search`, `departmentId?`, `isActive?`<br>Response: `{ data: Employee[], pagination }` | Includes user, department, `_count.payslips` |
| **Single employee detail** | `/api/employees/:id` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `EXECUTIVE` | Params: `id` (uuid)<br>Response: `{ data: Employee }` | Includes user (with branch), department, recent payslips (12) |
| **Create employee** | `/api/employees` | POST | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Body: `userId`, `departmentId`, `employeeCode`, `nationalId?`, `kraPin?`, `nssfNumber?`, `nhifNumber?`, `basicSalary`, `hireDate`, `isActive?`<br>Response: `{ data: Employee }` | Validates user & department; tenant-scoped employeeCode & nationalId uniqueness |
| **Update employee** | `/api/employees/:id` | PUT | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Params: `id` (uuid)<br>Body: partial of create (no userId) | Validates department; tenant-scoped uniqueness on change |
| **Delete employee** | `/api/employees/:id` | DELETE | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER` | Params: `id` (uuid) | Blocks if payslips exist |
| **Payroll runs list** | `/api/payroll` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER`, `EXECUTIVE` | Query: `page`, `limit`, `year?`, `isApproved?`<br>Response: `{ data: PayrollRun[], pagination }` | Includes `_count.payslips`; ordered by year desc, month desc |
| **Single payroll run detail** | `/api/payroll/:id` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER`, `EXECUTIVE` | Params: `id` (uuid)<br>Response: `{ data: PayrollRun }` | Includes payslips with employee (user, department) |
| **Create payroll run** | `/api/payroll` | POST | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER` | Body: `month` (1-12), `year` (2020-2100)<br>Response: `{ data: PayrollRun }` | Blocks if run exists for month/year; auto-sets `organizationId` |
| **Create payslips (bulk)** | `/api/payroll/:id/payslips` | POST | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER` | Params: `id` (uuid)<br>Body: `payslips[]` (employeeId, basicSalary, allowances, grossPay, payeTax, nssfDeduction, nhifDeduction, housingLevy, netPay)<br>Response: `{ data: PayrollRun, message }` | Validates employees belong to org; blocks duplicates; updates run totals |
| **Approve payroll run** | `/api/payroll/:id/approve` | POST | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER` | Params: `id` (uuid)<br>Response: `{ data: PayrollRun, message }` | Creates GL journal entry; posts to accounts; marks `isApproved` & `postedToGl` |
| **Single payslip detail** | `/api/payroll/:id/payslip/:employeeId` | GET | `SUPER_ADMIN`, `ADMIN`, `HR_MANAGER`, `FINANCE_MANAGER`, `EXECUTIVE` | Params: `id` (uuid), `employeeId` (uuid)<br>Response: `{ data: Payslip }` | Includes employee (user, department), payrollRun |
| **Attendance records** | **MISSING IN BACKEND** | — | — | — | No `/api/attendance` or `/api/hr/attendance` routes exist. Frontend uses local seed only. |
| **Leave requests list** | **MISSING IN BACKEND** | — | — | — | No `/api/leave-requests` or `/api/hr/leave` routes exist. Frontend uses local seed only. |
| **Submit leave request** | **MISSING IN BACKEND** | — | — | — | No backend endpoint. |
| **Update leave status** | **MISSING IN BACKEND** | — | — | — | No backend endpoint. |
| **Payroll KPIs (monthly gross, deductions, net)** | **MISSING IN BACKEND** | — | — | — | Computed client-side from payroll runs list. No dedicated endpoint. |

---

## 4. Cross-Cutting: Products (shared)

| Data Need | Existing Endpoint | Method | Auth Roles | Notes |
|-----------|-------------------|--------|------------|-------|
| Product catalog for dropdowns in PO/SO/GRN modals | `/api/products` | GET | All authenticated | Used by `CreatePurchaseOrderModal`, `CreateSalesOrderModal`, `GoodsReceiptModal` |

---

## 5. Missing Backend Endpoints — Summary

The following frontend data needs have **no corresponding backend endpoint** and currently rely entirely on `localStorage`/`erpSeed.ts`:

| Screen | Missing Data Need | Impact |
|--------|-------------------|--------|
| **InventoryView** | Fixed assets (CRUD) | Capital asset register is demo-only |
| **InventoryView** | Inventory KPIs (total value, low-stock count) | Computed client-side; acceptable |
| **ProcurementView** | Quotations list/detail/create | Quotation router exists but not mapped in this audit |
| **ProcurementView** | Supplier bills (AP) | Separate accounting routes exist (`/api/suppliers/bills`) but not wired |
| **HrPayrollView** | Attendance records (CRUD) | Entire attendance tab is demo-only |
| **HrPayrollView** | Leave requests (CRUD) | Entire leave approval workflow is demo-only |

---

## 6. Authentication & Tenant Context Notes

All endpoints require `authenticateToken` (Bearer JWT). The `req.user` payload contains:
- `userId`: string (uuid)
- `organizationId`: string (uuid) — **all queries are scoped to this**
- `branchId`: string \| null (uuid)
- `role`: `UserRole` (one of 12 roles)
- `email`: string

**Branch scoping:** Non-cross-branch roles (`SALES_REP`, `ACCOUNTANT`, `PROJECT_MANAGER`, `EMPLOYEE`, etc.) only see data in their `branchId`. Cross-branch roles (`SUPER_ADMIN`, `ADMIN`, `EXECUTIVE`, `INVENTORY_MANAGER`, `PROCUREMENT_OFFICER`, `SALES_MANAGER`, `FINANCE_MANAGER`, `HR_MANAGER`) can optionally filter by `branchId` query param.

**Idempotency:** Mutation endpoints (`POST /inventory/movements`, `POST /inventory/transfer`, `POST /inventory/reserve`, `POST /procurement/grns`, `POST /procurement/three-way-match`) accept optional `idempotencyKey` and use `withIdempotencyRecovery` utility.

**Service-layer delegation:** Inventory mutations delegate to `inventoryService`; procurement mutations delegate to `procurementService`; production mutations delegate to `productionService`. These services contain the business logic (stock level updates, reservation handling, GL posting).

---

## 7. Gate Decision

**Gate A (this document) is complete.** The endpoint map honestly identifies:
- ✅ **Fully backed**: Products, Warehouses, Stock Levels, Stock Movements, Purchase Orders, Suppliers, GRNs, Sales Orders, Departments, Employees, Payroll Runs
- ⚠️ **Partially backed**: Quotations (router exists, not audited), Supplier Bills (AP routes exist, not audited)
- ❌ **Missing in backend**: Fixed Assets, Attendance, Leave Requests

**Proceed to Step 2** (typed API client methods) for the ✅ and ⚠️ items only. Do not fabricate endpoints for ❌ items — classify them as out of scope in code comments.
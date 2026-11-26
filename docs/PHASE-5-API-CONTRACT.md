# Phase 5 API Contract

**Version:** 1.0  
**Date:** 2026-11-26  
**Phase:** 5 Wave 5.1  
**Status:** APPROVED  

---

## 1. API Design Principles

### 1.1 RESTful Conventions
- **Resource-oriented URLs:** `/api/{resource}` for collections, `/api/{resource}/{id}` for entities
- **HTTP verbs:** GET (read), POST (create), PUT (full update), PATCH (partial), DELETE (remove)
- **Status codes:** 200 (OK), 201 (Created), 400 (Validation), 401 (Auth), 403 (Forbidden), 404 (Not Found), 409 (Conflict), 500 (Server Error)

### 1.2 Multi-Tenancy
- **Organization context:** Derived from authenticated JWT (`req.user.organizationId`)
- **Branch context:** Derived from `req.user.branchId` or explicit `branchId` in request
- **Client-supplied org/branch IDs:** Ignored or rejected where user cannot select them
- **Cross-branch access:** Role-gated (SUPER_ADMIN, ADMIN, EXECUTIVE, FINANCE_MANAGER, INVENTORY_MANAGER, PROCUREMENT_OFFICER, SALES_MANAGER)

### 1.3 Validation & Error Handling
- **Zod schemas** for all request bodies, query params, path params
- **Standard error format:**
```json
{
  "error": "Human-readable message",
  "code": "ERROR_CODE",
  "details": [
    {"field": "field.name", "message": "Validation message"}
  ]
}
```
- **No raw Prisma errors** exposed to clients

### 1.4 Idempotency
- **Mutating endpoints** require `Idempotency-Key` header for financial/stock operations
- **Key scope:** Organization + operation type + key
- **Retention:** 24 hours minimum
- **Response:** 200/201 on first request; identical response on replay

### 1.5 Pagination & Filtering
- **Default:** `page=1`, `limit=20`, max `limit=100`
- **Response format:**
```json
{
  "data": [...],
  "pagination": {"page": 1, "limit": 20, "total": 100, "totalPages": 5}
}
```
- **Filtering:** Query params per resource (e.g., `?status=APPROVED&fromDate=2026-01-01`)
- **Sorting:** `sortBy=field&sortOrder=desc`

---

## 2. Route Inventory

### 2.1 Inventory Routes (`/api/inventory`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/movements` | List stock movements | All authenticated |
| GET | `/movements/:id` | Get movement details | All authenticated |
| POST | `/movements` | Create movement (RECEIPT/ISSUE/ADJUSTMENT/RETURN) | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER, PROCUREMENT_OFFICER |
| POST | `/transfer` | Transfer stock between warehouses | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| GET | `/stock-levels` | Current stock across warehouses | All authenticated |
| GET | `/reservations` | List reservations | INVENTORY_MANAGER+, SALES_MANAGER+ |
| POST | `/reservations` | Create reservation | SALES_REP+, INVENTORY_MANAGER+ |
| DELETE | `/reservations/:id` | Release reservation | INVENTORY_MANAGER+, SALES_MANAGER+ |

**Movement Types:** `RECEIPT`, `ISSUE`, `TRANSFER`, `ADJUSTMENT`, `RETURN`

---

### 2.2 Products (`/api/products`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List products | All authenticated |
| GET | `/:id` | Get product details | All authenticated |
| POST | `/` | Create product | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER, PROCUREMENT_OFFICER |
| PUT | `/:id` | Update product | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER, PROCUREMENT_OFFICER |
| DELETE | `/:id` | Delete product (if no dependencies) | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| GET | `/categories` | List product categories | All authenticated |
| POST | `/categories` | Create category | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| GET | `/cost-layers/:productId` | View FIFO cost layers | INVENTORY_MANAGER+, FINANCE_MANAGER+ |
| POST | `/recalculate-average/:productId` | Recalculate moving average | SUPER_ADMIN, ADMIN, FINANCE_MANAGER |

---

### 2.3 Warehouses (`/api/warehouses`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List warehouses | All authenticated |
| GET | `/:id` | Get warehouse with stock | All authenticated |
| POST | `/` | Create warehouse | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| PUT | `/:id` | Update warehouse | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| DELETE | `/:id` | Delete warehouse (if empty) | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |
| GET | `/bins` | List bins (if enabled) | INVENTORY_MANAGER+ |
| POST | `/bins` | Create bin | SUPER_ADMIN, ADMIN, INVENTORY_MANAGER |

---

### 2.4 Procurement - Requisitions (`/api/procurement/requisitions`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List requisitions | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| GET | `/:id` | Get requisition with items | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| POST | `/` | Create requisition | PROCUREMENT_OFFICER+, EMPLOYEE+ |
| PUT | `/:id` | Update requisition (DRAFT only) | Requester, PROCUREMENT_OFFICER+ |
| POST | `/:id/submit` | Submit for approval | Requester |
| POST | `/:id/approve` | Approve requisition | PROCUREMENT_OFFICER+ (not requester) |
| POST | `/:id/reject` | Reject requisition | PROCUREMENT_OFFICER+ (not requester) |
| POST | `/:id/convert-rfq` | Convert to RFQ | PROCUREMENT_OFFICER+ |

---

### 2.5 Procurement - RFQs (`/api/procurement/rfqs`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List RFQs | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| GET | `/:id` | Get RFQ with items & quotes | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| POST | `/` | Create RFQ from requisition | PROCUREMENT_OFFICER+ |
| POST | `/:id/issue` | Issue RFQ to suppliers | PROCUREMENT_OFFICER+ |
| POST | `/:id/quote` | Submit supplier quote | Supplier portal (or PROCUREMENT_OFFICER+) |
| POST | `/:id/select` | Select winning quote | PROCUREMENT_OFFICER+ (not quote submitter) |

---

### 2.6 Purchase Orders (`/api/purchase-orders`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List POs | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| GET | `/:id` | Get PO with items | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| POST | `/` | Create PO | PROCUREMENT_OFFICER+ |
| PUT | `/:id` | Update PO (before approval) | PROCUREMENT_OFFICER+ |
| POST | `/:id/approve` | Approve PO | FINANCE_MANAGER+, PROCUREMENT_OFFICER+ (not creator) |
| POST | `/:id/receive` | Record GRN against PO | INVENTORY_MANAGER+, PROCUREMENT_OFFICER+ |
| POST | `/:id/cancel` | Cancel PO | PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |

---

### 2.7 Goods Receipt Notes (`/api/goods-receipts`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List GRNs | INVENTORY_MANAGER+, PROCUREMENT_OFFICER+ |
| GET | `/:id` | Get GRN with items & inspection | INVENTORY_MANAGER+, PROCUREMENT_OFFICER+, FINANCE_MANAGER+ |
| POST | `/` | Create GRN from PO | INVENTORY_MANAGER+, PROCUREMENT_OFFICER+ |
| PUT | `/:id/items/:itemId` | Update item inspection | INVENTORY_MANAGER+ |
| POST | `/:id/inspect` | Record inspection result | INVENTORY_MANAGER+ |
| POST | `/:id/accept` | Accept GRN (posts GRNI) | INVENTORY_MANAGER+ |

---

### 2.8 Supplier Bills & 3-Way Match (`/api/supplier-bills`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List supplier bills | FINANCE_MANAGER+, ACCOUNTANT+ |
| GET | `/:id` | Get bill with lines & matches | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/` | Create bill (from GRN or manual) | FINANCE_MANAGER+, ACCOUNTANT+ |
| PUT | `/:id` | Update bill (before approval) | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/match` | Run 3-way match | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/approve` | Approve bill | FINANCE_MANAGER+ (not creator) |
| POST | `/:id/post` | Post to GL | FINANCE_MANAGER+, ACCOUNTANT+ |

---

### 2.9 Sales Orders (`/api/sales-orders`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List sales orders | SALES_REP+, SALES_MANAGER+ |
| GET | `/:id` | Get order with items & reservations | SALES_REP+, SALES_MANAGER+ |
| POST | `/` | Create order from quotation | SALES_REP+, SALES_MANAGER+ |
| PUT | `/:id` | Update order (before confirmation) | SALES_REP+, SALES_MANAGER+ |
| POST | `/:id/confirm` | Confirm order (reserves stock) | SALES_MANAGER+, SALES_REP+ |
| POST | `/:id/cancel` | Cancel order (releases reservations) | SALES_MANAGER+ |
| POST | `/:id/dispatch` | Create delivery note | INVENTORY_MANAGER+, SALES_REP+ |

---

### 2.10 Delivery & Dispatch (`/api/delivery-notes`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List delivery notes | INVENTORY_MANAGER+, SALES_REP+ |
| GET | `/:id` | Get delivery note with items | INVENTORY_MANAGER+, SALES_REP+ |
| POST | `/` | Create from pick list | INVENTORY_MANAGER+, SALES_REP+ |
| POST | `/:id/pack` | Record packing | INVENTORY_MANAGER+ |
| POST | `/:id/dispatch` | Record dispatch (posts COGS) | INVENTORY_MANAGER+ |
| POST | `/:id/deliver` | Record delivery confirmation | INVENTORY_MANAGER+ |
| POST | `/:id/return` | Initiate return | SALES_REP+, INVENTORY_MANAGER+ |

---

### 2.11 Pick Lists (`/api/pick-lists`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List pick lists | INVENTORY_MANAGER+, SALES_REP+ |
| GET | `/:id` | Get pick list with items | INVENTORY_MANAGER+, SALES_REP+ |
| POST | `/` | Generate from sales order | INVENTORY_MANAGER+, SALES_REP+ |
| POST | `/:id/pick` | Record picked quantities | INVENTORY_MANAGER+ |
| POST | `/:id/complete` | Complete pick list | INVENTORY_MANAGER+ |

---

### 2.12 Returns (`/api/returns`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List returns | INVENTORY_MANAGER+, SALES_REP+ |
| GET | `/:id` | Get return with items | INVENTORY_MANAGER+, SALES_REP+ |
| POST | `/` | Initiate return | SALES_REP+, INVENTORY_MANAGER+ |
| POST | `/:id/inspect` | Inspect returned items | INVENTORY_MANAGER+ |
| POST | `/:id/process` | Process return (restock/credit) | INVENTORY_MANAGER+, FINANCE_MANAGER+ |

---

### 2.13 Fixed Assets (`/api/assets`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List assets | FINANCE_MANAGER+, ACCOUNTANT+ |
| GET | `/:id` | Get asset with depreciation | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/` | Create asset | FINANCE_MANAGER+, ACCOUNTANT+ |
| PUT | `/:id` | Update asset | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/capitalize` | Capitalize from bill/PO | FINANCE_MANAGER+ |
| POST | `/:id/depreciate` | Run depreciation (period) | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/dispose` | Dispose asset | FINANCE_MANAGER+ |
| GET | `/:id/schedule` | Get depreciation schedule | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/maintenance` | Log maintenance | FINANCE_MANAGER+ |

---

### 2.14 Projects (`/api/projects`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List projects | PROJECT_MANAGER+, SALES_MANAGER+, FINANCE_MANAGER+ |
| GET | `/:id` | Get project with tasks/milestones | PROJECT_MANAGER+, SALES_MANAGER+ |
| POST | `/` | Create project | PROJECT_MANAGER+, SALES_MANAGER+ |
| PUT | `/:id` | Update project | PROJECT_MANAGER+ |
| POST | `/:id/tasks` | Create task | PROJECT_MANAGER+ |
| PUT | `/tasks/:id` | Update task | PROJECT_MANAGER+, Assignee |
| POST | `/:id/milestones` | Create milestone | PROJECT_MANAGER+ |
| GET | `/:id/profitability` | Get P&L report | PROJECT_MANAGER+, FINANCE_MANAGER+ |

---

### 2.15 Time & Expense (`/api/timesheets`, `/api/expenses`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/timesheets` | List time logs | PROJECT_MANAGER+, HR_MANAGER+ |
| POST | `/timesheets` | Log time | EMPLOYEE+ (own), PROJECT_MANAGER+ |
| POST | `/timesheets/:id/approve` | Approve time log | PROJECT_MANAGER+ |
| GET | `/expenses` | List expenses | PROJECT_MANAGER+, HR_MANAGER+, FINANCE_MANAGER+ |
| POST | `/expenses` | Log expense | EMPLOYEE+ (own), PROJECT_MANAGER+ |
| POST | `/expenses/:id/approve` | Approve expense | PROJECT_MANAGER+, FINANCE_MANAGER+ |

---

### 2.16 HR/Payroll (`/api/hr/*`, `/api/payroll`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/hr/employees` | List employees | HR_MANAGER+, ADMIN+ |
| GET | `/hr/employees/:id` | Get employee profile | HR_MANAGER+, Self, Manager |
| PUT | `/hr/employees/:id` | Update employee | HR_MANAGER+, ADMIN+ |
| GET | `/hr/attendance` | List attendance | HR_MANAGER+, Manager (own team) |
| POST | `/hr/attendance` | Clock in/out | EMPLOYEE+ (own) |
| POST | `/hr/attendance/:id/correct` | Correct attendance | HR_MANAGER+ |
| GET | `/hr/leave` | List leave requests | HR_MANAGER+, Manager (own team) |
| POST | `/hr/leave` | Request leave | EMPLOYEE+ (own) |
| POST | `/hr/leave/:id/approve` | Approve leave | HR_MANAGER+ (not requester) |
| GET | `/payroll/runs` | List payroll runs | HR_MANAGER+, FINANCE_MANAGER+ |
| POST | `/payroll/runs` | Create payroll run | HR_MANAGER+, FINANCE_MANAGER+ |
| POST | `/payroll/runs/:id/calculate` | Calculate payroll | HR_MANAGER+, FINANCE_MANAGER+ |
| POST | `/payroll/runs/:id/approve` | Approve payroll | FINANCE_MANAGER+ (not creator) |
| POST | `/payroll/runs/:id/post` | Post to GL | FINANCE_MANAGER+ |

---

### 2.17 Budgets (`/api/accounting/budgets`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List budgets | FINANCE_MANAGER+, ACCOUNTANT+ |
| GET | `/:id` | Get budget with lines | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/` | Create budget | FINANCE_MANAGER+ |
| PUT | `/:id` | Update budget (DRAFT) | FINANCE_MANAGER+ |
| POST | `/:id/submit` | Submit for approval | FINANCE_MANAGER+ |
| POST | `/:id/approve` | Approve budget | FINANCE_MANAGER+ (not creator) |
| GET | `/:id/variance` | Budget vs actual | FINANCE_MANAGER+, ACCOUNTANT+ |

---

### 2.18 Bank Reconciliation (`/api/accounting/bank-reconciliation`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/` | List reconciliations | FINANCE_MANAGER+, ACCOUNTANT+ |
| GET | `/:id` | Get reconciliation with lines | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/` | Create reconciliation | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/import` | Import statement (CSV) | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/match` | Match line | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/:id/finalize` | Finalize reconciliation | FINANCE_MANAGER+ (not preparer) |

---

### 2.19 M-Pesa (`/api/accounting/mpesa`)

| Method | Path | Description | Auth Roles |
|--------|------|-------------|------------|
| GET | `/transactions` | List M-Pesa transactions | FINANCE_MANAGER+, ACCOUNTANT+ |
| GET | `/callbacks` | List callbacks | FINANCE_MANAGER+, ACCOUNTANT+ |
| POST | `/stk-push` | Initiate STK push (sandbox) | FINANCE_MANAGER+ |

---

## 3. Request/Response Schemas

### 3.1 Create Stock Movement
```json
POST /api/inventory/movements
{
  "productId": "uuid",
  "warehouseId": "uuid",
  "movementType": "RECEIPT|ISSUE|TRANSFER|ADJUSTMENT|RETURN",
  "quantity": 100,
  "unitCost": 50.00,
  "referenceDocument": "GRN-2026-001",
  "notes": "Goods received per PO-123",
  "idempotencyKey": "movement-grn-001-20261126"
}
```

### 3.2 Transfer Stock
```json
POST /api/inventory/transfer
{
  "productId": "uuid",
  "fromWarehouseId": "uuid",
  "toWarehouseId": "uuid",
  "quantity": 50,
  "unitCost": 50.00,
  "referenceDocument": "TFR-001",
  "notes": "Inter-branch transfer",
  "idempotencyKey": "transfer-tfr-001-20261126"
}
```

### 3.3 Create Purchase Requisition
```json
POST /api/procurement/requisitions
{
  "branchId": "uuid",
  "departmentId": "uuid",
  "projectId": "uuid",
  "requiredDate": "2026-12-01T00:00:00Z",
  "priority": "HIGH",
  "notes": "Urgent restock",
  "items": [
    {
      "productId": "uuid",
      "description": "Widget A",
      "quantity": 100,
      "uom": "PCS",
      "estimatedUnitCost": 50.00,
      "category": "Raw Materials"
    }
  ]
}
```

### 3.4 Create GRN
```json
POST /api/goods-receipts
{
  "purchaseOrderId": "uuid",
  "supplierId": "uuid",
  "warehouseId": "uuid",
  "receivedDate": "2026-11-26T10:00:00Z",
  "receivedById": "uuid",
  "items": [
    {
      "purchaseOrderItemId": "uuid",
      "productId": "uuid",
      "orderedQty": 100,
      "receivedQty": 95,
      "acceptedQty": 95,
      "rejectedQty": 0,
      "unitCost": 50.00,
      "batchId": "BATCH-001",
      "expiryDate": "2027-11-26T00:00:00Z"
    }
  ]
}
```

### 3.5 Confirm Sales Order
```json
POST /api/sales-orders/:id/confirm
{
  "idempotencyKey": "confirm-so-123-20261126"
}
```

### 3.3 Create Delivery Note
```json
POST /api/delivery-notes
{
  "salesOrderId": "uuid",
  "pickListId": "uuid",
  "warehouseId": "uuid",
  "dispatchDate": "2026-11-26T14:00:00Z",
  "carrier": "G4S",
  "trackingNo": "TRK123456",
  "items": [
    {
      "salesOrderItemId": "uuid",
      "productId": "uuid",
      "quantity": 20,
      "uom": "PCS",
      "batchId": "BATCH-001"
    }
  ]
}
```

### 3.7 Create Fixed Asset
```json
POST /api/assets
{
  "assetNumber": "FA-2026-001",
  "name": "Delivery Truck",
  "categoryId": "uuid",
  "serialNumber": "VIN123456",
  "acquisitionDate": "2026-11-01",
  "inServiceDate": "2026-11-15",
  "originalCost": 1500000.00,
  "residualValue": 150000.00,
  "usefulLifeMonths": 60,
  "depreciationMethod": "STRAIGHT_LINE",
  "locationId": "uuid",
  "custodianId": "uuid",
  "assetAccountId": "uuid",
  "accumulatedDepreciationAccountId": "uuid",
  "depreciationExpenseAccountId": "uuid"
}
```

---

## 4. Error Codes

| Code | HTTP | Description |
|------|------|-------------|
| `VALIDATION_ERROR` | 400 | Request validation failed |
| `NOT_FOUND` | 404 | Resource not found |
| `FORBIDDEN` | 403 | Insufficient permissions |
| `UNAUTHORIZED` | 401 | Authentication required |
| `DUPLICATE_SKU` | 409 | SKU already exists in organization |
| `DUPLICATE_BARCODE` | 409 | Barcode already exists in organization |
| `DUPLICATE_PO_NUMBER` | 409 | PO number already exists |
| `DUPLICATE_SKU` | 409 | SKU already exists in organization |
| `INSUFFICIENT_STOCK` | 400 | Not enough available stock |
| `OVER_ALLOCATION` | 400 | Allocation exceeds available |
| `OVERPAYMENT` | 400 | Payment exceeds outstanding |
| `INVALID_AMOUNT` | 400 | Amount must be > 0 |
| `UNBALANCED_JOURNAL` | 400 | Debits != Credits |
| `ACCOUNT_NOT_POSTABLE` | 400 | Control account cannot be posted directly |
| `PAYMENT_NOT_POSTED` | 409 | Must post before allocating |
| `ALREADY_ALLOCATED` | 409 | Already allocated to this invoice |
| `PERIOD_CLOSED` | 409 | Accounting period is closed |
| `SELF_APPROVAL_FORBIDDEN` | 403 | Cannot approve own transaction |
| `INVALID_STATUS_TRANSITION` | 400 | Status cannot change from X to Y |
| `HAS_DEPENDENCIES` | 400 | Cannot delete - has child records |
| `IDENTITY_CONFLICT` | 409 | Idempotency key already used |
| `ACCOUNT_MAPPING_REQUIRED` | 400 | Organization accounting profile incomplete |

---

## 5. Webhook Events (Domain Events)

Published after transaction commit:

| Event | Payload |
|-------|---------|
| `inventory.stock.received` | `{productId, warehouseId, quantity, movementId, grnId}` |
| `inventory.stock.issued` | `{productId, warehouseId, quantity, movementId, soId}` |
| `inventory.stock.transferred` | `{productId, fromWarehouseId, toWarehouseId, quantity, transferId}` |
| `inventory.reservation.created` | `{reservationId, productId, warehouseId, quantity, soId}` |
| `inventory.reservation.released` | `{reservationId, reason}` |
| `procurement.requisition.submitted` | `{requisitionId, requestedBy}` |
| `procurement.requisition.approved` | `{requisitionId, approvedBy}` |
| `procurement.po.approved` | `{poId, approvedBy}` |
| `procurement.grn.accepted` | `{grnId, poId, supplierId}` |
| `procurement.bill.matched` | `{billId, matchId, status}` |
| `sales.order.confirmed` | `{orderId, confirmedBy}` |
| `sales.delivery.dispatched` | `{deliveryNoteId, soId, items}` |
| `sales.delivery.delivered` | `{deliveryNoteId, proofOfDelivery}` |
| `assets.acquired` | `{assetId, cost, sourceBillId}` |
| `assets.depreciated` | `{assetId, periodId, amount, journalEntryId}` |
| `assets.disposed` | `{assetId, method, proceeds, gainLoss}` |
| `projects.task.completed` | `{taskId, projectId, assigneeId}` |
| `hr.leave.requested` | `{leaveRequestId, employeeId, days}` |
| `hr.leave.approved` | `{leaveRequestId, approvedBy}` |
| `payroll.run.approved` | `{payrollRunId, approvedBy}` |
| `payroll.run.posted` | `{payrollRunId, journalEntryId}` |

---

**Approved by:** Phase 5 Orchestrator  
**Date:** 2026-11-26  
**Next:** Create `PHASE-5-ACCOUNTING-POSTING-MATRIX.md` (Mandatory Design Gate §18)
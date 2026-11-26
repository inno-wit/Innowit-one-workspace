# Phase 5 Architecture Document

**Version:** 1.0  
**Date:** 2026-11-26  
**Phase:** 5 Wave 5.1  
**Status:** APPROVED  

---

## 1. Architectural Principles

### 1.1 Core Principles (from Phase 5 Master Prompt)
- **Single authoritative financial ledger:** All ERP operations post through existing Phase 4 GL services. No parallel financial balances.
- **Single product/stock ledger:** Inventory valuation and quantities controlled by Inventory domain service.
- **Single supplier/customer identity:** Extend existing models, never duplicate.
- **Tenant isolation:** Every write authenticated and organization/branch-scoped.
- **Idempotency:** Every external or cross-domain operation is idempotent.
- **Decimal-safe money:** All monetary amounts use Prisma Decimal; no JS floating-point.

### 1.2 Integration Boundaries (Preserved from Phase 4)
| Domain | Source of Truth | Integration Method |
|--------|----------------|-------------------|
| General Ledger | Phase 4 `JournalEntry`/`JournalLine` | Call Phase 4 GL service via internal API |
| Accounts Payable | Phase 4 `SupplierBill`/`SupplierPayment` | Call Phase 4 AP service |
| Accounts Receivable | Phase 4 `SalesInvoice`/`CustomerPayment` | Call Phase 4 AR service |
| Tax | Phase 4 `TaxCode`/`TaxTransaction` | Reuse Phase 4 tax rules |
| CRM | Phase 3 `Customer`/`Deal`/`Quotation` | Read-only reference; extend links |
| HR/Payroll | Phase 4 `Employee`/`PayrollRun` | Extend existing models |

---

## 2. System Context Diagram

```
┌─────────────────────────────────────────────────────────────────────────────┐
│                        INNOWIT ONE - PHASE 5 ERP OPERATIONS                 │
├─────────────────────────────────────────────────────────────────────────────┤
│                                                                             │
│  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  ┌──────────────┐  │
│  │   FRONTEND   │  │    TAURI     │  │    BACKEND   │  │  DATABASE    │  │
│  │  (React 19)  │◄─┤  (Desktop)   │◄─┤  (Express)   │◄─┤  (PostgreSQL)│  │
│  └──────┬───────┘  └──────────────┘  └──────┬───────┘  └──────┬───────┘  │
│         │                                    │                 │          │
│         ▼                                    ▼                 ▼          │
│  ┌──────────────────────────────────────────────────────────────────────┐ │
│  │                     API GATEWAY / TENANT MIDDLEWARE                  │ │
│  │              (Auth, RBAC, Organization/Branch scoping)              │ │
│  └──────────────────────────────────────────────────────────────────────┘ │
│                                    │                                       │
│         ┌──────────────────────────┼──────────────────────────┐          │
│         ▼                          ▼                          ▼          │
│  ┌─────────────┐           ┌─────────────┐           ┌─────────────┐  │
│  │ INVENTORY   │           │ PROCUREMENT │           │   SALES     │  │
│  │  DOMAIN     │           │  DOMAIN     │           │  FULFILLMENT│  │
│  │             │           │             │           │  DOMAIN     │  │
│  │ • Product   │           │ • Requisition│          │ • Quotation │  │
│  │ • Warehouse │           │ • RFQ        │          │ • SalesOrder│  │
│  │ • Stock     │           │ • PO         │          │ • Dispatch  │  │
│  │   Movement  │           │ • GRN        │          │ • Delivery  │  │
│  │ • Costing   │           │ • 3-Way Match│          │ • Returns   │  │
│  └──────┬──────┘           └──────┬──────┘           └──────┬──────┘  │
│         │                         │                         │          │
│         ▼                         ▼                         ▼          │
│  ┌────────────────────────────────────────────────────────────────────┐ │
│  │                  ACCOUNTING INTEGRATION LAYER                       │ │
│  │  (Calls Phase 4 GL/AP/AR/Tax services — no duplicate posting)      │ │
│  └────────────────────────────────────────────────────────────────────┘ │
│                                    │                                       │
│         ┌──────────────────────────┼──────────────────────────┐          │
│         ▼                          ▼                          ▼          │
│  ┌─────────────┐           ┌─────────────┐           ┌─────────────┐  │
│  │ FIXED ASSETS│           │  PROJECTS   │           │ HR/PAYROLL  │  │
│  │  DOMAIN     │           │  DOMAIN     │           │  INTEGRATION│  │
│  └─────────────┘           └─────────────┘           └─────────────┘  │
│                                                                         │
└─────────────────────────────────────────────────────────────────────────┘
```

---

## 3. Domain Ownership Matrix

| Business Fact | Authoritative Domain | Storage | GL Integration |
|---------------|---------------------|---------|----------------|
| Product master (SKU, UOM, costing method) | Inventory | `Product` | — |
| Physical quantity by warehouse/bin | Inventory | `WarehouseStock` | Reconciled to GL Inventory Control Account |
| Inventory valuation (FIFO/Moving Average) | Inventory | Cost layers | Dr/Cr Inventory via GL service |
| Supplier identity & terms | Procurement | `Supplier` | — |
| Purchase authorization | Procurement | `PurchaseOrder` (approval workflow) | — |
| Goods physically received | Procurement | `StockMovement` (RECEIPT) + GRN | Dr Inventory / Cr GRNI (via GL service) |
| Supplier liability | Phase 4 AP | `SupplierBill` | Phase 4 AP service |
| Sales quotation/order | Sales (Phase 3) | `Quotation`/`SalesOrder` | — |
| Stock reservation | Inventory | `WarehouseStock.quantityReserved` | — |
| Sales dispatch/COGS | Sales Fulfillment | `StockMovement` (ISSUE) | Dr COGS / Cr Inventory (via GL service) |
| Customer invoice/receivable | Phase 4 AR | `SalesInvoice` | Phase 4 AR service |
| Employee/payroll | HR/Payroll | `Employee`/`PayrollRun` | Dr Payroll Expense / Cr Liabilities (via GL service) |
| Fixed asset register | Fixed Assets | `FixedAsset` | Dr Fixed Asset / Cr AP (via GL service) |
| Project costs | Projects | `Project` + cost allocations | Uses source transactions & GL dimensions |

---

## 4. Service Contracts

### 4.1 Inventory Domain Service
```typescript
interface InventoryService {
  // Product master
  createProduct(input: CreateProductInput): Promise<Product>;
  updateProduct(id: string, input: UpdateProductInput): Promise<Product>;
  
  // Warehouses
  createWarehouse(input: CreateWarehouseInput): Promise<Warehouse>;
  
  // Stock movements (immutable ledger)
  receiveStock(input: ReceiveStockInput): Promise<StockMovement>;
  issueStock(input: IssueStockInput): Promise<StockMovement>;
  transferStock(input: TransferStockInput): Promise<{out: StockMovement, in: StockMovement}>;
  adjustStock(input: AdjustStockInput): Promise<StockMovement>;
  
  // Reservations
  reserveStock(orderId: string, items: ReservationItem[]): Promise<Reservation[]>;
  releaseReservation(orderId: string): Promise<void>;
  
  // Costing
  getValuation(productId: string, warehouseId: string): Promise<ValuationResult>;
  recalculateMovingAverage(productId: string): Promise<void>;
  
  // Reporting
  getStockLevels(filters: StockLevelFilters): Promise<StockLevel[]>;
  getValuationReport(orgId: string): Promise<ValuationReport>;
}
```

### 4.2 Procurement Domain Service
```typescript
interface ProcurementService {
  // Requisitions
  createRequisition(input: CreateRequisitionInput): Promise<PurchaseRequisition>;
  approveRequisition(id: string, actor: string): Promise<PurchaseRequisition>;
  
  // RFQ
  createRFQ(requisitionId: string): Promise<RFQ>;
  submitQuote(rfqId: string, supplierId: string, quote: QuoteInput): Promise<SupplierQuote>;
  selectSupplier(rfqId: string, supplierId: string, reason: string): Promise<void>;
  
  // Purchase Orders
  createPO(input: CreatePOInput): Promise<PurchaseOrder>;
  approvePO(id: string): Promise<PurchaseOrder>;
  
  // GRN
  receiveGoods(input: ReceiveGoodsInput): Promise<GoodsReceiptNote>;
  
  // 3-Way Match
  matchInvoice(input: MatchInvoiceInput): Promise<MatchResult>;
  
  // Accounting (via Phase 4 service)
  postGRNI(grnId: string): Promise<JournalEntry>;
  postSupplierBill(billId: string): Promise<JournalEntry>;
}
```

### 4.3 Sales Fulfillment Domain Service
```typescript
interface SalesFulfillmentService {
  // Order lifecycle
  confirmOrder(orderId: string): Promise<SalesOrder>;
  createDispatch(input: CreateDispatchInput): Promise<DeliveryNote>;
  
  // Pick/Pack
  generatePickList(orderId: string): Promise<PickList>;
  recordPick(input: PickInput): Promise<PickRecord>;
  pack(pickListId: string, packs: PackInput[]): Promise<PackRecord>;
  
  // Dispatch
  dispatchDelivery(input: DispatchInput): Promise<DeliveryNote>;
  
  // Returns
  processReturn(input: ReturnInput): Promise<ReturnRecord>;
  
  // Accounting (via Phase 4 service)
  postCOGS(deliveryNoteId: string): Promise<JournalEntry>;
}
```

### 4.4 Fixed Assets Domain Service
```typescript
interface FixedAssetsService {
  createAsset(input: CreateAssetInput): Promise<FixedAsset>;
  capitalizeAsset(assetId: string, sourceBillId: string): Promise<void>;
  runDepreciation(periodId: string): Promise<DepreciationRun>;
  disposeAsset(input: DisposeAssetInput): Promise<DisposalRecord>;
}
```

### 4.5 Projects Domain Service
```typescript
interface ProjectsService {
  createProject(input: CreateProjectInput): Promise<Project>;
  logTime(input: TimeLogInput): Promise<TimeLog>;
  logExpense(input: ExpenseInput): Promise<ExpenseRecord>;
  allocateMaterial(input: MaterialAllocationInput): Promise<void>;
  getProfitability(projectId: string): Promise<ProjectProfitability>;
}
```

### 4.6 HR/Payroll Integration Service
```typescript
interface PayrollIntegrationService {
  // Extends existing Phase 4 payroll
  recordAttendance(input: AttendanceInput): Promise<AttendanceRecord>;
  requestLeave(input: LeaveRequestInput): Promise<LeaveRequest>;
  approveLeave(requestId: string): Promise<LeaveRequest>;
  runPayroll(input: PayrollRunInput): Promise<PayrollRun>;
  postPayroll(payrollRunId: string): Promise<JournalEntry>;
}
```

---

## 5. Data Flow Patterns

### 5.1 Inventory → GL Flow (GRN)
```
GRN Created
    │
    ▼
StockMovement (RECEIPT) created ──► WarehouseStock.quantityOnHand += qty
    │
    ▼
Inventory Service calls Phase 4 GL Service:
    POST /api/accounting/gl/post
    {
      sourceModule: 'INVENTORY',
      sourceId: grnId,
      lines: [
        { accountId: inventoryControlAccountId, debit: totalCost },
        { accountId: grniClearingAccountId, credit: totalCost }
      ]
    }
    │
    ▼
JournalEntry created with sourceModule='INVENTORY', sourceId=grnId
```

### 5.2 Procurement → GL Flow (Supplier Bill Match)
```
3-Way Match Complete (PO + GRN + Bill)
    │
    ▼
Procurement Service calls Phase 4 AP Service:
    POST /api/accounting/ap/post-bill
    {
      supplierBillId: billId,
      matchDetails: { poId, grnId, matchedQty, matchedAmount }
    }
    │
    ▼
AP Service creates journal:
    Dr GRNI (for matched inventory) / Cr AP
    Dr Expense/Project/Asset (for services) / Cr AP
    Dr VAT Input (if applicable) / Cr VAT Payable
```

### 5.3 Sales → GL Flow (Dispatch + Invoice)
```
Delivery Note Created (Physical Issue)
    │
    ▼
StockMovement (ISSUE) created ──► WarehouseStock.quantityOnHand -= qty
    │
    ▼
Fulfillment Service calls Phase 4 GL Service:
    POST /api/accounting/gl/post
    {
      sourceModule: 'SALES_FULFILLMENT',
      sourceId: deliveryNoteId,
      lines: [
        { accountId: cogsAccountId, debit: cogsAmount },
        { accountId: inventoryControlAccountId, credit: cogsAmount }
      ]
    }
    │
    ▼
Later: Invoice Posted via Phase 4 AR Service (separate flow)
    Dr AR / Cr Revenue / Cr VAT Output
```

---

## 6. Concurrency & Consistency

### 6.1 Stock Reservations
- **Optimistic locking:** `WarehouseStock` has implicit version via `quantityOnHand`/`quantityReserved` checks
- **Conditional updates:** `UPDATE ... SET quantityReserved = quantityReserved + ? WHERE id = ? AND quantityOnHand - quantityReserved >= ?`
- **Transaction scope:** Reservation + stock check in single `$transaction`

### 6.2 Journal Posting Idempotency
- **Source key:** `${sourceModule}:${sourceId}` (e.g., `inventory:grn:uuid`)
- **Check:** `JournalEntry.findUnique({ where: { sourceKey } })` before create
- **Idempotent replay:** Returns existing journal if source key exists

### 6.3 Period Locks
- **Accounting periods:** `AccountingPeriod.status = CLOSED` blocks all posting
- **Check:** Every GL service call validates `period.status === 'OPEN'`
- **Reversal:** Only allowed in open periods; closed period reversal requires reopen

---

## 7. Security & Tenancy

### 7.1 Authorization Model
| Resource | Read | Write | Approve | Reverse |
|----------|------|-------|---------|---------|
| Product | INVENTORY_MANAGER+ | INVENTORY_MANAGER+ | — | — |
| Warehouse | INVENTORY_MANAGER+ | INVENTORY_MANAGER+ | — | — |
| Stock Movement | INVENTORY_MANAGER+ | INVENTORY_MANAGER+ | — | — |
| Purchase Requisition | PROCUREMENT_OFFICER+ | PROCUREMENT_OFFICER+ | PROCUREMENT_OFFICER+ (not requester) | — |
| Purchase Order | PROCUREMENT_OFFICER+ | PROCUREMENT_OFFICER+ | FINANCE_MANAGER+ (not creator) | — |
| GRN | INVENTORY_MANAGER+ | INVENTORY_MANAGER+ | — | — |
| Sales Order | SALES_REP+ | SALES_REP+ | SALES_MANAGER+ | — |
| Delivery Note | INVENTORY_MANAGER+ | INVENTORY_MANAGER+ | — | — |
| Fixed Asset | FINANCE_MANAGER+ | FINANCE_MANAGER+ | FINANCE_MANAGER+ | FINANCE_MANAGER+ |
| Payroll | HR_MANAGER+ | HR_MANAGER+ | FINANCE_MANAGER+ | FINANCE_MANAGER+ |

### 7.2 Cross-Branch Access
- **SUPER_ADMIN, ADMIN, EXECUTIVE, FINANCE_MANAGER:** Cross-branch read/write
- **Role-specific (INVENTORY_MANAGER, PROCUREMENT_OFFICER, SALES_MANAGER):** Cross-branch read, branch-scoped write
- **Branch roles (SALES_REP, EMPLOYEE):** Own branch only

---

## 8. Technology Stack

| Layer | Technology |
|-------|------------|
| Frontend | React 19 + Vite + TypeScript + TailwindCSS |
| Backend | Express + TypeScript + Prisma ORM |
| Database | PostgreSQL 17 (Prisma 5.22) |
| Desktop | Tauri 2 |
| Auth | JWT (access + refresh tokens) |
| Validation | Zod v4 |
| Testing | Vitest + real PostgreSQL |
| Real-time | Socket.IO (Phase 2, deferred for Phase 5) |

---

## 9. Migration Strategy

### 9.1 Additive Migrations Only
- No destructive changes to Phase 1-4 tables
- New tables for Phase 5 domains
- Extend existing tables with nullable columns where needed
- Add indexes for tenant scoping and query performance

### 9.2 New Models (Phase 5)
| Model | Purpose |
|-------|---------|
| `PurchaseRequisition` | Requisition workflow |
| `RFQ` / `SupplierQuote` | RFQ and supplier responses |
| `GoodsReceiptNote` | GRN with line items |
| `SupplierBill` / `SupplierBillLine` | 3-way match |
| `DeliveryNote` / `DeliveryNoteItem` | Dispatch documentation |
| `ReturnRecord` | Customer/supplier returns |
| `FixedAsset` / `AssetDepreciation` | Asset register & schedules |
| `Project` / `ProjectTask` / `TimeLog` / `ExpenseRecord` | Projects & job costing |
| `AttendanceRecord` / `LeaveRequest` | HR operations |

---

## 10. Acceptance Criteria (Wave 5.1)

- [ ] Architecture document approved
- [ ] Domain model documented with ownership
- [ ] API contracts defined for all domain services
- [ ] **Accounting Posting Matrix approved** (mandatory gate §18)
- [ ] Migration plan drafted
- [ ] No duplicate accounting/CRM/employee entities
- [ ] Costing, reservation, posting state machines approved

---

**Approved by:** Phase 5 Orchestrator  
**Date:** 2026-11-26  
**Next:** Create `PHASE-5-DOMAIN-MODEL.md` and `PHASE-5-API-CONTRACT.md`
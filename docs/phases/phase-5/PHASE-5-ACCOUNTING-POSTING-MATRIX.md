# Phase 5 Accounting Posting Matrix

**Version:** 1.0  
**Date:** 2026-11-26  
**Phase:** 5 Wave 5.1  
**Status:** SUBMITTED FOR ORCHESTRATOR APPROVAL  
**Reference:** Mandatory Design Gate §18  

---

## 1. Purpose & Authority

This matrix defines **every** Phase 5 business event that creates a financial impact and maps it to the existing Phase 4 General Ledger posting service. 

**Authority:** The Accounting Integration Engineer owns this matrix. No Phase 5 posting implementation begins until the Orchestrator approves this matrix.

**Principle:** Every inventory valuation, procurement liability, sales COGS, payroll expense, fixed-asset acquisition/depreciation/disposal and project cost **must** use the existing Phase 4 financial services and post through the existing General Ledger. No module maintains a parallel financial balance or creates its own substitute ledger.

---

## 2. Posting Service Contracts

### 2.1 Phase 4 GL Service Interface
```typescript
interface GLPostingService {
  postJournal(input: {
    organizationId: string;
    branchId?: string;
    postingDate: Date;
    description: string;
    sourceModule: SourceModule;
    sourceId: string;
    sourceKey: string;           // Idempotency key: `${sourceModule}:${sourceId}`
    transactionRef?: string;     // Business document number (GRN-001, INV-002, etc.)
    currency: CurrencyCode;
    exchangeRate: Decimal;
    lines: JournalLineInput[];
    allowControlAccounts: boolean;  // true for inventory/procurement/sales postings
    createdBy?: string;
    postedBy?: string;
    ipAddress?: string;
    correlationId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
}

interface JournalLineInput {
  accountId: string;
  description: string;
  debit: Decimal;
  credit: Decimal;
  baseDebit?: Decimal;      // For multi-currency
  baseCredit?: Decimal;     // For multi-currency
  dimension?: DimensionInput; // Project, cost center, department
}
```

### 2.2 Phase 4 AP Service Interface
```typescript
interface APPostingService {
  postSupplierBill(input: {
    supplierBillId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
  
  postSupplierPayment(input: {
    supplierPaymentId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
}
```

### 2.3 Phase 4 AR Service Interface
```typescript
interface ARPostingService {
  postSalesInvoice(input: {
    invoiceId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
  
  postCustomerPayment(input: {
    paymentId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
  
  postCreditNote(input: {
    creditNoteId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
}
```

### 2.4 Phase 4 Payroll Service Interface
```typescript
interface PayrollPostingService {
  postPayrollRun(input: {
    payrollRunId: string;
    organizationId: string;
    userId?: string;
  }): Promise<{created: boolean, journal: JournalEntry}>;
}
```

---

## 3. Complete Posting Matrix

| # | Source Event | Triggering State & Actor | Subledger/Stock Effect | Journal Lines (Account Mapping Source) | Tax Treatment Source | Currency/FX Policy | Idempotency Key | Reversal/Return Behavior | Period Lock Behavior | Subledger-GL Reconciliation |
|---|--------------|-------------------------|------------------------|----------------------------------------|---------------------|-------------------|-----------------|-------------------------|---------------------|----------------------------|
| **INVENTORY** |
| 1 | **Accepted GRN (inventory not yet billed)** | GRN status = ACCEPTED; Actor: INVENTORY_MANAGER | Stock increases (WarehouseStock + StockMovement RECEIPT) | **Dr** Inventory Control Account (from OrgAccountingProfile.inventoryControlAccountId)<br>**Cr** GRNI Clearing Account (from OrgAccountingProfile.grniClearingAccountId or default AP) | GRNI is non-taxable; tax captured at bill matching | Functional currency; GRN uses PO exchange rate | `inventory:grn:${grnId}` | Reverse via credit note or return GRN: **Dr** GRNI / **Cr** Inventory | Blocked if period CLOSED; requires period reopen | `SELECT SUM(quantityOnHand * valuation) FROM WarehouseStock WHERE organizationId = ?` = `SELECT SUM(credit-debit) FROM JournalLine WHERE accountId = inventoryControlAccountId` |
| 2 | **Stock Issue for Sales Dispatch** | Delivery Note status = DISPATCHED; Actor: INVENTORY_MANAGER | Stock decreases; cost layers consumed (FIFO/Moving Avg) | **Dr** COGS Account (from OrgAccountingProfile.defaultCogsAccountId)<br>**Cr** Inventory Control Account (from OrgAccountingProfile.inventoryControlAccountId) | COGS is non-taxable; tax on sales captured at invoice | Functional currency; cost layer valuation at issue time | `sales:delivery:${deliveryNoteId}` | Reverse via return: **Dr** Inventory / **Cr** COGS (with same cost layers) | Blocked if period CLOSED | Same as #1 + COGS reconciliation |
| 3 | **Stock Adjustment (Increase)** | Adjustment posted; Actor: INVENTORY_MANAGER (requires permission) | Stock increases | **Dr** Inventory Control Account<br>**Cr** Stock Gain/Adjustment Account (configured per org) | Non-taxable unless deemed taxable income | Functional currency | `inventory:adjustment:${movementId}` | Reverse via offsetting adjustment | Blocked if period CLOSED | Same as #1 |
| 4 | **Stock Adjustment (Decrease/Write-off)** | Adjustment posted; Actor: INVENTORY_MANAGER (requires permission) | Stock decreases | **Dr** Inventory Shrinkage/Write-off Account (configured)<br>**Cr** Inventory Control Account | Non-taxable | Functional currency | `inventory:adjustment:${movementId}` | Reverse via offsetting adjustment | Blocked if period CLOSED | Same as #1 |
| 5 | **Warehouse Transfer (same valuation entity)** | Transfer completed; Actor: INVENTORY_MANAGER | Location moves; no net stock change | **No net GL impact** (transfer stock valuation layers consistently) | N/A | N/A | `inventory:transfer:${transferId}` | Reverse via reverse transfer | N/A (no GL) | Verify layer consistency: source layers moved to destination |
| 6 | **Customer Return Accepted for Restock** | Return status = PROCESSED, disposition = RESTOCK; Actor: INVENTORY_MANAGER | Stock increases | **Dr** Inventory Control Account (at original cost layer)<br>**Cr** COGS / Sales Return Account (reverse COGS) | Links to credit note for tax reversal | Functional currency; original cost layer | `sales:return:${returnId}` | Reverse only via voiding return | Blocked if period CLOSED | Same as #1 + COGS reversal reconciliation |
| **PROCUREMENT** |
| 7 | **Accepted GRN before Supplier Bill (GRNI)** | GRN status = ACCEPTED; Actor: INVENTORY_MANAGER | Stock increases; GRNI liability created | **Dr** Inventory Control Account<br>**Cr** GRNI Clearing Account (OrgAccountingProfile.grniClearingAccountId or default AP) | GRNI is non-taxable; input VAT claimed at bill | Functional currency; PO exchange rate | `procurement:grn:${grnId}` | Reverse via GRN return/rejection | Blocked if period CLOSED | `SELECT SUM(amount) FROM GRNI WHERE organizationId = ?` = `SELECT SUM(credit-debit) FROM JournalLine WHERE accountId = grniAccountId` |
| 8 | **Matched Supplier Bill (Inventory)** | 3-way match status = APPROVED; Actor: FINANCE_MANAGER | GRNI cleared; AP created | **Dr** GRNI Clearing Account (for matched qty)<br>**Dr** VAT Input Account (OrgAccountingProfile.vatInputAccountId) - if recoverable<br>**Cr** AP Control Account (OrgAccountingProfile.apControlAccountId) | VAT Input: use TaxCode from bill line; verify recoverability per Kenyan VAT Act | Functional currency; bill exchange rate | `procurement:bill:${billId}` | Reverse via credit note: **Dr** AP / **Cr** GRNI + VAT | Blocked if period CLOSED | GRNI + AP = 0 after full match |
| 9 | **Matched Supplier Bill (Services/Expenses/Assets)** | 3-way match status = APPROVED; Actor: FINANCE_MANAGER | Expense/Asset recognized; AP created | **Dr** Expense/Project/Asset Account (from bill line)<br>**Dr** VAT Input Account (if recoverable)<br>**Cr** AP Control Account | VAT Input: per TaxCode; Capital assets: VAT may be recoverable per Kenyan law | Functional currency; bill exchange rate | `procurement:bill:${billId}` | Reverse via credit note | Blocked if period CLOSED | AP subledger = GL AP Control |
| 10 | **Price/Quantity Variance (Approved Exception)** | Match status = APPROVED_EXCEPTION; Actor: FINANCE_MANAGER | Variance recognized | **Dr/Cr** Variance Account (configured per org)<br>**Cr/Dr** GRNI or AP | Non-taxable adjustment | Functional currency | `procurement:variance:${matchId}` | Reverse via credit note | Blocked if period CLOSED | Variance tracked separately |
| 11 | **Supplier Payment** | Payment posted; Actor: FINANCE_MANAGER | AP settled | **Dr** AP Control Account<br>**Cr** Bank/Cash Account (from payment method) | Non-taxable | Functional currency; payment exchange rate | `procurement:payment:${paymentId}` | Reverse via payment reversal (void) | Blocked if period CLOSED | AP subledger = GL AP Control |
| 12 | **Supplier Return/Credit Note** | Credit note posted; Actor: FINANCE_MANAGER | GRNI/AP/Inventory reversed | **Dr** AP Control Account<br>**Cr** Inventory (if restocked) + VAT Input reversal | VAT reversal per credit note | Functional currency | `procurement:credit:${creditNoteId}` | N/A (credit note is reversal) | Blocked if period CLOSED | AP + GRNI + Inventory reconciliation |
| **SALES FULFILLMENT** |
| 13 | **Sales Dispatch (COGS Recognition)** | Delivery Note status = DISPATCHED; Actor: INVENTORY_MANAGER | Stock decreases; COGS recognized | **Dr** COGS Account (OrgAccountingProfile.defaultCogsAccountId)<br>**Cr** Inventory Control Account | COGS non-taxable; tax on invoice | Functional currency; cost layer valuation | `sales:delivery:${deliveryNoteId}` | Reverse via return | Blocked if period CLOSED | COGS = Σ dispatch COGS per period |
| 14 | **Sales Invoice Posting** | Invoice status = POSTED; Actor: FINANCE_MANAGER | Revenue/AR/Tax recognized | **Dr** AR Control Account (OrgAccountingProfile.arControlAccountId)<br>**Cr** Revenue Account (per line: OrgAccountingProfile.defaultRevenueAccountId or line-specific)<br>**Cr** VAT Output Account (OrgAccountingProfile.vatOutputAccountId) | VAT Output: per TaxCode on invoice line; Kenyan eTIMS compliance | Functional currency; invoice exchange rate | `sales:invoice:${invoiceId}` | Reverse via credit note | Blocked if period CLOSED | AR subledger = GL AR Control; Revenue = Σ posted invoices |
| 15 | **Customer Payment** | Payment posted; Actor: FINANCE_MANAGER | AR settled | **Dr** Bank/Cash Account<br>**Cr** AR Control Account | Non-taxable | Functional currency; payment exchange rate | `sales:payment:${paymentId}` | Reverse via payment reversal | Blocked if period CLOSED | AR subledger = GL AR Control |
| 16 | **Credit Note (Sales Return/Allowance)** | Credit note posted; Actor: FINANCE_MANAGER | Revenue/AR/Tax reversed | **Dr** Revenue Account (net)<br>**Dr** VAT Output Account (tax)<br>**Cr** AR Control Account | VAT reversal per original invoice | Functional currency | `sales:credit:${creditNoteId}` | N/A (is reversal) | Blocked if period CLOSED | AR + Revenue + VAT reconciliation |
| **FIXED ASSETS** |
| 17 | **Asset Acquisition/Capitalization** | Asset status = IN_SERVICE; Actor: FINANCE_MANAGER | Asset register created; WIP cleared | **Dr** Fixed Asset Account (asset.assetAccountId)<br>**Cr** AP (if from bill) / Clearing (if from PO) / Cash | Input VAT: per bill; may be recoverable for business assets | Functional currency; acquisition exchange rate | `assets:acquire:${assetId}` | Reverse via disposal (not simple reversal) | Blocked if period CLOSED | Asset register = GL Fixed Asset Control |
| 18 | **Period Depreciation (per asset)** | Depreciation run posted; Actor: FINANCE_MANAGER/ACCOUNTANT | Carrying value decreases | **Dr** Depreciation Expense (asset.depreciationExpenseAccountId)<br>**Cr** Accumulated Depreciation (asset.accumulatedDepreciationAccountId) | Non-taxable (accounting depreciation ≠ tax wear & tear) | Functional currency | `assets:depreciate:${assetId}:${periodId}` | Reverse only if period reopened + explicit reversal run | **BLOCKED if period CLOSED** | Asset register NBV = GL Fixed Asset - Accum Dep |
| 19 | **Asset Disposal** | Disposal recorded; Actor: FINANCE_MANAGER | Asset derecognized; gain/loss recognized | **Dr** Accumulated Depreciation (full)<br>**Dr** Cash/Receivable (proceeds)<br>**Dr/Cr** Gain/Loss on Disposal<br>**Cr** Fixed Asset Account (full cost) | VAT on disposal proceeds if taxable supply | Functional currency | `assets:dispose:${assetId}` | N/A (disposal is terminal) | Blocked if period CLOSED | Asset register = 0 for disposed assets |
| **PAYROLL** |
| 20 | **Payroll Run Posting** | PayrollRun status = POSTED; Actor: FINANCE_MANAGER | Payroll liabilities accrued | **Dr** Gross Salaries Expense (OrgAccountingProfile.payrollExpenseAccountId)<br>**Dr** Employer NSSF Expense<br>**Dr** Employer SHIF Expense<br>**Dr** Employer AHL Expense<br>**Cr** Employee PAYE Payable (OrgAccountingProfile.payePayableAccountId)<br>**Cr** Employee NSSF Payable<br>**Cr** Employee SHIF Payable<br>**Cr** Employee AHL Payable<br>**Cr** Net Payroll Payable (OrgAccountingProfile.netPayrollPayableAccountId)<br>**Cr** Other Employee Deductions | Statutory deductions per Kenyan law (PAYE, NSSF, SHIF, AHL) | Functional currency (KES) | `payroll:run:${payrollRunId}` | Reverse via reversal run: creates offsetting journal | **BLOCKED if period CLOSED**; only allowed in open period | Payroll liabilities = GL payable accounts; Gross = P&L expense |
| 21 | **Payroll Payment (Net Pay)** | Payment posted; Actor: FINANCE_MANAGER | Net payroll liability settled | **Dr** Net Payroll Payable<br>**Cr** Bank/Cash Account | Non-taxable | Functional currency | `payroll:payment:${paymentId}` | Reverse via payment reversal | Blocked if period CLOSED | Net payroll payable = 0 after payment |
| 22 | **Statutory Remittance (PAYE/NSSF/SHIF/AHL)** | Remittance posted; Actor: FINANCE_MANAGER | Statutory liabilities settled | **Dr** Employee PAYE Payable / Employee NSSF Payable / etc.<br>**Dr** Employer NSSF Payable / Employer SHIF Payable / Employer AHL Payable<br>**Cr** Bank/Cash Account | Non-taxable | Functional currency | `payroll:remit:${remittanceId}` | Reverse via payment reversal | Blocked if period CLOSED | Statutory payables = 0 after remittance |
| **PROJECTS** |
| 23 | **Project Cost Allocation (Labor)** | TimeLog approved + allocated; Actor: PROJECT_MANAGER | Project cost recorded | **Dr** Project Cost (via GL dimension: projectId)<br>**Cr** WIP/Accrued Payroll or Payroll Expense (avoid double-post) | Non-taxable | Functional currency; uses source transaction FX | `project:cost:labor:${timeLogId}` | Reverse via time log reversal | Blocked if period CLOSED | Project costs = GL by dimension |
| 24 | **Project Cost Allocation (Materials)** | Stock issued to project; Actor: INVENTORY_MANAGER | Project cost recorded | **Dr** Project Cost (via GL dimension: projectId)<br>**Cr** Inventory (same as sales dispatch) | Non-taxable | Functional currency; cost layer | `project:cost:material:${stockMovementId}` | Reverse via return | Blocked if period CLOSED | Project material costs = Σ stock issues |
| 25 | **Project Cost Allocation (Expenses)** | ExpenseRecord approved; Actor: PROJECT_MANAGER | Project cost recorded | **Dr** Project Cost (via GL dimension: projectId)<br>**Cr** AP (if supplier bill) / Bank (if reimbursed) | VAT per expense bill | Functional currency | `project:cost:expense:${expenseId}` | Reverse via expense reversal | Blocked if period CLOSED | Project expenses = GL by dimension |
| 25 | **Project Revenue Recognition** | Milestone invoiced / % complete; Actor: FINANCE_MANAGER | Revenue recognized | **Dr** AR / Contract Asset<br>**Cr** Project Revenue (via GL dimension) | VAT per invoice | Functional currency | `project:revenue:${invoiceId/milestoneId}` | Reverse via credit note | Blocked if period CLOSED | Project revenue = GL by dimension |

---

## 4. Account Mapping Configuration (OrganizationAccountingProfile)

The following accounts **must** be configured per organization before Phase 5 operations:

| Profile Field | Purpose | Required For |
|---------------|---------|--------------|
| `arControlAccountId` | Accounts Receivable control | #14, #15, #16 |
| `apControlAccountId` | Accounts Payable control | #8, #9, #11 |
| `inventoryControlAccountId` | Inventory control | #1, #2, #3, #4, #5, #6, #7, #13 |
| `grniClearingAccountId` | GRNI clearing (Goods Received Not Invoiced) | #1, #7, #8 |
| `vatOutputAccountId` | VAT Output (sales) | #14, #16 |
| `vatInputAccountId` | VAT Input (purchases) | #8, #9 |
| `defaultRevenueAccountId` | Default revenue | #14 |
| `defaultCogsAccountId` | Default COGS | #2, #13 |
| `defaultExpenseAccountId` | Default expense | #9 |
| `defaultCashAccountId` | Default cash/bank | #11, #15, #18, #19 |
| `payePayableAccountId` | PAYE payable | #20, #22 |
| `nssfEmployeePayableAccountId` | Employee NSSF payable | #20, #22 |
| `nssfEmployerPayableAccountId` | Employer NSSF payable | #20, #22 |
| `shifEmployeePayableAccountId` | Employee SHIF payable | #20, #22 |
| `shifEmployerPayableAccountId` | Employer SHIF payable | #20, #22 |
| `ahlEmployeePayableAccountId` | Employee AHL payable | #20, #22 |
| `ahlEmployerPayableAccountId` | Employer AHL payable | #20, #22 |
| `netPayrollPayableAccountId` | Net payroll payable | #20, #21 |
| `payrollExpenseAccountId` | Gross payroll expense | #20 |
| `fxGainAccountId` | FX gain | Cross-currency |
| `fxLossAccountId` | FX loss | Cross-currency |
| `retainedEarningsAccountId` | Retained earnings | Year-end close |

**Validation Rule:** Phase 5 operations **fail fast** with `ACCOUNT_MAPPING_REQUIRED` if required profile fields are null.

---

## 5. Idempotency Keys

All mutating Phase 5 operations use idempotency keys:

| Operation | Key Format | Example |
|-----------|------------|---------|
| GRN Post | `inventory:grn:${grnId}` | `inventory:grn:a1b2-c3d4` |
| Stock Issue | `inventory:issue:${movementId}` | `inventory:issue:e5f6-g7h8` |
| Stock Transfer | `inventory:transfer:${transferId}` | `inventory:transfer:i9j0-k1l2` |
| Adjustment | `inventory:adjustment:${movementId}` | `inventory:adjustment:m3n4-o5p6` |
| Return | `inventory:return:${returnId}` | `inventory:return:q7r8-s9t0` |
| Supplier Bill | `procurement:bill:${billId}` | `procurement:bill:u1v2-w3x4` |
| Supplier Payment | `procurement:payment:${paymentId}` | `procurement:payment:y5z6-a7b8` |
| Sales Dispatch | `sales:delivery:${deliveryNoteId}` | `sales:delivery:c9d0-e1f2` |
| Invoice Post | `sales:invoice:${invoiceId}` | `sales:invoice:g3h4-i5j6` |
| Customer Payment | `sales:payment:${paymentId}` | `sales:payment:k7l8-m9n0` |
| Credit Note | `sales:credit:${creditNoteId}` | `sales:credit:o1p2-q3r4` |
| Asset Acquire | `assets:acquire:${assetId}` | `assets:acquire:s5t6-u7v8` |
| Depreciation | `assets:depreciate:${assetId}:${periodId}` | `assets:depreciate:w9x0:y1z2` |
| Asset Dispose | `assets:dispose:${assetId}` | `assets:dispose:a3b4-c5d6` |
| Payroll Post | `payroll:run:${payrollRunId}` | `payroll:run:e7f8-g9h0` |
| Payroll Payment | `payroll:payment:${paymentId}` | `payroll:payment:i1j2-k3l4` |
| Project Cost | `project:cost:${sourceType}:${sourceId}` | `project:cost:labor:t5u6-v8w9` |

**Idempotent Replay:** Returns original journal with `created: false` if key exists.

---

## 6. Reversal Rules

| Event | Reversal Trigger | Reversal Method | Period Lock |
|-------|------------------|-----------------|-------------|
| GRN | Return to supplier | Create reverse StockMovement (TRANSFER_OUT) + reverse GRNI journal | Open period only |
| Stock Issue | Customer return | Create return StockMovement (RECEIPT) + reverse COGS journal | Open period only |
| Adjustment | Correction | Create offsetting adjustment | Open period only |
| Supplier Bill | Credit note | Reverse GRNI/AP/VAT via credit note journal | Open period only |
| Supplier Payment | Void payment | Reverse AP/Bank journal | Open period only |
| Sales Dispatch | Return | Reverse COGS/Inventory | Open period only |
| Invoice | Credit note | Reverse Revenue/AR/VAT | Open period only |
| Customer Payment | Void payment | Reverse AR/Bank journal | Open period only |
| Asset Depreciation | Period reopen + reversal run | Create offsetting depreciation journal | **Requires period reopen** |
| Asset Disposal | N/A (terminal) | N/A | N/A |
| Payroll | Reversal run | Create offsetting payroll journal | Open period only |
| Project Cost | Source reversal | Reverse via source document | Open period only |

**Reversal Requirements:**
- Mandatory `reason` field (min 3 chars)
- Records `reversedBy`, `reversedAt`, `reversalDate`
- Creates new journal with `isReversed=true` linking to original
- Original journal **never mutated** - `isReversed` flag set, `reversalEntryId` populated

---

## 7. Period Lock Behavior

| Period Status | Allowed Operations |
|---------------|-------------------|
| OPEN | All posting, reversal, adjustment |
| CLOSED | **Blocked:** All posting, reversal, adjustment<br>**Allowed:** Read-only queries, reporting |
| LOCKED (hard close) | Same as CLOSED + audit trail immutable |

**Enforcement:** Every GL service call checks `AccountingPeriod.status === 'OPEN'` for the posting date's period.

---

## 8. Subledger-GL Reconciliation Queries

Run at period-end and on-demand:

```sql
-- Inventory Valuation vs GL
SELECT 
  'Inventory' AS subledger,
  SUM(ws.quantityOnHand * ws.lastValuationCost) AS subledger_value,
  (SELECT SUM(CASE WHEN jl.debit > 0 THEN jl.debit ELSE -jl.credit END) 
   FROM JournalLine jl 
   JOIN JournalEntry je ON jl.journalEntryId = je.id
   WHERE je.organizationId = ? 
   AND jl.accountId = (SELECT inventoryControlAccountId FROM OrganizationAccountingProfile WHERE organizationId = ?)
   AND je.status = 'POSTED'
   AND je.postingDate <= ?) AS gl_value;

-- GRNI Reconciliation
SELECT 
  SUM(grni.amount) AS subledger_grni,
  (SELECT SUM(credit - debit) FROM JournalLine WHERE accountId = grniAccountId) AS gl_grni;

-- AP Reconciliation
SELECT 
  SUM(bill.totalAmount - bill.paidAmount) AS subledger_ap,
  (SELECT SUM(credit - debit) FROM JournalLine WHERE accountId = apControlAccountId) AS gl_ap;

-- AR Reconciliation
SELECT 
  SUM(inv.totalAmount - inv.paidAmount) AS subledger_ar,
  (SELECT SUM(debit - credit) FROM JournalLine WHERE accountId = arControlAccountId) AS gl_ar;

-- Payroll Liabilities
SELECT 
  'PAYE' AS liability, SUM(p.payeTax) AS subledger,
  (SELECT SUM(credit - debit) FROM JournalLine WHERE accountId = payePayableAccountId) AS gl
UNION ALL
SELECT 'NSSF_EMP', SUM(p.nssfEmployee), 
  (SELECT SUM(credit - debit) FROM JournalLine WHERE accountId = nssfEmployeePayableAccountId)
UNION ALL
SELECT 'NSSF_EMR', SUM(p.nssfEmployer),
  (SELECT SUM(credit - debit) FROM JournalLine WHERE accountId = nssfEmployerPayableAccountId)
-- ... SHIF, AHL similarly
FROM Payslip p JOIN PayrollRun pr ON p.payrollRunId = pr.id
WHERE pr.organizationId = ? AND pr.status = 'POSTED' AND pr.postedAt <= ?;
```

---

## 9. Automated Tests (Per Matrix Row)

Each row in the matrix **must** have an automated test covering:
1. Happy path: correct journal lines created
2. Idempotency: replay returns same journal
3. Reversal: creates offsetting journal, original preserved
4. Period lock: fails when period CLOSED
5. Account mapping: fails with `ACCOUNT_MAPPING_REQUIRED` if profile incomplete
6. Multi-currency: FX gain/loss booked correctly
6. Tax: correct tax accounts per TaxCode
7. Tenant isolation: cross-org rejected

---

## 10. Approval Sign-Off

| Role | Name | Signature | Date |
|------|------|-----------|------|
| Accounting Integration Engineer | | | |
| Phase 5 Orchestrator | | | |

**Status:** SUBMITTED FOR ORCHESTRATOR APPROVAL  
**Blocking:** No Phase 5 posting implementation may begin until this matrix is APPROVED.

---

**Next:** Upon approval, proceed to Wave 5.2 implementation starting with Inventory Domain (Product Master, Warehouses, Stock Ledger, Costing).
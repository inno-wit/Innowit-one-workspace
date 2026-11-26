# Phase 5 Domain Model

**Version:** 1.0  
**Date:** 2026-11-26  
**Phase:** 5 Wave 5.1  
**Status:** APPROVED  

---

## 1. Domain Model Overview

This document defines the Phase 5 domain model extending the existing Phase 1-4 Prisma schema. All models follow the tenant-scoping pattern (`organizationId` + compound unique keys where applicable) and integrate with existing Phase 4 financial services.

### 1.1 Design Principles
- **Extend, don't duplicate:** Reuse existing `Product`, `Supplier`, `Customer`, `Employee`, `Account`, `JournalEntry` models
- **Tenant-scoped uniqueness:** Compound keys include `organizationId` where business keys are not globally unique
- **Immutable ledgers:** Stock movements, journal entries, audit logs are append-only
- **State machines:** Explicit status transitions with actor, timestamp, reason
- **GL integration:** All financial impact via Phase 4 services; no local GL posting

---

## 2. Inventory Domain

### 2.1 Product (Extended)
```prisma
model Product {
  // ... existing fields from Phase 1-4 ...
  
  // Phase 5 additions
  costingMethod         CostingMethod     @default(FIFO)     // FIFO | MOVING_AVERAGE
  landedCostAllocation  Boolean           @default(false)    // Whether to allocate landed costs
  isBatchTracked        Boolean           @default(false)    // Lot/batch tracking
  isSerialTracked       Boolean           @default(false)    // Serial number tracking
  expiryTracking        Boolean           @default(false)    // Expiry date tracking
  reorderPolicy         ReorderPolicy?                    // Reorder point/qty settings
  
  // Costing
  standardCost          Decimal?          @db.Decimal(14,2)  // For standard costing
  lastMovingAverageCost Decimal?          @db.Decimal(14,2)  // Cached moving average
  
  // Phase 5 relations
  costLayers            ProductCostLayer[]
  reorderRules          ReorderRule[]
  batchRecords          BatchRecord[]
}

enum CostingMethod {
  FIFO
  MOVING_AVERAGE
  STANDARD
  SPECIFIC_ID
}
```

### 2.2 Product Cost Layer (FIFO)
```prisma
model ProductCostLayer {
  id              String   @id @default(uuid())
  productId       String
  warehouseId     String
  quantity        Decimal  @db.Decimal(12,2)
  unitCost        Decimal  @db.Decimal(14,2)
  remainingQty    Decimal  @db.Decimal(12,2)
  sourceType      SourceType       // RECEIPT | GRN | ADJUSTMENT | OPENING
  sourceDocumentId String?         // GRN ID, PO ID, etc.
  createdAt       DateTime @default(now())
  consumedAt      DateTime?
  
  product         Product  @relation(fields: [productId], references: [id])
  warehouse       Warehouse @relation(fields: [warehouseId], references: [id])
  
  @@index([productId, warehouseId])
  @@index([sourceDocumentId])
}

enum SourceType {
  RECEIPT
  GRN
  ADJUSTMENT
  OPENING
  TRANSFER_IN
}
```

### 2.3 Warehouse Stock (Extended)
```prisma
model WarehouseStock {
  // ... existing fields ...
  
  // Phase 5 additions
  quantityInTransit    Decimal   @default(0) @db.Decimal(12,2)
  quantityQuarantined  Decimal   @default(0) @db.Decimal(12,2)
  lastValuationCost    Decimal?  @db.Decimal(14,2)
  lastValuationDate    DateTime?
  
  // Bin/location (if implemented)
  binId                String?
  bin                  Bin?      @relation(fields: [binId], references: [id])
}

model Bin {
  id          String   @id @default(uuid())
  warehouseId String
  code        String
  name        String?
  location    String?  // e.g., "A-01-03"
  
  warehouse   Warehouse @relation(fields: [warehouseId], references: [id])
  stockLevels WarehouseStock[]
  
  @@unique([warehouseId, code])
}
```

### 2.4 Stock Movement (Extended)
```prisma
model StockMovement {
  // ... existing fields ...
  
  // Phase 5 additions
  costLayerIds        String[]           // FIFO layer IDs consumed/created
  valuationMethod     CostingMethod
  unitCost            Decimal   @db.Decimal(14,2)
  landedCost          Decimal   @default(0) @db.Decimal(14,2)
  batchId             String?
  serialNumbers       String[]?          // For serial-tracked items
  expiryDate          DateTime?
  
  // Reservation link
  reservationId       String?
  reservation         Reservation? @relation(fields: [reservationId], references: [id])
  
  // Reversal
  reversalId          String?
  reversal            StockMovement? @relation("StockReversal", fields: [reversalId], references: [id])
  isReversed          Boolean  @default(false)
}

enum StockMovementType {
  RECEIPT
  ISSUE
  TRANSFER
  ADJUSTMENT
  RETURN
  TRANSFER_IN
  TRANSFER_OUT
  RESERVATION
  RELEASE
}
```

### 2.5 Reservations
```prisma
model Reservation {
  id              String   @id @default(uuid())
  organizationId  String
  sourceType      ReservationSource  // SALES_ORDER | PRODUCTION | PROJECT
  sourceDocumentId String            // SalesOrder ID, ProjectTask ID, etc.
  sourceLineId    String?            // Line item ID
  productId       String
  warehouseId     String
  quantity        Decimal  @db.Decimal(12,2)
  status          ReservationStatus  @default(ACTIVE)
  createdAt       DateTime @default(now())
  releasedAt      DateTime?
  releasedBy      String?
  releaseReason   String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  product         Product      @relation(fields: [productId], references: [id])
  warehouse       Warehouse    @relation(fields: [warehouseId], references: [id])
  movements       StockMovement[]
  
  @@index([organizationId, status])
  @@index([sourceDocumentId, sourceLineId])
}

enum ReservationSource {
  SALES_ORDER
  PRODUCTION_ORDER
  PROJECT_TASK
  TRANSFER_ORDER
}

enum ReservationStatus {
  ACTIVE
  PARTIALLY_FULFILLED
  FULFILLED
  RELEASED
  EXPIRED
}
```

### 2.6 Reorder Management
```prisma
model ReorderRule {
  id              String   @id @default(uuid())
  organizationId  String
  productId       String
  warehouseId     String?
  reorderPoint    Int
  reorderQuantity Int
  minOrderQty     Int?
  maxOrderQty     Int?
  leadTimeDays    Int      @default(7)
  preferredSupplierId String?
  isActive        Boolean  @default(true)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  product         Product      @relation(fields: [productId], references: [id])
  warehouse       Warehouse?   @relation(fields: [warehouseId], references: [id])
  supplier        Supplier?    @relation(fields: [preferredSupplierId], references: [id])
  
  @@unique([organizationId, productId, warehouseId])
}

model ReorderSuggestion {
  id              String   @id @default(uuid())
  organizationId  String
  productId       String
  warehouseId     String?
  currentQty      Decimal  @db.Decimal(12,2)
  suggestedQty    Int
  reason          String   // BELOW_REORDER_POINT | STOCKOUT_RISK | DEMAND_SPIKE
  status          SuggestionStatus @default(PENDING)
  requisitionId   String?
  createdAt       DateTime @default(now())
  reviewedAt      DateTime?
  reviewedBy      String?
  
  @@index([organizationId, status])
}
```

---

## 3. Procurement Domain

### 3.1 Purchase Requisition
```prisma
model PurchaseRequisition {
  id              String   @id @default(uuid())
  organizationId  String
  branchId        String
  requisitionNo   String
  requestedById   String
  departmentId    String?
  projectId       String?
  requiredDate    DateTime
  status          RequisitionStatus @default(DRAFT)
  priority        Priority @default(MEDIUM)
  notes           String?
  totalEstimated  Decimal  @default(0) @db.Decimal(14,2)
  currency        CurrencyCode @default(KES)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  submittedAt     DateTime?
  approvedAt      DateTime?
  approvedById    String?
  rejectedAt      DateTime?
  rejectedById    String?
  rejectionReason String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  branch          Branch       @relation(fields: [branchId], references: [id])
  requestedBy     User         @relation("RequisitionRequested", fields: [requestedById], references: [id])
  department      Department?  @relation(fields: [departmentId], references: [id])
  project         Project?     @relation(fields: [projectId], references: [id])
  approvedBy      User?        @relation("RequisitionApproved", fields: [approvedById], references: [id])
  rejectedBy      User?        @relation("RequisitionRejected", fields: [rejectedById], references: [id])
  items           RequisitionItem[]
  rfq             RFQ?
  
  @@unique([organizationId, requisitionNo])
  @@index([organizationId, status])
}

enum RequisitionStatus {
  DRAFT
  SUBMITTED
  PENDING_APPROVAL
  APPROVED
  REJECTED
  CANCELLED
  CONVERTED_TO_RFQ
}

model RequisitionItem {
  id                  String   @id @default(uuid())
  requisitionId       String
  productId           String?
  description         String
  quantity            Decimal  @db.Decimal(12,2)
  uom                 String
  estimatedUnitCost   Decimal  @db.Decimal(14,2)
  estimatedTotalCost  Decimal  @db.Decimal(14,2)
  category            String?
  projectId           String?
  costCenterId        String?
  
  requisition         PurchaseRequisition @relation(fields: [requisitionId], references: [id], onDelete: Cascade)
  product             Product? @relation(fields: [productId], references: [id])
}
```

### 3.2 RFQ & Supplier Quotes
```prisma
model RFQ {
  id              String   @id @default(uuid())
  organizationId  String
  rfqNumber       String
  requisitionId   String
  status          RFQStatus @default(DRAFT)
  issuedDate      DateTime
  closingDate     DateTime
  terms           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  requisition     PurchaseRequisition @relation(fields: [requisitionId], references: [id])
  items           RFQItem[]
  quotes          SupplierQuote[]
  
  @@unique([organizationId, rfqNumber])
}

enum RFQStatus {
  DRAFT
  ISSUED
  CLOSED
  AWARDED
  CANCELLED
}

model RFQItem {
  id          String   @id @default(uuid())
  rfqId       String
  productId   String?
  description String
  quantity    Decimal  @db.Decimal(12,2)
  uom         String
  specs       String?
  
  rfq         RFQ @relation(fields: [rfqId], references: [id], onDelete: Cascade)
  product     Product? @relation(fields: [productId], references: [id])
  quotes      SupplierQuoteItem[]
}

model SupplierQuote {
  id              String   @id @default(uuid())
  rfqId           String
  supplierId      String
  quoteNumber     String?
  status          QuoteStatus @default(SUBMITTED)
  submittedAt     DateTime
  validUntil      DateTime
  totalAmount     Decimal  @db.Decimal(14,2)
  currency        CurrencyCode @default(KES)
  paymentTerms    Int?
  deliveryTerms   String?
  notes           String?
  selectedAt      DateTime?
  selectedById    String?
  selectionReason String?
  
  rfq             RFQ @relation(fields: [rfqId], references: [id])
  supplier        Supplier @relation(fields: [supplierId], references: [id])
  items           SupplierQuoteItem[]
  selectedBy      User? @relation("QuoteSelected", fields: [selectedById], references: [id])
}

enum QuoteStatus {
  SUBMITTED
  UNDER_REVIEW
  ACCEPTED
  REJECTED
  WITHDRAWN
}

model SupplierQuoteItem {
  id          String   @id @default(uuid())
  quoteId     String
  rfqItemId   String
  unitPrice   Decimal  @db.Decimal(14,2)
  totalPrice  Decimal  @db.Decimal(14,2)
  taxRate     Decimal  @db.Decimal(5,2)
  notes       String?
  
  quote       SupplierQuote @relation(fields: [quoteId], references: [id], onDelete: Cascade)
  rfqItem     RFQItem @relation(fields: [rfqItemId], references: [id])
}
```

### 3.3 Purchase Order (Extended)
```prisma
model PurchaseOrder {
  // ... existing fields ...
  
  // Phase 5 additions
  requisitionId       String?
  rfqId               String?
  quoteId             String?
  approvalWorkflowId  String?
  currentApproverId   String?
  approverRole        String?
  deliveryAddress     String?
  incoterms           String?
  landedCostEstimate  Decimal? @db.Decimal(14,2)
  
  requisition         PurchaseRequisition? @relation(fields: [requisitionId], references: [id])
  rfq                 RFQ? @relation(fields: [rfqId], references: [id])
  quote               SupplierQuote? @relation(fields: [quoteId], references: [id])
  grns                GoodsReceiptNote[]
  bills               SupplierBill[]
}

enum POStatus {
  DRAFT
  PENDING_APPROVAL
  APPROVED
  REJECTED
  PARTIALLY_RECEIVED
  FULLY_RECEIVED
  CANCELLED
  CLOSED
}
```

### 3.4 Goods Receipt Note (GRN)
```prisma
model GoodsReceiptNote {
  id              String   @id @default(uuid())
  organizationId  String
  branchId        String
  grnNumber       String
  purchaseOrderId String
  supplierId      String
  receivedDate    DateTime
  status          GRNStatus @default(PENDING_INSPECTION)
  receivedById    String
  inspectedById   String?
  inspectedAt     DateTime?
  warehouseId     String
  notes           String?
  totalAmount     Decimal  @default(0) @db.Decimal(14,2)
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  branch          Branch       @relation(fields: [branchId], references: [id])
  purchaseOrder   PurchaseOrder @relation(fields: [purchaseOrderId], references: [id])
  supplier        Supplier     @relation(fields: [supplierId], references: [id])
  warehouse       Warehouse    @relation(fields: [warehouseId], references: [id])
  receivedBy      User         @relation("GRNReceived", fields: [receivedById], references: [id])
  inspectedBy     User?        @relation("GRNInspected", fields: [inspectedById], references: [id])
  items           GRNItem[]
  inspection      GRNInspection?
  
  @@unique([organizationId, grnNumber])
  @@index([organizationId, status])
}

enum GRNStatus {
  PENDING_INSPECTION
  INSPECTION_IN_PROGRESS
  ACCEPTED
  PARTIALLY_ACCEPTED
  REJECTED
  CLOSED
}

model GRNItem {
  id                  String   @id @default(uuid())
  grnId               String
  purchaseOrderItemId String?
  productId           String
  orderedQty          Decimal  @db.Decimal(12,2)
  receivedQty         Decimal  @db.Decimal(12,2)
  acceptedQty         Decimal  @default(0) @db.Decimal(12,2)
  rejectedQty         Decimal  @default(0) @db.Decimal(12,2)
  unitCost            Decimal  @db.Decimal(14,2)
  landedCost          Decimal  @default(0) @db.Decimal(14,2)
  batchId             String?
  serialNumbers       String[]?
  expiryDate          DateTime?
  binId               String?
  inspectionStatus    InspectionStatus @default(PENDING)
  rejectionReason     String?
  
  grn                 GoodsReceiptNote @relation(fields: [grnId], references: [id], onDelete: Cascade)
  poItem              PurchaseOrderItem? @relation(fields: [purchaseOrderItemId], references: [id])
  product             Product @relation(fields: [productId], references: [id])
  bin                 Bin? @relation(fields: [binId], references: [id])
}

enum InspectionStatus {
  PENDING
  ACCEPTED
  REJECTED
  QUARANTINED
}

model GRNInspection {
  id              String   @id @default(uuid())
  grnId           String
  inspectedById   String
  inspectedAt     DateTime
  overallResult   InspectionResult
  notes           String?
  attachments     String[]?
  
  grn             GoodsReceiptNote @relation(fields: [grnId], references: [id], onDelete: Cascade)
  inspectedBy     User @relation(fields: [inspectedById], references: [id])
}

enum InspectionResult {
  PASS
  PARTIAL_PASS
  FAIL
}
```

### 3.5 Three-Way Matching
```prisma
model SupplierBill {
  id              String   @id @default(uuid())
  organizationId  String
  supplierId      String
  billNumber      String
  supplierBillNo  String?  // Supplier's own bill number
  billDate        DateTime
  dueDate         DateTime
  status          BillStatus @default(DRAFT)
  currency        CurrencyCode @default(KES)
  exchangeRate    Decimal  @default(1) @db.Decimal(10,6)
  subtotal        Decimal  @default(0) @db.Decimal(14,2)
  taxAmount       Decimal  @default(0) @db.Decimal(14,2)
  totalAmount     Decimal  @default(0) @db.Decimal(14,2)
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  postedAt        DateTime?
  postedById      String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  supplier        Supplier @relation(fields: [supplierId], references: [id])
  items           SupplierBillLine[]
  matches         ThreeWayMatch[]
  payments        SupplierPayment[]
  postedJournalId String?
  
  @@unique([organizationId, billNumber])
  @@unique([supplierId, supplierBillNo])
  @@index([organizationId, status])
}

enum BillStatus {
  DRAFT
  PENDING_APPROVAL
  APPROVED
  POSTED
  PAID
  PARTIALLY_PAID
  DISPUTED
  CANCELLED
}

model SupplierBillLine {
  id                  String   @id @default(uuid())
  billId              String
  purchaseOrderItemId String?
  grnItemId           String?
  productId           String?
  description         String
  quantity            Decimal  @db.Decimal(12,2)
  unitPrice           Decimal  @db.Decimal(14,2)
  taxRate             Decimal  @db.Decimal(5,2)
  taxAmount           Decimal  @db.Decimal(14,2)
  totalAmount         Decimal  @db.Decimal(14,2)
  accountId           String?  // For non-inventory expenses
  projectId           String?
  
  bill                SupplierBill @relation(fields: [billId], references: [id], onDelete: Cascade)
  poItem              PurchaseOrderItem? @relation(fields: [purchaseOrderItemId], references: [id])
  grnItem             GRNItem? @relation(fields: [grnItemId], references: [id])
  product             Product? @relation(fields: [productId], references: [id])
  account             Account? @relation(fields: [accountId], references: [id])
  matches             ThreeWayMatch[]
}

model ThreeWayMatch {
  id              String   @id @default(uuid())
  organizationId  String
  supplierBillId  String
  purchaseOrderId String?
  grnId           String?
  status          MatchStatus @default(PENDING)
  matchType       MatchType
  quantity        Decimal  @db.Decimal(12,2)
  unitPrice       Decimal  @db.Decimal(14,2)
  priceVariance   Decimal  @default(0) @db.Decimal(14,2)
  qtyVariance     Decimal  @default(0) @db.Decimal(12,2)
  toleranceCheck  Boolean  @default(false)
  exceptionReason String?
  approvedById    String?
  approvedAt      DateTime?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  supplierBill    SupplierBill @relation(fields: [supplierBillId], references: [id])
  purchaseOrder   PurchaseOrder? @relation(fields: [purchaseOrderId], references: [id])
  grn             GoodsReceiptNote? @relation(fields: [grnId], references: [id])
  billLines       SupplierBillLine[]
  approvedBy      User? @relation("MatchApproved", fields: [approvedById], references: [id])
  
  @@unique([supplierBillId, grnId, purchaseOrderId])
  @@index([organizationId, status])
}

enum MatchStatus {
  PENDING
  EXACT_MATCH
  QTY_VARIANCE
  PRICE_VARIANCE
  BOTH_VARIANCE
  APPROVED_EXCEPTION
  REJECTED
}

enum MatchType {
  INVENTORY  // PO + GRN + Bill
  SERVICE    // PO + Bill (no GRN)
  ASSET      // PO + GRN + Bill for capital assets
}
```

---

## 4. Sales Fulfillment Domain

### 4.1 Sales Order (Extended)
```prisma
model SalesOrder {
  // ... existing fields ...
  
  // Phase 5 additions
  quotationId         String?
  confirmationDate    DateTime?
  confirmedById       String?
  reservationExpiresAt DateTime?
  partialShipmentAllowed Boolean @default(true)
  backorderAllowed    Boolean @default(true)
  warehouseId         String?    // Preferred warehouse
  
  quotation           Quotation? @relation(fields: [quotationId], references: [id])
  confirmedBy         User?      @relation("SOConfirmed", fields: [confirmedById], references: [id])
  pickLists           PickList[]
  deliveryNotes       DeliveryNote[]
  reservations        Reservation[]
}
```

### 4.2 Pick/Pack/Dispatch
```prisma
model PickList {
  id              String   @id @default(uuid())
  organizationId  String
  pickListNo      String
  salesOrderId    String
  warehouseId     String
  status          PickListStatus @default(PENDING)
  assignedToId    String?
  createdAt       DateTime @default(now())
  startedAt       DateTime?
  completedAt     DateTime?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  salesOrder      SalesOrder @relation(fields: [salesOrderId], references: [id])
  warehouse       Warehouse @relation(fields: [warehouseId], references: [id])
  assignedTo      User? @relation("PickListAssigned", fields: [assignedToId], references: [id])
  items           PickListItem[]
  deliveryNotes   DeliveryNote[]
  
  @@unique([organizationId, pickListNo])
}

enum PickListStatus {
  PENDING
  IN_PROGRESS
  COMPLETED
  PARTIAL
  CANCELLED
}

model PickListItem {
  id              String   @id @default(uuid())
  pickListId      String
  salesOrderItemId String
  productId       String
  warehouseId     String
  binId           String?
  orderedQty      Decimal  @db.Decimal(12,2)
  pickedQty       Decimal  @default(0) @db.Decimal(12,2)
  shortQty        Decimal  @default(0) @db.Decimal(12,2)
  substitutedProductId String?
  status          PickItemStatus @default(PENDING)
  
  pickList        PickList @relation(fields: [pickListId], references: [id], onDelete: Cascade)
  soItem          SalesOrderItem @relation(fields: [salesOrderItemId], references: [id])
  product         Product @relation(fields: [productId], references: [id])
  warehouse       Warehouse @relation(fields: [warehouseId], references: [id])
  bin             Bin? @relation(fields: [binId], references: [id])
}

enum PickItemStatus {
  PENDING
  PICKED
  SHORT
  SUBSTITUTED
  NOT_AVAILABLE
}

model DeliveryNote {
  id              String   @id @default(uuid())
  organizationId  String
  deliveryNoteNo  String
  salesOrderId    String
  pickListId      String?
  warehouseId     String
  dispatchDate    DateTime
  carrier         String?
  trackingNo      String?
  status          DeliveryStatus @default(DISPATCHED)
  receivedBy      String?
  receivedAt      DateTime?
  proofOfDelivery String?  // Attachment reference
  notes           String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  salesOrder      SalesOrder @relation(fields: [salesOrderId], references: [id])
  pickList        PickList? @relation(fields: [pickListId], references: [id])
  warehouse       Warehouse @relation(fields: [warehouseId], references: [id])
  items           DeliveryNoteItem[]
  
  @@unique([organizationId, deliveryNoteNo])
  @@index([organizationId, status])
}

enum DeliveryStatus {
  DISPATCHED
  IN_TRANSIT
  DELIVERED
  PARTIAL_DELIVERED
  RETURNED
  CANCELLED
}

model DeliveryNoteItem {
  id              String   @id @default(uuid())
  deliveryNoteId  String
  salesOrderItemId String
  productId       String
  quantity        Decimal  @db.Decimal(12,2)
  uom             String
  batchId         String?
  serialNumbers   String[]?
  
  deliveryNote    DeliveryNote @relation(fields: [deliveryNoteId], references: [id], onDelete: Cascade)
  soItem          SalesOrderItem @relation(fields: [salesOrderItemId], references: [id])
  product         Product @relation(fields: [productId], references: [id])
}
```

### 4.3 Returns
```prisma
model SalesReturn {
  id              String   @id @default(uuid())
  organizationId  String
  returnNo        String
  salesOrderId    String?
  deliveryNoteId  String?
  invoiceId       String?
  customerId      String
  returnDate      DateTime
  reason          ReturnReason
  status          ReturnStatus @default(PENDING)
  disposition     Disposition? // RESTOCK | QUARANTINE | SCRAP | RETURN_TO_VENDOR
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  processedAt     DateTime?
  processedById   String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  salesOrder      SalesOrder? @relation(fields: [salesOrderId], references: [id])
  deliveryNote    DeliveryNote? @relation(fields: [deliveryNoteId], references: [id])
  invoice         SalesInvoice? @relation(fields: [invoiceId], references: [id])
  customer        Customer @relation(fields: [customerId], references: [id])
  processedBy     User? @relation("ReturnProcessed", fields: [processedById], references: [id])
  items           SalesReturnItem[]
  creditNote      CreditNote?
  
  @@unique([organizationId, returnNo])
}

enum ReturnReason {
  DAMAGED
  WRONG_ITEM
  WRONG_QUANTITY
  DEFECTIVE
  EXPIRED
  CUSTOMER_CHANGE
  OTHER
}

enum ReturnStatus {
  PENDING
  INSPECTION
  APPROVED
  REJECTED
  PROCESSED
}

enum Disposition {
  RESTOCK
  QUARANTINE
  SCRAP
  RETURN_TO_VENDOR
}

model SalesReturnItem {
  id              String   @id @default(uuid())
  returnId        String
  deliveryNoteItemId String?
  productId       String
  quantity        Decimal  @db.Decimal(12,2)
  condition       ItemCondition
  disposition     Disposition?
  restockWarehouseId String?
  restockBinId    String?
  unitCost        Decimal  @db.Decimal(14,2)
  cogsReversal    Decimal  @db.Decimal(14,2)
  
  return          SalesReturn @relation(fields: [returnId], references: [id], onDelete: Cascade)
  product         Product @relation(fields: [productId], references: [id])
  dnItem          DeliveryNoteItem? @relation(fields: [deliveryNoteItemId], references: [id])
  restockWh       Warehouse? @relation("ReturnRestock", fields: [restockWarehouseId], references: [id])
  restockBin      Bin? @relation(fields: [restockBinId], references: [id])
}

enum ItemCondition {
  NEW
  USED
  DAMAGED
  EXPIRED
}
```

---

## 5. Fixed Assets Domain

### 5.1 Asset Register
```prisma
model FixedAsset {
  id              String   @id @default(uuid())
  organizationId  String
  assetNumber     String
  tagNumber       String?  // Physical tag/barcode
  name            String
  description     String?
  categoryId      String
  serialNumber    String?
  supplierId      String?
  purchaseOrderId String?
  billId          String?  // Source supplier bill
  
  // Acquisition
  acquisitionDate DateTime
  inServiceDate   DateTime
  originalCost    Decimal  @db.Decimal(14,2)
  residualValue   Decimal  @default(0) @db.Decimal(14,2)
  usefulLifeMonths Int
  depreciationMethod DepreciationMethod @default(STRAIGHT_LINE)
  
  // Location & Custody
  locationId      String?  // Branch/warehouse/office
  custodianId     String?  // Employee responsible
  departmentId    String?
  projectId       String?
  
  // GL Accounts
  assetAccountId          String  // Dr on acquisition
  accumulatedDepreciationAccountId String // Cr on depreciation
  depreciationExpenseAccountId String // Dr on depreciation
  
  // Status
  status            AssetStatus @default(ACQUIRED)
  disposedAt        DateTime?
  disposalMethod    DisposalMethod?
  disposalProceeds  Decimal? @db.Decimal(14,2)
  gainLossOnDisposal Decimal? @db.Decimal(14,2)
  
  createdAt         DateTime @default(now())
  updatedAt         DateTime @updatedAt
  
  organization      Organization @relation(fields: [organizationId], references: [id])
  category          AssetCategory @relation(fields: [categoryId], references: [id])
  supplier          Supplier? @relation(fields: [supplierId], references: [id])
  po                PurchaseOrder? @relation(fields: [purchaseOrderId], references: [id])
  bill              SupplierBill? @relation(fields: [billId], references: [id])
  location          Branch? @relation("AssetLocation", fields: [locationId], references: [id])
  custodian         Employee? @relation("AssetCustodian", fields: [custodianId], references: [id])
  department        Department? @relation(fields: [departmentId], references: [id])
  project           Project? @relation(fields: [projectId], references: [id])
  assetAccount      Account @relation("AssetAccount", fields: [assetAccountId], references: [id])
  accumDepAccount   Account @relation("AccumDepAccount", fields: [accumulatedDepreciationAccountId], references: [id])
  depExpenseAccount Account @relation("DepExpenseAccount", fields: [depreciationExpenseAccountId], references: [id])
  depreciationRuns  AssetDepreciationRun[]
  disposals         AssetDisposal[]
  maintenanceLogs   AssetMaintenance[]
  
  @@unique([organizationId, assetNumber])
  @@index([organizationId, status])
}

enum AssetStatus {
  ACQUIRED
  IN_SERVICE
  UNDER_MAINTENANCE
  IMPAIRED
  DISPOSED
  SOLD
  TRANSFERRED
}

enum DepreciationMethod {
  STRAIGHT_LINE
  REDUCING_BALANCE
  UNITS_OF_PRODUCTION
  SUM_OF_YEARS_DIGITS
}

enum DisposalMethod {
  SALE
  SCRAP
  DONATION
  TRANSFER
  LOSS_THEFT
  WRITE_OFF
}

model AssetCategory {
  id                      String   @id @default(uuid())
  organizationId          String
  name                    String
  description             String?
  defaultUsefulLifeMonths Int
  defaultMethod           DepreciationMethod @default(STRAIGHT_LINE)
  defaultResidualPercent  Decimal  @default(0) @db.Decimal(5,2)
  capitalizationThreshold Decimal  @db.Decimal(14,2)
  assetAccountId          String
  accumDepAccountId       String
  depExpenseAccountId     String
  
  organization            Organization @relation(fields: [organizationId], references: [id])
  assetAccount            Account @relation("CatAssetAccount", fields: [assetAccountId], references: [id])
  accumDepAccount         Account @relation("CatAccumDepAccount", fields: [accumDepAccountId], references: [id])
  depExpenseAccount       Account @relation("CatDepExpenseAccount", fields: [depExpenseAccountId], references: [id])
  assets                  FixedAsset[]
  
  @@unique([organizationId, name])
}
```

### 5.2 Depreciation
```prisma
model AssetDepreciationRun {
  id              String   @id @default(uuid())
  organizationId  String
  assetId         String
  periodId        String   // AccountingPeriod
  runDate         DateTime
  depreciation    Decimal  @db.Decimal(14,2)
  accumulatedDep  Decimal  @db.Decimal(14,2)
  bookValue       Decimal  @db.Decimal(14,2)
  journalEntryId  String?
  status          DepRunStatus @default(POSTED)
  createdAt       DateTime @default(now())
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  asset           FixedAsset @relation(fields: [assetId], references: [id])
  period          AccountingPeriod @relation(fields: [periodId], references: [id])
  journalEntry    JournalEntry? @relation(fields: [journalEntryId], references: [id])
  
  @@unique([assetId, periodId])
  @@index([organizationId, runDate])
}

enum DepRunStatus {
  POSTED
  REVERSED
  VOID
}

model AssetDisposal {
  id              String   @id @default(uuid())
  organizationId  String
  assetId         String
  disposalDate    DateTime
  method          DisposalMethod
  proceeds        Decimal  @default(0) @db.Decimal(14,2)
  gainLoss        Decimal  @default(0) @db.Decimal(14,2)
  journalEntryId  String?
  notes           String?
  createdAt       DateTime @default(now())
  createdById     String
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  asset           FixedAsset @relation(fields: [assetId], references: [id])
  journalEntry    JournalEntry? @relation(fields: [journalEntryId], references: [id])
  createdBy       User @relation(fields: [createdById], references: [id])
}

model AssetMaintenance {
  id              String   @id @default(uuid())
  organizationId  String
  assetId         String
  maintenanceDate DateTime
  type            MaintenanceType
  description     String
  cost            Decimal  @default(0) @db.Decimal(14,2)
  vendorId        String?
  workOrderNo     String?
  downtimeHours   Decimal? @db.Decimal(6,2)
  nextDueDate     DateTime?
  createdAt       DateTime @default(now())
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  asset           FixedAsset @relation(fields: [assetId], references: [id])
  vendor          Supplier? @relation(fields: [vendorId], references: [id])
}

enum MaintenanceType {
  PREVENTIVE
  CORRECTIVE
  PREDICTIVE
  INSPECTION
  CALIBRATION
}
```

---

## 6. Projects & Job Costing Domain

### 6.1 Project
```prisma
model Project {
  // ... existing fields ...
  
  // Phase 5 additions
  projectCode         String   @unique
  customerId          String?
  quotationId         String?
  salesOrderId        String?
  contractValue       Decimal  @default(0) @db.Decimal(14,2)
  billingMethod       BillingMethod @default(TIME_AND_MATERIAL)
  currency            CurrencyCode @default(KES)
  startDate           DateTime
  endDate             DateTime?
  actualStartDate     DateTime?
  actualEndDate       DateTime?
  projectManagerId    String?
  status              ProjectStatus @default(PLANNING)
  priority            Priority @default(MEDIUM)
  
  customer            Customer? @relation("ProjectCustomer", fields: [customerId], references: [id])
  quotation           Quotation? @relation(fields: [quotationId], references: [id])
  salesOrder          SalesOrder? @relation(fields: [salesOrderId], references: [id])
  manager             Employee? @relation("ProjectManager", fields: [projectManagerId], references: [id])
  tasks               ProjectTask[]
  milestones          Milestone[]
  timeLogs            TimeLog[]
  expenses            ExpenseRecord[]
  budgets             ProjectBudget[]
}

enum BillingMethod {
  FIXED_PRICE
  TIME_AND_MATERIAL
  MILESTONE
  COST_PLUS
  PERCENTAGE_OF_COMPLETION
}

enum ProjectStatus {
  PLANNING
  ACTIVE
  ON_HOLD
  COMPLETED
  CANCELLED
  ARCHIVED
}
```

### 6.2 Tasks & Milestones
```prisma
model ProjectTask {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  parentTaskId    String?
  taskCode        String
  name            String
  description     String?
  assigneeId      String?
  status          TaskStatus @default(PENDING)
  priority        Priority @default(MEDIUM)
  startDate       DateTime?
  dueDate         DateTime?
  estimatedHours  Decimal? @db.Decimal(8,2)
  actualHours     Decimal  @default(0) @db.Decimal(8,2)
  percentComplete Int      @default(0)
  dependencies    String[]?  // Task IDs
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  completedAt     DateTime?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  parentTask      ProjectTask? @relation("Subtasks", fields: [parentTaskId], references: [id])
  subtasks        ProjectTask[] @relation("Subtasks")
  assignee        Employee? @relation("TaskAssignee", fields: [assigneeId], references: [id])
  timeLogs        TimeLog[]
  expenses        ExpenseRecord[]
  milestones      Milestone[]
  
  @@index([projectId, status])
}

model Milestone {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  taskId          String?
  name            String
  description     String?
  dueDate         DateTime
  completedAt     DateTime?
  status          MilestoneStatus @default(PENDING)
  amount          Decimal? @db.Decimal(14,2)  // For milestone billing
  invoiceId       String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  task            ProjectTask? @relation(fields: [taskId], references: [id])
  invoice         SalesInvoice? @relation(fields: [invoiceId], references: [id])
}

enum MilestoneStatus {
  PENDING
  IN_PROGRESS
  COMPLETED
  OVERDUE
  CANCELLED
}
```

### 6.3 Time & Expense
```prisma
model TimeLog {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  taskId          String?
  employeeId      String
  logDate         DateTime
  hours           Decimal  @db.Decimal(6,2)
  billable        Boolean  @default(true)
  billRate        Decimal? @db.Decimal(14,2)  // Override project rate
  costRate        Decimal? @db.Decimal(14,2)  // Internal cost rate
  description     String
  status          TimeLogStatus @default(DRAFT)
  approvedAt      DateTime?
  approvedById    String?
  billedAt        DateTime?
  invoiceId       String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  task            ProjectTask? @relation(fields: [taskId], references: [id])
  employee        Employee @relation(fields: [employeeId], references: [id])
  approvedBy      User? @relation("TimeLogApproved", fields: [approvedById], references: [id])
  invoice         SalesInvoice? @relation(fields: [invoiceId], references: [id])
  
  @@index([organizationId, projectId, logDate])
  @@index([employeeId, logDate])
}

enum TimeLogStatus {
  DRAFT
  SUBMITTED
  APPROVED
  REJECTED
  BILLED
}

model ExpenseRecord {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  taskId          String?
  employeeId      String
  expenseDate     DateTime
  category        ExpenseCategory
  amount          Decimal  @db.Decimal(14,2)
  currency        CurrencyCode @default(KES)
  exchangeRate    Decimal  @default(1) @db.Decimal(10,6)
  description     String
  receiptRef      String?  // Attachment
  taxCode         String?
  taxAmount       Decimal  @default(0) @db.Decimal(14,2)
  billable        Boolean  @default(true)
  status          ExpenseStatus @default(DRAFT)
  approvedAt      DateTime?
  approvedById    String?
  reimbursedAt    DateTime?
  supplierBillId  String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  task            ProjectTask? @relation(fields: [taskId], references: [id])
  employee        Employee @relation(fields: [employeeId], references: [id])
  approvedBy      User? @relation("ExpenseApproved", fields: [approvedById], references: [id])
  supplierBill    SupplierBill? @relation(fields: [supplierBillId], references: [id])
}

enum ExpenseCategory {
  TRAVEL
  ACCOMMODATION
  MEALS
  MATERIALS
  EQUIPMENT
  SUBCONTRACTOR
  COMMUNICATION
  OTHER
}

enum ExpenseStatus {
  DRAFT
  SUBMITTED
  APPROVED
  REJECTED
  REIMBURSED
  BILLED
}
```

### 6.4 Project Budget & Costing
```prisma
model ProjectBudget {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  fiscalYearId    String
  version         Int      @default(1)
  status          BudgetStatus @default(DRAFT)
  totalBudget     Decimal  @default(0) @db.Decimal(14,2)
  approvedAt      DateTime?
  approvedById    String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  fiscalYear      FiscalYear @relation(fields: [fiscalYearId], references: [id])
  approvedBy      User? @relation("BudgetApproved", fields: [approvedById], references: [id])
  lines           ProjectBudgetLine[]
}

model ProjectBudgetLine {
  id              String   @id @default(uuid())
  budgetId        String
  accountId       String
  costCenterId    String?
  departmentId    String?
  amount          Decimal  @db.Decimal(14,2)
  periodAmounts   Json?  // Monthly breakdown
  
  budget          ProjectBudget @relation(fields: [budgetId], references: [id], onDelete: Cascade)
  account         Account @relation(fields: [accountId], references: [id])
}

model ProjectCostAllocation {
  id              String   @id @default(uuid())
  organizationId  String
  projectId       String
  sourceType      CostSourceType
  sourceId        String   // TimeLog, ExpenseRecord, StockMovement, SupplierBill, PayrollRun
  accountId       String
  amount          Decimal  @db.Decimal(14,2)
  description     String
  allocationDate  DateTime
  createdAt       DateTime @default(now())
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  project         Project @relation(fields: [projectId], references: [id])
  account         Account @relation(fields: [accountId], references: [id])
  
  @@index([projectId, allocationDate])
}

enum CostSourceType {
  LABOR
  MATERIAL
  EXPENSE
  SUBCONTRACTOR
  EQUIPMENT
  OVERHEAD
}
```

---

## 7. HR/Payroll Integration Domain

### 7.1 Employee (Extended)
```prisma
model Employee {
  // ... existing fields ...
  
  // Phase 5 additions
  employeeType      EmployeeType @default(FULL_TIME)
  hireDate          DateTime
  terminationDate   DateTime?
  terminationReason String?
  workScheduleId    String?
  costCenterId      String?
  projectId         String?
  emergencyContact  Json?  // {name, phone, relationship, address}
  bankDetails       Json?  // {accountNumber, bankName, branchCode, accountType}
  
  // Payroll integration
  payrollProfileId  String?
  
  workSchedule      WorkSchedule? @relation(fields: [workScheduleId], references: [id])
  costCenter        CostCentre? @relation(fields: [costCenterId], references: [id])
  project           Project? @relation("EmployeeProject", fields: [projectId], references: [id])
  payrollProfile    PayrollProfile? @relation(fields: [payrollProfileId], references: [id])
  attendance        AttendanceRecord[]
  leaveBalances     LeaveBalance[]
  leaveRequests     LeaveRequest[]
}

enum EmployeeType {
  FULL_TIME
  PART_TIME
  CONTRACT
  CASUAL
  INTERN
  APPRENTICE
}
```

### 7.2 Attendance
```prisma
model AttendanceRecord {
  id              String   @id @default(uuid())
  organizationId  String
  employeeId      String
  recordDate      DateTime
  clockIn         DateTime?
  clockOut        DateTime?
  breakMinutes    Int      @default(0)
  status          AttendanceStatus @default(PRESENT)
  overtimeHours   Decimal  @default(0) @db.Decimal(6,2)
  locationId      String?  // Branch/office
  notes           String?
  correctedAt     DateTime?
  correctedById   String?
  correctionReason String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  employee        Employee @relation(fields: [employeeId], references: [id])
  location        Branch? @relation(fields: [locationId], references: [id])
  correctedBy     User? @relation("AttendanceCorrected", fields: [correctedById], references: [id])
  
  @@unique([employeeId, recordDate])
  @@index([organizationId, recordDate])
}

enum AttendanceStatus {
  PRESENT
  ABSENT
  LATE
  HALF_DAY
  ON_LEAVE
  REMOTE
  HOLIDAY
}

model WorkSchedule {
  id              String   @id @default(uuid())
  organizationId  String
  name            String
  description     String?
  mondayStart     String?  // "08:00"
  mondayEnd       String?  // "17:00"
  tuesdayStart    String?
  tuesdayEnd      String?
  wednesdayStart  String?
  wednesdayEnd    String?
  thursdayStart   String?
  thursdayEnd     String?
  fridayStart     String?
  fridayEnd       String?
  saturdayStart   String?
  saturdayEnd     String?
  sundayStart     String?
  sundayEnd       String?
  breakMinutes    Int @default(60)
  isActive        Boolean @default(true)
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  employees       Employee[]
}
```

### 7.3 Leave
```prisma
model LeaveRequest {
  id              String   @id @default(uuid())
  organizationId  String
  employeeId      String
  leaveTypeId     String
  startDate       DateTime
  endDate         DateTime
  totalDays       Decimal  @db.Decimal(5,2)
  reason          String
  status          LeaveStatus @default(PENDING)
  approvedAt      DateTime?
  approvedById    String?
  rejectionReason String?
  createdAt       DateTime @default(now())
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  employee        Employee @relation(fields: [employeeId], references: [id])
  leaveType       LeaveType @relation(fields: [leaveTypeId], references: [id])
  approvedBy      User? @relation("LeaveApproved", fields: [approvedById], references: [id])
}

enum LeaveStatus {
  PENDING
  APPROVED
  REJECTED
  CANCELLED
}

model LeaveType {
  id              String   @id @default(uuid())
  organizationId  String
  name            String
  code            String   // ANNUAL, SICK, MATERNITY, PATERNITY, COMPASSIONATE, STUDY
  defaultDays     Int
  maxAccumulation Int?
  requiresApproval Boolean @default(true)
  isPaid          Boolean @default(true)
  color           String?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  balances        LeaveBalance[]
  requests        LeaveRequest[]
  
  @@unique([organizationId, code])
}

model LeaveBalance {
  id              String   @id @default(uuid())
  organizationId  String
  employeeId      String
  leaveTypeId     String
  fiscalYearId    String
  openingBalance  Decimal  @default(0) @db.Decimal(5,2)
  accrued         Decimal  @default(0) @db.Decimal(5,2)
  used            Decimal  @default(0) @db.Decimal(5,2)
  carryOver       Decimal  @default(0) @db.Decimal(5,2)
  updatedAt       DateTime @updatedAt
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  employee        Employee @relation(fields: [employeeId], references: [id])
  leaveType       LeaveType @relation(fields: [leaveTypeId], references: [id])
  fiscalYear      FiscalYear @relation(fields: [fiscalYearId], references: [id])
  
  @@unique([employeeId, leaveTypeId, fiscalYearId])
}
```

### 7.4 Payroll Profile & Run
```prisma
model PayrollProfile {
  id              String   @id @default(uuid())
  organizationId  String
  name            String
  description     String?
  basicSalary     Decimal  @db.Decimal(14,2)
  allowances      Json     // {housing: 5000, transport: 3000, ...}
  deductions      Json     // {paye: true, nssf: true, shif: true, ahl: true}
  isActive        Boolean  @default(true)
  effectiveFrom   DateTime
  effectiveTo     DateTime?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  employees       Employee[]
}

model PayrollRun {
  // ... existing fields ...
  
  // Phase 5 additions
  periodStart       DateTime
  periodEnd         DateTime
  runType           PayrollRunType @default(REGULAR)
  status            PayrollRunStatus @default(DRAFT)
  totalGross        Decimal  @default(0) @db.Decimal(14,2)
  totalTax          Decimal  @default(0) @db.Decimal(14,2)
  totalNet          Decimal  @default(0) @db.Decimal(14,2)
  totalEmployerCost Decimal  @default(0) @db.Decimal(14,2)
  approvedAt        DateTime?
  approvedById      String?
  postedAt          DateTime?
  postedById        String?
  postedJournalId   String?
  
  organization      Organization @relation(fields: [organizationId], references: [id])
  approvedBy        User? @relation("PayrollApproved", fields: [approvedById], references: [id])
  postedBy          User? @relation("PayrollPosted", fields: [postedById], references: [id])
  postedJournal     JournalEntry? @relation(fields: [postedJournalId], references: [id])
  payslips          Payslip[]
}

enum PayrollRunType {
  REGULAR
  BONUS
  ARREARS
  FINAL
  ADJUSTMENT
}

enum PayrollRunStatus {
  DRAFT
  CALCULATED
  PENDING_APPROVAL
  APPROVED
  POSTED
  PAID
  REVERSED
}
```

### 7.5 Payslip (Extended)
```prisma
model Payslip {
  // ... existing fields ...
  
  // Phase 5 additions
  basicSalary       Decimal  @db.Decimal(14,2)
  allowances        Json     // {housing: 5000, transport: 3000}
  grossPay          Decimal  @db.Decimal(14,2)
  taxablePay        Decimal  @db.Decimal(14,2)
  payeTax           Decimal  @db.Decimal(14,2)
  nssfEmployee      Decimal  @db.Decimal(14,2)
  shifEmployee      Decimal  @db.Decimal(14,2)
  ahlEmployee       Decimal  @db.Decimal(14,2)
  totalEmployeeDeductions Decimal @db.Decimal(14,2)
  nssfEmployer      Decimal  @db.Decimal(14,2)
  shifEmployer      Decimal  @db.Decimal(14,2)
  ahlEmployer       Decimal  @db.Decimal(14,2)
  totalEmployerContributions Decimal @db.Decimal(14,2)
  netPay            Decimal  @db.Decimal(14,2)
  employerCost      Decimal  @db.Decimal(14,2)  // grossPay + employer contributions
  
  employee          Employee @relation(fields: [employeeId], references: [id], onDelete: Cascade)
  payrollRun        PayrollRun @relation(fields: [payrollRunId], references: [id], onDelete: Cascade)
}
```

---

## 8. Phase 4 Deferred UI Models

### 8.1 Budgets (Existing - Extended for UI)
```prisma
model Budget {
  // ... existing ...
  
  // Phase 5 UI support
  version         Int      @default(1)
  parentBudgetId  String?  // For versioning
  scenario        BudgetScenario @default(APPROVED)
  
  parentBudget    Budget? @relation("BudgetVersions", fields: [parentBudgetId], references: [id])
  childBudgets    Budget[] @relation("BudgetVersions")
}

enum BudgetScenario {
  APPROVED
  DRAFT
  FORECAST
  WHAT_IF
}

model BudgetLine {
  // ... existing ...
  
  // Phase 5 additions
  monthlyAmounts  Json?  // {Jan: 1000, Feb: 1500, ...}
  committedAmount Decimal @default(0) @db.Decimal(14,2)  // From approved POs
}
```

### 8.2 Bank Reconciliation (Existing - Extended for UI)
```prisma
model BankReconciliation {
  // ... existing ...
  
  // Phase 5 UI support
  preparerId      String?
  finalizerId     String?
  status          ReconciliationStatus @default(DRAFT)
  finalizedAt     DateTime?
  
  preparer        User? @relation("ReconPrepared", fields: [preparerId], references: [id])
  finalizer       User? @relation("ReconFinalized", fields: [finalizerId], references: [id])
}

enum ReconciliationStatus {
  DRAFT
  IN_PROGRESS
  PENDING_FINALIZATION
  FINALIZED
  REOPENED
}

model BankMatch {
  // ... existing ...
  
  // Phase 5 additions
  matchType       MatchType @default(MANUAL)
  matchedById     String?
  matchedAt       DateTime?
  matchConfidence Int?  // 0-100 for auto-match
  exceptionReason String?
  
  matchedBy       User? @relation("MatchMade", fields: [matchedById], references: [id])
}

enum MatchType {
  AUTO_EXACT
  AUTO_FUZZY
  MANUAL
  RULE_BASED
}
```

---

## 9. Cross-Cutting Models

### 9.1 Document Sequences
```prisma
model DocumentSequence {
  id              String   @id @default(uuid())
  organizationId  String
  documentType    DocumentType
  prefix          String
  currentNumber   Int      @default(0)
  format          String   @default("{PREFIX}-{YYYY}-{SEQ:6}")
  isActive        Boolean  @default(true)
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  
  @@unique([organizationId, documentType])
}

enum DocumentType {
  PURCHASE_REQUISITION
  RFQ
  PURCHASE_ORDER
  GRN
  SUPPLIER_BILL
  SALES_ORDER
  DELIVERY_NOTE
  SALES_RETURN
  FIXED_ASSET
  PROJECT
  TIME_LOG
  EXPENSE_RECORD
  LEAVE_REQUEST
  PAYROLL_RUN
}
```

### 9.2 Domain Events (for event-driven integration)
```prisma
model DomainEventLog {
  id              String   @id @default(uuid())
  organizationId  String
  eventType       String   // inventory.stock.received, procurement.grn.accepted, etc.
  aggregateType   String   // Product, PurchaseOrder, SalesOrder, etc.
  aggregateId     String
  payload         Json
  metadata        Json?    // correlationId, causationId, userId, etc.
  occurredAt      DateTime @default(now())
  processedAt     DateTime?
  
  organization    Organization @relation(fields: [organizationId], references: [id])
  
  @@index([organizationId, eventType])
  @@index([aggregateType, aggregateId])
  @@index([occurredAt])
}
```

---

## 10. Enum Summary (Phase 5 Additions)

| Enum | Values |
|------|--------|
| `CostingMethod` | `FIFO`, `MOVING_AVERAGE`, `STANDARD`, `SPECIFIC_ID` |
| `SourceType` | `RECEIPT`, `GRN`, `ADJUSTMENT`, `OPENING`, `TRANSFER_IN` |
| `ReservationSource` | `SALES_ORDER`, `PRODUCTION_ORDER`, `PROJECT_TASK`, `TRANSFER_ORDER` |
| `ReservationStatus` | `ACTIVE`, `PARTIALLY_FULFILLED`, `FULFILLED`, `RELEASED`, `EXPIRED` |
| `RequisitionStatus` | `DRAFT`, `SUBMITTED`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `CANCELLED`, `CONVERTED_TO_RFQ` |
| `RFQStatus` | `DRAFT`, `ISSUED`, `CLOSED`, `AWARDED`, `CANCELLED` |
| `QuoteStatus` | `SUBMITTED`, `UNDER_REVIEW`, `ACCEPTED`, `REJECTED`, `WITHDRAWN` |
| `POStatus` | `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `REJECTED`, `PARTIALLY_RECEIVED`, `FULLY_RECEIVED`, `CANCELLED`, `CLOSED` |
| `GRNStatus` | `PENDING_INSPECTION`, `INSPECTION_IN_PROGRESS`, `ACCEPTED`, `PARTIALLY_ACCEPTED`, `REJECTED`, `CLOSED` |
| `InspectionStatus` | `PENDING`, `ACCEPTED`, `REJECTED`, `QUARANTINED` |
| `InspectionResult` | `PASS`, `PARTIAL_PASS`, `FAIL` |
| `BillStatus` | `DRAFT`, `PENDING_APPROVAL`, `APPROVED`, `POSTED`, `PAID`, `PARTIALLY_PAID`, `DISPUTED`, `CANCELLED` |
| `MatchStatus` | `PENDING`, `EXACT_MATCH`, `QTY_VARIANCE`, `PRICE_VARIANCE`, `BOTH_VARIANCE`, `APPROVED_EXCEPTION`, `REJECTED` |
| `MatchType` | `INVENTORY`, `SERVICE`, `ASSET` |
| `PickListStatus` | `PENDING`, `IN_PROGRESS`, `COMPLETED`, `PARTIAL`, `CANCELLED` |
| `PickItemStatus` | `PENDING`, `PICKED`, `SHORT`, `SUBSTITUTED`, `NOT_AVAILABLE` |
| `DeliveryStatus` | `DISPATCHED`, `IN_TRANSIT`, `DELIVERED`, `PARTIAL_DELIVERED`, `RETURNED`, `CANCELLED` |
| `ReturnReason` | `DAMAGED`, `WRONG_ITEM`, `WRONG_QUANTITY`, `DEFECTIVE`, `EXPIRED`, `CUSTOMER_CHANGE`, `OTHER` |
| `ReturnStatus` | `PENDING`, `INSPECTION`, `APPROVED`, `REJECTED`, `PROCESSED` |
| `Disposition` | `RESTOCK`, `QUARANTINE`, `SCRAP`, `RETURN_TO_VENDOR` |
| `ItemCondition` | `NEW`, `USED`, `DAMAGED`, `EXPIRED` |
| `AssetStatus` | `ACQUIRED`, `IN_SERVICE`, `UNDER_MAINTENANCE`, `IMPAIRED`, `DISPOSED`, `SOLD`, `TRANSFERRED` |
| `DepreciationMethod` | `STRAIGHT_LINE`, `REDUCING_BALANCE`, `UNITS_OF_PRODUCTION`, `SUM_OF_YEARS_DIGITS` |
| `DisposalMethod` | `SALE`, `SCRAP`, `DONATION`, `TRANSFER`, `LOSS_THEFT`, `WRITE_OFF` |
| `MaintenanceType` | `PREVENTIVE`, `CORRECTIVE`, `PREDICTIVE`, `INSPECTION`, `CALIBRATION` |
| `BillingMethod` | `FIXED_PRICE`, `TIME_AND_MATERIAL`, `MILESTONE`, `COST_PLUS`, `PERCENTAGE_OF_COMPLETION` |
| `ProjectStatus` | `PLANNING`, `ACTIVE`, `ON_HOLD`, `COMPLETED`, `CANCELLED`, `ARCHIVED` |
| `TaskStatus` | `PENDING`, `IN_PROGRESS`, `COMPLETED`, `BLOCKED`, `CANCELLED` |
| `MilestoneStatus` | `PENDING`, `IN_PROGRESS`, `COMPLETED`, `OVERDUE`, `CANCELLED` |
| `TimeLogStatus` | `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `BILLED` |
| `ExpenseStatus` | `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `REIMBURSED`, `BILLED` |
| `BudgetStatus` | `DRAFT`, `SUBMITTED`, `APPROVED`, `REJECTED`, `ACTIVE`, `CLOSED` |
| `EmployeeType` | `FULL_TIME`, `PART_TIME`, `CONTRACT`, `CASUAL`, `INTERN`, `APPRENTICE` |
| `AttendanceStatus` | `PRESENT`, `ABSENT`, `LATE`, `HALF_DAY`, `ON_LEAVE`, `REMOTE`, `HOLIDAY` |
| `LeaveStatus` | `PENDING`, `APPROVED`, `REJECTED`, `CANCELLED` |
| `PayrollRunType` | `REGULAR`, `BONUS`, `ARREARS`, `FINAL`, `ADJUSTMENT` |
| `PayrollRunStatus` | `DRAFT`, `CALCULATED`, `PENDING_APPROVAL`, `APPROVED`, `POSTED`, `PAID`, `REVERSED` |
| `BudgetScenario` | `APPROVED`, `DRAFT`, `FORECAST`, `WHAT_IF` |
| `ReconciliationStatus` | `DRAFT`, `IN_PROGRESS`, `PENDING_FINALIZATION`, `FINALIZED`, `REOPENED` |
| `MatchType` | `AUTO_EXACT`, `AUTO_FUZZY`, `MANUAL`, `RULE_BASED` |
| `DocumentType` | 20+ document types for sequences |
| `DepRunStatus` | `POSTED`, `REVERSED`, `VOID` |

---

**Approved by:** Phase 5 Orchestrator  
**Date:** 2026-11-26  
**Next:** Create `PHASE-5-API-CONTRACT.md` and `PHASE-5-ACCOUNTING-POSTING-MATRIX.md`
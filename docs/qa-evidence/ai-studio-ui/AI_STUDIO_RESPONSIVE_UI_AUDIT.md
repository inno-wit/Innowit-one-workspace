# Innowit One Business Suite — Responsive UI Audit Report

**Date:** 2026-12-23  
**Environment:** AI Studio Web Preview (Linux container, Node.js 22)

---

## 1. Critical Workspace & Baseline Discrepancy Findings

Before any UI changes were performed, the imported workspace was audited against the assignment specification:

| Expected (Assignment Spec) | Actual Imported Workspace | Status |
|---|---|---|
| Git repository on branch `ai-studio/responsive-ui-maturity` from base commit `134a8d0ef8f4d37fcc4621e365f00526db3e39bc` | No `.git` directory (`fatal: not a git repository`). No local branches or commit history present. | **DISCREPANCY / BLOCKER** |
| Stack: React 19, TypeScript, Vite 8, Tailwind CSS 4, Express, Prisma, PostgreSQL, Tauri | React 19, TypeScript, Vite 8, Tailwind CSS 4 frontend SPA using browser `localStorage` stores. No Express server entry, no Prisma schema/migrations, no PostgreSQL connection, no Tauri configuration present. | **DISCREPANCY** |
| `src/design-tokens.ts` | Not present. Design tokens live as CSS custom properties in `src/index.css`. | **MISSING IN SNAPSHOT** |
| 20 reusable UI components in `src/components/ui/` | 3 components exist: `Badge.tsx`, `Button.tsx`, `Modal.tsx`. | **MISSING IN SNAPSHOT** |
| 8 sidebar modules (incl. **Tax Codes & VAT**) | 7 sidebar modules exist. **Tax Codes & VAT**, **Fiscal Periods**, **FX Rates**, **Budgets**, **Bank Reconciliation**, **Supplier Bills standalone view**, and **Sales Returns** routes are not present in this snapshot. | **MISSING IN SNAPSHOT** |
| Playwright / Chromium visual screenshot harness | Neither `playwright` nor `chromium`/`google-chrome` is installed in the container. | **BLOCKED (Visual Evidence)** |

> **Governance note:** No Git branch/commit was fabricated, no missing backend/database/Tauri architecture was invented, no fake modules were added, and no screenshots/SHA-256 hashes were fabricated. All responsive UI improvements below were executed cleanly on the actual imported codebase.

---

## 2. Inherited Responsive & Accessibility Defects Identified

### Application Shell & Global Styles
- `src/App.tsx`: Root container used `h-screen w-screen` instead of `h-dvh w-full`, causing viewport clipping with mobile browser chrome and horizontal scrollbars.
- `src/components/shell/Sidebar.tsx`: Always rendered as a fixed side column (`w-64`/`w-16`) with **no mobile drawer overlay**, pushing main content off-screen on 320px–768px viewports. Existing 7 sections were also out of the target sequence (`ACCOUNTING & FINANCE` preceded `ERP OPERATIONS` and `BUSINESS INTELLIGENCE & AUTOMATIONS`).
- `src/components/shell/TopBar.tsx`:
  - Lacked a mobile menu trigger button to open navigation.
  - Global command search button forced `w-60 md:w-96` alongside branch selector, full eTIMS badge, bell, and avatar, guaranteeing horizontal overflow on 320px–768px screens.
  - Branch selector text did not truncate on small viewports.
  - eTIMS environment badge rendered full text (`eTIMS SANDBOX TEST` / `eTIMS LIVE PRODUCTION`) at all widths.
  - Notifications popover used fixed `w-84` (336px), overflowing 320px screens.
  - Popovers lacked outside-click and `Escape` dismissal.
- `src/index.css`: Missing `prefers-reduced-motion` media query, global `:focus-visible` keyboard ring, and touch momentum scrolling rules.

### Shared UI Primitives
- `src/components/ui/Modal.tsx`: Lacked `role="dialog"`, `aria-modal="true"`, `aria-labelledby`, backdrop click dismissal, `dvh` height sizing, and compact mobile padding.
- `src/components/ui/Button.tsx` & `src/components/ui/Badge.tsx`: Missing `shrink-0` to avoid accidental compression inside flex headers/toolbars.
- `src/components/shell/CommandPalette.tsx`: Missing backdrop click dismissal, dialog ARIA attributes, and `dvh` sizing.

### Module-Level Responsive Defects
- **Collaboration (`CollaborationView.tsx`, `ThreadDrawer.tsx`, `HuddleModal.tsx`, `MessageComposer.tsx`)**:
  - Collaboration sub-tabs lacked `overflow-x-auto` and `whitespace-nowrap`.
  - Mobile channel sidebar had `max-h-[420px]`, pushing the chat message list and composer below the fold.
  - Channel header bar did not wrap action buttons.
  - `ThreadDrawer` lacked backdrop overlay and ARIA dialog attributes.
  - `HuddleModal` header/demo banner/footer lacked wrapping on narrow phones and used `92vh`.
  - `MessageComposer` file picker used fixed `w-72`, risking overflow on 320px screens.
- **CRM & Sales (`DealsKanbanView.tsx`, `CustomerDetailDrawer.tsx`)**:
  - `DealsKanbanView` forced `lg:grid-cols-6`, compressing each stage column to ~120px at 1024px. Stage totals used `truncate`.
  - `CustomerDetailDrawer` used fixed `grid-cols-3` for financial KPIs, lacked backdrop overlay/ARIA dialog semantics, and did not wrap header/footer cleanly on small screens.
- **ERP Operations (`InventoryView.tsx`, `ProcurementView.tsx`, `HrPayrollView.tsx`, `CreateEmployeeModal.tsx`, `NewPayrollRunModal.tsx`, `CreatePurchaseOrderModal.tsx`, `CreateSalesOrderModal.tsx`, `GoodsReceiptModal.tsx`, `StockTransferModal.tsx`, `CreateSupplierModal.tsx`)**:
  - Fixed search input widths (`w-64`, `w-80`) overflowed mobile toolbars.
  - Fixed multi-column form grids (`grid-cols-2`, `grid-cols-3`, `grid-cols-4`) squeezed inputs on 320px–430px screens.
  - Multiple modal line-item tables lacked `overflow-x-auto` wrappers.
  - PO/SO totals summaries used fixed `w-64` rows inside narrow modals.
- **BI & Automations (`ExecutiveBiView.tsx`, `WorkflowAutomationsView.tsx`)**:
  - `ExecutiveBiView` KPI values used `truncate`, violating the financial precision requirement. `xl:grid-cols-6` squeezed values at 1280px–1440px.
  - Chart legend and monthly tri-bar header rows did not wrap on mobile.
  - `WorkflowAutomationsView` used `sm:grid-cols-4` on KPI cards and `grid-cols-2` in rule modal form.
- **Accounting & Finance (`ChartOfAccountsView.tsx`, `JournalEntriesView.tsx`, `InvoicesView.tsx`, `FinancialReportsView.tsx`, `AccountLedgerDrawer.tsx`, `CreateInvoiceModal.tsx`, `RecordPaymentModal.tsx`)**:
  - `ChartOfAccountsView` KPI strip used `grid-cols-2 md:grid-cols-5`.
  - `InvoicesView` KPI strip & AR aging grid used `grid-cols-2 md:grid-cols-4` with non-wrapping aging header.
  - Four financial tables (`JournalEntriesView` allocations, `FinancialReportsView` Trial Balance, `InvoicesView` preview line items, `AccountLedgerDrawer` audit table) lacked `overflow-x-auto`.
  - `AccountLedgerDrawer` used fixed `grid-cols-3` balance cards and lacked backdrop overlay/ARIA dialog semantics.
  - `CreateInvoiceModal` and `RecordPaymentModal` had non-responsive `grid-cols-2` form rows.
- **Tax Compliance (`CreateCreditNoteModal.tsx`, `EtimsView.tsx`)**:
  - `CreateCreditNoteModal` line-items table lacked `overflow-x-auto`, and totals summary used fixed `w-64`.
  - `EtimsView` 3-way reconciliation cards used `sm:grid-cols-4`.
  - **All eTIMS endpoints, payload serialization, air-gap guards, and Super Admin dual-step certification remain untouched.**
- **System Governance & Audit (`RbacMatrixView.tsx`, `AuditLogsView.tsx`)**:
  - `RbacMatrixView` Enterprise Role column scrolled out of view when panning horizontally across 10 modules.
  - `AuditLogsView` metric cards used `sm:grid-cols-4`.

---

## 3. Existing Test Artifact Note
The inherited `npm test` suite (`src/tests/runner.ts`) contains **5 Mandatory Acceptance Gates (19 assertions)** covering Accounting integrity, Inventory reconciliation, Order-to-Cash continuity, eTIMS Air-Gap security, and 12-Role RBAC isolation. All 5 gates pass at 100% before and after changes. No Playwright locator-timeout artifact file was present in this imported snapshot.

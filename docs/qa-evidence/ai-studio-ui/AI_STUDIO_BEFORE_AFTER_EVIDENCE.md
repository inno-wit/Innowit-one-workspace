# Innowit One Business Suite — Before & After Evidence Log

**Date:** 2026-12-23  
**Screenshot Capture Status:** **NOT EXECUTED** — Playwright and Chromium binaries are not installed in this container environment. No PNG screenshots or SHA-256 hashes were fabricated.

This document provides factual source-level before/after evidence across every redesigned layer and module present in the imported workspace.

---

## 1. Shell & Design System Transformation

| Layer | Before | After |
|---|---|---|
| Global CSS & Tokens (`src/index.css`) | Basic flat styling, inconsistent border tones, ad-hoc card shadows | Refined Alpine Frost `#F3F6FA` canvas tokens, hairline borders (`#E6ECF2` / `#EEF2F6`), `.surface-card`, `.surface-elevated`, `.enterprise-table`, `.heading-balance`, `.no-scrollbar`, reduced-motion rules |
| Shared UI Primitives (`src/components/ui/`) | Only `Badge`, `Button`, `Modal` | Upgraded `Badge` (inset tonal rings), `Button`, `Modal` (`rounded-2xl`, `max-h-[92dvh]`), plus 5 new reusable primitives: `PageHeader`, `Surface`/`SurfaceHeader`, `KpiCard`, `SectionTabs`, `Charts` (`GroupedBarChart`, `TrendAreaChart`, `DonutChart`, `FunnelChart`, `Sparkline`, `ProgressMeter`) |
| Sidebar (`src/components/shell/Sidebar.tsx`) | Heavy border accents on active nav items, all-caps section headers | Deep Slate `#111827` rail, clean rounded `bg-white/[0.11]` active state with `#F15A3B` icon accent, readable title-case section labels; exact 7-section order preserved |
| Top Bar (`src/components/shell/TopBar.tsx`) | Dense dark/dated chrome competing with sidebar | Airy frosted white Alpine Frost header (`bg-white/95 backdrop-blur-md border-b border-[#E6ECF2]`), preserving mobile menu, branch switcher, command search, eTIMS toggle, notifications, and 12-role switcher |
| Workspace Canvas (`src/App.tsx`) | Tight margins, unframed full-bleed rows | Alpine Frost `#F3F6FA` background, balanced responsive padding, `max-w-[1600px]` centered inner container |

---

## 2. Module-by-Module Before & After

| Module / View | Before | After |
|---|---|---|
| **Executive BI** (`ExecutiveBiView.tsx`) | Plain stat boxes with `truncate`, pulsing status dot, all-caps micro labels, flat visual blocks | `PageHeader`, dark Slate `Cash runway` anchor KPI, sparkline `KpiCard`s without truncation, interactive `GroupedBarChart`/`TrendAreaChart` toggle for 6-month trend, receivables aging `DonutChart`, `enterprise-table` top products, `ProgressMeter` leaderboard & account concentration |
| **Workflow Automations** (`WorkflowAutomationsView.tsx`) | Basic bordered lists and raw rule rows | `PageHeader`, `KpiCard` row, underline `SectionTabs`, clean toggleable rule cards, `enterprise-table` execution history |
| **CRM & Sales** (`CrmView.tsx`, `CrmDashboardView.tsx`, `DealsKanbanView.tsx`, `CustomersDirectoryView.tsx`, `TasksManagerView.tsx`) | Static boxes, cramped Kanban headers, mixed button styles | `PageHeader`, underline `SectionTabs`, `FunnelChart` + `DonutChart` pipeline mix, `ProgressMeter` quota attainment, numbered Alpine Frost Kanban stage headers (`01`–`06`) with snap-scroll below `2xl`, `enterprise-table` directory, segmented task tabs |
| **Accounting & Finance** (`ChartOfAccountsView.tsx`, `JournalEntriesView.tsx`, `InvoicesView.tsx`, `FinancialReportsView.tsx`) | Flat tables, `border-l-3` selection stripe, `alert()` on Invoice PDF download | `PageHeader`, `KpiCard`s, ledger/capital structure `DonutChart`s, Profit Bridge `GroupedBarChart`, clean split master-detail journal view, `enterprise-table` registers/trial balance, inline download confirmation banner (zero `alert()`) |
| **Inventory & Multi-Warehouse** (`InventoryView.tsx`) | Non-scrollable sub-tabs, plain KPI text boxes, zero visual charts | `PageHeader`, Slate anchor valuation `KpiCard`, category valuation `DonutChart`, warehouse capacity `ProgressMeter`s, scrollable underline `SectionTabs`, `enterprise-table` catalog/bins/movements/fixed assets |
| **Procurement & Fulfillment** (`ProcurementView.tsx`) | Non-scrollable sub-tabs, flat PO/GRN tables, zero spend visualizations | `PageHeader`, Slate commitment `KpiCard`, PO status spend `DonutChart`, top vendor concentration `ProgressMeter`s, scrollable underline `SectionTabs`, `enterprise-table` POs/GRNs/sales orders, refined vendor cards |
| **HR & Statutory Payroll** (`HrPayrollView.tsx`) | Non-scrollable sub-tabs, dense nested boxes in payroll & tax simulator | `PageHeader`, Slate gross payroll `KpiCard`, latest payroll run `DonutChart`, Kenya Finance Act Tax Bands Simulator with live `DonutChart`, scrollable underline `SectionTabs`, hairline summary strip, `enterprise-table` payslips/employees/leave/attendance |
| **Collaboration** (`CollaborationView.tsx`, `SharedNotesView.tsx`, `WorkspaceFilesView.tsx`) | Pulsing `animate-ping` dots, `border-l-2`/`border-l-3` stripes, **3 `alert()` calls** (1 in chat, 2 in files vault) | `PageHeader`, `SectionTabs`, Slate `#111827` channel rail with clean hover/active states, refined split notes viewer, file vault `KpiCard`s, inline dismissible download banners (zero `alert()`) |
| **Tax Compliance / eTIMS** (`EtimsView.tsx`) | Flat tab strip (non-scrollable on mobile), plain cards, pill-filter bar | Visual-only redesign: `PageHeader`, `KpiCard`s, scrollable underline `SectionTabs`, outbox queue status `DonutChart`, `enterprise-table` outbox/credit notes/3-way reconciliation, clean config & QR modals. All handlers, payloads, endpoints, and air-gap lock unchanged |
| **System Governance** (`AuditLogsView.tsx`, `RbacMatrixView.tsx`, `Phase8HardeningView.tsx`, `ForbiddenNotice.tsx`) | Static dot before heading, `border-l-3` active RBAC row, raw dark table headers | `PageHeader`, `KpiCard`s, `Surface`, `SectionTabs`, `enterprise-table`, clean sticky RBAC column without left stripe, refined JSON diff modal, acceptance gate accordion, cohesive 403 barrier card |

---

## 3. Code-Quality Delta Checks

- `alert(` / `window.alert` / `window.open` inside `src/components/`: **0 occurrences** (down from 4 across `InvoicesView.tsx`, `CollaborationView.tsx`, `WorkspaceFilesView.tsx`).
- `animate-ping` decorative pulsing dots inside `src/components/`: **0 occurrences**.
- Thick left accent borders (`border-l-3` / `border-l-4`) inside `src/components/`: **0 occurrences**.
- `npm run build` (`vite build`): **PASS**.
- `npm run lint` (`tsc --noEmit`): **PASS**.
- `npm test` (5 Mandatory Acceptance Gates): **5/5 gates, 19/19 assertions PASS**.

---

## 4. Pending Live Screenshot Matrix

Because Playwright / Chromium are unavailable in this container, genuine paired before/after PNGs must be captured by OpenCode on the real branch across these target viewports:
- `1920 × 1080` (Large desktop)
- `1440 × 900` (Desktop)
- `1366 × 768` (Laptop)
- `1024 × 768` (Tablet landscape)
- `768 × 1024` (Tablet portrait)
- `390 × 844` (Standard mobile)
- `320 × 720` (Minimum width)

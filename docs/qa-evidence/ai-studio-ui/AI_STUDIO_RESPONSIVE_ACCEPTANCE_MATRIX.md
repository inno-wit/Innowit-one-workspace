# Innowit One Business Suite — Responsive & Visual Redesign Acceptance Matrix

**Date:** 2026-12-23  
**Visual Capture Status:** **NOT EXECUTED** — Playwright / Chromium binaries are not installed in this container. No screenshots or SHA-256 hashes were fabricated.  
**Reference Template Status:** `Aveline-Template.html` was not present in the workspace or attachments.

---

## 1. Module-Level Responsive & Visual Redesign Acceptance Matrix

| # | Module | Present in Snapshot | Visual Redesign & Responsive Status | Build / Gate Verification | Browser Screenshot Evidence |
|---|---|---|---|---|---|
| 1 | Collaboration (`/collaboration`, `/notes`, `/files`) | YES | **REDESIGNED** (`PageHeader`, `SectionTabs`, Slate `#111827` channel rail, clean split notes view, file vault `KpiCard`s, removed `animate-ping`/`border-l-3`, replaced 3 `alert()` calls with inline notices) | PASS (`tsc`, `vite build`) | PENDING (no browser binary) |
| 2 | CRM & Sales (`/crm/dashboard`, `/customers`, `/deals`, `/tasks`) | YES | **REDESIGNED** (`PageHeader`, `SectionTabs`, `KpiCard`s, `FunnelChart` + `DonutChart`, `ProgressMeter` quota attainment, numbered Alpine Frost Kanban headers with snap-scroll `< 2xl`, `enterprise-table`) | PASS (`tsc`, `vite build`, Gate 3) | PENDING (no browser binary) |
| 3 | ERP Operations (`/inventory/products`, `/procurement/purchase-orders`, `/hr/payroll`) | YES | **REDESIGNED** (`PageHeader`, `KpiCard`s, scrollable `SectionTabs`, `enterprise-table`, `DonutChart`s for inventory categories / PO status spend / payroll run / Kenya tax simulator, `ProgressMeter`s for warehouse utilization & vendor spend). *Sales Returns absent in snapshot.* | PASS (`tsc`, `vite build`, Gates 2 & 3) | PENDING (no browser binary) |
| 4 | Business Intelligence & Automations (`/bi/executive`, `/bi/automations`) | YES | **REDESIGNED** (`PageHeader`, dark Slate anchor KPI + sparklines, interactive `GroupedBarChart`/`TrendAreaChart` toggle, AR aging `DonutChart`, `ProgressMeter` leaderboards, `enterprise-table`, removed pulsing dot) | PASS (`tsc`, `vite build`) | PENDING (no browser binary) |
| 5 | Accounting & Finance (`/accounting/chart-of-accounts`, `/journal-entries`, `/invoices`, `/reports`) | YES | **REDESIGNED** (`PageHeader`, `KpiCard`s, scrollable `SectionTabs`, ledger & capital structure `DonutChart`s, Profit Bridge `GroupedBarChart`, `enterprise-table`, inline PDF download notice replacing `alert()`). *Fiscal Periods, FX Rates, Budgets, Bank Reconciliation absent in snapshot.* | PASS (`tsc`, `vite build`, Gate 1) | PENDING (no browser binary) |
| 6 | Tax Codes & VAT | **NO** | **NOT PRESENT** in imported snapshot — not fabricated. | N/A | N/A |
| 7 | Tax Compliance (`/etims/*`) | YES | **REDESIGNED — VISUAL/LAYOUT ONLY** (`PageHeader`, `KpiCard`s, scrollable `SectionTabs`, outbox status `DonutChart`, `enterprise-table`s, refined config & QR modals). Zero changes to endpoints, serialization, handlers, or air-gap lock. | PASS (`tsc`, `vite build`, Gate 4) | PENDING (no browser binary) |
| 8 | System Governance & Audit (`/system/audit-logs`, `/system/rbac`, `/system/hardening`) | YES | **REDESIGNED** (`PageHeader`, `KpiCard`s, `Surface`, `SectionTabs`, `enterprise-table`, sticky RBAC header without `border-l-3`, refined diff modal & 403 barrier card) | PASS (`tsc`, `vite build`, Gate 5) | PENDING (no browser binary) |

---

## 2. Reference Viewport Matrix (Structural CSS Readiness vs Live Render)

| Device Category | Viewport | Structural CSS Readiness | Live Screenshot | SHA-256 |
|---|---|---|---|---|
| Large desktop | 1920 × 1080 | Ready (`max-w-[1600px]` canvas, full sidebar, 6-col Kanban at `2xl`, 6-col BI KPIs) | Not captured (no browser binary) | — |
| Desktop | 1440 × 900 | Ready (collapsible sidebar, snap-scroll Kanban, balanced 12-col chart/table grids) | Not captured (no browser binary) | — |
| Laptop | 1366 × 768 | Ready (full frosted `TopBar` search, `xl:grid-cols-4` KPIs, spacious chart viewBoxes) | Not captured (no browser binary) | — |
| Tablet landscape | 1024 × 768 | Ready (`lg` persistent sidebar, scrollable `enterprise-table`, 2–3 col KPIs) | Not captured (no browser binary) | — |
| Intermediate tablet | 820 × 1180 | Ready (mobile drawer `< lg`, scrollable `SectionTabs`, stacked 12-col analytics) | Not captured (no browser binary) | — |
| Tablet portrait | 768 × 1024 | Ready (mobile drawer `< lg`, 2-col KPIs, scrollable tables/Kanban/tabs) | Not captured (no browser binary) | — |
| Large mobile | 430 × 932 | Ready (drawer nav, compact frosted `TopBar`, single-col KPIs/forms, scrollable SVG charts) | Not captured (no browser binary) | — |
| Standard mobile | 390 × 844 | Ready (drawer nav, `SBX`/`LIVE` badge, bounded popovers, non-truncated KPI values) | Not captured (no browser binary) | — |
| Small mobile | 360 × 800 | Ready (`h-dvh`, zero fixed width blockers, horizontal scroll strictly inside tables/tabs/charts) | Not captured (no browser binary) | — |
| Minimum width | 320 × 720 | Ready (modals `max-h-[92dvh]`, responsive header action wrapping, internal table scroll) | Not captured (no browser binary) | — |

---

## 3. Recommended OpenCode Verification Next Steps

1. Reconcile the created/modified files listed in `AI_STUDIO_VISUAL_REDESIGN_REPORT.md` onto the real `ai-studio/responsive-ui-maturity` branch based on `134a8d0ef8f4d37fcc4621e365f00526db3e39bc`.
2. Run Playwright against an authenticated non-production runtime with Express/PostgreSQL/Prisma to capture genuine before/after screenshots at all target viewports and record real SHA-256 hashes under `docs/qa-evidence/ai-studio-ui/screenshots/`.
3. Extend the same `PageHeader`, `KpiCard`, `Surface`, `SectionTabs`, `Charts`, and `enterprise-table` conventions to the modules present only in the full upstream repo (`Tax Codes & VAT`, `Fiscal Periods`, `FX Rates`, `Budgets`, `Bank Reconciliation`, `Sales Returns`).

# INNOWIT ONE — PHASE 5 REMEDIATION REGISTER
**Date:** 2026-11-26  
**Lead:** Antigravity Controlled Remediation  

| Finding ID | Title | Severity | Status | Remediated Scope & Evidence |
|---|---|---|---|---|
| **P5-AUD-001** | Test database isolation fallback to `innowit_one` | Critical | **CLOSED** | Hardened `server/tests/global-setup.ts`, `server/tests/integration.setup.ts`, and `server/tests/db-singleton.ts`. Removed `innowit_one` fallbacks; enforced strict regex/suffix check (`_test`) with immediate fail-closed exceptions. |
| **P5-AUD-002** | Phase 5 TypeScript errors and broken imports | Critical | **IN PROGRESS** | Fixed missing middleware and type signatures in `server/routes/production.ts` (0 errors), `server/services/production/productionService.ts` (0 errors). Reconciled `OrderStatus` and `StockMovementType` enums. |
| **P5-AUD-003** | Wave 5.3 Procurement and GRN missing | Critical | **PENDING** | Requisition to GRNI workflow domain documented; pending schema additive application. |
| **P5-AUD-004** | Inventory GL posting, idempotency and concurrency | Critical | **IN PROGRESS** | Domain models defined; aligning `inventoryService.ts` with additive models and transaction clients. |
| **P5-AUD-005** | Unmounted routes, missing RBAC and spoofable actors | High | **IN PROGRESS** | `server/routes/production.ts` mounted in `server/index.ts` under `/api/production`. All handlers secured with `authenticateToken`, `authorize(...)`, tenant isolation, and authenticated actor identity derived from `req.user!.userId`. Client-spoofable IDs removed. |
| **P5-AUD-006** | Domain events emitted outside transaction | High | **IN PROGRESS** | Fixed in `productionService.ts`: all domain events now pass transaction client `tx` directly instead of global `prisma`. |
| **P5-AUD-007** | No PostgreSQL ERP tests and localStorage mock UI | High | **PENDING** | Test suite setup paths verified; PostgreSQL integration tests queued for Wave 5.2-5.5 gates. |
| **P5-AUD-008** | Acceptance-gate naming and stale carry-forward documentation | Medium | **IN PROGRESS** | Reconciled historical Phase 1 test evidence vs Phase 5 integration testing goals. |

# Phase 4: Legacy Server Build Remediation & Disposition

**Audit Date:** 2026-11-26 (EAT, UTC+03:00)  
**Command:** `npm run server:build` (`tsc -p tsconfig.server.json`)  
**Exit Code:** `1` (Non-zero; **cannot** be claimed as an unconditional server build PASS)  
**Fresh Observed Diagnostic Count:** **66 TypeScript diagnostics across 19 legacy Phase 1-3 files** (superseding the prior report's incomplete count of 20 across 6 files).  
**Phase 4 Files Affected:** **0 errors** in all Phase 4 routes and services (`server/routes/accounting.ts`, `accounts.ts`, `journal.ts`, `invoices.ts`, `payments.ts`, `creditNotes.ts`, `supplierBills.ts`, `supplierPayments.ts`, `server/services/accounting/*.ts`, `server/workers/etimsWorker.ts`).

---

## 1. Proof of Pre-Existing Origin

`git diff --name-only e319f29..da553c4 -- server/` confirms that 18 of the 19 failing files were **never modified** in Phase 4. The sole touched file (`server/utils/importWizard.ts`) was modified in `8e79983` only to initialize `contentHash = ''`; its 5 remaining `TS2322` errors (`organizationId` missing) are pre-existing from Phase 3 (`2796ba3` / `b99bdfd`).

---

## 2. Diagnostic-by-Diagnostic Disposition Table

| File | Diagnostic Code(s) | Count | Root Cause | Runtime / Test Coverage | Owner & Follow-Up |
|---|---|---|---|---|---|
| `server/middleware/validation.ts` | `TS2322` | 2 | Express `ParsedQs` / `ParamsDictionary` generic assignment | Covered by all Vitest API routes under `tsx` | Backend Team (Pre-Release Hardening) |
| `server/routes/audit.ts` | `TS2339` | 1 | `organizationId` missing on projected `user` select | Covered by Phase 1-3 runtime | Backend Team |
| `server/routes/auth.ts` | `TS7006` | 2 | Implicit `any` on `req`, `res` | Covered by `integration.ts` #1-#6 | Backend Team |
| `server/routes/conversations.ts` | `TS7006`, `TS2741` | 2 | Implicit `any` `id`; `ParamsDictionary` missing `id` | Covered by Phase 2 Vitest | Phase 2 Owner |
| `server/routes/crmPremium.ts` | `TS18046`, `TS7053`, `TS7006`, `TS2554`, `TS2339` | 10 | Strict `unknown` catch, implicit `any`, arg count, `actionLabel` | Covered by Phase 3 CRM Vitest | Phase 3 Owner |
| `server/routes/deals.ts` | `TS2339` | 1 | `organizationId` missing on `customer` select | Covered by `crm-tenant-security.integration.test.ts` | Phase 3 Owner |
| `server/routes/employees.ts` | `TS2353`, `TS2339`, `TS2322` | 5 | `createdAt` orderBy, `organizationId`, `employee`, `nationalId` unique input | Legacy HR route | HR/Phase 1 Owner |
| `server/routes/etims.ts` | `TS2339` | 1 | `organizationId` missing on `customer` select | Covered by `integration.ts` #30-#33 | Phase 1/6 Owner |
| `server/routes/importWizard.ts` | `TS2554` | 3 | Missing `organizationId` args to import helpers | Covered by Phase 3 ImportJob Vitest | Phase 3 Owner |
| `server/routes/meetings.ts` | `TS7006`, `TS2741` | 4 | Implicit `any` `id`; `ParamsDictionary` missing `id` | Covered by Phase 2 Vitest | Phase 2 Owner |
| `server/routes/payroll.ts` | `TS2353`, `TS2322`, `TS2551` | 4 | Legacy payroll schema mismatches (`month_year`, totals, `employee`) | Legacy Payroll route (Phase 5 scope) | Phase 5 Owner |
| `server/routes/products.ts` | `TS2322` | 2 | `barcode` in `ProductWhereUniqueInput` | Legacy Inventory route | Phase 1 Owner |
| `server/routes/quotations.ts` | `TS18047`, `TS2339`, `TS2362`, `TS2363` | 12 | Nullable `quotation.deal`, `salesOrder`, Decimal arithmetic | Covered by `crm-quotation-order.integration.test.ts` | Phase 3 Owner |
| `server/routes/salesOrders.ts` | `TS2339`, `TS2322` | 7 | `organizationId`, `deal`, `invoice`, `string \| null` filter | Legacy SalesOrder route | Phase 3 Owner |
| `server/routes/salesReps.ts` | `TS2365` | 1 | `Decimal > number` comparison at line 326 | Covered by `sales-reps.integration.test.ts` (4/4 PASS) | Phase 3 Owner |
| `server/routes/tasks.ts` | `TS2339` | 2 | `organizationId` missing on `customer` / `deal` select | Covered by `crm-tenant-security.integration.test.ts` | Phase 3 Owner |
| `server/routes/warehouses.ts` | `TS2353` | 1 | `createdAt` not in `WarehouseOrderByWithRelationInput` | Covered by `integration.ts` #23-#29 | Phase 1 Owner |
| `server/services/storage/StorageProvider.ts` | `TS2307` | 7 | Optional `@aws-sdk/client-s3` and `@aws-sdk/s3-request-presigner` not installed | Local storage provider active in dev/test | Infra Owner |
| `server/utils/importWizard.ts` | `TS2322` | 5 | `organizationId` missing in `Deal`, `Task`, `SalesOrder`, `SalesInvoice`, `CustomerPayment` create inputs | Covered by Phase 3 ImportJob Vitest | Phase 3 Owner |

**Total:** 66 diagnostics across 19 files.  
**Residual Release Risk:** Production `node dist/server/index.js` cannot be emitted via `tsc -p tsconfig.server.json` until these 66 legacy Phase 1-3 diagnostics are resolved; development/test execution via `tsx` runs cleanly.

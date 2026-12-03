# PHASE 8: INTEGRATION TEST RECONCILIATION & CLASSIFICATION

**Project:** Innowit One  
**Milestone:** Phase 8  
**Date:** 2026-12-03  
**Database Target:** `innowit_one_phase5_test` (via `.env.test`; production `innowit_one` untouched)  
**Status:** **INDEPENDENTLY VERIFIED**

---

## 1. Suite Count Reconciliation (`419/431` vs `434/434` vs `435/435`)

1. **Pre-Remediation Baseline Run (without `RUN_PG_CONCURRENCY=1`):**
   - Command: `npx vitest run` (with `.env.test` loaded)
   - Result: `29 passed | 1 skipped (30)` files; `419 passed | 12 skipped | 0 failed (431)` tests.
   - Explanation: The `12` non-passing tests were **skipped**, not failed. They are `PG-01..PG-12` in `server/tests/phase5-idempotency-concurrency.integration.test.ts`, which explicitly require `process.env.RUN_PG_CONCURRENCY === '1'` (line 111). The baseline run did not exercise PostgreSQL concurrency.
2. **Initial Post-Remediation Run (with `RUN_PG_CONCURRENCY=1`, 3 CSP tests):**
   - Result: `31 passed (31)` files; `434 passed | 0 skipped | 0 failed` (`431 + 3` new CSP tests).
3. **Final Post-Audit Run (with `RUN_PG_CONCURRENCY=1`, 4 CSP tests):**
   - Command: `Get-Content .env.test ...; $env:RUN_PG_CONCURRENCY='1'; npx vitest run`
   - Result: `31 passed (31)` files; `435 passed | 0 skipped | 0 failed (435)` (`92.13s`).

---

## 2. Individual Classification of `PG-01` through `PG-12`

Source file: `server/tests/phase5-idempotency-concurrency.integration.test.ts`  
Gate condition: `process.env.RUN_PG_CONCURRENCY === '1'`

| ID | Test Case | Baseline (`RUN_PG_CONCURRENCY` unset) | Concurrency-Enabled (`RUN_PG_CONCURRENCY=1`) | Classification |
|---|---|---|---|---|
| PG-01 | Shipment sequential replay returns one logical shipment and one stock issue | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-02 | Shipment concurrent replay creates exactly one shipment across independent transactions | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-03 | Shipment same key with a materially different payload returns 409 IDEMPOTENCY_CONFLICT | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-04 | Failed shipment leaves no partial shipment, stock, AR or GL state and a retry succeeds once | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-05 | Shipment replay creates no duplicate AR invoice or journal entry | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-06 | ThreeWayMatch concurrent replay creates one logical match with no duplicate AP or GL effect | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-07 | ThreeWayMatch cannot retrieve, reuse or expose another organization match | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-08 | ThreeWayMatch same identity with a different semantic outcome returns a controlled conflict | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-09 | Concurrent reservations cannot oversell and reserved totals reconcile | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-10 | Inventory adjustment rollback leaves no partial movement, inventory or journal | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-11 | GRN rollback leaves no partial receipt, stock, AP or GL effect | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |
| PG-12 | Production completion rollback leaves no partial output, stock or journal | Skipped | **PASS** | `ENVIRONMENT-RELATED` (opt-in flag) |

**Conclusion:** Zero introduced regressions among the 12 non-passing baseline tests. All 12 pass when `RUN_PG_CONCURRENCY=1` is set against `innowit_one_phase5_test`.

# Phase 5 Stage E3A.1 Remediation Register

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  

---

## Six Findings from Antigravity Re-Review

| ID | Severity | Finding | Workstream | Status | Evidence |
|----|----------|---------|------------|--------|----------|
| E3A1-01 | Blocker | StockMovement Organization FK does not prove its Warehouse belongs to that Organization | E3A1-1 Tenant Integrity | IN_PROGRESS | |
| E3A1-02 | Blocker | Both transfer legs reuse same `(organizationId, idempotencyKey)` under unique constraint | E3A1-2 Transfer Identity | IN_PROGRESS | |
| E3A1-03 | High | E3B approval request has stale partial indexes, stale ThreeWayMatch rollback note, omits concurrency flag | E3A1-4 Doc Sync | PENDING | |
| E3A1-04 | High | PG-02, PG-06, PG-09 lack deterministic barrier synchronization; PG-05 bypasses actual invoice posting | E3A1-5 PG Test Corrections | PENDING | |
| E3A1-05 | High | P2002 recovery exists in documents but not implemented at transaction-owning source boundary | E3A1-3 P2002 Recovery | IN_PROGRESS | |
| E3A1-06 | High | Canonical payload design omits transfer identity and material fields; one helper mutates arrays | E3A1-3 Canonical Payload | IN_PROGRESS | |

---

## Workstream Dependency Chain

```
E3A1-0 Baseline/Backup (COMPLETED)
    |
    v
E3A1-1 StockMovement Tenant Integrity (E3A1-01)
    |
    v
E3A1-2 Transfer Operation Identity (E3A1-02)
    |
    v
E3A1-3 P2002 Recovery + Canonical Payload (E3A1-05, E3A1-06)
    |
    v
E3A1-4 Document/Migration Synchronization (E3A1-03)
    |
    v
E3A1-5 PostgreSQL Test Corrections (E3A1-04)
    |
    v
E3A1-6 Safe Static/Unit Verification
    |
    v
E3A1-7 Closeout + Antigravity Handoff
```

---

## E3A1-01: StockMovement Tenant Integrity

**Root Cause:** `StockMovement.organizationId` FK to `Organization(id)` only proves the organization exists. It does not enforce that `StockMovement.warehouseId` references a `Warehouse` whose `branch.organizationId` equals `StockMovement.organizationId`.

**Current State:**
- `StockMovement` has no `organizationId` in current schema (added in migration draft)
- Migration draft backfills `organizationId` from `Warehouse -> Branch -> Organization`
- No database-level constraint prevents `StockMovement.organizationId` from disagreeing with `Warehouse.branch.organizationId`

**Required Design (from Master Prompt §6.2):**
Evaluate two approaches:
- **Approach A:** Composite relational foreign keys (denormalize `organizationId` onto `Warehouse` and `StockMovement`, create composite unique targets)
- **Approach B:** Database trigger enforcement (PostgreSQL trigger verifying `Warehouse -> Branch -> Organization` ownership)

**Decision Criteria:** Database enforcement strength, Prisma compatibility, race conditions, parent ownership changes, backfill safety, testability, migration complexity, performance, maintainability.

**Deliverables:**
- `PHASE-5-STAGE-E3A1-TENANT-INTEGRITY-DESIGN.md` — Selected design with rationale
- Updated Prisma schema draft in `PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md`
- Updated migration SQL with correct constraints/trigger

---

## E3A1-02: Transfer Operation Identity

**Root Cause:** `transferStock` creates two `StockMovement` rows (`TRANSFER_OUT` at source, `TRANSFER_IN` at destination) in the same `organizationId`. Both assigned same `idempotencyKey` under `@@unique([organizationId, idempotencyKey])` → second leg collides with first.

**Additional Defect:** Replay returns `{ outMovement: existing, inMovement: existing }` — returns OUT movement as both legs instead of reconstructing both actual movements.

**Required Design (from Master Prompt §7.2):**
- Parent logical transfer/idempotency record (e.g., `InventoryTransfer` / `StockTransferOperation`)
- Parent owns: `organizationId`, caller `idempotencyKey`, canonical payload hash/version, source/destination warehouse, status, completed result metadata
- Tenant-scoped unique on parent: `@@unique([organizationId, idempotencyKey])`
- Child movements reference parent with distinct identities
- Support multi-line transfers (transfer line model if needed)
- Unique movement-leg identity such as `(transferLineId, movementType)`

**Required Behavior (§7.4):**
1. First request creates logical transfer + all movement legs atomically
2. Same org/key/same payload → returns existing transfer result with distinct `outMovement` and `inMovement`
3. Same org/key/different payload → `409 IDEMPOTENCY_CONFLICT`
4. Different orgs can use same key independently
5. No duplicate stock/cost/event effects
6. Failure during either leg rolls back entire transfer
7. Unique conflict recovery is transaction-safe

**Deliverables:**
- `PHASE-5-STAGE-E3A1-TRANSFER-IDEMPOTENCY-DESIGN.md` — Parent/child design with replay shape
- Updated Prisma schema with transfer parent/line/child models
- Updated `inventoryService.ts` transfer logic

---

## E3A1-05: P2002 Recovery at Transaction-Owning Boundary

**Root Cause:** Documents describe P2002 recovery in new `prisma.$transaction` after rollback, but source services accept caller-owned `Prisma.TransactionClient`. After unique violation aborts the PostgreSQL transaction, a service cannot safely query through that same `tx`.

**Current State:** `APPLICATION-CHANGES.md` §2.2 documents recovery pattern but no source implementation exists.

**Required Architecture (§8.2):**
1. Service performs operation inside caller-owned transaction
2. Expected unique idempotency violation propagates out of failed transaction
3. Outer transaction promise rejects; database transaction rolls back
4. Only after rollback complete does transaction-owning wrapper catch expected constraint violation
5. Recovery opens new root-client transaction or uses valid non-aborted root client
6. Recovery loads existing idempotency/business result scoped by organization and operation
7. Resource ownership verified
8. Canonical payload matches → return original logical result
9. Payload differs → return `409 IDEMPOTENCY_CONFLICT`
10. No valid existing result → rethrow original error or controlled retryable error

**Constraint-Specific Handling (§8.3):**
- Identify exact expected unique constraint by stable constraint name/target
- Re-throw unrelated P2002 errors
- Do not swallow all `PrismaClientKnownRequestError`
- Distinguish expected idempotency conflicts from unrelated unique violations, serialization failures, deadlocks, connection errors
- Define bounded retry behavior only where appropriate
- Do not retry transaction that produced external side effects outside transaction
- Domain events remain transactionally coupled or use existing after-commit/outbox mechanism

**Source Audit Required (§8.4):** Trace callers of `shipSalesOrder`, `createStockMovement`, `transferStock`, `reserveStock`, `runThreeWayMatch` to identify actual transaction-owning route/service/use-case wrapper.

**Deliverables:**
- `PHASE-5-STAGE-E3A1-P2002-RECOVERY-DESIGN.md` — Transaction boundaries, constraint classification, rollback-before-recovery, payload comparison
- Source changes in affected services (or `BLOCKED — SOURCE TRANSACTION BOUNDARY REQUIRES REVIEW` if architecture cannot support)

---

## E3A1-06: Canonical Payload Identity and Immutability

**Root Cause:** No `canonicalizeTransferPayload` helper; mutable `.sort()` on `serialNumbers`; object literal property-order assumptions; missing material fields in Shipment and StockMovement comparison.

**Required (§9):**
Deterministic canonical payload helpers for:
- Shipment (`shipSalesOrder`)
- Single StockMovement creation (`createStockMovement`)
- Transfer operation (`transferStock`)
- Reservation request (`reserveStock`)
- ThreeWayMatch (`runThreeWayMatch`)

**Requirements:**
1. Do not mutate caller arrays/objects
2. Normalize `Decimal` values by numeric value, not reference/display formatting
3. Normalize product/line sets deterministically without losing duplicate-line semantics
4. Sort copies, never input arrays in place
5. Normalize omitted/default values consistently
6. Define date/time serialization explicitly
7. Define Unicode/string/key normalization where relevant
8. Use deterministic sorted-key object serialization
9. Include payload schema/version marker
10. Use existing trusted hash library if hashing needed
11. Do not treat hash as tenant authorization
12. Add unit tests for field sensitivity, immutability, normalization

**Deliverables:**
- Canonical helper implementations (new module or in existing service files)
- Unit tests covering all requirements
- Updated `PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` with correct helpers

---

## E3A1-03: Document and Migration Synchronization

**Files to Synchronize:**
1. `PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` — Remove stale `WHERE "idempotencyKey" IS NOT NULL` partial-index statements; replace stale ThreeWayMatch rollback; include `RUN_PG_CONCURRENCY=1`
2. `PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md` — Correct StockMovement org enforcement; correct transfer parent/child; explain why two legs cannot share key; define replay result shape; add canonical transfer payload; include P2002 transaction-boundary behavior
3. `PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md` — Align StockMovement org enforcement DDL; include transfer parent/child constraints/FKs; include uniqueness/backfill compatibility; include `DO $$ ... RAISE EXCEPTION ... $$` guard; keep preflight NOT EXECUTED
4. `PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md` — Add canonical transfer payload helper; correct missing fields and array mutation; document transaction owner and P2002 recovery after rollback; clarify implemented vs planned
5. `PHASE-5-STAGE-E3A-POSTGRES-TEST-PLAN.md` — Match actual test file/names/assertions; make PG-02/06/09 deterministic barrier tests; make PG-05 exercise real posting path; include exact PowerShell command; keep tests PREPARED-NOT-EXECUTED
6. `PHASE-5-STAGE-E3A-CLOSEOUT.md` — Remove stale partial-index references; distinguish SOURCE VERIFIED from RUNTIME NOT VERIFIED; reference E3A.1 remediation for six findings; record no DB access
7. `PHASE-5-STAGE-E3A-TEARDOWN-CORRECTION.md` — Correct stale "will be applied during E3B" wording; preserve SOURCE VERIFIED — RUNTIME NOT VERIFIED distinction

**Deliverable:** `PHASE-5-STAGE-E3A1-DOCUMENT-CONSISTENCY.md` — List of all docs updated and stale snippets corrected

---

## E3A1-04: PostgreSQL Test Corrections

**Target:** `server/tests/phase5-idempotency-concurrency.integration.test.ts`

**PG-02, PG-06, PG-09 — Deterministic Barriers:**
- Use genuinely independent Prisma transactions/connections (`prismaA` / `prismaB`)
- Establish synchronization barrier so all competing workers ready immediately before contested operation
- Do not rely on timing sleeps alone
- Add bounded timeout to avoid hung test
- Ensure failed worker releases/rejects barrier so others don't hang
- Verify two transaction workers use distinct PostgreSQL backend connections (inspect `pg_backend_pid()`)
- Avoid test design that serializes both operations before the race
- Assert final persisted state and exact logical effect counts
- Handle expected P2002/conditional-update outcomes explicitly

**PG-05 — Real Invoice Posting Path:**
- Existing test directly creates `SalesInvoice` — does not prove production invoice-posting path
- Locate `postInvoiceFromShipment` or correct production orchestrator
- Invoke actual posting service/workflow
- Required: first shipment/posting creates expected AR invoice and journal; replay does not post second invoice/journal; references correct; journal balanced; posting failure rolls back per transaction architecture

**Deliverables:**
- Updated test file with deterministic barriers
- Updated test file with real invoice posting path
- Updated `PHASE-5-STAGE-E3A1-POSTGRES-TEST-PLAN.md`

---

## E3A1-6: Safe Static/Unit Verification

**Permitted Checks (after confirming local/static execution):**
- `npx prisma validate`
- `npx prisma generate` (if local-only and required)
- `npx tsc --noEmit -p tsconfig.server.json`
- Standalone strict `tsc --ignoreConfig --module ES2022` for modified/new test files
- DB-free unit suites (`r2`, `r3`, `r4`, `db-safety`, canonical-payload suites)
- Static diff/source inspections

**Not Permitted:**
- `phase5-integration.test.ts`
- `phase5-idempotency-concurrency.integration.test.ts`
- Any DB integration suite
- Preflight 3.2
- Any migration command
- Any cleanup operation

**PG Tests:** Must remain explicitly `PREPARED — NOT EXECUTED`

**Deliverable:** `PHASE-5-STAGE-E3A1-TEST-EVIDENCE.md` — Exact commands and results

---

## E3A1-7: Closeout and Antigravity Handoff

**Required Artifacts for Antigravity Re-Review:**
1. E3A.1 Closeout
2. Tenant-integrity design
3. Transfer-idempotency design
4. P2002 recovery design
5. Revised migration proposal and updated E3B approval request
6. PG test plan and test file
7. Document consistency report
8. Safe test/typecheck evidence
9. Git inventory and backup manifest

**Antigravity Will Review:**
1. Database-enforced StockMovement/Warehouse ownership
2. Transfer parent/child cardinality and unique constraint behavior
3. P2002 transaction ownership and recovery
4. Canonical payload completeness/immutability
5. E3B document/migration consistency
6. PG-02/06/09 deterministic barriers
7. PG-05 actual invoice posting
8. All twelve tests and teardown source
9. Git/backup integrity and scope

---

## Status Tracking

| Workstream | Status | Started | Completed | Blockers |
|------------|--------|---------|-----------|----------|
| E3A1-0 Baseline/Backup | COMPLETED | 2026-11-30 | 2026-11-30 | None |
| E3A1-1 Tenant Integrity | IN_PROGRESS | 2026-11-30 | — | Design decision required |
| E3A1-2 Transfer Identity | IN_PROGRESS | 2026-11-30 | — | Depends on E3A1-1 |
| E3A1-3 P2002 + Canonical | PENDING | — | — | Depends on E3A1-1, E3A1-2 |
| E3A1-4 Doc Sync | PENDING | — | — | Depends on E3A1-1 through E3A1-3 |
| E3A1-5 PG Test Corrections | PENDING | — | — | Depends on E3A1-1 through E3A1-4 |
| E3A1-6 Safe Verification | PENDING | — | — | Depends on E3A1-1 through E3A1-5 |
| E3A1-7 Closeout/Handoff | PENDING | — | — | All prior |

---

## Circuit Breaker Log

| Timestamp | Trigger | Action Taken | Resolution |
|-----------|---------|--------------|------------|
| — | — | — | — |
# Phase 5 Stage E3A.1 Baseline

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build` (tracking `innowit/work/innowit-one-build` [ahead 5])  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051` (Stage B recovery reference — VERIFIED as current HEAD)  
**Date:** 2026-11-30  
**Authorization:** Stage E3A.1 targeted correction only (E3A1-01 through E3A1-06)  
**Boundary:** No database connection, no preflight execution, no migration application, no Wave 5.6+ work  

---

## 1. Git State at E3A.1 Start

```bash
# Branch and HEAD
work/innowit-one-build...innowit/work/innowit-one-build [ahead 5]
HEAD: 28f3bebd976dd6629ded83ad2fdebe4e2ed69051

# Staged changes: 0 files

# Modified tracked files (8):
 M server/routes/sales.ts
 M server/services/accounting/context.ts
 M server/services/inventory/inventoryService.ts
 M server/services/procurement/procurementService.ts
 M server/services/production/productionService.ts
 M server/services/sales/salesService.ts
 M server/tests/phase5-integration.test.ts
 M server/tests/test-db.ts

# Diff total: 8 files changed, 435 insertions(+), 202 deletions(-)

# Untracked files (21):
 REVIEW_REPORT.md
 REVIEW_REPORT_SUMMARY.md
 baseline-diffs.patch
 docs/PHASE-5-STAGE-E3A-ANTIGRAVITY-RE-REVIEW.md
 docs/PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md
 docs/PHASE-5-STAGE-E3A-BASELINE.md
 docs/PHASE-5-STAGE-E3A-CLOSEOUT.md
 docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md
 docs/PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md
 docs/PHASE-5-STAGE-E3A-POSTGRES-TEST-PLAN.md
 docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-BASELINE.md
 docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-CLOSEOUT.md
 docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-REGISTER.md
 docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-TEST-EVIDENCE.md
 docs/PHASE-5-STAGE-E3A-TEARDOWN-CORRECTION.md
 docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md
 server/tests/db-safety.test.ts
 server/tests/phase5-idempotency-concurrency.integration.test.ts
 server/tests/r2-accounting-policy.test.ts
 server/tests/r3-inventory-idempotency-reservation.test.ts
 server/tests/r4-shipment-threewaymatch-idempotency.test.ts
```

---

## 2. Stage B Recovery Reference Verification

- **Commit:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`
- **Message:** `phase5(waves5.2-5.5): Stage B remediation, procurement, sales, production, P5-AUD-001 & PG tests`
- **Status:** Current HEAD, verified available in history
- **Note:** This commit remains a recovery reference — NOT a checkout/reset target

---

## 3. Previous E3A Backup Verification

- **Location:** `C:\Users\thee-keem\Projects\e3a-backup-20261128-152738`
- **Files:** 15 backed-up files + `SHA256SUMS.txt`
- **Verification:** 15/15 SHA256 matches (per Antigravity re-review §3)
- **Status:** Immutable — will NOT be overwritten

---

## 4. New Stage E3A.1 Recovery Backup

- **Location:** `C:\Users\thee-keem\Projects\e3a1-backup-20261130-062253`
- **Files:** 29 files (8 modified tracked + 21 untracked)
- **Manifest:** `SHA256SUMS.txt` (generated 2026-11-30)
- **Checksums:**

```
44B562188A9F4E7D4A945ABA0E575AA33CA20017A17737649CFDFE4418635EC7  baseline-diffs.patch
C2EA0B063FB26D35DC03D51427C52B6080D99BB1A6514054D1F37E3E85609C40  REVIEW_REPORT.md
0B1FE1F356B3224AB5D6369CF616D0D15FB98A054E2735B79EF9536146F06AAD  REVIEW_REPORT_SUMMARY.md
E6DE409024BA7FA50E24BB66A059F3D2131066DAD32CACF2CE97E5F050D01E95  docs/PHASE-5-STAGE-E3A-ANTIGRAVITY-RE-REVIEW.md
5E5C129F3FE450C37261A01249A9414B48E9F03DA3C21EA67E7482412976DBE6  docs/PHASE-5-STAGE-E3A-APPLICATION-CHANGES.md
B236D78FC57695DF7C69672686310A77431AD11176E52FCE5C6137F78243CC04  docs/PHASE-5-STAGE-E3A-BASELINE.md
9F7569BE29DD3CBABDF462E2DABA0BE942912C9EB67897A6E0BBD40CD08D0C24  docs/PHASE-5-STAGE-E3A-CLOSEOUT.md
F958584B2E8156E3467A01CDEE331B7111FBE6824DF35E54D560AFBA5C901020  docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md
31604344D8B14F78EDE366C4BBA90F12EFACEC0A93002BDE58AF5304621C347C  docs/PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md
B9907FB991045E2414532471CFCD9BDB51551E1E463FD7080B707A7B80A369E1  docs/PHASE-5-STAGE-E3A-POSTGRES-TEST-PLAN.md
540B713107C789E12C5DDEA05833E3A4EA130722F9E1C0F11D21B829E3534AB5  docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-BASELINE.md
8423F9279827933BA3117D3929E131D7A4403A6B6014049822900900735BBA42  docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-CLOSEOUT.md
26A0AC0F2223D7762FF4AFC851316477036F6DF859F900986FD95877C93BAB53  docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-REGISTER.md
A10A1476ED371B317038C4F0F60A4DD18E0C5C01F8284328F53857004A0C4243  docs/PHASE-5-STAGE-E3A-RECONSTRUCTED-STAGE-D-TEST-EVIDENCE.md
1DF911CC66B660E9A30B876B8E768A31ED6749CFC81FD44696A697386559A157  docs/PHASE-5-STAGE-E3A-TEARDOWN-CORRECTION.md
C026B759963D07A77B19D779347AA7F7C4FBEF55CC6033FDDCCFE5140D2A54C6  docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md
CEDE453504AE4E596EEB4B90D26E2D5AA0F3FB0E0AD560130970B267298D8BAC  server/routes/sales.ts
F5C258210E2660DF77CBFA88830403C1A0C040FA1224675BED69ED8B5CC2B8C3  server/services/accounting/context.ts
DFB0E3B8E4011F13A97CB47A8A9EB2CD9A0AB5F2BC00C62EE947F67AEDD0F90C  server/services/inventory/inventoryService.ts
1173C61D08AAEA9270BAC455FAA2BB845D56B912C54522E096CD69CFC970300D  server/services/procurement/procurementService.ts
7FFC2BE44703CA99C138BDAABB378AD60CCC3F7BE362C89FA09D2B09334F3AC8  server/services/production/productionService.ts
CC7ADD95C7EA72DDAD09078E6F8AAC71959E8A867390BF52772A030E2DCACF09  server/services/sales/salesService.ts
503C8289802B0F9E8A38D91B541263372CCA9B6D99C2E3A2F268E1C5643E9645  server/tests/db-safety.test.ts
946E7649F404FBB81DA8A4C1513C886095BD96052678DB4C02CDD1C2D1B72F94  server/tests/phase5-idempotency-concurrency.integration.test.ts
8462D04758F3DF645CC0F16560BB2EAF356C287524C1F59DA5F72A6ADD1715EA  server/tests/phase5-integration.test.ts
B1C8FAC59ABDFC17D94C8FF7E7388EDE99408BAA366A8C9614D888123D0CDC16  server/tests/r2-accounting-policy.test.ts
025DDB08339A61B7C1016EA0702881A3BD371C31B9A6F56CA0B05B13E4B4698F  server/tests/r3-inventory-idempotency-reservation.test.ts
257A1B261EEF10B6F0650D3063492F4A8127A6B3C440B064A7D813014E75D84D  server/tests/r4-shipment-threewaymatch-idempotency.test.ts
BB84461578ABD6806408CD6EE5BD0934406FAE5D77D05E0E9CE5D4836D905A67  server/tests/test-db.ts
```

---

## 5. E3A.1 Authorization Boundary (Reiterated)

### Authorized Work
- Inspect full repository state, source, schema, migration drafts, tests, E3A documents
- Edit Phase 5 service code, routes/types, Prisma schema draft, migration draft SQL, integration test source, unit tests, E3A/E3B documents
- Design database-enforced tenant/warehouse consistency mechanism
- Design parent transfer/idempotency operation and child movement identities
- Implement/prepare correct P2002 recovery at transaction-owning boundary
- Add canonical payload normalization and focused unit tests
- Add deterministic concurrency barriers and test real downstream invoice-posting path
- Run only local/static/database-free checks
- Run `npx prisma validate`
- Run `npx prisma generate` only if generator is confirmed local-only
- Run database-free unit tests under poisoned `DATABASE_URL`
- Typecheck changed source and test files
- Update all E3A/E3B design and approval documents for internal consistency
- Create E3A.1 baseline, design, register, test evidence, and closeout artifacts
- Prepare Antigravity's next read-only review handoff

### Absolutely Prohibited
- Connecting to `innowit_one` or `innowit_one_phase5_test` or any database
- Executing preflight query 3.2 or any data query
- Applying, test-applying, or manually executing any migration SQL
- Running `prisma migrate dev`, `prisma migrate deploy`, `prisma db push`, seed, reset, truncate, cleanup, or direct SQL write commands
- Running PG-01 through PG-12 against PostgreSQL
- Running `phase5-integration.test.ts` or any integration suite that can connect to/mutate a database
- Running cleanup helpers such as `cleanGlobalTestData`
- Changing OpenCode router handles/providers
- Rewriting Git history, committing, force-pushing, resetting, cleaning, stashing, or discarding files
- Starting Wave 5.6, Fixed Assets, Projects, Phase 6, Huddles/SFU, desktop multi-client remediation, or unrelated feature work

---

## 6. Six Mandatory Findings to Close (from Antigravity Re-Review)

| ID | Severity | Finding | Required Closure |
|----|----------|---------|------------------|
| E3A1-01 | Blocker | StockMovement Organization FK does not prove its Warehouse belongs to that Organization | Add valid database-enforced Warehouse/Branch/Organization consistency design |
| E3A1-02 | Blocker | Both transfer legs reuse same `(organizationId, idempotencyKey)` under unique constraint | Introduce one logical transfer identity and distinct child movement identity; correct replay |
| E3A1-03 | High | E3B approval request has stale partial indexes, stale ThreeWayMatch rollback note, omits concurrency flag | Synchronize all commands, SQL, and constraint references |
| E3A1-04 | High | PG-02, PG-06, PG-09 lack deterministic barrier synchronization; PG-05 bypasses actual invoice posting | Add independent-transaction barriers and test real invoice-posting path |
| E3A1-05 | High | P2002 recovery exists in documents but not implemented at transaction-owning source boundary | Implement/prepare correct recovery without querying in aborted transaction |
| E3A1-06 | High | Canonical payload design omits transfer identity and material fields; one helper mutates arrays | Complete deterministic, immutable canonicalization and tests |

All six IDs tracked in `PHASE-5-STAGE-E3A1-REMEDIATION-REGISTER.md`.
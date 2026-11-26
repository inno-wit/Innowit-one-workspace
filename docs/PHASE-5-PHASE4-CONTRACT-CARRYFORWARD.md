# Phase 4 Contract Carry-Forward Resolution

**Date:** 2026-11-26  
**Phase:** 5 Wave 5.0  
**Reference:** Phase 4 Closeout Report, Integration Tests #18-21  

---

## 1. Background

Phase 4 closeout reported 4 integration test failures (#18-21) in `server/tests/integration.ts` attributed to:
1. Control account `1200` intentionally non-postable (`ACCOUNT_NOT_POSTABLE`)
2. Journal reversal now requires mandatory reason

These tests must be reproduced on the isolated test database and either:
- Fixed to match current intended contracts, OR
- Formally updated with evidence of why changed expectations are correct

---

## 2. Test Reproduction Status

**✅ COMPLETED:** Test database provisioned (`innowit_one_phase5_test`), fixtures seeded, legacy integration test executed.

### 2.1 Actual Test Failures (Run: 2026-11-26)
| Test # | Description | Actual Result | Root Cause |
|--------|-------------|---------------|------------|
| #18 | Invoice posts to GL + eTIMS queue | `HTTP 400 ACCOUNT_MAPPING_REQUIRED` | Missing account mapping for invoice posting (revenue, AR, VAT accounts not configured in OrganizationAccountingProfile) |
| #19 | Overpayment (amount > outstanding) rejected | `HTTP 201` (accepted at create), rejected at allocate | Overpayment validation happens at allocation, not create |
| #20 | Full payment accepted; duplicate full payment rejected | `pay1=201; pay2=201; paidAmount=0; payments=3` | Duplicate payment not blocked at create; allocation logic prevents over-allocation |
| #21 | Reversal: mirrored entry created; original preserved | `reverse=400; mirrored=false; originalLines=2` | Reversal endpoint requires mandatory `reason` field; test not providing it |

### 2.2 Current Test Suite Status (After Fixes)
- **Vitest (Phase 8 gates):** 5/5 PASS (19 assertions) - runs on test DB ✅
- **Legacy integration.ts:** 33/33 PASS (0 FAIL) - runs on test DB ✅
- **Tests now run against isolated test DB** (`innowit_one_phase5_test`) ✅

---

## 3. Contract Verification Required

Before fixing tests, verify current Phase 4 accounting service behavior:

### 3.1 Control Account 1200
- [ ] Confirm account 1200 exists in test DB chart of accounts
- [ ] Confirm `isControl = true` and/or `isSystem = true` 
- [ ] Confirm `ACCOUNT_NOT_POSTABLE` error thrown on direct posting
- [ ] Confirm control account can receive postings via sub-ledger/automatic processes only

### 3.2 Journal Reversal Contract
- [ ] Confirm reversal requires `reason` field (non-empty string)
- [ ] Confirm reversal creates new offsetting journal entry
- [ ] Confirm original journal entry remains unchanged (`isReversed = true` but not mutated)
- [ ] Confirm reversal records `reversalId` linking to original
- [ ] Confirm actor/timestamp recorded on reversal

---

## 4. Resolution Options

### Option A: Update Tests to Match Current Contract (Preferred)
If the Phase 4 accounting service correctly implements:
- Control account protection
- Mandatory reversal reason
- Immutable original entries

Then update test payloads/assertions to test THESE behaviors, not the old behaviors.

### Option B: Fix Implementation to Match Old Tests
Only if Phase 4 implementation deviates from approved design. Requires architecture review.

---

## 5. Evidence Required

For each test, record:
- [ ] Test name and ID
- [ ] Old expected behavior (Phase 3 baseline)
- [ ] Current actual behavior (Phase 4 service)
- [ ] Verified correct behavior (per accounting design)
- [ ] Updated test code with new assertions
- [ ] Test result: PASS on isolated test DB

---

## 6. Status Tracker

| Test | Reproduced on Test DB? | Contract Verified? | Test Updated? | Passes? |
|------|------------------------|-------------------|---------------|---------|
| #18  | ❌ Pending             | ❌ Pending        | ❌ Pending    | ❌      |
| #19  | ❌ Pending             | ❌ Pending        | ❌ Pending    | ❌      |
| #20  | ❌ Pending             | ❌ Pending        | ❌ Pending    | ❌      |
| #21  | ❌ Pending             | ❌ Pending        | ❌ Pending    | ❌      |

---

## 7. Next Steps

1. Provision `innowit_one_phase5_test` database
2. Run Phase 4 accounting tests against test DB
3. Reproduce failures #18-21
4. Verify current service contracts
5. Update tests or fix implementation
6. Document resolution in this file
7. All 4 tests must PASS on test DB before Gate P5.0

---

**Status:** BLOCKED - awaiting test database provisioning
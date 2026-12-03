# Phase 5 Stage E3A.1 Tenant Integrity Design

**Repository:** `C:\Users\thee-keem\Projects\Innowit-one-workspace`  
**Branch:** `work/innowit-one-build`  
**HEAD:** `28f3bebd976dd6629ded83ad2fdebe4e2ed69051`  
**Date:** 2026-11-30  
**Addresses:** E3A1-01 (Blocker)  

---

## 1. Problem Statement

The current migration draft adds `StockMovement.organizationId` with a foreign key to `Organization(id)`. This proves the organization exists but **does not enforce** that the `StockMovement.warehouseId` references a `Warehouse` whose `branch.organizationId` equals `StockMovement.organizationId`.

A buggy or raw write could associate Org A with a warehouse belonging to Org B, violating tenant isolation at the database level.

**Required Invariant:**
```
StockMovement.organizationId = Warehouse.branch.organizationId
```
Must be enforced at the database level, not only in application code.

---

## 2. Approach Evaluation

### Approach A: Composite Relational Foreign Keys (SELECTED)

**Design:** Fully consistent denormalized organization path through the hierarchy.

**Changes Required:**
1. Add `organizationId` to `Warehouse` (denormalized from `Branch.organizationId`)
2. Enforce `Warehouse (branchId, organizationId)` references `Branch (id, organizationId)` — requires composite unique on `Branch (id, organizationId)`
3. Provide unique target on `Warehouse (id, organizationId)`
4. Enforce `StockMovement (warehouseId, organizationId)` references `Warehouse (id, organizationId)`
5. Ensure Warehouse creation and branch assignment always populate the same organization
6. Ensure branch reassignment cannot create an inconsistent ownership chain
6. Backfill all legacy `Warehouse` rows using `Warehouse.branchId -> Branch.id -> Branch.organizationId`

**Prisma Schema Changes:**
```prisma
model Branch {
  // ... existing fields ...
  // Add composite unique for FK target
  @@unique([id, organizationId], map: "Branch_id_organizationId_key")
}

model Warehouse {
  // ... existing fields ...
  organizationId   String    // NEW: denormalized from branch.organizationId
  
  branch           Branch    @relation(fields: [branchId, organizationId], references: [id, organizationId], onDelete: Restrict)
  // ...
  
  @@unique([id, organizationId], map: "Warehouse_id_organizationId_key")
  @@unique([branchId, code]) // existing
  @@index([branchId])
  @@index([organizationId])
}

model StockMovement {
  // ... existing fields ...
  organizationId   String    // NEW: denormalized for tenant-scoped uniqueness
  
  warehouse        Warehouse @relation(fields: [warehouseId, organizationId], references: [id, organizationId], onDelete: Restrict)
  // ...
  
  @@unique([organizationId, idempotencyKey], map: "StockMovement_organizationId_idempotencyKey_key")
  @@unique([warehouseId, organizationId]) // implicit from FK target
  @@index([productId, warehouseId])
  @@index([timestamp])
  @@index([reservationId])
  @@index([organizationId])
}
```

**Migration SQL:**
```sql
-- 1. Add organizationId to Warehouse with backfill
ALTER TABLE "Warehouse" ADD COLUMN "organizationId" TEXT;

UPDATE "Warehouse" w
SET "organizationId" = b."organizationId"
FROM "Branch" b
WHERE w."branchId" = b.id;

-- Verify no NULLs (preflight)
SELECT COUNT(*) FROM "Warehouse" WHERE "organizationId" IS NULL;

ALTER TABLE "Warehouse" ALTER COLUMN "organizationId" SET NOT NULL;

-- 2. Add composite unique on Branch (id, organizationId) for FK target
-- Branch already has organizationId NOT NULL and unique(organizationId, branchCode)
-- Need unique(id, organizationId) for composite FK
CREATE UNIQUE INDEX "Branch_id_organizationId_key" ON "Branch" (id, "organizationId");

-- 3. Add composite unique on Warehouse (id, organizationId) for FK target
CREATE UNIQUE INDEX "Warehouse_id_organizationId_key" ON "Warehouse" (id, "organizationId");

-- 4. Add composite FK: Warehouse(branchId, organizationId) -> Branch(id, organizationId)
ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_branchId_organizationId_fkey"
  FOREIGN KEY ("branchId", "organizationId") REFERENCES "Branch"(id, "organizationId") ON DELETE RESTRICT;

-- 5. Add FK: Warehouse.organizationId -> Organization(id) (optional, for direct integrity)
ALTER TABLE "Warehouse"
  ADD CONSTRAINT "Warehouse_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

-- 6. Add organizationId to StockMovement (already in migration draft)
-- Backfill from warehouse -> branch -> organization
ALTER TABLE "StockMovement" ADD COLUMN "organizationId" TEXT;

UPDATE "StockMovement" sm
SET "organizationId" = w."organizationId"
FROM "Warehouse" w
WHERE sm."warehouseId" = w.id;

-- Verify no NULLs (preflight)
SELECT COUNT(*) FROM "StockMovement" WHERE "organizationId" IS NULL;

ALTER TABLE "StockMovement" ALTER COLUMN "organizationId" SET NOT NULL;

-- 7. Add composite FK: StockMovement(warehouseId, organizationId) -> Warehouse(id, organizationId)
ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_warehouseId_organizationId_fkey"
  FOREIGN KEY ("warehouseId", "organizationId") REFERENCES "Warehouse"(id, "organizationId") ON DELETE RESTRICT;

-- 8. Add FK: StockMovement.organizationId -> Organization(id)
ALTER TABLE "StockMovement"
  ADD CONSTRAINT "StockMovement_organizationId_fkey"
  FOREIGN KEY ("organizationId") REFERENCES "Organization"(id) ON DELETE RESTRICT;

-- 9. Unique index for idempotency (already in migration draft)
CREATE UNIQUE INDEX "StockMovement_organizationId_idempotencyKey_key" 
  ON "StockMovement" ("organizationId", "idempotencyKey");
```

**Trigger for Branch Reassignment Prevention:**
```sql
-- Prevent Warehouse.branchId change if it would change organizationId
CREATE OR REPLACE FUNCTION prevent_warehouse_branch_org_change()
RETURNS trigger AS $$
BEGIN
  IF OLD."branchId" IS DISTINCT FROM NEW."branchId" THEN
    -- Check if new branch belongs to same organization
    IF (SELECT "organizationId" FROM "Branch" WHERE id = NEW."branchId") IS DISTINCT FROM OLD."organizationId" THEN
      RAISE EXCEPTION 'Warehouse branch reassignment would change organization. Create new warehouse instead.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_warehouse_branch_org_change
  BEFORE UPDATE OF "branchId" ON "Warehouse"
  FOR EACH ROW EXECUTE FUNCTION prevent_warehouse_branch_org_change();
```

**Trigger for Branch.organizationId Change Prevention:**
```sql
-- Prevent Branch.organizationId change if any Warehouse depends on it
CREATE OR REPLACE FUNCTION prevent_branch_org_change_with_warehouses()
RETURNS trigger AS $$
BEGIN
  IF OLD."organizationId" IS DISTINCT FROM NEW."organizationId" THEN
    IF EXISTS (SELECT 1 FROM "Warehouse" WHERE "branchId" = OLD.id) THEN
      RAISE EXCEPTION 'Cannot change Branch organizationId while warehouses exist. Move warehouses first.';
    END IF;
  END IF;
  RETURN NEW;
END;
$$ LANGUAGE plpgsql;

CREATE TRIGGER trg_prevent_branch_org_change_with_warehouses
  BEFORE UPDATE OF "organizationId" ON "Branch"
  FOR EACH ROW EXECUTE FUNCTION prevent_branch_org_change_with_warehouses();
```

---

### Approach B: Database Trigger Enforcement (REJECTED)

**Design:** PostgreSQL trigger on `StockMovement` insert/update verifying `Warehouse -> Branch -> Organization` ownership.

**Why Rejected:**
1. **Insufficient alone:** A `StockMovement`-only trigger cannot prevent parent ownership changes. If `Warehouse.branchId` or `Branch.organizationId` changes later, existing `StockMovement` rows become inconsistent.
2. **Requires coordinated triggers:** Would need triggers on `Warehouse` (prevent branchId change), `Branch` (prevent organizationId change), and `StockMovement` — equivalent complexity to Approach A with less declarative clarity.
3. **Prisma compatibility:** Triggers are invisible to Prisma; composite FKs are expressible in Prisma schema and provide IDE/type safety.
4. **Performance:** Trigger executes row-by-row on every insert/update; composite FK is validated by index lookup.
5. **Maintainability:** FK constraints are self-documenting in schema; triggers are hidden logic.
6. **Migration complexity:** Both require backfill and preflight; Approach A's constraints are standard SQL.

---

## 3. Comparison Matrix

| Criterion | Approach A (Composite FK) | Approach B (Trigger) |
|-----------|---------------------------|----------------------|
| Database enforcement strength | **Strong** — declarative constraints | Strong but fragmented |
| Prisma relation compatibility | **Full** — expressible in schema | None — invisible to Prisma |
| Race conditions / locking | Standard FK locking | Trigger serialization risk |
| Insert/update behavior | Standard FK validation | Trigger execution overhead |
| Parent ownership changes | Prevented by FK/triggers on parent | Requires additional triggers |
| Backfill safety | Standard UPDATE with verification | Same, but no FK safety net |
| Testability | Standard FK violation tests | Trigger-specific tests needed |
| Migration complexity | Moderate (standard ALTER TABLE) | Similar + trigger creation |
| Performance | Index-based, minimal overhead | Per-row function call |
| Long-term maintainability | **High** — declarative, visible | Low — hidden logic |

**Decision:** **Approach A (Composite Relational Foreign Keys) is selected.**

---

## 4. Lifecycle and Update Integrity

### Warehouse Creation
- `Warehouse.organizationId` **must** be set to `Branch.organizationId` at creation
- Enforced by application code and composite FK `Warehouse(branchId, organizationId) -> Branch(id, organizationId)`
- Cannot create Warehouse with mismatched organization

### Branch Reassignment (Warehouse.branchId change)
- **Blocked** by trigger `trg_prevent_warehouse_branch_org_change` if new branch has different `organizationId`
- Business rule: Create new warehouse in target branch instead

### Branch.organizationId Change
- **Blocked** by trigger `trg_prevent_branch_org_change_with_warehouses` if any Warehouse references the Branch
- Business rule: Move all warehouses to another branch first, then change Branch organization

### StockMovement Insert/Update
- `StockMovement.organizationId` validated by composite FK `StockMovement(warehouseId, organizationId) -> Warehouse(id, organizationId)`
- Guarantees `StockMovement.organizationId = Warehouse.organizationId = Branch.organizationId`

---

## 5. Backfill and Preflight Requirements

### Warehouse Backfill
```sql
UPDATE "Warehouse" w
SET "organizationId" = b."organizationId"
FROM "Branch" b
WHERE w."branchId" = b.id;
```
- **Preflight:** `SELECT COUNT(*) FROM "Warehouse" WHERE "organizationId" IS NULL;` must return 0

### StockMovement Backfill
```sql
UPDATE "StockMovement" sm
SET "organizationId" = w."organizationId"
FROM "Warehouse" w
WHERE sm."warehouseId" = w.id;
```
- **Preflight:** `SELECT COUNT(*) FROM "StockMovement" WHERE "organizationId" IS NULL;` must return 0

### Consistency Verification (Preflight 3.6)
```sql
SELECT COUNT(*) FROM "StockMovement" sm
JOIN "Warehouse" w ON sm."warehouseId" = w.id
JOIN "Branch" b ON w."branchId" = b.id
WHERE sm."organizationId" IS NOT NULL AND sm."organizationId" != b."organizationId";
```
Must return 0.

---

## 6. Migration Safety Guard

The migration must include a `DO $$ ... RAISE EXCEPTION ... $$` block that aborts if preflight conditions are not met:

```sql
DO $$
DECLARE
  v_null_warehouse_org integer;
  v_null_movement_org integer;
  v_org_mismatch integer;
BEGIN
  -- Check Warehouse backfill
  SELECT COUNT(*) INTO v_null_warehouse_org
  FROM "Warehouse" WHERE "organizationId" IS NULL;
  
  IF v_null_warehouse_org > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % Warehouse rows have NULL organizationId. Run preflight 3.2 first.', v_null_warehouse_org;
  END IF;

  -- Check StockMovement backfill
  SELECT COUNT(*) INTO v_null_movement_org
  FROM "StockMovement" WHERE "organizationId" IS NULL;
  
  IF v_null_movement_org > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % StockMovement rows have NULL organizationId. Run preflight 3.2 first.', v_null_movement_org;
  END IF;

  -- Check consistency
  SELECT COUNT(*) INTO v_org_mismatch
  FROM "StockMovement" sm
  JOIN "Warehouse" w ON sm."warehouseId" = w.id
  JOIN "Branch" b ON w."branchId" = b.id
  WHERE sm."organizationId" != b."organizationId";
  
  IF v_org_mismatch > 0 THEN
    RAISE EXCEPTION 'Migration blocked: % StockMovement rows have organizationId mismatch with Warehouse/Branch. Data remediation required.', v_org_mismatch;
  END IF;
END $$;
```

---

## 7. Impact on Transfer Design (E3A1-02)

The `StockMovement` model now has:
- `organizationId` (denormalized, NOT NULL)
- `warehouseId` (FK to Warehouse)
- Composite FK `(warehouseId, organizationId) -> Warehouse(id, organizationId)`

For `transferStock`:
- Source warehouse and destination warehouse **must** belong to the same organization (enforced by `StockMovement.organizationId` on both legs)
- This is correct: a transfer is intra-organization by business definition
- The parent transfer operation (see E3A1-2 design) will carry `organizationId` and both warehouse IDs

---

## 8. Files to Update

1. `prisma/schema.prisma` — Add `organizationId` to `Warehouse`, composite FKs, composite unique targets
2. `docs/PHASE-5-STAGE-E3A-MIGRATION-PROPOSAL.md` — Updated DDL with composite FKs, triggers, safety guard
3. `docs/PHASE-5-STAGE-E3A-IDEMPOTENCY-DESIGN.md` — Updated StockMovement section with composite FK design
4. `docs/PHASE-5-STAGE-E3B-APPROVAL-REQUEST.md` — Updated table/column/constraint list
5. `docs/PHASE-5-STAGE-E3A1-MIGRATION-PROPOSAL.md` — New consolidated migration document (E3A.1 output)

---

## 9. Acceptance Criteria (from Master Prompt §15)

- [ ] Database-level mechanism guarantees `StockMovement.organizationId` matches Warehouse's owning Branch/Organization
- [ ] Parent ownership changes cannot silently invalidate existing movements (blocked by triggers)
- [ ] Backfill uses `Warehouse -> Branch -> Organization`
- [ ] Preflight 3.2 documented but NOT EXECUTED
- [ ] Migration guard (`DO $$ ... RAISE EXCEPTION ... $$`) blocks unsafe rows
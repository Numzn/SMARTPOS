-- Till rules: money belongs to the till a person is on right now, and whoever
-- is left can finish a shift. Additions only; no existing figure is changed.

-- One till per person. A person left on two tills (nothing stopped it before)
-- keeps the one they went on last; the other shift stays open and can be ended.
UPDATE "shift_cashiers" c
SET "endedAt" = CURRENT_TIMESTAMP
WHERE c."endedAt" IS NULL
  AND EXISTS (
    SELECT 1 FROM "shift_cashiers" later
    WHERE later."tenantId" = c."tenantId"
      AND later."userId" = c."userId"
      AND later."endedAt" IS NULL
      AND (later."startedAt", later."id") > (c."startedAt", c."id")
  );

-- Partial unique index, so it has no schema.prisma representation (see the
-- comment on the ShiftCashier model). tests/integration/tillRules.integration.test.js
-- asserts it exists.
CREATE UNIQUE INDEX "shift_cashiers_one_till_per_person" ON "shift_cashiers" ("tenantId", "userId") WHERE "endedAt" IS NULL;

-- "One active shift per person and branch" is now only about shifts with no
-- till. On a till it counted the person who OPENED the shift, so someone who
-- had handed their till over could not open another one.
DROP INDEX "shifts_active_user_branch_key";
CREATE UNIQUE INDEX "shifts_active_user_branch_key" ON "shifts" ("userId", "branchId") WHERE "status" IN ('OPEN', 'INITIALIZING') AND "tillId" IS NULL;

-- Who ended the shift, how, and why. Empty on reports made before this.
ALTER TABLE "z_reports" ADD COLUMN "endMode" TEXT,
ADD COLUMN "endReason" TEXT,
ADD COLUMN "endedByUserId" TEXT;
ALTER TABLE "z_reports" ADD CONSTRAINT "z_reports_endedByUserId_fkey" FOREIGN KEY ("endedByUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- Whether a second person checked the cash, or the owner did it alone.
ALTER TABLE "shifts" ADD COLUMN "checkMode" TEXT;

-- What should have been in the drawer at a handover, and whose count it was
-- when someone else counted for the cashier.
ALTER TABLE "cashier_declarations" ADD COLUMN "expectedCash" DOUBLE PRECISION,
ADD COLUMN "countedForUserId" TEXT;
ALTER TABLE "cashier_declarations" ADD CONSTRAINT "cashier_declarations_countedForUserId_fkey" FOREIGN KEY ("countedForUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

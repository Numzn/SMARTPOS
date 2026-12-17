-- Phase 3: a person's role belongs to their membership of a business, not to
-- their login. One login can then hold a different role in each business.
--
-- Additive only. "staffRole" is nullable: null means "use users.role", so any
-- membership written by older code keeps behaving exactly as before.
--
-- The new enum value is not used in this file (PostgreSQL does not allow that
-- inside the same transaction); the next migration promotes first owners.

-- AlterEnum
ALTER TYPE "MembershipRole" ADD VALUE 'OWNER';

-- AlterTable
ALTER TABLE "tenant_memberships" ADD COLUMN     "staffRole" "Role";


-- Copy each person's current role onto each of their memberships.
UPDATE "tenant_memberships" m
SET "staffRole" = u."role"
FROM "users" u
WHERE u."id" = m."userId" AND m."staffRole" IS NULL;

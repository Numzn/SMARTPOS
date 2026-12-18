-- Phase 4C: staff invitations by email, branch and end date on a membership, the
-- per-business security settings (idle lock, required two-step sign-in).

-- AlterEnum
ALTER TYPE "EmailOutboxKind" ADD VALUE IF NOT EXISTS 'STAFF_INVITATION';
ALTER TYPE "EmailOutboxKind" ADD VALUE IF NOT EXISTS 'ACCESS_NOTICE';

-- AlterTable
ALTER TABLE "tenant_memberships" ADD COLUMN "branchId" TEXT, ADD COLUMN "endsAt" TIMESTAMP(3);
ALTER TABLE "email_outbox" ADD COLUMN "staffInvitationId" TEXT, ADD COLUMN "detail" JSONB;
ALTER TABLE "business_profiles" ADD COLUMN "idleLockMinutes" INTEGER NOT NULL DEFAULT 10,
                              ADD COLUMN "requireMfaForAdmins" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "staff_invitations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "staffRole" "Role" NOT NULL,
    "branchId" TEXT,
    "accessEndsAt" TIMESTAMP(3),
    "invitedById" TEXT NOT NULL,
    "tokenHash" TEXT,
    "expiresAt" TIMESTAMP(3),
    "sentAt" TIMESTAMP(3),
    "sendCount" INTEGER NOT NULL DEFAULT 0,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "acceptedUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "staff_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "staff_invitations_tokenHash_key" ON "staff_invitations"("tokenHash");
CREATE INDEX "staff_invitations_tenantId_email_idx" ON "staff_invitations"("tenantId", "email");
CREATE INDEX "staff_invitations_tenantId_createdAt_idx" ON "staff_invitations"("tenantId", "createdAt");

-- AddForeignKey
ALTER TABLE "staff_invitations" ADD CONSTRAINT "staff_invitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Admins may invite staff (only they and Owners, who work as Admin). Existing businesses keep their own
-- permission matrix, so the new permission is added to every matrix that already has Admin rows.
INSERT INTO "role_permissions" ("id", "role", "permission", "granted", "updatedAt", "tenantId")
SELECT 'rp_inv_' || md5(t."tenantId"), 'ADMIN', 'users:invite', true, now(), t."tenantId"
FROM (SELECT DISTINCT "tenantId" FROM "role_permissions" WHERE "role" = 'ADMIN') AS t
ON CONFLICT ("tenantId", "role", "permission") DO NOTHING;

-- Put the cross-merchant link guard on the new table, like every business table.
SELECT smartpos_refresh_tenant_link_guards();

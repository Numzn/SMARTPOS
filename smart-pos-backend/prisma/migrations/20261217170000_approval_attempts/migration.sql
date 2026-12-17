-- Approval guess limiter: one row per try at a supervisor sign-off, written
-- before the credential is checked and removed when it is right (see
-- lib/approvalThrottle.js). Additive: one new table.

-- CreateTable
CREATE TABLE "approval_attempts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "requesterUserId" TEXT NOT NULL,
    "approverUserId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "approval_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "approval_attempts_tenantId_requesterUserId_createdAt_idx" ON "approval_attempts"("tenantId", "requesterUserId", "createdAt");

-- CreateIndex
CREATE INDEX "approval_attempts_tenantId_requesterUserId_approverUserId_c_idx" ON "approval_attempts"("tenantId", "requesterUserId", "approverUserId", "createdAt");

-- CreateIndex
CREATE INDEX "approval_attempts_createdAt_idx" ON "approval_attempts"("createdAt");

-- AddForeignKey
ALTER TABLE "approval_attempts" ADD CONSTRAINT "approval_attempts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Put the cross-merchant link guard on the new table, like every business table.
SELECT smartpos_refresh_tenant_link_guards();

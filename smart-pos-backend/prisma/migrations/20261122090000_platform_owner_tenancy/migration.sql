-- Platform Owner / customer (tenant) management. ADDITIVE ONLY: new enums,
-- tables, indexes and foreign keys. No existing table or column is altered.
-- Rollback: see rollback.sql in this folder.

-- CreateEnum
CREATE TYPE "TenantStatus" AS ENUM ('ACTIVE', 'SUSPENDED');

-- CreateEnum
CREATE TYPE "RegistrationStatus" AS ENUM ('PENDING', 'APPROVED', 'REJECTED');

-- CreateEnum
CREATE TYPE "RegistrationSource" AS ENUM ('SELF_SERVICE', 'MANUAL');

-- CreateEnum
CREATE TYPE "MembershipRole" AS ENUM ('TENANT_ADMIN', 'MEMBER');

-- CreateEnum
CREATE TYPE "PlatformRole" AS ENUM ('PLATFORM_OWNER');

-- CreateTable
CREATE TABLE "tenants" (
    "id" TEXT NOT NULL,
    "slug" TEXT NOT NULL,
    "legalName" TEXT NOT NULL,
    "tradingName" TEXT NOT NULL,
    "tpin" TEXT,
    "country" TEXT NOT NULL DEFAULT 'ZM',
    "address" TEXT,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT,
    "status" "TenantStatus" NOT NULL DEFAULT 'ACTIVE',
    "suspendedAt" TIMESTAMP(3),
    "suspendedReason" TEXT,
    "isLegacyDataOwner" BOOLEAN NOT NULL DEFAULT false,
    "registrationId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "tenants_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "customer_registrations" (
    "id" TEXT NOT NULL,
    "source" "RegistrationSource" NOT NULL,
    "status" "RegistrationStatus" NOT NULL DEFAULT 'PENDING',
    "legalName" TEXT NOT NULL,
    "tradingName" TEXT NOT NULL,
    "tpin" TEXT,
    "country" TEXT NOT NULL DEFAULT 'ZM',
    "address" TEXT,
    "contactName" TEXT NOT NULL,
    "contactEmail" TEXT NOT NULL,
    "contactPhone" TEXT,
    "adminName" TEXT NOT NULL,
    "adminEmail" TEXT NOT NULL,
    "notes" TEXT,
    "submittedIp" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "rejectionReason" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "customer_registrations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "tenant_memberships" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "role" "MembershipRole" NOT NULL DEFAULT 'MEMBER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tenant_memberships_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "admin_invitations" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "email" TEXT NOT NULL,
    "tokenHash" TEXT NOT NULL,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "acceptedUserId" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "admin_invitations_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_access" (
    "id" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "PlatformRole" NOT NULL DEFAULT 'PLATFORM_OWNER',
    "isActive" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_access_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "platform_audit_logs" (
    "id" TEXT NOT NULL,
    "actorId" TEXT,
    "actorEmail" TEXT,
    "action" TEXT NOT NULL,
    "targetType" TEXT,
    "targetId" TEXT,
    "tenantId" TEXT,
    "metadata" JSONB,
    "ipAddress" TEXT,
    "userAgent" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "platform_audit_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "tenants_slug_key" ON "tenants"("slug");

-- CreateIndex
CREATE UNIQUE INDEX "tenants_registrationId_key" ON "tenants"("registrationId");

-- CreateIndex
CREATE INDEX "tenants_status_idx" ON "tenants"("status");

-- CreateIndex
CREATE INDEX "customer_registrations_status_createdAt_idx" ON "customer_registrations"("status", "createdAt");

-- CreateIndex
CREATE INDEX "customer_registrations_contactEmail_idx" ON "customer_registrations"("contactEmail");

-- CreateIndex
CREATE INDEX "customer_registrations_adminEmail_idx" ON "customer_registrations"("adminEmail");

-- CreateIndex
CREATE INDEX "tenant_memberships_tenantId_idx" ON "tenant_memberships"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tenant_memberships_userId_tenantId_key" ON "tenant_memberships"("userId", "tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "admin_invitations_tokenHash_key" ON "admin_invitations"("tokenHash");

-- CreateIndex
CREATE INDEX "admin_invitations_tenantId_email_idx" ON "admin_invitations"("tenantId", "email");

-- CreateIndex
CREATE UNIQUE INDEX "platform_access_userId_key" ON "platform_access"("userId");

-- CreateIndex
CREATE INDEX "platform_audit_logs_createdAt_idx" ON "platform_audit_logs"("createdAt");

-- CreateIndex
CREATE INDEX "platform_audit_logs_tenantId_createdAt_idx" ON "platform_audit_logs"("tenantId", "createdAt");

-- CreateIndex
CREATE INDEX "platform_audit_logs_action_idx" ON "platform_audit_logs"("action");

-- AddForeignKey
ALTER TABLE "tenants" ADD CONSTRAINT "tenants_registrationId_fkey" FOREIGN KEY ("registrationId") REFERENCES "customer_registrations"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tenant_memberships" ADD CONSTRAINT "tenant_memberships_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "admin_invitations" ADD CONSTRAINT "admin_invitations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "platform_access" ADD CONSTRAINT "platform_access_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- At most one tenant may own the pre-existing, not-yet-tenant-keyed business
-- data. Prisma cannot express a partial unique index, so it lives here.
CREATE UNIQUE INDEX "tenants_single_legacy_data_owner_idx" ON "tenants" ("isLegacyDataOwner") WHERE "isLegacyDataOwner" = true;

-- ---------------------------------------------------------------------------
-- Backfill (idempotent): the existing business becomes the legacy tenant and
-- every existing user becomes a member, so nothing changes for today's users.
-- ---------------------------------------------------------------------------
INSERT INTO "tenants" ("id", "slug", "legalName", "tradingName", "tpin", "country", "contactName", "contactEmail", "status", "isLegacyDataOwner", "updatedAt")
SELECT
  'tenant_legacy_default',
  'default',
  COALESCE((SELECT "tradingName" FROM "business_profiles" WHERE "id" = 'default'), 'Default business'),
  COALESCE((SELECT "tradingName" FROM "business_profiles" WHERE "id" = 'default'), 'Default business'),
  (SELECT NULLIF("tpin", '') FROM "business_profiles" WHERE "id" = 'default'),
  'ZM',
  'Administrator',
  COALESCE((SELECT "email" FROM "users" WHERE "role" = 'ADMIN' ORDER BY "createdAt" ASC LIMIT 1), 'admin@localhost'),
  'ACTIVE',
  true,
  CURRENT_TIMESTAMP
WHERE NOT EXISTS (SELECT 1 FROM "tenants" WHERE "isLegacyDataOwner" = true);

INSERT INTO "tenant_memberships" ("id", "userId", "tenantId", "role", "isActive")
SELECT
  'tm_' || replace(gen_random_uuid()::text, '-', ''),
  u."id",
  (SELECT "id" FROM "tenants" WHERE "isLegacyDataOwner" = true),
  CASE WHEN u."role" = 'ADMIN' THEN 'TENANT_ADMIN'::"MembershipRole" ELSE 'MEMBER'::"MembershipRole" END,
  true
FROM "users" u
WHERE EXISTS (SELECT 1 FROM "tenants" WHERE "isLegacyDataOwner" = true)
ON CONFLICT ("userId", "tenantId") DO NOTHING;

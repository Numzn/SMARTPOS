-- Cashier name-and-PIN sign-in on enrolled tills (phase 4, part A).
-- Additive: one column on users, three new tables.

-- AlterTable
ALTER TABLE "users" ADD COLUMN     "pinOnly" BOOLEAN NOT NULL DEFAULT false;

-- CreateTable
CREATE TABLE "till_devices" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tillId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "secretHash" TEXT NOT NULL,
    "enrolledById" TEXT NOT NULL,
    "enrolledAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3),
    "revokedAt" TIMESTAMP(3),
    "revokedById" TEXT,

    CONSTRAINT "till_devices_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "device_enrolments" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "tillId" TEXT NOT NULL,
    "codeHash" TEXT NOT NULL,
    "createdById" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "expiresAt" TIMESTAMP(3) NOT NULL,
    "usedAt" TIMESTAMP(3),

    CONSTRAINT "device_enrolments_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "pin_login_attempts" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "deviceId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "pin_login_attempts_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "till_devices_secretHash_key" ON "till_devices"("secretHash");

-- CreateIndex
CREATE INDEX "till_devices_tenantId_tillId_idx" ON "till_devices"("tenantId", "tillId");

-- CreateIndex
CREATE INDEX "till_devices_tenantId_revokedAt_idx" ON "till_devices"("tenantId", "revokedAt");

-- CreateIndex
CREATE UNIQUE INDEX "device_enrolments_codeHash_key" ON "device_enrolments"("codeHash");

-- CreateIndex
CREATE INDEX "device_enrolments_tenantId_tillId_idx" ON "device_enrolments"("tenantId", "tillId");

-- CreateIndex
CREATE INDEX "device_enrolments_expiresAt_idx" ON "device_enrolments"("expiresAt");

-- CreateIndex
CREATE INDEX "pin_login_attempts_tenantId_deviceId_createdAt_idx" ON "pin_login_attempts"("tenantId", "deviceId", "createdAt");

-- CreateIndex
CREATE INDEX "pin_login_attempts_tenantId_deviceId_userId_createdAt_idx" ON "pin_login_attempts"("tenantId", "deviceId", "userId", "createdAt");

-- CreateIndex
CREATE INDEX "pin_login_attempts_createdAt_idx" ON "pin_login_attempts"("createdAt");

-- AddForeignKey
ALTER TABLE "till_devices" ADD CONSTRAINT "till_devices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "till_devices" ADD CONSTRAINT "till_devices_tillId_fkey" FOREIGN KEY ("tillId") REFERENCES "tills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_enrolments" ADD CONSTRAINT "device_enrolments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "device_enrolments" ADD CONSTRAINT "device_enrolments_tillId_fkey" FOREIGN KEY ("tillId") REFERENCES "tills"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pin_login_attempts" ADD CONSTRAINT "pin_login_attempts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


-- Put the cross-merchant link guard on the new tables, like every business table.
SELECT smartpos_refresh_tenant_link_guards();

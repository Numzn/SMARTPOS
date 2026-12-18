-- CreateTable
CREATE TABLE "zra_device_settings" (
    "id" TEXT NOT NULL,
    "tenantId" TEXT NOT NULL,
    "enabled" BOOLEAN NOT NULL DEFAULT true,
    "baseUrl" TEXT NOT NULL,
    "basePath" TEXT NOT NULL DEFAULT '',
    "username" TEXT NOT NULL,
    "passwordEnc" TEXT NOT NULL,
    "tpin" TEXT NOT NULL,
    "bhfId" TEXT NOT NULL DEFAULT '000',
    "dvcSrlNo" TEXT NOT NULL,
    "lastCheckAt" TIMESTAMP(3),
    "lastCheckOk" BOOLEAN,
    "lastCheckMessage" TEXT,
    "updatedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "zra_device_settings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "zra_device_settings_tenantId_key" ON "zra_device_settings"("tenantId");
CREATE UNIQUE INDEX "zra_device_settings_tpin_key" ON "zra_device_settings"("tpin");

-- AddForeignKey
ALTER TABLE "zra_device_settings" ADD CONSTRAINT "zra_device_settings_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Put the cross-merchant link guard on the new table, like every business table.
SELECT smartpos_refresh_tenant_link_guards();

-- Phase 2 of multi-merchant isolation: uniqueness becomes per merchant.
--
-- Phase 1 added a (tenantId, ...) unique index beside each global one. The
-- global ones go now, so two merchants can each have product code "001" or
-- receipt "INV-1". The one global rule that stays is "branches"."code": twelve
-- foreign keys (users, sales, shifts, ...) point at it, so a branch code is a
-- system-wide identifier. Provisioning gives each merchant's branches unique codes.
--
-- "audit_logs"."tenantId" becomes optional with no default: events from before
-- anyone is signed in (a failed login) belong to the platform, not to a merchant.

-- DropIndex
DROP INDEX "products_sku_key";

-- DropIndex
DROP INDEX "products_barcode_key";

-- DropIndex
DROP INDEX "sales_fiscalInvcNo_key";

-- DropIndex
DROP INDEX "refunds_fiscalInvcNo_key";

-- DropIndex
DROP INDEX "invoices_invoiceNumber_key";

-- DropIndex
DROP INDEX "retrieved_purchases_spplrTpin_spplrBhfId_spplrInvcNo_key";

-- DropIndex
DROP INDEX "retrieved_import_items_taskCd_itemSeq_key";

-- DropIndex
DROP INDEX "branches_bhfId_key";

-- DropIndex
DROP INDEX "branches_tenantId_code_key";

-- DropIndex
DROP INDEX "registers_code_key";

-- DropIndex
DROP INDEX "tills_code_key";

-- DropIndex
DROP INDEX "shifts_shiftNumber_key";

-- DropIndex
DROP INDEX "z_reports_zNumber_key";

-- DropIndex
DROP INDEX "pumps_code_key";

-- DropIndex
DROP INDEX "attendants_attendantCode_key";

-- DropIndex
DROP INDEX "vsdc_devices_tpin_bhfId_dvcSrlNo_key";

-- DropIndex
DROP INDEX "role_permissions_role_permission_key";

-- DropIndex
DROP INDEX "purchase_orders_poNumber_key";

-- DropIndex
DROP INDEX "goods_received_notes_grnNumber_key";

-- DropIndex
DROP INDEX "supplier_returns_returnNumber_key";

-- AlterTable
ALTER TABLE "audit_logs" ALTER COLUMN "tenantId" DROP NOT NULL,
ALTER COLUMN "tenantId" DROP DEFAULT;


-- Phase 1 of multi-merchant isolation: every business table gets an owner.
--
-- ADDITIVE ONLY. Nothing is dropped and no existing rule is loosened:
--   * each business table gains "tenantId", defaulting to the original
--     workspace, so every existing row (and every code path that does not know
--     about merchants yet) belongs to it;
--   * each gains a foreign key to "tenants" (RESTRICT: a merchant that owns data
--     cannot be deleted) and an index;
--   * the rules that must become per-merchant (product codes, branch codes,
--     receipt and order numbers, ...) gain a (tenantId, ...) unique index
--     BESIDE the existing global one. Phase 2 drops the global ones when the
--     code stops depending on them.
-- People ("users") and ZRA's own code lists ("zra_codes",
-- "zra_classification_codes") are not owned by one merchant and stay global.
-- Platform tables already carry their own tenant references.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM "tenants" WHERE "id" = 'tenant_legacy_default') THEN
    RAISE EXCEPTION 'The original workspace (tenant_legacy_default) is missing; the platform_owner_tenancy migration must have run first.';
  END IF;
END $$;

-- AlterTable
ALTER TABLE "categories" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "product_compositions" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "sales" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "refunds" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "refund_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "debit_notes" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "debit_note_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "sale_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "cashier_cart_sessions" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "cashier_scan_events" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "cashier_cart_lines" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "supervisor_approvals" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "invoices" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "stock_adjustments" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "inventory" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "inventory_batches" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "stock_movements" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "stock_retrieval_cursors" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "item_retrieval_cursors" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "purchase_retrieval_cursors" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "retrieved_purchases" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "import_retrieval_cursors" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "retrieved_import_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "branches" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "registers" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "tills" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "shifts" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "shift_cashiers" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "shift_cash_movements" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "z_reports" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "cashier_declarations" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "shift_adjustments" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "pumps" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "attendants" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "fiscal_records" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "b2c_summary_pools" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "fuel_transactions" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "attendant_settlements" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "settlement_batches" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "vsdc_devices" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "business_profiles" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "receipt_snapshots" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "audit_logs" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "printer_profiles" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "role_permissions" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "customers" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "suppliers" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "purchase_orders" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "purchase_order_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "goods_received_notes" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "goods_received_note_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "supplier_returns" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- AlterTable
ALTER TABLE "supplier_return_items" ADD COLUMN     "tenantId" TEXT NOT NULL DEFAULT 'tenant_legacy_default';

-- CreateIndex
CREATE INDEX "categories_tenantId_idx" ON "categories"("tenantId");

-- CreateIndex
CREATE INDEX "products_tenantId_idx" ON "products"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "products_tenantId_sku_key" ON "products"("tenantId", "sku");

-- CreateIndex
CREATE UNIQUE INDEX "products_tenantId_barcode_key" ON "products"("tenantId", "barcode");

-- CreateIndex
CREATE INDEX "product_compositions_tenantId_idx" ON "product_compositions"("tenantId");

-- CreateIndex
CREATE INDEX "sales_tenantId_idx" ON "sales"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "sales_tenantId_fiscalInvcNo_key" ON "sales"("tenantId", "fiscalInvcNo");

-- CreateIndex
CREATE INDEX "refunds_tenantId_idx" ON "refunds"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "refunds_tenantId_fiscalInvcNo_key" ON "refunds"("tenantId", "fiscalInvcNo");

-- CreateIndex
CREATE INDEX "refund_items_tenantId_idx" ON "refund_items"("tenantId");

-- CreateIndex
CREATE INDEX "debit_notes_tenantId_idx" ON "debit_notes"("tenantId");

-- CreateIndex
CREATE INDEX "debit_note_items_tenantId_idx" ON "debit_note_items"("tenantId");

-- CreateIndex
CREATE INDEX "sale_items_tenantId_idx" ON "sale_items"("tenantId");

-- CreateIndex
CREATE INDEX "cashier_cart_sessions_tenantId_idx" ON "cashier_cart_sessions"("tenantId");

-- CreateIndex
CREATE INDEX "cashier_scan_events_tenantId_idx" ON "cashier_scan_events"("tenantId");

-- CreateIndex
CREATE INDEX "cashier_cart_lines_tenantId_idx" ON "cashier_cart_lines"("tenantId");

-- CreateIndex
CREATE INDEX "supervisor_approvals_tenantId_idx" ON "supervisor_approvals"("tenantId");

-- CreateIndex
CREATE INDEX "invoices_tenantId_idx" ON "invoices"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "invoices_tenantId_invoiceNumber_key" ON "invoices"("tenantId", "invoiceNumber");

-- CreateIndex
CREATE INDEX "stock_adjustments_tenantId_idx" ON "stock_adjustments"("tenantId");

-- CreateIndex
CREATE INDEX "inventory_tenantId_idx" ON "inventory"("tenantId");

-- CreateIndex
CREATE INDEX "inventory_batches_tenantId_idx" ON "inventory_batches"("tenantId");

-- CreateIndex
CREATE INDEX "stock_movements_tenantId_idx" ON "stock_movements"("tenantId");

-- CreateIndex
CREATE INDEX "stock_retrieval_cursors_tenantId_idx" ON "stock_retrieval_cursors"("tenantId");

-- CreateIndex
CREATE INDEX "item_retrieval_cursors_tenantId_idx" ON "item_retrieval_cursors"("tenantId");

-- CreateIndex
CREATE INDEX "purchase_retrieval_cursors_tenantId_idx" ON "purchase_retrieval_cursors"("tenantId");

-- CreateIndex
CREATE INDEX "retrieved_purchases_tenantId_idx" ON "retrieved_purchases"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "retrieved_purchases_tenantId_spplrTpin_spplrBhfId_spplrInvc_key" ON "retrieved_purchases"("tenantId", "spplrTpin", "spplrBhfId", "spplrInvcNo");

-- CreateIndex
CREATE INDEX "import_retrieval_cursors_tenantId_idx" ON "import_retrieval_cursors"("tenantId");

-- CreateIndex
CREATE INDEX "retrieved_import_items_tenantId_idx" ON "retrieved_import_items"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "retrieved_import_items_tenantId_taskCd_itemSeq_key" ON "retrieved_import_items"("tenantId", "taskCd", "itemSeq");

-- CreateIndex
CREATE INDEX "branches_tenantId_idx" ON "branches"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "branches_tenantId_code_key" ON "branches"("tenantId", "code");

-- CreateIndex
CREATE UNIQUE INDEX "branches_tenantId_bhfId_key" ON "branches"("tenantId", "bhfId");

-- CreateIndex
CREATE INDEX "registers_tenantId_idx" ON "registers"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "registers_tenantId_code_key" ON "registers"("tenantId", "code");

-- CreateIndex
CREATE INDEX "tills_tenantId_idx" ON "tills"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "tills_tenantId_code_key" ON "tills"("tenantId", "code");

-- CreateIndex
CREATE INDEX "shifts_tenantId_idx" ON "shifts"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "shifts_tenantId_shiftNumber_key" ON "shifts"("tenantId", "shiftNumber");

-- CreateIndex
CREATE INDEX "shift_cashiers_tenantId_idx" ON "shift_cashiers"("tenantId");

-- CreateIndex
CREATE INDEX "shift_cash_movements_tenantId_idx" ON "shift_cash_movements"("tenantId");

-- CreateIndex
CREATE INDEX "z_reports_tenantId_idx" ON "z_reports"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "z_reports_tenantId_zNumber_key" ON "z_reports"("tenantId", "zNumber");

-- CreateIndex
CREATE INDEX "cashier_declarations_tenantId_idx" ON "cashier_declarations"("tenantId");

-- CreateIndex
CREATE INDEX "shift_adjustments_tenantId_idx" ON "shift_adjustments"("tenantId");

-- CreateIndex
CREATE INDEX "pumps_tenantId_idx" ON "pumps"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "pumps_tenantId_code_key" ON "pumps"("tenantId", "code");

-- CreateIndex
CREATE INDEX "attendants_tenantId_idx" ON "attendants"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "attendants_tenantId_attendantCode_key" ON "attendants"("tenantId", "attendantCode");

-- CreateIndex
CREATE INDEX "fiscal_records_tenantId_idx" ON "fiscal_records"("tenantId");

-- CreateIndex
CREATE INDEX "b2c_summary_pools_tenantId_idx" ON "b2c_summary_pools"("tenantId");

-- CreateIndex
CREATE INDEX "fuel_transactions_tenantId_idx" ON "fuel_transactions"("tenantId");

-- CreateIndex
CREATE INDEX "attendant_settlements_tenantId_idx" ON "attendant_settlements"("tenantId");

-- CreateIndex
CREATE INDEX "settlement_batches_tenantId_idx" ON "settlement_batches"("tenantId");

-- CreateIndex
CREATE INDEX "vsdc_devices_tenantId_idx" ON "vsdc_devices"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "vsdc_devices_tenantId_tpin_bhfId_dvcSrlNo_key" ON "vsdc_devices"("tenantId", "tpin", "bhfId", "dvcSrlNo");

-- CreateIndex
CREATE INDEX "business_profiles_tenantId_idx" ON "business_profiles"("tenantId");

-- CreateIndex
CREATE INDEX "receipt_snapshots_tenantId_idx" ON "receipt_snapshots"("tenantId");

-- CreateIndex
CREATE INDEX "audit_logs_tenantId_idx" ON "audit_logs"("tenantId");

-- CreateIndex
CREATE INDEX "printer_profiles_tenantId_idx" ON "printer_profiles"("tenantId");

-- CreateIndex
CREATE INDEX "role_permissions_tenantId_idx" ON "role_permissions"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "role_permissions_tenantId_role_permission_key" ON "role_permissions"("tenantId", "role", "permission");

-- CreateIndex
CREATE INDEX "customers_tenantId_idx" ON "customers"("tenantId");

-- CreateIndex
CREATE INDEX "suppliers_tenantId_idx" ON "suppliers"("tenantId");

-- CreateIndex
CREATE INDEX "purchase_orders_tenantId_idx" ON "purchase_orders"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "purchase_orders_tenantId_poNumber_key" ON "purchase_orders"("tenantId", "poNumber");

-- CreateIndex
CREATE INDEX "purchase_order_items_tenantId_idx" ON "purchase_order_items"("tenantId");

-- CreateIndex
CREATE INDEX "goods_received_notes_tenantId_idx" ON "goods_received_notes"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "goods_received_notes_tenantId_grnNumber_key" ON "goods_received_notes"("tenantId", "grnNumber");

-- CreateIndex
CREATE INDEX "goods_received_note_items_tenantId_idx" ON "goods_received_note_items"("tenantId");

-- CreateIndex
CREATE INDEX "supplier_returns_tenantId_idx" ON "supplier_returns"("tenantId");

-- CreateIndex
CREATE UNIQUE INDEX "supplier_returns_tenantId_returnNumber_key" ON "supplier_returns"("tenantId", "returnNumber");

-- CreateIndex
CREATE INDEX "supplier_return_items_tenantId_idx" ON "supplier_return_items"("tenantId");

-- AddForeignKey
ALTER TABLE "categories" ADD CONSTRAINT "categories_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "products" ADD CONSTRAINT "products_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_compositions" ADD CONSTRAINT "product_compositions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sales" ADD CONSTRAINT "sales_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refunds" ADD CONSTRAINT "refunds_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "refund_items" ADD CONSTRAINT "refund_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debit_notes" ADD CONSTRAINT "debit_notes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "debit_note_items" ADD CONSTRAINT "debit_note_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "sale_items" ADD CONSTRAINT "sale_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_cart_sessions" ADD CONSTRAINT "cashier_cart_sessions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_scan_events" ADD CONSTRAINT "cashier_scan_events_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_cart_lines" ADD CONSTRAINT "cashier_cart_lines_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supervisor_approvals" ADD CONSTRAINT "supervisor_approvals_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "invoices" ADD CONSTRAINT "invoices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_adjustments" ADD CONSTRAINT "stock_adjustments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory" ADD CONSTRAINT "inventory_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "inventory_batches" ADD CONSTRAINT "inventory_batches_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_movements" ADD CONSTRAINT "stock_movements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "stock_retrieval_cursors" ADD CONSTRAINT "stock_retrieval_cursors_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "item_retrieval_cursors" ADD CONSTRAINT "item_retrieval_cursors_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_retrieval_cursors" ADD CONSTRAINT "purchase_retrieval_cursors_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retrieved_purchases" ADD CONSTRAINT "retrieved_purchases_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "import_retrieval_cursors" ADD CONSTRAINT "import_retrieval_cursors_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "retrieved_import_items" ADD CONSTRAINT "retrieved_import_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "branches" ADD CONSTRAINT "branches_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "registers" ADD CONSTRAINT "registers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "tills" ADD CONSTRAINT "tills_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shifts" ADD CONSTRAINT "shifts_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_cashiers" ADD CONSTRAINT "shift_cashiers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_cash_movements" ADD CONSTRAINT "shift_cash_movements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "z_reports" ADD CONSTRAINT "z_reports_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "cashier_declarations" ADD CONSTRAINT "cashier_declarations_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "shift_adjustments" ADD CONSTRAINT "shift_adjustments_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "pumps" ADD CONSTRAINT "pumps_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendants" ADD CONSTRAINT "attendants_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fiscal_records" ADD CONSTRAINT "fiscal_records_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "b2c_summary_pools" ADD CONSTRAINT "b2c_summary_pools_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "fuel_transactions" ADD CONSTRAINT "fuel_transactions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "attendant_settlements" ADD CONSTRAINT "attendant_settlements_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "settlement_batches" ADD CONSTRAINT "settlement_batches_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "vsdc_devices" ADD CONSTRAINT "vsdc_devices_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "business_profiles" ADD CONSTRAINT "business_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "receipt_snapshots" ADD CONSTRAINT "receipt_snapshots_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "printer_profiles" ADD CONSTRAINT "printer_profiles_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "role_permissions" ADD CONSTRAINT "role_permissions_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "customers" ADD CONSTRAINT "customers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "suppliers" ADD CONSTRAINT "suppliers_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_orders" ADD CONSTRAINT "purchase_orders_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "purchase_order_items" ADD CONSTRAINT "purchase_order_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_notes" ADD CONSTRAINT "goods_received_notes_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "goods_received_note_items" ADD CONSTRAINT "goods_received_note_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_returns" ADD CONSTRAINT "supplier_returns_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_return_items" ADD CONSTRAINT "supplier_return_items_tenantId_fkey" FOREIGN KEY ("tenantId") REFERENCES "tenants"("id") ON DELETE RESTRICT ON UPDATE CASCADE;


/**
 * Shared setup for integration tests: real Prisma client against a real
 * Postgres database (DATABASE_URL), same as production code — no mocking
 * of the ORM or the transaction boundaries under test.
 */

const prisma = require('../../lib/prisma');
const { ensureDefaultBranch, DEFAULT_BRANCH_CODE } = require('../../lib/ensureDefaultBranch');
const { ensureDefaultMembership } = require('../../lib/ensureDefaultTenant');

let counter = 0;
function uniqueSuffix() {
  counter += 1;
  return `${Date.now()}-${counter}`;
}

async function createTestBranch() {
  return ensureDefaultBranch();
}

async function createTestUser(overrides = {}) {
  const suffix = uniqueSuffix();
  const user = await prisma.user.create({
    data: {
      email: `test-user-${suffix}@smartpos.test`,
      name: 'Test User',
      password: 'not-a-real-hash',
      role: 'CASHIER',
      isActive: true,
      branchId: DEFAULT_BRANCH_CODE,
      ...overrides,
    },
  });
  // Tenant gate (middleware/auth.js): a user only reaches business routes with
  // an active membership in the legacy tenant, exactly like a real staff member.
  await ensureDefaultMembership(user.id, user.role);
  return user;
}

async function createTestCategory() {
  const suffix = uniqueSuffix();
  return prisma.category.create({
    data: { name: `Test Category ${suffix}` },
  });
}

async function createTestProduct(overrides = {}) {
  const suffix = uniqueSuffix();
  const category = overrides.categoryId ? null : await createTestCategory();
  return prisma.product.create({
    data: {
      name: `Test Product ${suffix}`,
      price: 100,
      cost: 60,
      sku: `TEST-SKU-${suffix}`,
      barcode: `TEST-BARCODE-${suffix}`,
      categoryId: overrides.categoryId || category.id,
      taxRate: 16,
      ...overrides,
    },
  });
}

async function createTestInventory(productId, { currentStock = 10, branchId = DEFAULT_BRANCH_CODE } = {}) {
  return prisma.inventory.create({
    data: {
      productId,
      branchId,
      currentStock,
      reservedStock: 0,
      averageCost: 60,
      lastCost: 60,
    },
  });
}

async function createTestBatch(productId, { quantity = 10, unitCost = 60 } = {}) {
  return prisma.inventoryBatch.create({
    data: {
      productId,
      batchNumber: `TEST-BATCH-${uniqueSuffix()}`,
      quantity,
      unitCost,
      totalCost: quantity * unitCost,
      costPrice: unitCost,
      sellingPrice: unitCost * 1.2,
      status: 'ACTIVE',
    },
  });
}

/**
 * Full product + inventory + FIFO batch fixture, ready to sell against.
 */
async function createSellableProduct({ stock = 10 } = {}) {
  const product = await createTestProduct();
  await createTestInventory(product.id, { currentStock: stock });
  await createTestBatch(product.id, { quantity: stock });
  return product;
}

async function createTestCustomer(overrides = {}) {
  const suffix = uniqueSuffix();
  return prisma.customer.create({
    data: {
      name: `TEST-Customer-${suffix}`,
      phone: `26097${suffix}`.slice(0, 12),
      ...overrides,
    },
  });
}

async function createTestSupplier(overrides = {}) {
  const suffix = uniqueSuffix();
  return prisma.supplier.create({
    data: {
      name: `TEST-Supplier-${suffix}`,
      ...overrides,
    },
  });
}

async function createTestPurchaseOrder({ supplierId, branchId = DEFAULT_BRANCH_CODE, items, status = 'DRAFT' }) {
  const suffix = uniqueSuffix();
  const subtotal = items.reduce((sum, item) => sum + item.quantity * item.unitCost, 0);
  return prisma.purchaseOrder.create({
    data: {
      poNumber: `TEST-PO-${suffix}`,
      supplierId,
      branchId,
      status,
      subtotal,
      total: subtotal,
      items: {
        create: items.map((item) => ({
          productId: item.productId,
          quantityOrdered: item.quantity,
          unitCost: item.unitCost,
          total: item.quantity * item.unitCost,
        })),
      },
    },
    include: { items: true },
  });
}

/**
 * Direct GRN creation for tests that need a persisted GoodsReceivedNote +
 * items without exercising the full PO SENT->receive transaction machinery
 * (lib/purchasing.js), which is already covered by its own tests. Optionally
 * pairs a matching StockMovement per item (referenceType:'PURCHASE_ORDER',
 * referenceId: grn.id) to exercise purchaseSaveSync.js's stock-push
 * dependency trigger.
 */
async function createTestGoodsReceivedNote({
  supplierId,
  branchId = DEFAULT_BRANCH_CODE,
  items,
  withStockMovements = false,
}) {
  const suffix = uniqueSuffix();
  const grn = await prisma.goodsReceivedNote.create({
    data: {
      grnNumber: `TEST-GRN-${suffix}`,
      supplierId,
      branchId,
      items: {
        create: items.map((item) => ({
          productId: item.productId,
          quantityReceived: item.quantityReceived,
          unitCost: item.unitCost,
        })),
      },
    },
    include: { items: true, supplier: true },
  });

  if (withStockMovements) {
    for (const item of grn.items) {
      await prisma.stockMovement.create({
        data: {
          productId: item.productId,
          branchId,
          movementType: 'PURCHASE_IN',
          quantity: item.quantityReceived,
          previousStock: 0,
          newStock: item.quantityReceived,
          unitCost: item.unitCost,
          totalCost: item.quantityReceived * item.unitCost,
          referenceType: 'PURCHASE_ORDER',
          referenceId: grn.id,
          reason: 'Test GRN receipt',
        },
      });
    }
  }

  return grn;
}

async function createTestShift({
  userId,
  branchId = DEFAULT_BRANCH_CODE,
  openingFloat = 0,
  status = 'OPEN',
  shiftNumber,
}) {
  return prisma.shift.create({
    data: {
      userId,
      branchId,
      openingFloat,
      status,
      // shiftNumber is unique and required; tests create shifts directly
      // rather than through openShift(), so generate a collision-proof one
      // here instead of running the sequential scan.
      shiftNumber: shiftNumber || `TEST-SHIFT-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`,
    },
  });
}

async function createTestRegister({ branchId = DEFAULT_BRANCH_CODE, code, name = 'Test Register' } = {}) {
  return prisma.register.create({
    data: {
      code: code || `TEST-REG-${uniqueSuffix()}`,
      name,
      branchId,
    },
  });
}

async function createTestTill({ registerId, code, name = 'Test Till', defaultOpeningFloat = 0 } = {}) {
  return prisma.till.create({
    data: {
      code: code || `TEST-TILL-${uniqueSuffix()}`,
      name,
      registerId,
      defaultOpeningFloat,
    },
  });
}

async function createTestAttendant({ branchId = DEFAULT_BRANCH_CODE, attendantCode, name = 'Test Attendant' } = {}) {
  return prisma.attendant.create({
    data: {
      name,
      attendantCode: attendantCode || `TEST-ATT-${uniqueSuffix()}`,
      branchId,
    },
  });
}

async function createTestPump({ branchId = DEFAULT_BRANCH_CODE, code, name = 'Test Pump' } = {}) {
  return prisma.pump.create({
    data: {
      code: code || `TEST-PUMP-${uniqueSuffix()}`,
      name,
      branchId,
    },
  });
}

async function createTestSale({
  userId,
  productId,
  quantity = 1,
  price = 100,
  status = 'PENDING',
  branchId = DEFAULT_BRANCH_CODE,
  shiftId = null,
  paymentMethod = 'CASH',
}) {
  const itemTotal = quantity * price;
  const taxAmt = itemTotal * 0.16;
  return prisma.sale.create({
    data: {
      userId,
      branchId,
      total: itemTotal + taxAmt,
      subtotal: itemTotal,
      tax: taxAmt,
      discount: 0,
      paymentMethod,
      status,
      shiftId,
      saleItems: {
        create: [
          {
            productId,
            quantity,
            price,
            total: itemTotal,
            pkg: 1,
            qty: quantity,
            prc: price,
            splyAmt: itemTotal,
            taxblAmt: itemTotal,
            taxAmt,
            totAmt: itemTotal + taxAmt,
          },
        ],
      },
    },
    include: { saleItems: true },
  });
}

/**
 * Delete everything this helper module could plausibly have created, in FK-safe
 * order. Tests call this in afterEach/afterAll — safe to run even if nothing
 * from this run exists (all deletes are scoped to the "TEST-" naming markers
 * this module uses, so it never touches real seeded data).
 */
async function cleanupTestData() {
  // POS Control Phase 1 (till-lock) — references both product and user with
  // the default Restrict onDelete, must go before their deletes below.
  await prisma.cashierCartLine.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.cashierScanEvent.deleteMany({ where: { session: { user: { email: { contains: '@smartpos.test' } } } } });
  await prisma.cashierCartSession.deleteMany({ where: { user: { email: { contains: '@smartpos.test' } } } });
  await prisma.supervisorApproval.deleteMany({ where: { approver: { email: { contains: '@smartpos.test' } } } });

  await prisma.stockMovement.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.refundItem.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.refund.deleteMany({ where: { originalSale: { user: { email: { contains: '@smartpos.test' } } } } });
  await prisma.debitNoteItem.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.debitNote.deleteMany({ where: { sale: { user: { email: { contains: '@smartpos.test' } } } } });
  await prisma.saleItem.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.sale.deleteMany({ where: { user: { email: { contains: '@smartpos.test' } } } });

  // Phase 3: business-management line items reference Product with the
  // default Restrict onDelete — must be gone before the product/supplier
  // deletes below. Scoped by EITHER marker since a fixture might only set
  // one (e.g. a supplier return against a product not itself named TEST-SKU-
  // in some future test), covering both is cheap insurance against drift.
  await prisma.supplierReturnItem.deleteMany({
    where: {
      OR: [
        { product: { sku: { startsWith: 'TEST-SKU-' } } },
        { supplierReturn: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } },
      ],
    },
  });
  await prisma.supplierReturn.deleteMany({ where: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } });
  await prisma.goodsReceivedNoteItem.deleteMany({
    where: {
      OR: [
        { product: { sku: { startsWith: 'TEST-SKU-' } } },
        { goodsReceivedNote: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } },
      ],
    },
  });
  await prisma.goodsReceivedNote.deleteMany({ where: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } });
  await prisma.purchaseOrderItem.deleteMany({
    where: {
      OR: [
        { product: { sku: { startsWith: 'TEST-SKU-' } } },
        { purchaseOrder: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } },
      ],
    },
  });
  await prisma.purchaseOrder.deleteMany({ where: { supplier: { name: { startsWith: 'TEST-Supplier-' } } } });

  // Forecourt module — FuelTransaction.productId is Restrict (default),
  // so it must go before the product deletes below, same reasoning as
  // StockAdjustment above. FiscalRecord isn't itself marked with a TEST-
  // prefix, so we resolve which ones are test data via the FuelTransaction
  // rows that reference them, before those rows are gone.
  {
    const testFuelTransactions = await prisma.fuelTransaction.findMany({
      where: {
        OR: [
          { pump: { code: { startsWith: 'TEST-PUMP-' } } },
          { attendant: { attendantCode: { startsWith: 'TEST-ATT-' } } },
          { product: { sku: { startsWith: 'TEST-SKU-' } } },
        ],
      },
      select: { id: true, fiscalRecordId: true },
    });
    await prisma.fuelTransaction.deleteMany({ where: { id: { in: testFuelTransactions.map((t) => t.id) } } });
    await prisma.fiscalRecord.deleteMany({
      where: { id: { in: testFuelTransactions.map((t) => t.fiscalRecordId).filter(Boolean) } },
    });
  }
  await prisma.attendant.deleteMany({ where: { attendantCode: { startsWith: 'TEST-ATT-' } } });
  await prisma.pump.deleteMany({ where: { code: { startsWith: 'TEST-PUMP-' } } });

  // Matched by product, not just batchNumber prefix — restoreStockForRefund
  // creates its own "RFD-..." batches on refund, not "TEST-BATCH-" ones.
  await prisma.inventoryBatch.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  await prisma.inventory.deleteMany({ where: { product: { sku: { startsWith: 'TEST-SKU-' } } } });
  // StockAdjustment.productId is Restrict, so these must go before the
  // products. Nothing created them until the stock-take importer did, which
  // is why cleanup got away without this until now — and why the resulting
  // FK failure aborted cleanup mid-way and poisoned later, unrelated tests.
  await prisma.stockAdjustment.deleteMany({
    where: { product: { sku: { startsWith: 'TEST-SKU-' } } },
  });
  // ProductComposition.parentProductId/componentProductId are both Restrict —
  // same reasoning as stockAdjustment above, on both sides of the relation.
  // Matched by category, not sku prefix: a product created with sku:null
  // (e.g. a "no SKU" validation fixture) would never match a sku-prefix
  // filter, leaving it — and its category — orphaned and failing the next
  // category deleteMany with an FK violation on an unrelated test run.
  await prisma.productComposition.deleteMany({
    where: {
      OR: [
        { parentProduct: { category: { name: { startsWith: 'Test Category ' } } } },
        { componentProduct: { category: { name: { startsWith: 'Test Category ' } } } },
      ],
    },
  });
  await prisma.product.deleteMany({ where: { sku: { startsWith: 'TEST-SKU-' } } });
  // Catches products left behind by the sku-prefix filter above (sku:null
  // fixtures, or a custom sku that doesn't follow the TEST-SKU- convention)
  // as long as they're attached to a test-created category — which nearly
  // all test products are.
  await prisma.product.deleteMany({ where: { category: { name: { startsWith: 'Test Category ' } } } });
  await prisma.category.deleteMany({ where: { name: { startsWith: 'Test Category ' } } });
  // ZReport/CashierDeclaration/ShiftAdjustment reference Shift with the
  // default Restrict onDelete — must be gone before the shift delete below.
  // CashierDeclaration and ShiftAdjustment both also reference ZReport
  // directly, so they must go before ZReport too.
  await prisma.cashierDeclaration.deleteMany({ where: { shift: { user: { email: { contains: '@smartpos.test' } } } } });
  await prisma.shiftAdjustment.deleteMany({ where: { shift: { user: { email: { contains: '@smartpos.test' } } } } });
  await prisma.zReport.deleteMany({ where: { shift: { user: { email: { contains: '@smartpos.test' } } } } });
  // Shift deletion cascades to shift_cash_movements; must happen before the
  // user delete below (Shift.userId is onDelete: Restrict).
  await prisma.shift.deleteMany({ where: { user: { email: { contains: '@smartpos.test' } } } });
  await prisma.staffInvitation.deleteMany({ where: { email: { endsWith: '@staffinv.test' } } });
  await prisma.emailOutbox.deleteMany({ where: { OR: [{ recipientEmail: { endsWith: '@staffinv.test' } }, { recipientEmail: { endsWith: '@smartpos.test' } }] } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@staffinv.test' } } });
  await prisma.user.deleteMany({ where: { email: { contains: '@smartpos.test' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@cashier.invalid' } } });

  await prisma.customer.deleteMany({ where: { name: { startsWith: 'TEST-Customer-' } } });
  await prisma.supplier.deleteMany({ where: { name: { startsWith: 'TEST-Supplier-' } } });

  // V1 register/till model — Till.registerId is onDelete: Restrict (required
  // relation), so Till must go before Register. Sale/Shift references to
  // either are onDelete: SetNull (both optional), already unblocked by the
  // shift/sale cleanup above regardless of ordering here.
  await prisma.tillDevice.deleteMany({ where: { till: { code: { startsWith: 'TEST-TILL-' } } } });
  await prisma.deviceEnrolment.deleteMany({ where: { till: { code: { startsWith: 'TEST-TILL-' } } } });
  await prisma.till.deleteMany({ where: { code: { startsWith: 'TEST-TILL-' } } });
  await prisma.register.deleteMany({ where: { code: { startsWith: 'TEST-REG-' } } });
}

module.exports = {
  prisma,
  createTestBranch,
  createTestUser,
  createTestCategory,
  createTestProduct,
  createTestInventory,
  createTestBatch,
  createSellableProduct,
  createTestSale,
  createTestShift,
  createTestRegister,
  createTestTill,
  createTestAttendant,
  createTestPump,
  createTestCustomer,
  createTestSupplier,
  createTestPurchaseOrder,
  createTestGoodsReceivedNote,
  cleanupTestData,
  DEFAULT_BRANCH_CODE,
};

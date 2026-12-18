const { PrismaClient } = require('@prisma/client');
const bcrypt = require('bcryptjs');
const { ensureDefaultBranch } = require('../lib/ensureDefaultBranch');
const { ensureDefaultBusinessProfile } = require('../lib/ensureBusinessProfile');
const { ensureDefaultMembership } = require('../lib/ensureDefaultTenant');
const { DEFAULT_PERMISSIONS } = require('../lib/permissions');

const prisma = new PrismaClient();

/**
 * Seed the configurable RolePermission matrix from lib/permissions.js's
 * DEFAULT_PERMISSIONS. Idempotent (upsert on the [role, permission] unique
 * key) so re-running this script — including on an install that already has
 * admin-edited grants — never clobbers a deliberate customization; it only
 * ensures every currently-known permission has a row, defaulting new ones
 * (e.g. after an app upgrade adds a permission) to granted for the roles
 * that had it in the default matrix, and simply absent (not granted) for
 * roles that didn't.
 */
async function ensureRolePermissionsSeeded() {
  let created = 0;
  for (const [role, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
    for (const permission of permissions) {
      const result = await prisma.rolePermission.upsert({
        where: { tenantId_role_permission: { tenantId: 'tenant_legacy_default', role, permission } },
        update: {},
        create: { tenantId: 'tenant_legacy_default', role, permission, granted: true },
      });
      if (result) created += 1;
    }
  }
  return created;
}

async function main() {
  console.log('🌱 Starting database seed...');

  await ensureDefaultBranch();
  console.log('✅ Default branch ensured (main)');

  await ensureDefaultBusinessProfile();
  console.log('✅ Default business profile ensured');

  const rolePermissionCount = await ensureRolePermissionsSeeded();
  console.log(`✅ Role permissions ensured (${rolePermissionCount} grants across ${Object.keys(DEFAULT_PERMISSIONS).length} roles)`);

  // Create default admin user
  const adminPassword = await bcrypt.hash('admin123', 10);
  const admin = await prisma.user.upsert({
    where: { email: 'admin@smartpos.com' },
    update: {},
    create: {
      email: 'admin@smartpos.com',
      name: 'Admin User',
      password: adminPassword,
      role: 'ADMIN'
    }
  });

  // Create cashier user
  const cashierPassword = await bcrypt.hash('cashier123', 10);
  const cashier = await prisma.user.upsert({
    where: { email: 'cashier@smartpos.com' },
    update: {},
    create: {
      email: 'cashier@smartpos.com',
      name: 'Cashier User',
      password: cashierPassword,
      role: 'CASHIER'
    }
  });

  // Seed users belong to the legacy tenant (the existing single business).
  await ensureDefaultMembership(admin.id, 'ADMIN', prisma);
  await ensureDefaultMembership(cashier.id, 'CASHIER', prisma);

  // Create categories
  const beveragesCategory = await prisma.category.create({
    data: {
      tenantId: 'tenant_legacy_default',
      name: 'Beverages',
      description: 'Soft drinks, juices, and other beverages'
    }
  });

  const snacksCategory = await prisma.category.create({
    data: {
      tenantId: 'tenant_legacy_default',
      name: 'Snacks',
      description: 'Chips, crackers, and other snacks'
    }
  });

  const dairyCategory = await prisma.category.create({
    data: {
      tenantId: 'tenant_legacy_default',
      name: 'Dairy',
      description: 'Milk, cheese, and dairy products'
    }
  });

  const categories = [beveragesCategory, snacksCategory, dairyCategory];

  // Create sample products
  const products = await Promise.all([
    prisma.product.create({
      data: {
        tenantId: 'tenant_legacy_default',
        name: 'Coca Cola 500ml',
        description: 'Refreshing cola drink',
        price: 2.50,
        cost: 1.50,
        sku: 'COKE500',
        barcode: '123456789012',
        minStockLevel: 10,
        categoryId: categories[0].id,
        taxRate: 16,
        vatCategoryCode: 'STANDARD',
        zraClassificationCode: 'BVRG001'
      }
    }),
    prisma.product.create({
      data: {
        tenantId: 'tenant_legacy_default',
        name: 'Lays Chips Original',
        description: 'Classic potato chips',
        price: 3.00,
        cost: 2.00,
        sku: 'LAYS001',
        barcode: '123456789013',
        minStockLevel: 5,
        categoryId: categories[1].id,
        taxRate: 16,
        vatCategoryCode: 'STANDARD',
        zraClassificationCode: 'SNCK001'
      }
    }),
    prisma.product.create({
      data: {
        tenantId: 'tenant_legacy_default',
        name: 'Fresh Milk 1L',
        description: 'Fresh whole milk',
        price: 4.50,
        cost: 3.00,
        sku: 'MILK1L',
        barcode: '123456789014',
        minStockLevel: 8,
        categoryId: categories[2].id,
        hasExpiry: true,
        shelfLifeDays: 7,
        taxRate: 16,
        vatCategoryCode: 'STANDARD',
        zraClassificationCode: 'DARY001'
      }
    })
  ]);

  console.log('✅ Database seeded successfully!');
  console.log('📊 Created:');
  console.log(`   - ${categories.length} categories`);
  console.log(`   - ${products.length} products`);
  console.log(`   - 2 users (admin & cashier)`);
  console.log('');
  console.log('🔑 Login credentials:');
  console.log('   Admin: admin@smartpos.com / admin123');
  console.log('   Cashier: cashier@smartpos.com / cashier123');
}

main()
  .catch((e) => {
    console.error(e);
    process.exit(1);
  })
  .finally(async () => {
    await prisma.$disconnect();
  });

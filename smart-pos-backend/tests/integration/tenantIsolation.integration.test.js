import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';

// Shared module instances with the app (Node's require cache).
const req = createRequire(import.meta.url);
const prisma = req('../../lib/prisma.js');
const context = req('../../lib/tenantContext.js');
const scope = req('../../lib/tenantScope.js');
const permissions = req('../../lib/permissions.js');
const profiles = req('../../lib/ensureBusinessProfile.js');

const A = 'tenant_legacy_default';
let B;
const tag = `iso-${Date.now().toString(36)}`;
const as = (tenantId, fn) => context.runWithTenant(tenantId, fn);
const system = (fn) => context.runAsSystem('isolation test cleanup', fn);

async function rejects(promise) {
  try {
    await promise;
  } catch (e) {
    return e;
  }
  throw new Error('expected the call to be refused, but it succeeded');
}

beforeAll(async () => {
  const t = await prisma.tenant.create({
    data: {
      slug: `${tag}-b`,
      legalName: 'Isolation Test B',
      tradingName: 'Isolation Test B',
      contactName: 'Tester',
      contactEmail: `${tag}@example.invalid`,
      status: 'ACTIVE',
    },
  });
  B = t.id;
});

afterAll(async () => {
  await system(async () => {
    await prisma.purchaseOrderItem.deleteMany({ where: { purchaseOrder: { poNumber: { startsWith: tag } } } });
    await prisma.purchaseOrder.deleteMany({ where: { poNumber: { startsWith: tag } } });
    await prisma.supplier.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.branch.deleteMany({ where: { code: { startsWith: tag } } });
    await prisma.product.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.category.deleteMany({ where: { name: { startsWith: tag } } });
    await prisma.rolePermission.deleteMany({ where: { tenantId: B } });
    await prisma.businessProfile.deleteMany({ where: { tenantId: B } });
    await prisma.auditLog.deleteMany({ where: { description: { startsWith: tag } } });
  });
  await prisma.tenant.delete({ where: { id: B } });
});

describe('merchant context', () => {
  it('a query returned unstarted from runWithTenant still runs for that merchant', async () => {
    const made = await context.runWithTenant(B, () => prisma.category.create({ data: { name: `${tag}-lazy` } }));
    expect(made.tenantId).toBe(B);
    const seen = await context.runWithTenant(A, () => prisma.category.findMany({ where: { name: `${tag}-lazy` } }));
    expect(seen).toHaveLength(0);
  });

  it('refuses business data when no merchant is known (fails closed), outside the test fallback', async () => {
    const saved = process.env.TENANT_TEST_FALLBACK;
    delete process.env.TENANT_TEST_FALLBACK;
    try {
      const e = await rejects(prisma.product.findMany());
      expect(e.code).toBe('TENANT_CONTEXT_MISSING');
      const w = await rejects(prisma.category.create({ data: { name: `${tag}-nocontext` } }));
      expect(w.code).toBe('TENANT_CONTEXT_MISSING');
    } finally {
      process.env.TENANT_TEST_FALLBACK = saved;
    }
  });

  it('a deliberate system context sees every merchant, and must say why', async () => {
    await as(A, () => prisma.category.create({ data: { name: `${tag}-sys-a` } }));
    await as(B, () => prisma.category.create({ data: { name: `${tag}-sys-b` } }));
    const both = await system(() => prisma.category.findMany({ where: { name: { startsWith: `${tag}-sys` } } }));
    expect(both.map((c) => c.tenantId).sort()).toEqual([A, B].sort());
    expect(() => context.runAsSystem('', () => 1)).toThrow();
  });

  it('platform tables are not scoped: the platform can read any customer', async () => {
    const t = await context.runWithTenant(A, () => prisma.tenant.findUnique({ where: { id: B } }));
    expect(t.id).toBe(B);
  });
});

describe('one merchant cannot reach another merchant’s rows', () => {
  let catA;
  let prodA;
  beforeAll(async () => {
    catA = await as(A, () => prisma.category.create({ data: { name: `${tag}-cat` } }));
    prodA = await as(A, () =>
      prisma.product.create({ data: { name: `${tag}-prod`, price: 5, sku: `${tag}-SKU`, barcode: `${tag}-BAR`, categoryId: catA.id } })
    );
  });

  it('stamps new rows with the signed-in merchant', () => {
    expect(catA.tenantId).toBe(A);
    expect(prodA.tenantId).toBe(A);
  });

  it('cannot read them: list, count, first, by id, by code', async () => {
    await as(B, async () => {
      expect(await prisma.product.findMany({ where: { name: { startsWith: tag } } })).toHaveLength(0);
      expect(await prisma.product.count({ where: { name: { startsWith: tag } } })).toBe(0);
      expect(await prisma.product.findFirst({ where: { id: prodA.id } })).toBeNull();
      expect(await prisma.product.findUnique({ where: { id: prodA.id } })).toBeNull();
      expect(await prisma.product.findUnique({ where: { sku: `${tag}-SKU` } })).toBeNull();
      expect((await prisma.product.aggregate({ _count: true, where: { id: prodA.id } }))._count).toBe(0);
      expect(await prisma.product.groupBy({ by: ['categoryId'], where: { id: prodA.id }, _count: true })).toEqual([]);
    });
    // and the owner still can
    await as(A, async () => {
      expect((await prisma.product.findUnique({ where: { id: prodA.id } })).id).toBe(prodA.id);
      expect((await prisma.product.findUnique({ where: { sku: `${tag}-SKU` } })).id).toBe(prodA.id);
    });
  });

  it('cannot change or delete them', async () => {
    await as(B, async () => {
      expect((await rejects(prisma.product.update({ where: { id: prodA.id }, data: { price: 1 } }))).code).toBe('P2025');
      expect((await rejects(prisma.product.delete({ where: { id: prodA.id } }))).code).toBe('P2025');
      expect((await prisma.product.updateMany({ where: { id: prodA.id }, data: { price: 1 } })).count).toBe(0);
      expect((await prisma.product.deleteMany({ where: { id: prodA.id } })).count).toBe(0);
      // an upsert on someone else's id cannot overwrite it either
      await rejects(prisma.product.upsert({
        where: { id: prodA.id },
        create: { id: prodA.id, name: `${tag}-steal`, price: 1, categoryId: catA.id },
        update: { price: 1 },
      }));
    });
    const still = await as(A, () => prisma.product.findUnique({ where: { id: prodA.id } }));
    expect(still.price).toBe(5);
    expect(still.name).toBe(`${tag}-prod`);
  });

  it('cannot move a row to another merchant, or name another merchant on create', async () => {
    await as(A, async () => {
      expect((await rejects(prisma.product.update({ where: { id: prodA.id }, data: { tenantId: B } }))).code).toBe('TENANT_MISMATCH');
      expect((await rejects(prisma.category.create({ data: { name: `${tag}-x`, tenantId: B } }))).code).toBe('TENANT_MISMATCH');
      expect((await rejects(prisma.category.findMany({ where: { tenantId: B } }))).code).toBe('TENANT_MISMATCH');
    });
  });

  it('cannot link a new row to another merchant’s row, by connect (not found) or by raw id (the database refuses)', async () => {
    const viaConnect = await as(B, () =>
      rejects(prisma.product.create({ data: { name: `${tag}-link`, price: 1, category: { connect: { id: catA.id } } } }))
    );
    expect(viaConnect.code).toBe('P2025'); // the application layer: the category is "not found" for B
    const viaId = await as(B, () => rejects(prisma.product.create({ data: { name: `${tag}-link2`, price: 1, categoryId: catA.id } })));
    expect(viaId.code).toBe('P2003');
    // updating an existing row to point across merchants is refused too
    const catB = await as(B, () => prisma.category.create({ data: { name: `${tag}-cb2` } }));
    const prodB = await as(B, () => prisma.product.create({ data: { name: `${tag}-pb2`, price: 1, categoryId: catB.id } }));
    const moved = await as(B, () => rejects(prisma.product.update({ where: { id: prodB.id }, data: { categoryId: catA.id } })));
    expect(moved.code).toBe('P2003');
  });

  it('even a deliberate system context cannot move a row to another merchant', async () => {
    const e = await system(() => rejects(prisma.product.updateMany({ where: { id: prodA.id }, data: { tenantId: B } })));
    expect(e.message).toMatch(/another merchant/);
    expect((await as(A, () => prisma.product.findUnique({ where: { id: prodA.id } }))).tenantId).toBe(A);
  });

  it('every link between business tables is guarded by the database', async () => {
    const rows = await system(() => prisma.$queryRawUnsafe(`
      SELECT c.relname AS tbl FROM pg_class c
      JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
      JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenantId' AND NOT a.attisdropped
      WHERE c.relkind = 'r'
        AND c.relname NOT IN ('tenant_memberships','admin_invitations','email_outbox','platform_audit_logs')
        AND NOT EXISTS (SELECT 1 FROM pg_trigger t WHERE t.tgrelid = c.oid AND t.tgname = 'tenant_link_guard')`));
    expect(rows.map((r) => r.tbl)).toEqual([]);
  });
});

describe('per-merchant uniqueness', () => {
  it('two merchants can use the same product code; the same merchant cannot repeat it', async () => {
    const code = `${tag}-SAME`;
    const make = (name, categoryId) => prisma.product.create({ data: { name, price: 1, sku: code, categoryId } });
    const catA = await as(A, () => prisma.category.create({ data: { name: `${tag}-ca` } }));
    const catB = await as(B, () => prisma.category.create({ data: { name: `${tag}-cb` } }));
    const a = await as(A, () => make(`${tag}-pa`, catA.id));
    const b = await as(B, () => make(`${tag}-pb`, catB.id));
    expect(a.tenantId).toBe(A);
    expect(b.tenantId).toBe(B);
    expect((await as(A, () => prisma.product.findUnique({ where: { sku: code } }))).id).toBe(a.id);
    expect((await as(B, () => prisma.product.findUnique({ where: { sku: code } }))).id).toBe(b.id);
    const dup = await as(A, () => rejects(make(`${tag}-pa2`, catA.id)));
    expect(dup.code).toBe('P2002');
  });
});

describe('nested writes', () => {
  it('stamps every nested create, and the rows it connects to must belong to the same merchant', async () => {
    const supplier = await as(B, () => prisma.supplier.create({ data: { name: `${tag}-sup` } }));
    const cat = await as(B, () => prisma.category.create({ data: { name: `${tag}-nc` } }));
    const prod = await as(B, () => prisma.product.create({ data: { name: `${tag}-np`, price: 2, categoryId: cat.id } }));
    // the same ZRA branch id as the original workspace's head office: allowed, it is per merchant now
    const branch = await as(B, () => prisma.branch.create({ data: { code: `${tag}-BR`, bhfId: '000', name: `${tag} branch`, address: 'x' } }));
    expect(branch.tenantId).toBe(B);
    const po = await as(B, () =>
      prisma.purchaseOrder.create({
        data: {
          poNumber: `${tag}-PO`,
          supplierId: supplier.id,
          branchId: branch.code,
          status: 'DRAFT',
          subtotal: 2,
          total: 2,
          items: { create: [{ productId: prod.id, quantityOrdered: 1, unitCost: 2, total: 2 }] },
        },
        include: { items: true },
      })
    );
    expect(po.tenantId).toBe(B);
    expect(po.items).toHaveLength(1);
    expect(po.items[0].tenantId).toBe(B);
    // the same order number in the other merchant is a different order
    const supA = await as(A, () => prisma.supplier.create({ data: { name: `${tag}-supa` } }));
    const branchA = await as(A, () => prisma.branch.create({ data: { code: `${tag}-BRA`, bhfId: `${tag}-A`, name: `${tag} branch a`, address: 'x' } }));
    const poA = await as(A, () =>
      prisma.purchaseOrder.create({ data: { poNumber: `${tag}-PO`, supplierId: supA.id, branchId: branchA.code, status: 'DRAFT', subtotal: 0, total: 0 } })
    );
    expect(poA.tenantId).toBe(A);
    expect(poA.id).not.toBe(po.id);
    // merchant A cannot see B's order lines
    expect(await as(A, () => prisma.purchaseOrderItem.count({ where: { purchaseOrderId: po.id } }))).toBe(0);
  });
});

describe('permissions are per merchant', () => {
  it('a permission change in one merchant does not alter another’s', async () => {
    const before = await permissions.getEffectivePermissions('CASHIER', B); // none stored for B: defaults
    expect(before).toContain('sales:write');
    await as(B, async () => {
      await permissions.setRolePermission('CASHIER', 'products:read', true, null); // a role with no grants at all falls back to defaults, on purpose
      await permissions.setRolePermission('CASHIER', 'sales:write', false, null);
    });
    const afterB = await permissions.getEffectivePermissions('CASHIER', B);
    const afterA = await permissions.getEffectivePermissions('CASHIER', A);
    expect(afterB).not.toContain('sales:write');
    expect(afterA).toContain('sales:write');
    const rowsA = await as(A, () => prisma.rolePermission.count({ where: { permission: 'sales:write', role: 'CASHIER', granted: false } }));
    expect(rowsA).toBe(0);
  });
});

describe('business profile', () => {
  it('each merchant has its own receipt profile, named after itself', async () => {
    const pa = await as(A, () => profiles.getBusinessProfile());
    const pb = await as(B, () => profiles.getBusinessProfile());
    expect(pa.id).toBe('default');
    expect(pa.tenantId).toBe(A);
    expect(pb.id).toBe(`profile_${B}`);
    expect(pb.tenantId).toBe(B);
    expect(pb.tradingName).toBe('Isolation Test B'); // its own registered name, not the demo store's
    // changing one does not touch the other
    await as(B, () => prisma.businessProfile.update({ where: { id: pb.id }, data: { tradingName: 'B Shop Renamed' } }));
    expect((await as(A, () => profiles.getBusinessProfile())).tradingName).toBe(pa.tradingName);
  });
});

describe('audit entries', () => {
  it('belong to the signed-in merchant; events before sign-in belong to no merchant and are invisible to every one', async () => {
    const make = (description) => ({
      id: `${tag}-${Math.random().toString(36).slice(2)}`,
      eventType: 'TEST', description, hash: 'x',
    });
    const inA = make(`${tag} in A`);
    const nowhere = make(`${tag} nowhere`);
    await as(A, () => prisma.auditLog.create({ data: inA }));
    const saved = process.env.TENANT_TEST_FALLBACK;
    delete process.env.TENANT_TEST_FALLBACK;
    try {
      await prisma.auditLog.create({ data: nowhere }); // no merchant: allowed for audit only
    } finally {
      process.env.TENANT_TEST_FALLBACK = saved;
    }
    const seenByA = await as(A, () => prisma.auditLog.findMany({ where: { description: { startsWith: tag } } }));
    const seenByB = await as(B, () => prisma.auditLog.findMany({ where: { description: { startsWith: tag } } }));
    expect(seenByA.map((r) => r.description)).toEqual([`${tag} in A`]);
    expect(seenByB).toHaveLength(0);
    const raw = await system(() => prisma.auditLog.findUnique({ where: { id: nowhere.id } }));
    expect(raw.tenantId).toBeNull();
  });
});

describe('the argument rewriting itself (pure)', () => {
  const T = 'T1';
  it('adds the merchant to every filter and stamps creates, nested ones included', () => {
    expect(scope.scopeArgs('Product', 'findMany', { where: { name: 'x' } }, T).where).toEqual({ name: 'x', tenantId: T });
    expect(scope.scopeArgs('Product', 'count', {}, T).where).toEqual({ tenantId: T });
    expect(scope.scopeArgs('Product', 'findUnique', { where: { id: '1' } }, T).where).toEqual({ id: '1', tenantId: T });
    expect(scope.scopeArgs('Product', 'findUnique', { where: { sku: 'S' } }, T).where).toEqual({ tenantId: T, tenantId_sku: { tenantId: T, sku: 'S' } });
    expect(scope.scopeArgs('RolePermission', 'upsert', { where: { role_permission: { role: 'ADMIN', permission: 'p' } }, create: { role: 'ADMIN', permission: 'p' }, update: {} }, T).where)
      .toEqual({ tenantId: T, tenantId_role_permission: { tenantId: T, role: 'ADMIN', permission: 'p' } });
    const c = scope.scopeArgs('Category', 'create', { data: { name: 'n' } }, T).data;
    expect(c).toEqual({ name: 'n', tenantId: T });
    const checked = scope.scopeArgs('Product', 'create', { data: { name: 'n', price: 1, category: { connect: { id: 'c' } } } }, T).data;
    expect(checked.tenant).toEqual({ connect: { id: T } });
    expect(checked.category).toEqual({ connect: { id: 'c', tenantId: T } });
    expect(checked.tenantId).toBeUndefined();
    const many = scope.scopeArgs('Category', 'createMany', { data: [{ name: 'a' }, { name: 'b' }] }, T).data;
    expect(many.every((d) => d.tenantId === T)).toBe(true);
  });
  it('leaves people and ZRA’s own code lists alone, and knows which models are scoped', () => {
    expect(scope.scoped.has('Product')).toBe(true);
    expect(scope.scoped.has('SaleItem')).toBe(true);
    expect(scope.scoped.has('User')).toBe(false);
    expect(scope.scoped.has('ZraCode')).toBe(false);
    expect(scope.scoped.has('Tenant')).toBe(false);
    expect(scope.scoped.has('TenantMembership')).toBe(false);
    expect(scope.scoped.size).toBe(58);
  });
});

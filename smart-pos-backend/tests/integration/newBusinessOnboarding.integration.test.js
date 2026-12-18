import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import removeWorkspaces from '../helpers/removeWorkspaces.js';
import platformRouter from '../../routes/platform.js';
import publicRoutes from '../../routes/public.js';
import usersRouter from '../../routes/users.js';
import branchesRouter from '../../routes/branches.js';
import salesRouter from '../../routes/sales.js';
import zraDeviceRoutes from '../../routes/zraDevice.js';

const req = createRequire(import.meta.url);
const context = req('../../lib/tenantContext.js');
const { defaultBranchCode } = req('../../lib/branchCode.js');
const { createPendingSale, completeSaleAfterFiscalSuccess } = req('../../lib/saleFiscal.js');
const { DEFAULT_PERMISSIONS } = req('../../lib/permissions.js');
const { createTestBranch, cleanupTestData, prisma } = testData;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 } };
const app = express();
app.use(express.json());
app.use('/api/platform', platformRouter);
app.use('/api/public', publicRoutes.buildPublicRouter(BIG));
app.use('/api/users', usersRouter);
app.use('/api/branches', branchesRouter);
app.use('/api/sales', salesRouter);
app.use('/api/zra/device', zraDeviceRoutes);

const tag = `onb${Date.now()}`;
const PW = 'correct horse battery staple';
const system = (fn) => context.runAsSystem('onboarding test', fn);

let platformOwner;
const biz = {}; // A and B: { tenant, owner, token, branch }

async function approveAndSignIn(label) {
  const n = `${tag}-${label}`;
  const created = await request(app).post('/api/platform/customers').set('Authorization', `Bearer ${jwt.sign({ userId: platformOwner.id, email: platformOwner.email, role: 'VIEWER' }, process.env.JWT_SECRET, { expiresIn: '1h' })}`).send({
    legalName: `TEST-${n} Limited`, tradingName: `TEST-${n}`, contactName: 'Chanda Mwansa',
    contactEmail: `owner-${n}@onboard.test`, adminName: 'Chanda Mwansa', adminEmail: `admin-${n}@onboard.test`, address: 'Plot 1, Cairo Road, Lusaka',
  });
  expect(created.status).toBe(201);
  const accepted = await request(app).post(`/api/public/invitations/${created.body.invitation.token}/accept`).send({ name: 'Chanda Mwansa', password: PW });
  expect(accepted.status).toBeLessThan(300);
  const login = await request(app).post('/api/users/login').send({ email: `admin-${n}@onboard.test`, password: PW });
  expect(login.status).toBe(200);
  return { tenant: created.body.tenant, token: login.body.token, userId: login.body.user.id };
}
const as = (b) => ({ Authorization: `Bearer ${b.token}` });

beforeAll(async () => {
  await createTestBranch();
  platformOwner = await prisma.user.create({
    data: { email: `po-${tag}@onboard.test`, name: 'Platform Owner', password: await bcrypt.hash('x'.repeat(14), 4), role: 'VIEWER' },
  });
  await prisma.platformAccess.create({ data: { userId: platformOwner.id, role: 'PLATFORM_OWNER' } });
  biz.A = await approveAndSignIn('a');
  biz.B = await approveAndSignIn('b');
});

afterAll(async () => {
  const ids = [biz.A, biz.B].filter(Boolean).map((b) => b.tenant.id);
  await new Promise((r) => setTimeout(r, 300));
  await system(async () => {
    const where = { tenantId: { in: ids } };
    await prisma.receiptSnapshot.deleteMany({ where });
    await prisma.saleItem.deleteMany({ where });
    await prisma.stockMovement.deleteMany({ where });
    await prisma.sale.deleteMany({ where });
    await prisma.inventoryBatch.deleteMany({ where });
    await prisma.inventory.deleteMany({ where });
    await prisma.product.deleteMany({ where });
    await prisma.category.deleteMany({ where });
    await prisma.zraDeviceSettings.deleteMany({ where });
  });
  const people = await prisma.user.findMany({ where: { tenantMemberships: { some: { tenantId: { in: ids } } } }, select: { id: true } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: ids } } });
  await prisma.adminInvitation.deleteMany({ where: { tenantId: { in: ids } } });
  await prisma.emailOutbox.deleteMany({ where: { tenantId: { in: ids } } });
  await system(async () => {
    await prisma.user.deleteMany({ where: { id: { in: people.map((p) => p.id) } } });
    await removeWorkspaces(prisma, { id: { in: ids } });
  });
  await prisma.tenant.deleteMany({ where: { id: { in: ids } } });
  await prisma.customerRegistration.deleteMany({ where: { contactEmail: { endsWith: '@onboard.test' } } });
  await prisma.platformAccess.deleteMany({ where: { userId: platformOwner.id } });
  await prisma.platformAuditLog.deleteMany({ where: { tenantId: { in: ids } } });
  await prisma.user.deleteMany({ where: { id: platformOwner.id } });
  await cleanupTestData();
});

describe('approving a business sets it up completely', () => {
  it('creates its own branch, register, till, receipt profile and permission matrix', async () => {
    for (const label of ['A', 'B']) {
      const id = biz[label].tenant.id;
      const owned = await system(async () => ({
        branches: await prisma.branch.findMany({ where: { tenantId: id } }),
        registers: await prisma.register.findMany({ where: { tenantId: id } }),
        tills: await prisma.till.findMany({ where: { tenantId: id } }),
        profiles: await prisma.businessProfile.findMany({ where: { tenantId: id } }),
        grants: await prisma.rolePermission.count({ where: { tenantId: id } }),
      }));
      expect(owned.branches).toHaveLength(1);
      expect(owned.branches[0].code).toBe(defaultBranchCode(id));
      expect(owned.branches[0].code).toMatch(/^main~[a-z0-9]{10}$/);
      expect(owned.registers).toMatchObject([{ code: 'REG-01', branchId: owned.branches[0].code }]);
      expect(owned.tills).toMatchObject([{ code: 'TILL-01', registerId: owned.registers[0].id }]);
      expect(owned.profiles).toHaveLength(1);
      expect(owned.profiles[0].tradingName).toMatch(new RegExp(`^TEST-${tag}`));
      // Its receipts must not carry another business's phone number or a returns policy it never chose.
      expect(JSON.stringify(owned.profiles[0].footerLines)).not.toMatch(/123 4567|Returns within/);
      expect(owned.grants).toBe(Object.values(DEFAULT_PERMISSIONS).flat().length);
      biz[label].branch = owned.branches[0].code;
    }
    expect(biz.A.branch).not.toBe(biz.B.branch);
  });

  it('leaves the original business untouched', async () => {
    const original = await prisma.branch.findUnique({ where: { code: 'main' } });
    expect(original.tenantId).toBe('tenant_legacy_default');
  });
});

describe('a new business signs in and works inside its own walls', () => {
  it('sees only its own branch, shown as "main"', async () => {
    for (const label of ['A', 'B']) {
      const res = await request(app).get('/api/branches').set(as(biz[label]));
      expect(res.status).toBe(200);
      expect(res.body.branches).toHaveLength(1);
      expect(res.body.branches[0]).toMatchObject({ code: biz[label].branch, displayCode: 'main' });
    }
  });

  it('two businesses can each add a branch with the same code', async () => {
    const body = { name: 'Shop Two', code: 'shop2', address: 'Kabwe' };
    const a = await request(app).post('/api/branches').set(as(biz.A)).send(body);
    const b = await request(app).post('/api/branches').set(as(biz.B)).send(body);
    expect(a.status).toBe(201);
    expect(b.status).toBe(201);
    expect(a.body.branch.displayCode).toBe('shop2');
    expect(a.body.branch.code).not.toBe(b.body.branch.code);
    const again = await request(app).post('/api/branches').set(as(biz.A)).send(body);
    expect(again.status).toBe(409);
    const listA = await request(app).get('/api/branches').set(as(biz.A));
    expect(listA.body.branches.map((x) => x.displayCode).sort()).toEqual(['main', 'shop2']);
  });

  it('the owner adds a cashier to the business\'s own branch', async () => {
    const res = await request(app).post('/api/users/cashiers').set(as(biz.A)).send({ name: 'Mulenga', branchId: biz.A.branch, pin: '482916' });
    expect(res.status).toBe(201);
    const crossed = await request(app).post('/api/users/cashiers').set(as(biz.A)).send({ name: 'Bwalya', branchId: biz.B.branch, pin: '482916' });
    expect([403, 404]).toContain(crossed.status);
  });

  it('rows that name no branch go to the business\'s own branch, never the original\'s', async () => {
    const stamped = await context.runWithTenant(biz.A.tenant.id, async () => {
      const shift = await prisma.shift.create({ data: { shiftNumber: `ONB-${tag}`, userId: biz.A.userId, openingFloat: 0 } });
      return shift.branchId;
    });
    expect(stamped).toBe(biz.A.branch);
    await system(() => prisma.shift.deleteMany({ where: { tenantId: biz.A.tenant.id } }));
  });
});

describe('selling needs the business\'s own ZRA device', () => {
  let productId;
  beforeAll(async () => {
    productId = await context.runWithTenant(biz.A.tenant.id, async () => {
      const category = await prisma.category.create({ data: { name: `Onboard ${tag}` } });
      const product = await prisma.product.create({
        data: { name: `Onboard item ${tag}`, price: 50, cost: 30, sku: `ONB-${tag}`, barcode: `ONB-${tag}`, categoryId: category.id, taxRate: 16 },
      });
      await prisma.inventory.create({ data: { productId: product.id, branchId: biz.A.branch, currentStock: 10, reservedStock: 0, averageCost: 30, lastCost: 30 } });
      await prisma.inventoryBatch.create({
        data: { productId: product.id, batchNumber: `ONB-B-${tag}`, quantity: 10, unitCost: 30, totalCost: 300, costPrice: 30, sellingPrice: 50, status: 'ACTIVE' },
      });
      return product.id;
    });
  });

  it('the till is told the business has no ZRA device yet, and who can fix it', async () => {
    const res = await request(app).get('/api/zra/device/ready').set(as(biz.A));
    expect(res.status).toBe(200);
    expect(res.body).toMatchObject({ ready: false, code: 'ZRA_NOT_CONFIGURED', canConfigure: true });
  });

  it('checkout is refused up front, with nothing reserved and no sale left behind', async () => {
    const res = await request(app).post('/api/sales/checkout').set(as(biz.A)).send({
      items: [{ productId, quantity: 2, price: 50 }], paymentMethod: 'CASH', branchId: biz.A.branch,
    });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('ZRA_NOT_CONFIGURED');
    const after = await context.runWithTenant(biz.A.tenant.id, async () => ({
      sales: await prisma.sale.count(),
      inventory: await prisma.inventory.findFirst({ where: { productId } }),
    }));
    expect(after.sales).toBe(0);
    expect(after.inventory.reservedStock).toBe(0);
  });

  it('once its device is saved, a sale is made in its own branch and only its own stock moves', async () => {
    const saved = await request(app).put('/api/zra/device').set(as(biz.A)).send({
      baseUrl: 'http://127.0.0.1:9', username: 'vsdc-user', password: 'a-device-password', tpin: '3000000001', bhfId: '000', dvcSrlNo: `SER-${tag}`,
    });
    expect(saved.status).toBe(200);
    expect((await request(app).get('/api/zra/device/ready').set(as(biz.A))).body.ready).toBe(true);
    // B saved nothing, so B is still refused.
    expect((await request(app).get('/api/zra/device/ready').set(as(biz.B))).body.ready).toBe(false);

    const completed = await context.runWithTenant(biz.A.tenant.id, async () => {
      const sale = await createPendingSale({ userId: biz.A.userId, items: [{ productId, quantity: 3, price: 50 }] });
      expect(sale.branchId).toBe(biz.A.branch);
      return completeSaleAfterFiscalSuccess(sale.id, { rcptNo: 'ONB-1', qrCode: 'QR', rcptSign: 'SIGN' }, {}, biz.A.branch);
    });
    expect(completed.status).toBe('COMPLETED');
    const stock = await context.runWithTenant(biz.A.tenant.id, () => prisma.inventory.findFirst({ where: { productId } }));
    expect(stock.currentStock).toBe(7);
    const others = await system(async () => ({
      b: await prisma.sale.count({ where: { tenantId: biz.B.tenant.id } }),
      original: await prisma.inventory.count({ where: { tenantId: 'tenant_legacy_default', productId } }),
    }));
    expect(others).toEqual({ b: 0, original: 0 });
  });
});

import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';

const req = createRequire(import.meta.url);
const context = req('../../lib/tenantContext.js');
const { topUpPermissions } = req('../../lib/permissionTopUp.js');
const { DEFAULT_PERMISSIONS } = req('../../lib/permissions.js');
const { prisma } = testData;

const tag = `topup${Date.now()}`;
const total = Object.values(DEFAULT_PERMISSIONS).flat().length;
const system = (fn) => context.runAsSystem('top-up test', fn);
let X; let Y;
const rows = (tenantId) => system(() => prisma.rolePermission.findMany({ where: { tenantId } }));
const makeTenant = (s) => prisma.tenant.create({ data: { slug: `${tag}-${s}`, legalName: s, tradingName: s, contactName: 't', contactEmail: `${tag}-${s}@example.invalid`, status: 'ACTIVE' } });

beforeAll(async () => {
  X = (await makeTenant('x')).id;
  Y = (await makeTenant('y')).id;
  await system(async () => {
    await prisma.rolePermission.createMany({ data: [
      { tenantId: X, role: 'ADMIN', permission: 'users:read', granted: true },
      { tenantId: X, role: 'ADMIN', permission: 'products:write', granted: false }, // switched off on purpose
      { tenantId: X, role: 'MANAGER', permission: 'users:read', granted: true },
    ] });
    const all = [];
    for (const [role, perms] of Object.entries(DEFAULT_PERMISSIONS)) for (const permission of perms) all.push({ tenantId: Y, role, permission, granted: true });
    await prisma.rolePermission.createMany({ data: all });
  });
});

afterAll(async () => {
  await system(() => prisma.rolePermission.deleteMany({ where: { tenantId: { in: [X, Y] } } }));
  await prisma.tenant.deleteMany({ where: { id: { in: [X, Y] } } });
});

describe('permission top-up', () => {
  it('adds the permissions a business is missing and leaves everything else alone', async () => {
    const out = await topUpPermissions({ tenantIds: [X, Y] });
    expect(out.added).toBe(total - 3);
    expect(out.businesses).toBe(1); // only X lacked any
    const x = await rows(X);
    expect(x).toHaveLength(total);
    // a permission an administrator switched off stays off
    expect(x.find((r) => r.role === 'ADMIN' && r.permission === 'products:write').granted).toBe(false);
    // what it already had is untouched; what it lacked is granted
    expect(x.find((r) => r.role === 'ADMIN' && r.permission === 'users:read').granted).toBe(true);
    const newlyAdded = x.filter((r) => r.role === 'CASHIER');
    expect(newlyAdded.length).toBe(DEFAULT_PERMISSIONS.CASHIER.length);
    expect(newlyAdded.every((r) => r.granted)).toBe(true);
    expect(await rows(Y)).toHaveLength(total);
  });

  it('running it again adds nothing', async () => {
    expect((await topUpPermissions({ tenantIds: [X, Y] })).added).toBe(0);
  });

  it('a permission added to the defaults later reaches a business that already has a full set', async () => {
    await system(() => prisma.rolePermission.deleteMany({ where: { tenantId: Y, role: 'ADMIN', permission: 'zra:admin' } }));
    const out = await topUpPermissions({ tenantIds: [Y] });
    expect(out.added).toBe(1);
    const back = (await rows(Y)).find((r) => r.role === 'ADMIN' && r.permission === 'zra:admin');
    expect(back.granted).toBe(true);
  });
});

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import bcrypt from 'bcryptjs';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import deviceRoutes from '../../routes/devices.js';

const { createTestBranch, createTestUser, createTestRegister, createTestTill, cleanupTestData, prisma } = testData;

const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);
app.use('/api/devices', deviceRoutes);

const PASSWORD = 'correct horse battery';
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const person = async (role, extra = {}) => createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4), ...extra });
const tokenOf = async (u) => (await request(app).post('/api/users/login').send({ email: u.email, password: PASSWORD })).body.token;

let other;
beforeAll(async () => {
  await createTestBranch();
  other = await prisma.branch.upsert({
    where: { code: 'test-other' },
    update: {},
    create: { code: 'test-other', bhfId: '001', name: 'Other Branch', address: 'x', province: 'x', district: 'x', isActive: true, zraRegistered: false },
  });
});
afterEach(cleanupTestData);

const add = (t, body) => request(app).post('/api/users/cashiers').set(bearer(t)).send(body);

describe('cashier list for managers', () => {
  it('an admin sees every branch, a manager only their own, others are refused', async () => {
    const admin = await tokenOf(await person('ADMIN'));
    const a = (await add(admin, { name: 'Main Person', branchId: 'main' })).body.user;
    const b = (await add(admin, { name: 'Other Person', branchId: other.code })).body.user;
    const all = await request(app).get('/api/users/cashiers').set(bearer(admin));
    expect(all.status).toBe(200);
    expect(all.body.map((u) => u.id)).toEqual(expect.arrayContaining([a.id, b.id]));
    const mine = await request(app).get('/api/users/cashiers').set(bearer(await tokenOf(await person('MANAGER'))));
    const ids = mine.body.map((u) => u.id);
    expect(ids).toContain(a.id);
    expect(ids).not.toContain(b.id);
    expect(Object.keys(mine.body[0]).sort()).toEqual(['branchId', 'createdAt', 'id', 'isActive', 'lastLoginAt', 'locked', 'name', 'pinOnly', 'role']);
    for (const role of ['SUPERVISOR', 'CASHIER', 'VIEWER']) {
      expect((await request(app).get('/api/users/cashiers').set(bearer(await tokenOf(await person(role))))).status).toBe(403);
    }
  });

  it('marks a cashier locked after five recent wrong PINs', async () => {
    const admin = await tokenOf(await person('ADMIN'));
    const c = (await add(admin, { name: 'Locked One', branchId: 'main' })).body.user;
    const calm = (await add(admin, { name: 'Calm One', branchId: 'main' })).body.user;
    await prisma.pinLoginAttempt.createMany({ data: Array.from({ length: 5 }, () => ({ deviceId: 'dev-x', userId: c.id })) });
    const list = (await request(app).get('/api/users/cashiers').set(bearer(admin))).body;
    expect(list.find((u) => u.id === c.id).locked).toBe(true);
    expect(list.find((u) => u.id === calm.id).locked).toBe(false);
    await prisma.pinLoginAttempt.deleteMany({ where: { userId: c.id } });
  });

  it('reactivating a cashier works for their own manager only', async () => {
    const admin = await tokenOf(await person('ADMIN'));
    const c = (await add(admin, { name: 'Back Again', branchId: 'main' })).body.user;
    await request(app).post(`/api/users/cashiers/${c.id}/deactivate`).set(bearer(admin));
    const far = await tokenOf(await person('MANAGER', { branchId: other.code }));
    expect((await request(app).post(`/api/users/cashiers/${c.id}/activate`).set(bearer(far))).status).toBe(404);
    expect((await request(app).post(`/api/users/cashiers/${c.id}/activate`).set(bearer(await tokenOf(await person('MANAGER'))))).status).toBe(200);
    const list = (await request(app).get('/api/users/cashiers').set(bearer(admin))).body;
    expect(list.find((u) => u.id === c.id).isActive).toBe(true);
  });
});

describe('profile of a PIN-only cashier', () => {
  it('has no email and says it is PIN only, with the branch', async () => {
    const reg = await createTestRegister();
    const till = await createTestTill({ registerId: reg.id });
    const mt = await tokenOf(await person('MANAGER'));
    const code = (await request(app).post('/api/devices/enrolments').set(bearer(mt)).send({ tillId: till.id })).body.code;
    const secret = (await request(app).post('/api/devices/enrol').send({ code })).body.deviceSecret;
    const c = (await add(mt, { name: 'Profile Person', branchId: 'main', pin: '481516' })).body.user;
    const login = await request(app).post('/api/devices/pin-login').set({ 'X-Till-Device': secret }).send({ userId: c.id, pin: '481516' });
    expect(login.body.user).toMatchObject({ email: null, pinOnly: true, branchId: 'main' });
    const profile = await request(app).get('/api/users/profile').set(bearer(login.body.token));
    expect(profile.status).toBe(200);
    expect(profile.body).toMatchObject({ email: null, pinOnly: true, branchId: 'main', role: 'CASHIER', name: 'Profile Person' });
    const normal = await request(app).get('/api/users/profile').set(bearer(mt));
    expect(normal.body.email).toMatch(/@smartpos\.test$/);
    expect(normal.body.pinOnly).toBe(false);
  });
});

describe('tills a manager may enrol', () => {
  it('lists active tills, a manager only for their own branch, cashiers refused', async () => {
    const mine = await createTestTill({ registerId: (await createTestRegister()).id });
    const far = await createTestTill({ registerId: (await createTestRegister({ branchId: other.code })).id });
    const admin = await request(app).get('/api/devices/tills').set(bearer(await tokenOf(await person('ADMIN'))));
    expect(admin.body.map((t) => t.id)).toEqual(expect.arrayContaining([mine.id, far.id]));
    const mgr = await request(app).get('/api/devices/tills').set(bearer(await tokenOf(await person('MANAGER'))));
    expect(mgr.body.map((t) => t.id)).toContain(mine.id);
    expect(mgr.body.map((t) => t.id)).not.toContain(far.id);
    expect(mgr.body[0]).toHaveProperty('registerName');
    expect((await request(app).get('/api/devices/tills').set(bearer(await tokenOf(await person('CASHIER'))))).status).toBe(403);
  });
});

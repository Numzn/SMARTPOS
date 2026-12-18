import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import deviceRoutes from '../../routes/devices.js';

const req = createRequire(import.meta.url);
const { checkSignInPin } = req('../../lib/passwordPolicy.js');

const { createTestBranch, createTestUser, createTestRegister, createTestTill, cleanupTestData, prisma } = testData;

const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);
app.use('/api/devices', deviceRoutes);

const PASSWORD = 'correct horse battery';
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const person = async (role, extra = {}) => createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4), ...extra });
const tokenOf = async (u) => (await request(app).post('/api/users/login').send({ email: u.email, password: PASSWORD })).body.token;

let otherBranch;
let till;
let otherTill;
beforeAll(async () => {
  await createTestBranch();
  otherBranch = await prisma.branch.upsert({
    where: { code: 'test-other' },
    update: {},
    create: { code: 'test-other', bhfId: '001', name: 'Other Branch', address: 'x', province: 'x', district: 'x', isActive: true, zraRegistered: false },
  });
});
afterEach(cleanupTestData);

async function tills() {
  till = await createTestTill({ registerId: (await createTestRegister()).id });
  otherTill = await createTestTill({ registerId: (await createTestRegister({ branchId: otherBranch.code })).id });
}
const addCashier = (token, body) => request(app).post('/api/users/cashiers').set(bearer(token)).send(body);
const enrol = async (token, tillId = till.id) => {
  const made = await request(app).post('/api/devices/enrolments').set(bearer(token)).send({ tillId });
  const res = await request(app).post('/api/devices/enrol').send({ code: made.body.code, name: 'Front till' });
  return { made, res, secret: res.body.deviceSecret, deviceId: res.body.device && res.body.device.id };
};
const dev = (secret) => ({ 'X-Till-Device': secret });
const pinLogin = (secret, userId, pin) => request(app).post('/api/devices/pin-login').set(dev(secret)).send({ userId, pin });

// A business with a manager, a till enrolled as a device, and one cashier.
async function setup() {
  await tills();
  const manager = await person('MANAGER');
  const mt = await tokenOf(manager);
  const { secret, deviceId } = await enrol(mt);
  const added = await addCashier(mt, { name: `Cashier ${Math.random().toString(36).slice(2, 7)}`, branchId: 'main', pin: '481516' });
  return { manager, mt, secret, deviceId, cashier: added.body.user };
}

describe('adding cashiers', () => {
  it('an admin adds a cashier with no email; a generated PIN is shown once and is never easy', async () => {
    const admin = await person('ADMIN');
    const t = await tokenOf(admin);
    const res = await addCashier(t, { name: 'Mary Phiri', branchId: 'main' });
    expect(res.status).toBe(201);
    expect(res.body.user).toMatchObject({ name: 'Mary Phiri', role: 'CASHIER', pinOnly: true, branchId: 'main' });
    expect(checkSignInPin(res.body.temporaryPin)).toEqual([]);
    const row = await prisma.user.findUnique({ where: { id: res.body.user.id } });
    expect(row.email.endsWith('@cashier.invalid')).toBe(true);
    expect(row.pinHash).not.toBe(res.body.temporaryPin);
  });

  it('a supplied PIN must be six digits and not easy, and is never echoed back', async () => {
    const t = await tokenOf(await person('ADMIN'));
    for (const bad of ['1234', '123456', '000000', '12345', 'abcdef', '121212']) {
      const res = await addCashier(t, { name: `X ${bad}`, branchId: 'main', pin: bad });
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('WEAK_PIN');
    }
    const ok = await addCashier(t, { name: 'Peter Banda', branchId: 'main', pin: '481516' });
    expect(ok.status).toBe(201);
    expect(ok.body.temporaryPin).toBeUndefined();
  });

  it('a manager adds cashiers to their own branch only', async () => {
    const t = await tokenOf(await person('MANAGER'));
    expect((await addCashier(t, { name: 'Own Branch', branchId: 'main' })).status).toBe(201);
    const other = await addCashier(t, { name: 'Other Branch', branchId: otherBranch.code });
    expect(other.status).toBe(403);
    expect(other.body.code).toBe('BRANCH_NOT_ALLOWED');
  });

  it('a supervisor, a cashier and a viewer cannot add cashiers', async () => {
    for (const role of ['SUPERVISOR', 'CASHIER', 'VIEWER']) {
      const t = await tokenOf(await person(role));
      expect((await addCashier(t, { name: 'Nope', branchId: 'main' })).status).toBe(403);
    }
  });

  it('two cashiers in one branch cannot share a name', async () => {
    const t = await tokenOf(await person('ADMIN'));
    expect((await addCashier(t, { name: 'Grace Mwale', branchId: 'main' })).status).toBe(201);
    const again = await addCashier(t, { name: 'grace mwale', branchId: 'main' });
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('NAME_TAKEN');
  });

  it('a PIN-only cashier cannot use the email sign-in, be promoted, or get a password', async () => {
    const admin = await person('ADMIN');
    const t = await tokenOf(admin);
    const c = (await addCashier(t, { name: 'Pin Only', branchId: 'main', pin: '481516' })).body.user;
    const row = await prisma.user.findUnique({ where: { id: c.id } });
    const login = await request(app).post('/api/users/login').send({ email: row.email, password: '481516' });
    expect(login.status).toBe(400);
    expect(login.body.code).toBe('INVALID_CREDENTIALS');
    expect((await request(app).put(`/api/users/${c.id}`).set(bearer(t)).send({ role: 'MANAGER' })).body.code).toBe('PIN_ONLY_ROLE');
    expect((await request(app).post(`/api/users/${c.id}/reset-password`).set(bearer(t)).send({})).body.code).toBe('PIN_ONLY');
    expect((await request(app).post(`/api/users/${c.id}/pin`).set(bearer(t)).send({ pin: '4096' })).body.code).toBe('PIN_ONLY');
    expect((await request(app).post(`/api/users/${c.id}/ownership`).set(bearer(t)).send({ owner: true })).status).toBe(403); // admin, not owner
  });
});

describe('enrolling a till', () => {
  it('a manager gets a one-time code; the device trades it for a secret once', async () => {
    await tills();
    const t = await tokenOf(await person('MANAGER'));
    const made = await request(app).post('/api/devices/enrolments').set(bearer(t)).send({ tillId: till.id });
    expect(made.status).toBe(201);
    expect(made.body.code).toMatch(/^[A-Z2-9]{4}-[A-Z2-9]{4}$/);
    const first = await request(app).post('/api/devices/enrol').send({ code: made.body.code.toLowerCase() });
    expect(first.status).toBe(201);
    expect(first.body.deviceSecret).toMatch(/^[A-Za-z0-9_-]{43}$/);
    const stored = await prisma.tillDevice.findUnique({ where: { id: first.body.device.id } });
    expect(stored.secretHash).not.toBe(first.body.deviceSecret); // only a hash is kept
    const again = await request(app).post('/api/devices/enrol').send({ code: made.body.code });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('ENROL_CODE_INVALID');
  });

  it('an expired code and a replaced code are refused', async () => {
    await tills();
    const t = await tokenOf(await person('ADMIN'));
    const old = await request(app).post('/api/devices/enrolments').set(bearer(t)).send({ tillId: till.id });
    const fresh = await request(app).post('/api/devices/enrolments').set(bearer(t)).send({ tillId: till.id });
    expect((await request(app).post('/api/devices/enrol').send({ code: old.body.code })).status).toBe(400);
    await prisma.deviceEnrolment.updateMany({ where: { tillId: till.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await request(app).post('/api/devices/enrol').send({ code: fresh.body.code })).status).toBe(400);
  });

  it('a manager cannot enrol a till of another branch; others cannot enrol at all', async () => {
    await tills();
    const mt = await tokenOf(await person('MANAGER'));
    expect((await request(app).post('/api/devices/enrolments').set(bearer(mt)).send({ tillId: otherTill.id })).status).toBe(404);
    for (const role of ['SUPERVISOR', 'CASHIER']) {
      const t = await tokenOf(await person(role));
      expect((await request(app).post('/api/devices/enrolments').set(bearer(t)).send({ tillId: till.id })).status).toBe(403);
    }
  });

  it('two devices racing for one code: only one gets in', async () => {
    await tills();
    const t = await tokenOf(await person('ADMIN'));
    const made = await request(app).post('/api/devices/enrolments').set(bearer(t)).send({ tillId: till.id });
    const results = await Promise.all(Array.from({ length: 6 }, () => request(app).post('/api/devices/enrol').send({ code: made.body.code })));
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
  });

  it('managers see their devices, and revoking one switches it off at once', async () => {
    const { mt, secret, deviceId, cashier } = await setup();
    const list = await request(app).get('/api/devices').set(bearer(mt));
    expect(list.body.map((d) => d.id)).toContain(deviceId);
    expect(JSON.stringify(list.body)).not.toContain(secret);
    const signedIn = await pinLogin(secret, cashier.id, '481516');
    expect(signedIn.status).toBe(200);
    expect((await request(app).post(`/api/devices/${deviceId}/revoke`).set(bearer(mt))).status).toBe(200);
    expect((await request(app).get('/api/users/validate-session').set(bearer(signedIn.body.token))).body.code).toBe('SESSION_REVOKED');
    expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(401);
    expect((await request(app).get('/api/devices/me/staff').set(dev(secret))).status).toBe(401);
  });
});

describe('name and PIN sign-in', () => {
  it('lists the tiles for the till\'s branch only, and nothing without the device secret', async () => {
    const { mt, secret, cashier } = await setup();
    const elsewhere = (await addCashier(await tokenOf(await person('ADMIN')), { name: 'Elsewhere', branchId: otherBranch.code })).body.user;
    const gone = (await addCashier(mt, { name: 'Gone Away', branchId: 'main' })).body.user;
    await request(app).post(`/api/users/cashiers/${gone.id}/deactivate`).set(bearer(mt));
    const res = await request(app).get('/api/devices/me/staff').set(dev(secret));
    expect(res.status).toBe(200);
    const ids = res.body.staff.map((s) => s.id);
    expect(ids).toContain(cashier.id);
    expect(ids).not.toContain(elsewhere.id);
    expect(ids).not.toContain(gone.id);
    expect(Object.keys(res.body.staff[0]).sort()).toEqual(['id', 'name']);
    expect((await request(app).get('/api/devices/me/staff')).status).toBe(401);
    expect((await request(app).get('/api/devices/me/staff').set(dev('x'.repeat(43)))).status).toBe(401);
  });

  it('the right PIN signs the cashier in as a cashier on that device', async () => {
    const { secret, cashier } = await setup();
    const res = await pinLogin(secret, cashier.id, '481516');
    expect(res.status).toBe(200);
    expect(res.body.user).toMatchObject({ role: 'CASHIER', pinOnly: true, email: null });
    const check = await request(app).get('/api/users/validate-session').set({ ...bearer(res.body.token), 'X-Session-Id': res.body.sessionId });
    expect(check.status).toBe(200);
    expect(check.body.user.role).toBe('CASHIER');
    // A cashier cannot use the manager functions with it.
    expect((await request(app).post('/api/users/cashiers').set(bearer(res.body.token)).send({ name: 'X Y', branchId: 'main' })).status).toBe(403);
  });

  it('a wrong PIN, an unknown name and another branch\'s cashier all get the same answer', async () => {
    const { secret, cashier } = await setup();
    const elsewhere = (await addCashier(await tokenOf(await person('ADMIN')), { name: 'Far Away', branchId: otherBranch.code, pin: '481516' })).body.user;
    const answers = [
      await pinLogin(secret, cashier.id, '000111'),
      await pinLogin(secret, 'no-such-person', '481516'),
      await pinLogin(secret, elsewhere.id, '481516'),
      await pinLogin(secret, cashier.id, 'abc'),
    ];
    for (const a of answers) {
      expect(a.status).toBe(400);
      expect(a.body).toEqual({ error: 'That PIN is not right.', code: 'INVALID_PIN' });
    }
  });

  it('five wrong tries lock that cashier, even for the right PIN; others still sign in', async () => {
    const { mt, secret, cashier } = await setup();
    const other = (await addCashier(mt, { name: 'Second Person', branchId: 'main', pin: '481516' })).body.user;
    for (let i = 0; i < 5; i += 1) expect((await pinLogin(secret, cashier.id, '000111')).status).toBe(400);
    const locked = await pinLogin(secret, cashier.id, '481516');
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('PIN_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
    expect((await pinLogin(secret, other.id, '481516')).status).toBe(200);
  });

  it('twenty wrong tries on one device lock the device, whoever is named', async () => {
    const { secret, cashier } = await setup();
    for (let i = 0; i < 20; i += 1) expect((await pinLogin(secret, `ghost-${i % 5}`, '000111')).status).toBe(400);
    expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(429);
  });

  it('a right PIN uses up no allowance', async () => {
    const { secret, cashier } = await setup();
    for (let i = 0; i < 8; i += 1) expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(200);
    expect(await prisma.pinLoginAttempt.count({ where: { userId: cashier.id } })).toBe(0);
  });

  it('parallel guesses cannot get past the limit', async () => {
    const { secret, cashier } = await setup();
    const results = await Promise.all(Array.from({ length: 15 }, (_, i) => pinLogin(secret, cashier.id, String(100000 + i))));
    expect(results.filter((r) => r.status === 400)).toHaveLength(5);
    expect(results.filter((r) => r.status === 429)).toHaveLength(10);
  });

  it('a manager resetting the PIN ends old sign-ins, clears the lock, and cannot re-use the old PIN', async () => {
    const { mt, secret, cashier } = await setup();
    const session = await pinLogin(secret, cashier.id, '481516');
    for (let i = 0; i < 5; i += 1) await pinLogin(secret, cashier.id, '000111');
    expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(429);
    expect((await request(app).post(`/api/users/cashiers/${cashier.id}/pin`).set(bearer(mt)).send({ pin: '481516' })).body.code).toBe('WEAK_PIN');
    const reset = await request(app).post(`/api/users/cashiers/${cashier.id}/pin`).set(bearer(mt)).send({ pin: '735912' });
    expect(reset.status).toBe(200);
    expect((await request(app).get('/api/users/validate-session').set(bearer(session.body.token))).body.code).toBe('SESSION_REVOKED');
    expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(400);
    expect((await pinLogin(secret, cashier.id, '735912')).status).toBe(200);
  });

  it('a manager of another branch cannot reset or deactivate this cashier', async () => {
    const { cashier } = await setup();
    const far = await tokenOf(await person('MANAGER', { branchId: otherBranch.code }));
    expect((await request(app).post(`/api/users/cashiers/${cashier.id}/pin`).set(bearer(far)).send({})).status).toBe(404);
    expect((await request(app).post(`/api/users/cashiers/${cashier.id}/deactivate`).set(bearer(far))).status).toBe(404);
  });

  it('deactivating a cashier ends their sign-in and removes their tile', async () => {
    const { mt, secret, cashier } = await setup();
    const session = await pinLogin(secret, cashier.id, '481516');
    expect((await request(app).post(`/api/users/cashiers/${cashier.id}/deactivate`).set(bearer(mt))).status).toBe(200);
    expect((await request(app).get('/api/users/validate-session').set(bearer(session.body.token))).body.code).toBe('USER_INACTIVE');
    expect((await pinLogin(secret, cashier.id, '481516')).status).toBe(400);
    const tiles = await request(app).get('/api/devices/me/staff').set(dev(secret));
    expect(tiles.body.staff.map((s) => s.id)).not.toContain(cashier.id);
  });

  it('the staff list tells the manager who is PIN-only', async () => {
    const { cashier } = await setup();
    const list = await request(app).get('/api/users').set(bearer(await tokenOf(await person('ADMIN'))));
    expect(list.body.find((u) => u.id === cashier.id)).toMatchObject({ pinOnly: true, branchId: 'main' });
  });
});

describe('guessing an enrolment code is limited', () => {
  it('ten wrong codes from one address and the next try is refused (keep this test last)', async () => {
    let last;
    for (let i = 0; i < 12; i += 1) last = await request(app).post('/api/devices/enrol').send({ code: 'ABCD-2345' });
    expect(last.status).toBe(429);
  });
});

import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import tillApprovalRoutes from '../../routes/tillApprovals.js';

const req = createRequire(import.meta.url);
const { requestApproval } = req('../../lib/approval.js');
const { openSession } = req('../../lib/tillLock.js');
const { checkPin, checkPassword } = req('../../lib/passwordPolicy.js');

const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;

const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);
app.use('/api/till', tillApprovalRoutes);

const PASSWORD = 'correct horse battery';
const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const person = async (role, extra = {}) =>
  createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4), ...extra });
// A manager: under the default discount policy a supervisor cannot approve discounts.
const supervisor = async (pin = '4096') => person('MANAGER', { pinHash: await bcrypt.hash(pin, 4) });
const tokenOf = async (u) =>
  (await request(app).post('/api/users/login').send({ email: u.email, password: PASSWORD })).body.token;
const approve = (token, sessionId, approverUserId, credential) =>
  request(app).post('/api/till/approvals').set(bearer(token)).send({
    actionType: 'ORDER_DISCOUNT', method: 'PIN', approverUserId, credential, sessionId, target: { discountAmount: 5 },
  });

beforeAll(createTestBranch);
afterEach(cleanupTestData);

describe('approval PIN guessing is stopped', () => {
  it('locks one requester against one approver after 5 wrong tries, even for the right PIN', async () => {
    const cashier = await person('CASHIER');
    const boss = await supervisor();
    const token = await tokenOf(cashier);
    const session = await openSession(cashier.id);

    for (let i = 0; i < 5; i += 1) {
      const wrong = await approve(token, session.id, boss.id, '0001');
      expect(wrong.status).toBe(403);
    }
    const locked = await approve(token, session.id, boss.id, '4096'); // the RIGHT pin, now refused
    expect(locked.status).toBe(429);
    expect(locked.body.code).toBe('APPROVAL_LOCKED');
    expect(Number(locked.headers['retry-after'])).toBeGreaterThan(0);
  });

  it('does not lock the approver out for anyone else, nor the cashier out of other approvers', async () => {
    const cashier = await person('CASHIER');
    const other = await person('CASHIER');
    const boss = await supervisor();
    const second = await supervisor();
    const session = await openSession(cashier.id);
    const otherSession = await openSession(other.id);
    const t1 = await tokenOf(cashier);
    for (let i = 0; i < 5; i += 1) await approve(t1, session.id, boss.id, '0001');
    expect((await approve(t1, session.id, boss.id, '4096')).status).toBe(429);

    // a different cashier can still be approved by the same supervisor
    expect((await approve(await tokenOf(other), otherSession.id, boss.id, '4096')).status).toBe(201);
    // the locked cashier can still be approved by a different supervisor
    expect((await approve(t1, session.id, second.id, '4096')).status).toBe(201);
  });

  it('a right PIN uses up no allowance, so normal use never locks', async () => {
    const cashier = await person('CASHIER');
    const boss = await supervisor();
    for (let i = 0; i < 12; i += 1) {
      await requestApproval(prisma, {
        approverUserId: boss.id, requesterUserId: cashier.id, credential: '4096', method: 'PIN',
        actionType: 'SHIFT_END', sessionId: null, target: { shiftId: 'x' },
      });
    }
    const left = await prisma.approvalAttempt.count({ where: { requesterUserId: cashier.id } });
    expect(left).toBe(0);
  });

  it('limits one person across all approvers (15 wrong tries in total)', async () => {
    const cashier = await person('CASHIER');
    const bosses = [await supervisor(), await supervisor(), await supervisor(), await supervisor()];
    const wrong = (b) => requestApproval(prisma, {
      approverUserId: b.id, requesterUserId: cashier.id, credential: '0001', method: 'PIN',
      actionType: 'SHIFT_END', sessionId: null, target: {},
    }).catch((e) => e);
    for (const b of bosses.slice(0, 3)) for (let i = 0; i < 5; i += 1) expect((await wrong(b)).status).toBe(403);
    const blocked = await wrong(bosses[3]);
    expect(blocked.status).toBe(429);
    expect(blocked.code).toBe('APPROVAL_LOCKED');
  });

  it('a burst of parallel guesses cannot get past the limit', async () => {
    const cashier = await person('CASHIER');
    const boss = await supervisor();
    const results = await Promise.all(
      Array.from({ length: 20 }, (_, i) =>
        requestApproval(prisma, {
          approverUserId: boss.id, requesterUserId: cashier.id, credential: String(1000 + i), method: 'PIN',
          actionType: 'SHIFT_END', sessionId: null, target: {},
        }).catch((e) => e.status)
      )
    );
    expect(results.filter((s) => s === 403)).toHaveLength(5); // only five guesses were ever checked
    expect(results.filter((s) => s === 429)).toHaveLength(15);
  });

  it('the lock ends once the tries age out of the window', async () => {
    const cashier = await person('CASHIER');
    const boss = await supervisor();
    const wrong = () => requestApproval(prisma, {
      approverUserId: boss.id, requesterUserId: cashier.id, credential: '0001', method: 'PIN',
      actionType: 'SHIFT_END', sessionId: null, target: {},
    }).catch((e) => e);
    for (let i = 0; i < 5; i += 1) await wrong();
    expect((await wrong()).status).toBe(429);
    await prisma.approvalAttempt.updateMany({
      where: { requesterUserId: cashier.id }, data: { createdAt: new Date(Date.now() - 16 * 60 * 1000) },
    });
    expect((await wrong()).status).toBe(403); // checked again, just wrong
  });
});

describe('passwords: one set of rules everywhere', () => {
  it('registering needs a strong password', async () => {
    const admin = await person('ADMIN');
    const t = await tokenOf(admin);
    const post = (password) => request(app).post('/api/users/register').set(bearer(t))
      .send({ email: `fx-${Math.random().toString(36).slice(2)}@smartpos.test`, name: 'New', password, role: 'CASHIER' });
    for (const bad of ['short1234', 'password123', 'aaaaaaaaaaaa']) {
      const res = await post(bad);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('WEAK_PASSWORD');
    }
    expect((await post('a perfectly fine passphrase')).status).toBe(201);
  });

  it('changing a password enforces the rules and refuses re-using the current one', async () => {
    const user = await person('CASHIER');
    const t = await tokenOf(user);
    const change = (newPassword, currentPassword = PASSWORD) =>
      request(app).put('/api/users/change-password').set(bearer(t)).send({ currentPassword, newPassword });
    expect((await change('tiny')).body.code).toBe('WEAK_PASSWORD');
    expect((await change(PASSWORD)).body.code).toBe('WEAK_PASSWORD');
    expect((await change('a brand new long passphrase')).status).toBe(200);
  });

  it('an admin reset: a supplied password must pass; a generated one always does', async () => {
    const admin = await person('ADMIN');
    const target = await person('CASHIER');
    const t = await tokenOf(admin);
    const weak = await request(app).post(`/api/users/${target.id}/reset-password`).set(bearer(t)).send({ newPassword: 'welcome123' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('WEAK_PASSWORD');
    const gen = await request(app).post(`/api/users/${target.id}/reset-password`).set(bearer(t)).send({});
    expect(gen.status).toBe(200);
    expect(checkPassword(gen.body.temporaryPassword, { email: target.email })).toEqual([]);
  });

  it('guessing the current password on change-password is limited', async () => {
    const user = await person('CASHIER');
    const t = await tokenOf(user);
    const guess = (currentPassword) =>
      request(app).put('/api/users/change-password').set(bearer(t)).send({ currentPassword, newPassword: 'another long passphrase' });
    for (let i = 0; i < 5; i += 1) expect((await guess('not the password')).status).toBe(400);
    const blocked = await guess(PASSWORD);
    expect(blocked.status).toBe(429);
  });
});

describe('PINs', () => {
  it('easy PINs are refused, odd ones accepted, and a generated one is never easy', async () => {
    const admin = await person('ADMIN');
    const target = await person('SUPERVISOR');
    const t = await tokenOf(admin);
    const set = (pin) => request(app).post(`/api/users/${target.id}/pin`).set(bearer(t)).send(pin === undefined ? {} : { pin });
    for (const bad of ['1234', '0000', '111111', '4321', '2580', '121212']) {
      const res = await set(bad);
      expect(res.status).toBe(400);
      expect(res.body.code).toBe('WEAK_PIN');
    }
    expect((await set('4096')).status).toBe(200);
    for (let i = 0; i < 20; i += 1) {
      const res = await set();
      expect(res.status).toBe(200);
      expect(checkPin(res.body.temporaryPin)).toEqual([]);
    }
  });
});

describe('signing in does not reveal which accounts exist', () => {
  it('unknown, wrong-password and deactivated-with-wrong-password all look the same', async () => {
    const off = await person('CASHIER', { isActive: false });
    const live = await person('CASHIER');
    const attempt = (email, password) => request(app).post('/api/users/login').send({ email, password });
    const a = await attempt('nobody-here@smartpos.test', 'whatever password');
    const b = await attempt(live.email, 'whatever password');
    const c = await attempt(off.email, 'whatever password');
    for (const r of [a, b, c]) {
      expect(r.status).toBe(400);
      expect(r.body).toEqual({ error: 'Invalid email or password', code: 'INVALID_CREDENTIALS' });
    }
  });

  it('only someone who proves the password is told the account is deactivated', async () => {
    const off = await person('CASHIER', { isActive: false });
    const res = await request(app).post('/api/users/login').send({ email: off.email, password: PASSWORD });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_DEACTIVATED');
  });

  it('a non-text email or password is a plain failure, not a crash', async () => {
    const res = await request(app).post('/api/users/login').send({ email: { $ne: null }, password: 12345 });
    expect(res.status).toBe(400);
  });
});

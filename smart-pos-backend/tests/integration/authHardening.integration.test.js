import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import mfaRoutes from '../../routes/mfa.js';
import productRoutes from '../../routes/products.js';
import categoryRoutes from '../../routes/categories.js';
import totp from '../../lib/totp.js';

const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;

const app = express();
app.use(express.json());
app.use('/api/users/mfa', mfaRoutes);
app.use('/api/users', userRoutes);
app.use('/api/products', productRoutes);
app.use('/api/categories', categoryRoutes);

const PASSWORD = 'correct horse battery';
const bearer = (token) => ({ Authorization: `Bearer ${token}` });
const person = async (role = 'ADMIN') =>
  createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4) });
const login = (user, extra = {}) =>
  request(app).post('/api/users/login').send({ email: user.email, password: PASSWORD, ...extra });
const profile = (token) => request(app).get('/api/users/profile').set(bearer(token));

async function platformOwner() {
  const user = await person('VIEWER');
  await prisma.tenantMembership.deleteMany({ where: { userId: user.id } });
  await prisma.platformAccess.create({ data: { userId: user.id } });
  return user;
}

beforeAll(createTestBranch);
afterEach(cleanupTestData);

describe('signing out ends the token on the server', () => {
  it('logout ends that sign-in only', async () => {
    const user = await person();
    const a = (await login(user)).body.token;
    const b = (await login(user)).body.token;
    expect((await request(app).post('/api/users/logout').set(bearer(a))).status).toBe(200);
    const after = await profile(a);
    expect(after.status).toBe(401);
    expect(after.body.code).toBe('SESSION_REVOKED');
    expect((await profile(b)).status).toBe(200);
  });

  it('changing the password ends every other sign-in and hands back a working token', async () => {
    const user = await person();
    const a = (await login(user)).body.token;
    const b = (await login(user)).body.token;
    const res = await request(app).put('/api/users/change-password').set(bearer(a))
      .send({ currentPassword: PASSWORD, newPassword: 'another long passphrase' });
    expect(res.status).toBe(200);
    expect((await profile(a)).status).toBe(401);
    expect((await profile(b)).status).toBe(401);
    expect((await profile(res.body.token)).status).toBe(200);
  });

  it('an admin password reset signs that person out, including older-style tokens', async () => {
    const admin = await person();
    const cashier = await person('CASHIER');
    const current = (await login(cashier)).body.token;
    const old = jwt.sign({ userId: cashier.id }, process.env.JWT_SECRET, { expiresIn: '1h' });
    expect((await profile(old)).status).toBe(200);
    const adminToken = (await login(admin)).body.token;
    expect((await request(app).post(`/api/users/${cashier.id}/reset-password`).set(bearer(adminToken))).status).toBe(200);
    expect((await profile(current)).status).toBe(401);
    expect((await profile(old)).status).toBe(401);
  });

  it('ending a session from the session list really ends it', async () => {
    const admin = await person();
    const cashier = await person('CASHIER');
    const session = (await login(cashier)).body;
    const adminToken = (await login(admin)).body.token;
    const res = await request(app).delete(`/api/users/sessions/${session.sessionId}`).set(bearer(adminToken));
    expect(res.status).toBe(200);
    expect((await profile(session.token)).status).toBe(401);
  });
});

describe('sign-in limits are per account', () => {
  it('failed guesses on one account do not block another', async () => {
    const target = await person();
    const other = await person();
    const codes = [];
    for (let i = 0; i < 12; i += 1) codes.push((await login(target, { password: 'wrong' })).status);
    expect(codes.filter((c) => c === 429).length).toBe(2);
    expect((await login(other)).status).toBe(200);
  });
});

describe('the catalogue needs a sign-in', () => {
  it('refuses anonymous reads and allows a cashier', async () => {
    for (const path of ['/api/products', '/api/products/search/a', '/api/products/x', '/api/categories', '/api/categories/x']) {
      expect((await request(app).get(path)).status, path).toBe(401);
    }
    const token = (await login(await person('CASHIER'))).body.token;
    expect((await request(app).get('/api/products').set(bearer(token))).status).toBe(200);
    expect((await request(app).get('/api/categories').set(bearer(token))).status).toBe(200);
  });
});

describe('two-step sign-in', () => {
  it('matches the published RFC 6238 test values', () => {
    const secret = totp.base32Encode(Buffer.from('12345678901234567890'));
    expect(totp.totpAt(secret, 59 * 1000)).toBe('287082');
    expect(totp.totpAt(secret, 1111111109 * 1000)).toBe('081804');
    expect(totp.totpAt(secret, 2000000000 * 1000)).toBe('279037');
  });

  it('is offered to every signed-in person (a business can require it of its Admins), for their own account only', async () => {
    const who = await person();
    const token = (await login(who)).body.token;
    const res = await request(app).get('/api/users/mfa').set(bearer(token));
    expect(res.status).toBe(200);
    expect(res.body.enabled).toBe(false);
    expect((await request(app).get('/api/users/mfa')).status).toBe(401);
  });

  it('enrols, then requires a code that cannot be reused; recovery codes work once', async () => {
    const owner = await platformOwner();
    const first = (await login(owner)).body.token;
    expect((await request(app).post('/api/users/mfa/setup').set(bearer(first)).send({ password: 'wrong' })).status).toBe(400);
    const { secret } = (await request(app).post('/api/users/mfa/setup').set(bearer(first)).send({ password: PASSWORD })).body;

    const stored = await prisma.userMfa.findUnique({ where: { userId: owner.id } });
    expect(stored.secretEnc).not.toContain(secret);
    expect((await login(owner)).status).toBe(200); // not on until confirmed

    const code = totp.totpAt(secret);
    const enabled = await request(app).post('/api/users/mfa/enable').set(bearer(first)).send({ code });
    expect(enabled.status).toBe(200);
    expect(enabled.body.recoveryCodes).toHaveLength(8);
    expect((await profile(first)).status).toBe(401);
    expect((await profile(enabled.body.token)).status).toBe(200);

    const prompt = await login(owner);
    expect(prompt.status).toBe(400);
    expect(prompt.body.code).toBe('MFA_REQUIRED');
    expect(prompt.body.token).toBeUndefined();

    expect((await login(owner, { otp: code })).body.code).toBe('MFA_INVALID'); // already used
    expect((await login(owner, { otp: totp.totpAt(secret, Date.now() + 30000) })).status).toBe(200);

    const recovery = enabled.body.recoveryCodes[0];
    expect((await login(owner, { otp: recovery })).status).toBe(200);
    expect((await login(owner, { otp: recovery })).status).toBe(400);
  });
});

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { execFileSync } from 'node:child_process';
import path from 'node:path';
import testData from '../helpers/testData.js';
import removeWorkspaces from '../helpers/removeWorkspaces.js';
import platformRouter from '../../routes/platform.js';
import publicRoutes from '../../routes/public.js';
import usersRouter from '../../routes/users.js';
import customersRouter from '../../routes/customers.js';
import { createRequire } from 'node:module';
import { hashToken } from '../../lib/platformTokens.js';

// The service loads platformAudit through Node's require cache, so the spy must
// target that same instance (an ESM import would be a separate copy).
const platformAudit = createRequire(import.meta.url)('../../services/platformAudit.js');
const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;
const { buildPublicRouter } = publicRoutes;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 } };

function makeApp(limits = BIG) {
  const app = express();
  app.use(express.json());
  app.use('/api/platform', platformRouter);
  app.use('/api/public', buildPublicRouter(limits));
  app.use('/api/users', usersRouter);
  // A representative protected business route (the gate is central in authenticateToken).
  app.use('/api/customers', customersRouter);
  return app;
}
const app = makeApp();

const tokenFor = (user) =>
  jwt.sign({ userId: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
const auth = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });

let seq = 0;
const uniq = () => `${Date.now()}${++seq}`;
const company = (over = {}) => {
  const n = uniq();
  return {
    legalName: `TEST-Co-${n} Limited`,
    tradingName: `TEST-Co-${n}`,
    contactName: 'Chanda Mwansa',
    contactEmail: `owner-${n}@platform.test`,
    adminName: 'Chanda Mwansa',
    adminEmail: `admin-${n}@platform.test`,
    ...over,
  };
};

async function createPlatformOwner() {
  const n = uniq();
  const user = await prisma.user.create({
    data: { email: `owner-${n}@platform.test`, name: 'Platform Owner', password: await bcrypt.hash('x'.repeat(14), 4), role: 'VIEWER' },
  });
  await prisma.platformAccess.create({ data: { userId: user.id, role: 'PLATFORM_OWNER' } });
  return user;
}

let startedAt;
async function cleanupPlatformData() {
  await prisma.adminInvitation.deleteMany({ where: { OR: [{ email: { endsWith: '@platform.test' } }, { tenant: { contactEmail: { endsWith: '@platform.test' } } }] } });
  await prisma.tenantMembership.deleteMany({ where: { tenant: { contactEmail: { endsWith: '@platform.test' } } } });
  await removeWorkspaces(prisma, { contactEmail: { endsWith: '@platform.test' } });
  await prisma.tenant.deleteMany({ where: { contactEmail: { endsWith: '@platform.test' } } });
  await prisma.customerRegistration.deleteMany({ where: { contactEmail: { endsWith: '@platform.test' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@platform.test' } } });
  await prisma.platformAuditLog.deleteMany({ where: { createdAt: { gte: startedAt } } });
}

async function ensureLegacyActive() {
  await prisma.tenant.updateMany({ where: { isLegacyDataOwner: true }, data: { status: 'ACTIVE', suspendedAt: null, suspendedReason: null } });
}

let owner;
beforeAll(async () => {
  startedAt = new Date(Date.now() - 1000);
  await createTestBranch();
});
beforeEach(async () => {
  owner = await createPlatformOwner();
});
afterEach(async () => {
  vi.restoreAllMocks();
  await ensureLegacyActive();
  await cleanupPlatformData();
  await cleanupTestData();
});
afterAll(async () => {
  await ensureLegacyActive();
});

const approve = (reg) => request(app).post(`/api/platform/registrations/${reg}/approve`).set(auth(owner));
async function provision(over) {
  const res = await request(app).post('/api/platform/customers').set(auth(owner)).send(company(over));
  expect(res.status).toBe(201);
  return res.body;
}

describe('platform authorisation (platform admin is separate from customer admin)', () => {
  it('requires a token', async () => {
    expect((await request(app).get('/api/platform/overview')).status).toBe(401);
  });

  it('refuses a customer ADMIN, even the highest customer role', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    for (const url of ['/api/platform/overview', '/api/platform/customers', '/api/platform/audit', '/api/platform/registrations']) {
      const res = await request(app).get(url).set(auth(admin));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('PLATFORM_ACCESS_REQUIRED');
    }
  });

  it('refuses platform mutations from a customer admin and changes nothing', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const before = await prisma.tenant.count();
    const res = await request(app).post('/api/platform/customers').set(auth(admin)).send(company());
    expect(res.status).toBe(403);
    expect(await prisma.tenant.count()).toBe(before);
  });

  it('revoked platform access stops working on the very next request', async () => {
    expect((await request(app).get('/api/platform/overview').set(auth(owner))).status).toBe(200);
    await prisma.platformAccess.update({ where: { userId: owner.id }, data: { isActive: false } });
    expect((await request(app).get('/api/platform/overview').set(auth(owner))).status).toBe(403);
  });

  it('a platform owner cannot reach customer business or user-admin routes', async () => {
    for (const url of ['/api/users', '/api/customers']) {
      const res = await request(app).get(url).set(auth(owner));
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('TENANT_REQUIRED');
    }
  });

  it('records a refused platform access attempt in the platform audit log', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    await request(app).get('/api/platform/overview').set(auth(admin));
    await new Promise((r) => setTimeout(r, 100));
    const rows = await prisma.platformAuditLog.findMany({ where: { action: 'PLATFORM_ACCESS_DENIED', actorId: admin.id } });
    expect(rows.length).toBeGreaterThan(0);
  });
});

describe('public customer self-registration', () => {
  it('records a pending application and creates no user, tenant or branch', async () => {
    const body = company();
    const [users, tenants, branches] = await Promise.all([prisma.user.count(), prisma.tenant.count(), prisma.branch.count()]);
    const res = await request(app).post('/api/public/registrations').send(body);
    expect(res.status).toBe(202);
    expect(JSON.stringify(res.body)).not.toMatch(/id|token/i);
    const reg = await prisma.customerRegistration.findFirst({ where: { contactEmail: body.contactEmail } });
    expect(reg).toMatchObject({ status: 'PENDING', source: 'SELF_SERVICE', adminEmail: body.adminEmail });
    expect(await Promise.all([prisma.user.count(), prisma.tenant.count(), prisma.branch.count()])).toEqual([users, tenants, branches]);
  });

  it('returns field errors for bad input and stores nothing', async () => {
    const res = await request(app).post('/api/public/registrations').send({ legalName: 'x', contactEmail: 'bad' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_FAILED');
    expect(res.body.details).toHaveProperty('contactEmail');
    expect(await prisma.customerRegistration.count({ where: { legalName: 'x' } })).toBe(0);
  });

  it('silently drops honeypot submissions (looks like success, stores nothing)', async () => {
    const body = company();
    const res = await request(app).post('/api/public/registrations').send({ ...body, website: 'http://spam.example' });
    expect(res.status).toBe(202);
    expect(await prisma.customerRegistration.count({ where: { contactEmail: body.contactEmail } })).toBe(0);
  });

  it('caps pending applications per email', async () => {
    const body = company();
    expect((await request(app).post('/api/public/registrations').send(body)).status).toBe(202);
    expect((await request(app).post('/api/public/registrations').send(body)).status).toBe(202);
    const third = await request(app).post('/api/public/registrations').send(body);
    expect(third.status).toBe(429);
    expect(third.body.code).toBe('REGISTRATION_LIMIT');
  });

  it('is rate limited per client', async () => {
    const limited = makeApp({ ...BIG, register: { windowMs: 60000, max: 2 } });
    const codes = [];
    for (let i = 0; i < 4; i += 1) {
      codes.push((await request(limited).post('/api/public/registrations').send({ legalName: 'x' })).status);
    }
    expect(codes.slice(0, 2)).toEqual([400, 400]);
    expect(codes.slice(2)).toEqual([429, 429]);
  });

  it('the registration is visible to the platform owner queue', async () => {
    const body = company();
    await request(app).post('/api/public/registrations').send(body);
    const res = await request(app).get('/api/platform/registrations?status=PENDING').set(auth(owner));
    expect(res.status).toBe(200);
    expect(res.body.items.some((r) => r.contactEmail === body.contactEmail)).toBe(true);
  });
});

describe('approval and tenant provisioning', () => {
  async function submit(over) {
    const body = company(over);
    await request(app).post('/api/public/registrations').send(body);
    return prisma.customerRegistration.findFirst({ where: { contactEmail: body.contactEmail } });
  }

  it('creates an independent tenant and a hashed single-use invitation, with no branch, user or password', async () => {
    const reg = await submit();
    const [branches, users] = await Promise.all([prisma.branch.count(), prisma.user.count()]);
    const res = await approve(reg.id);
    expect(res.status).toBe(201);
    expect(res.body.created).toBe(true);

    const tenant = await prisma.tenant.findUnique({ where: { id: res.body.tenant.id } });
    expect(tenant).toMatchObject({ status: 'ACTIVE', isLegacyDataOwner: false, registrationId: reg.id });
    expect(tenant.slug).toMatch(/^test-co-/);

    const token = res.body.invitation.token;
    expect(token).toHaveLength(43);
    const inv = await prisma.adminInvitation.findFirst({ where: { tenantId: tenant.id } });
    expect(inv.tokenHash).toBe(hashToken(token));
    expect(JSON.stringify(inv)).not.toContain(token);
    expect(inv.expiresAt.getTime()).toBeGreaterThan(Date.now() + 71 * 3600 * 1000);
    expect(inv.expiresAt.getTime()).toBeLessThanOrEqual(Date.now() + 72 * 3600 * 1000);
    expect(inv.usedAt).toBeNull();

    // No first branch, no user, no password material created.
    expect(await Promise.all([prisma.branch.count(), prisma.user.count()])).toEqual([branches, users]);
    expect(await prisma.tenantMembership.count({ where: { tenantId: tenant.id } })).toBe(0);

    const actions = (await prisma.platformAuditLog.findMany({ where: { tenantId: tenant.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['REGISTRATION_APPROVED', 'TENANT_PROVISIONED', 'INVITATION_ISSUED']));
    const audit = JSON.stringify(await prisma.platformAuditLog.findMany({ where: { tenantId: tenant.id } }));
    expect(audit).not.toContain(token);
  });

  it('is safe to retry: a second approval returns the same tenant and creates nothing new', async () => {
    const reg = await submit();
    const first = await approve(reg.id);
    const tenants = await prisma.tenant.count();
    const invitations = await prisma.adminInvitation.count();
    const second = await approve(reg.id);
    expect(second.status).toBe(200);
    expect(second.body.created).toBe(false);
    expect(second.body.tenant.id).toBe(first.body.tenant.id);
    expect(second.body.invitation).toBeNull();
    expect(await prisma.tenant.count()).toBe(tenants);
    expect(await prisma.adminInvitation.count()).toBe(invitations);
  });

  it('concurrent approvals produce exactly one tenant', async () => {
    const reg = await submit();
    const results = await Promise.all([1, 2, 3, 4].map(() => approve(reg.id)));
    expect(results.every((r) => [200, 201].includes(r.status))).toBe(true);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    expect(new Set(results.map((r) => r.body.tenant.id)).size).toBe(1);
    expect(await prisma.tenant.count({ where: { registrationId: reg.id } })).toBe(1);
  });

  it('is transactional: a failure part-way leaves the registration pending and creates no tenant', async () => {
    const reg = await submit();
    const real = platformAudit.record;
    vi.spyOn(platformAudit, 'record').mockImplementation((client, entry) => {
      if (entry.action === 'TENANT_PROVISIONED') throw new Error('boom');
      return real(client, entry);
    });
    const res = await approve(reg.id);
    expect(res.status).toBe(500);
    vi.restoreAllMocks();
    expect((await prisma.customerRegistration.findUnique({ where: { id: reg.id } })).status).toBe('PENDING');
    expect(await prisma.tenant.count({ where: { registrationId: reg.id } })).toBe(0);
    expect(await prisma.adminInvitation.count({ where: { email: reg.adminEmail } })).toBe(0);
    // ...and the retry then succeeds cleanly.
    expect((await approve(reg.id)).status).toBe(201);
  });

  it('gives colliding trading names distinct identifiers', async () => {
    const name = `TEST-Dup-${uniq()}`;
    const a = await approve((await submit({ tradingName: name })).id);
    const b = await approve((await submit({ tradingName: name })).id);
    expect(a.body.tenant.slug).not.toBe(b.body.tenant.slug);
    expect(b.body.tenant.slug).toMatch(/-2$/);
  });

  it('rejection needs a reason, is recorded, and blocks later approval', async () => {
    const reg = await submit();
    expect((await request(app).post(`/api/platform/registrations/${reg.id}/reject`).set(auth(owner)).send({})).status).toBe(400);
    const rej = await request(app).post(`/api/platform/registrations/${reg.id}/reject`).set(auth(owner)).send({ reason: 'Could not verify the TPIN' });
    expect(rej.status).toBe(200);
    expect(rej.body.changed).toBe(true);
    const again = await request(app).post(`/api/platform/registrations/${reg.id}/reject`).set(auth(owner)).send({ reason: 'Could not verify the TPIN' });
    expect(again.body.changed).toBe(false);
    const row = await prisma.customerRegistration.findUnique({ where: { id: reg.id } });
    expect(row).toMatchObject({ status: 'REJECTED', rejectionReason: 'Could not verify the TPIN', reviewedById: owner.id });
    const late = await approve(reg.id);
    expect(late.status).toBe(409);
    expect(late.body.code).toBe('REGISTRATION_REJECTED');
    expect(await prisma.tenant.count({ where: { registrationId: reg.id } })).toBe(0);
  });

  it('an approved registration cannot be rejected', async () => {
    const reg = await submit();
    await approve(reg.id);
    const res = await request(app).post(`/api/platform/registrations/${reg.id}/reject`).set(auth(owner)).send({ reason: 'changed my mind' });
    expect(res.status).toBe(409);
  });

  it('unknown registration is a 404', async () => {
    expect((await approve('does-not-exist')).status).toBe(404);
  });

  it('manual registration provisions immediately and can alternatively be saved for review', async () => {
    const created = await provision();
    expect(created.tenant.status).toBe('ACTIVE');
    expect(created.invitation.token).toHaveLength(43);

    const review = await request(app).post('/api/platform/customers').set(auth(owner)).send({ ...company(), approveNow: false });
    expect(review.status).toBe(201);
    expect(review.body.tenant).toBeNull();
    expect(review.body.registration.status).toBe('PENDING');
    expect(review.body.registration.source).toBe('MANUAL');
  });

  it('manual registration validates input', async () => {
    const res = await request(app).post('/api/platform/customers').set(auth(owner)).send({ legalName: '' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details).length).toBeGreaterThan(2);
  });
});

describe('administrator invitations', () => {
  const info = (token) => request(app).get(`/api/public/invitations/${token}`);
  const accept = (token, body) => request(app).post(`/api/public/invitations/${token}/accept`).send(body);

  it('shows the company to the token holder, and gives one uniform error otherwise', async () => {
    const { tenant, invitation } = await provision();
    const ok = await info(invitation.token);
    expect(ok.status).toBe(200);
    expect(ok.body).toMatchObject({ company: tenant.tradingName, email: invitation.email, accountExists: false });
    const wrong = await info('A'.repeat(43));
    const malformed = await info('nope');
    expect(wrong.status).toBe(400);
    expect(malformed.status).toBe(400);
    expect(wrong.body.code).toBe('INVITATION_INVALID');
    expect(malformed.body).toEqual(wrong.body);
  });

  it('a new administrator sets their own password; nothing is emailed or stored in clear', async () => {
    const { tenant, invitation } = await provision();
    const branches = await prisma.branch.count();

    const weak = await accept(invitation.token, { name: 'Chanda Mwansa', password: 'short' });
    expect(weak.status).toBe(400);
    expect(weak.body.code).toBe('WEAK_PASSWORD');

    const pw = 'correct horse battery staple';
    const ok = await accept(invitation.token, { name: 'Chanda Mwansa', password: pw });
    expect(ok.status).toBe(200);
    expect(ok.body.newAccount).toBe(true);

    const user = await prisma.user.findUnique({ where: { email: invitation.email } });
    expect(user).toMatchObject({ role: 'ADMIN', isActive: true, branchId: null });
    expect(user.password).not.toBe(pw);
    expect(await bcrypt.compare(pw, user.password)).toBe(true);
    const membership = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: user.id, tenantId: tenant.id } } });
    expect(membership).toMatchObject({ role: 'OWNER', staffRole: 'ADMIN', isActive: true });
    expect(await prisma.branch.count()).toBe(branches);

    const used = await prisma.adminInvitation.findUnique({ where: { tokenHash: hashToken(invitation.token) } });
    expect(used.usedAt).not.toBeNull();
    expect(used.acceptedUserId).toBe(user.id);
  });

  it('is single use', async () => {
    const { invitation } = await provision();
    const pw = 'correct horse battery staple';
    expect((await accept(invitation.token, { name: 'Chanda Mwansa', password: pw })).status).toBe(200);
    const again = await accept(invitation.token, { name: 'Someone Else', password: 'another long password!' });
    expect(again.status).toBe(400);
    expect(again.body.code).toBe('INVITATION_INVALID');
    expect((await info(invitation.token)).status).toBe(400);
  });

  it('concurrent acceptance of one link creates exactly one account and one success', async () => {
    const { invitation } = await provision();
    const body = { name: 'Chanda Mwansa', password: 'correct horse battery staple' };
    const results = await Promise.all([1, 2, 3].map(() => accept(invitation.token, body)));
    expect(results.filter((r) => r.status === 200)).toHaveLength(1);
    expect(await prisma.user.count({ where: { email: invitation.email } })).toBe(1);
  });

  it('expired and revoked links are refused', async () => {
    const a = await provision();
    await prisma.adminInvitation.update({ where: { tokenHash: hashToken(a.invitation.token) }, data: { expiresAt: new Date(Date.now() - 1000) } });
    expect((await info(a.invitation.token)).status).toBe(400);
    expect((await accept(a.invitation.token, { name: 'Chanda Mwansa', password: 'correct horse battery staple' })).status).toBe(400);
    expect(await prisma.user.count({ where: { email: a.invitation.email } })).toBe(0);

    const b = await provision();
    const revoke = await request(app).delete(`/api/platform/customers/${b.tenant.id}/invitations/${b.invitation.id}`).set(auth(owner));
    expect(revoke.status).toBe(200);
    expect(revoke.body.invitation.status).toBe('REVOKED');
    expect((await accept(b.invitation.token, { name: 'Chanda Mwansa', password: 'correct horse battery staple' })).status).toBe(400);
  });

  it('re-issuing an invitation revokes the earlier link and the new one works', async () => {
    const { tenant, invitation } = await provision();
    const re = await request(app).post(`/api/platform/customers/${tenant.id}/invitations`).set(auth(owner)).send({});
    expect(re.status).toBe(201);
    expect(re.body.invitation.token).toHaveLength(43);
    expect(re.body.invitation.token).not.toBe(invitation.token);
    expect((await info(invitation.token)).status).toBe(400);
    expect((await info(re.body.invitation.token)).status).toBe(200);
  });

  it('links an EXISTING global identity without touching its password, role or other memberships', async () => {
    const existing = await prisma.user.create({
      data: { email: `shared-${uniq()}@platform.test`, name: 'Existing Person', password: await bcrypt.hash('my existing passphrase', 4), role: 'MANAGER' },
    });
    const before = existing.password;
    const { tenant, invitation } = await provision({ adminEmail: existing.email });

    expect((await info(invitation.token)).body.accountExists).toBe(true);
    expect((await accept(invitation.token, { password: '' })).status).toBe(400);
    const wrong = await accept(invitation.token, { password: 'not my password' });
    expect(wrong.status).toBe(400);
    expect(wrong.body.code).toBe('INVALID_CREDENTIALS');
    // A failed proof does not burn the invitation.
    expect((await info(invitation.token)).status).toBe(200);

    const ok = await accept(invitation.token, { password: 'my existing passphrase' });
    expect(ok.status).toBe(200);
    expect(ok.body.newAccount).toBe(false);

    const after = await prisma.user.findUnique({ where: { id: existing.id } });
    expect(after.password).toBe(before);
    expect(after.role).toBe('MANAGER');
    expect(await prisma.user.count({ where: { email: existing.email } })).toBe(1);
    const m = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: existing.id, tenantId: tenant.id } } });
    expect(m.role).toBe('OWNER');
  });

  it('a platform account cannot also become a company administrator', async () => {
    // Invited first, given platform access afterwards: the only way such an invitation can still exist.
    const person = await prisma.user.create({
      data: { email: `later-${uniq()}@platform.test`, name: 'Later Platform', password: await bcrypt.hash('x'.repeat(14), 4), role: 'VIEWER' },
    });
    const { invitation } = await provision({ adminEmail: person.email });
    expect((await info(invitation.token)).body.needsOtherEmail).toBe(false);
    await prisma.platformAccess.create({ data: { userId: person.id, role: 'PLATFORM_OWNER' } });
    expect((await info(invitation.token)).body.needsOtherEmail).toBe(true);
    const res = await accept(invitation.token, { password: 'x'.repeat(14) });
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('PLATFORM_ACCOUNT');
  });

  it('a business is not approved, or invited, on a platform login email', async () => {
    const body = company({ adminEmail: owner.email.toUpperCase() });
    await request(app).post('/api/public/registrations').send(body);
    const reg = await prisma.customerRegistration.findFirst({ where: { contactEmail: body.contactEmail } });
    const refused = await approve(reg.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('PLATFORM_ACCOUNT');
    // Nothing half-done: still waiting for review, no customer created.
    expect((await prisma.customerRegistration.findUnique({ where: { id: reg.id } })).status).toBe('PENDING');
    expect(await prisma.tenant.count({ where: { registrationId: reg.id } })).toBe(0);

    const { tenant } = await provision();
    const invite = (email) => request(app).post(`/api/platform/customers/${tenant.id}/invitations`).set(auth(owner)).send({ email });
    const again = await invite(owner.email);
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('PLATFORM_ACCOUNT');
    // The way out: a different address, "+" addresses included, gets a normal new account.
    const other = await invite(`shop+${uniq()}@platform.test`);
    expect(other.status).toBe(201);
    expect((await info(other.body.invitation.token)).body).toMatchObject({ accountExists: false, needsOtherEmail: false });
    expect((await accept(other.body.invitation.token, { name: 'Shop Owner', password: 'a long passphrase here' })).status).toBe(200);
  });

  it('invitations of a suspended customer stop working', async () => {
    const { tenant, invitation } = await provision();
    await request(app).post(`/api/platform/customers/${tenant.id}/suspend`).set(auth(owner)).send({ reason: 'Contract dispute' });
    expect((await info(invitation.token)).status).toBe(400);
  });

  it('is rate limited', async () => {
    const limited = makeApp({ ...BIG, inviteAccept: { windowMs: 60000, max: 2 } });
    const codes = [];
    for (let i = 0; i < 4; i += 1) {
      codes.push((await request(limited).post(`/api/public/invitations/${'A'.repeat(43)}/accept`).send({})).status);
    }
    expect(codes.slice(2)).toEqual([429, 429]);
  });
});

describe('workspace access and suspension', () => {
  async function activeAdmin(over) {
    const created = await provision(over);
    const pw = 'correct horse battery staple';
    await request(app).post(`/api/public/invitations/${created.invitation.token}/accept`).send({ name: 'Chanda Mwansa', password: pw });
    const user = await prisma.user.findUnique({ where: { email: created.invitation.email } });
    return { ...created, user, pw };
  }

  it('a freshly provisioned customer admin can sign in and sees only their own, empty, business', async () => {
    const { user, pw } = await activeAdmin();
    const login = await request(app).post('/api/users/login').send({ email: user.email, password: pw });
    expect(login.status).toBe(200);
    expect(login.body.token).toBeTruthy();
    const people = await request(app).get('/api/users').set(auth(user));
    expect(people.status).toBe(200);
    expect(JSON.stringify(people.body)).toContain(user.email);
    expect(JSON.stringify(people.body)).not.toContain('admin@smartpos.com');
    const customers = await request(app).get('/api/customers').set(auth(user));
    expect(customers.status).toBe(200);
    expect([].concat(customers.body.customers || customers.body)).toHaveLength(0);
    const profile = await request(app).get('/api/users/profile').set(auth(user));
    expect(profile.status).toBe(200);
    expect(profile.body.workspace).toMatchObject({ ok: true });
    expect(profile.body.tenant.name).toMatch(/^TEST-Co-/);
  });

  it('platform owner login succeeds without a workspace and is told it is a platform account', async () => {
    const pw = 'p'.repeat(14);
    const n = uniq();
    const u = await prisma.user.create({ data: { email: `login-${n}@platform.test`, name: 'PO', password: await bcrypt.hash(pw, 4), role: 'VIEWER' } });
    await prisma.platformAccess.create({ data: { userId: u.id } });
    const res = await request(app).post('/api/users/login').send({ email: u.email, password: pw });
    expect(res.status).toBe(200);
    expect(res.body.user.platform).toEqual({ role: 'PLATFORM_OWNER' });
    expect(res.body.user.tenant).toBeNull();
  });

  it('suspension removes access immediately but keeps every record; reactivation restores it', async () => {
    const staff = await createTestUser({ role: 'ADMIN' });
    const legacy = await prisma.tenant.findFirst({ where: { isLegacyDataOwner: true } });
    const users = await prisma.user.count();
    const memberships = await prisma.tenantMembership.count({ where: { tenantId: legacy.id } });

    expect((await request(app).get('/api/users').set(auth(staff))).status).toBe(200);

    const noConfirm = await request(app).post(`/api/platform/customers/${legacy.id}/suspend`).set(auth(owner)).send({ reason: 'Non payment' });
    expect(noConfirm.status).toBe(409);
    expect(noConfirm.body.code).toBe('CONFIRMATION_REQUIRED');
    const noReason = await request(app).post(`/api/platform/customers/${legacy.id}/suspend`).set(auth(owner)).send({ confirmSlug: legacy.slug });
    expect(noReason.status).toBe(400);

    const sus = await request(app).post(`/api/platform/customers/${legacy.id}/suspend`).set(auth(owner)).send({ reason: 'Non payment', confirmSlug: legacy.slug });
    expect(sus.status).toBe(200);
    expect(sus.body.changed).toBe(true);

    // Same JWT, no re-login: refused on the next request.
    const blocked = await request(app).get('/api/users').set(auth(staff));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('TENANT_SUSPENDED');
    expect((await request(app).get('/api/customers').set(auth(staff))).status).toBe(403);
    // Cannot sign in again either.
    const pw = 'staff-pass-1234';
    await prisma.user.update({ where: { id: staff.id }, data: { password: await bcrypt.hash(pw, 4) } });
    const login = await request(app).post('/api/users/login').send({ email: staff.email, password: pw });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('TENANT_SUSPENDED');
    // Own profile still answers, with the reason, so the UI can explain.
    const profile = await request(app).get('/api/users/profile').set(auth(staff));
    expect(profile.status).toBe(200);
    expect(profile.body.workspace).toMatchObject({ ok: false, code: 'TENANT_SUSPENDED' });

    // Nothing was deleted.
    expect(await prisma.user.count()).toBe(users);
    expect(await prisma.tenantMembership.count({ where: { tenantId: legacy.id } })).toBe(memberships);
    expect(await prisma.tenant.findUnique({ where: { id: legacy.id } })).toMatchObject({ status: 'SUSPENDED', suspendedReason: 'Non payment' });

    const again = await request(app).post(`/api/platform/customers/${legacy.id}/suspend`).set(auth(owner)).send({ reason: 'Non payment', confirmSlug: legacy.slug });
    expect(again.body.changed).toBe(false);

    const re = await request(app).post(`/api/platform/customers/${legacy.id}/reactivate`).set(auth(owner));
    expect(re.status).toBe(200);
    expect(re.body.changed).toBe(true);
    expect((await request(app).get('/api/users').set(auth(staff))).status).toBe(200);
    expect((await request(app).post(`/api/platform/customers/${legacy.id}/reactivate`).set(auth(owner))).body.changed).toBe(false);

    const actions = (await prisma.platformAuditLog.findMany({ where: { tenantId: legacy.id } })).map((a) => a.action);
    expect(actions).toEqual(expect.arrayContaining(['TENANT_SUSPENDED', 'TENANT_REACTIVATED']));
  });

  it('suspending a customer blocks its administrators first with the suspended message', async () => {
    const { tenant, user, pw } = await activeAdmin();
    await request(app).post(`/api/platform/customers/${tenant.id}/suspend`).set(auth(owner)).send({ reason: 'Fraud review' });
    const login = await request(app).post('/api/users/login').send({ email: user.email, password: pw });
    expect(login.status).toBe(403);
    expect(login.body.code).toBe('TENANT_SUSPENDED');
    expect((await request(app).get('/api/users').set(auth(user))).body.code).toBe('TENANT_SUSPENDED');
    const detail = await request(app).get(`/api/platform/customers/${tenant.id}`).set(auth(owner));
    expect(detail.body.status).toBe('SUSPENDED');
    expect(detail.body.members.some((m) => m.email === user.email)).toBe(true);
    await request(app).post(`/api/platform/customers/${tenant.id}/reactivate`).set(auth(owner));
    const login2 = await request(app).post('/api/users/login').send({ email: user.email, password: pw });
    expect(login2.status).toBe(200);
  });

  it('a removed membership loses access on the next request', async () => {
    const staff = await createTestUser({ role: 'ADMIN' });
    expect((await request(app).get('/api/users').set(auth(staff))).status).toBe(200);
    await prisma.tenantMembership.updateMany({ where: { userId: staff.id }, data: { isActive: false } });
    const res = await request(app).get('/api/users').set(auth(staff));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TENANT_REQUIRED');
  });
});

describe('tenant isolation of the shared user table', () => {
  async function otherTenantMember({ alsoLegacy = false } = {}) {
    const created = await provision();
    const user = await prisma.user.create({
      data: { email: `member-${uniq()}@platform.test`, name: 'Other Tenant Person', password: await bcrypt.hash('some long passphrase', 4), role: 'CASHIER' },
    });
    await prisma.tenantMembership.create({ data: { userId: user.id, tenantId: created.tenant.id, role: 'MEMBER' } });
    if (alsoLegacy) {
      const legacy = await prisma.tenant.findFirst({ where: { isLegacyDataOwner: true } });
      await prisma.tenantMembership.create({ data: { userId: user.id, tenantId: legacy.id, role: 'MEMBER' } });
    }
    return { user, tenant: created.tenant };
  }

  it("one customer's admin never sees another customer's people", async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const { user: stranger } = await otherTenantMember();
    const list = await request(app).get('/api/users').set(auth(admin));
    expect(list.status).toBe(200);
    expect(list.body.some((u) => u.id === admin.id)).toBe(true);
    expect(list.body.some((u) => u.id === stranger.id)).toBe(false);
  });

  it("cannot read, change, deactivate, reset or set a PIN for another customer's user", async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const { user: stranger } = await otherTenantMember();
    const before = await prisma.user.findUnique({ where: { id: stranger.id } });
    const calls = [
      request(app).get(`/api/users/${stranger.id}`).set(auth(admin)),
      request(app).put(`/api/users/${stranger.id}`).set(auth(admin)).send({ isActive: false, role: 'ADMIN' }),
      request(app).post(`/api/users/${stranger.id}/reset-password`).set(auth(admin)).send({ newPassword: 'hijacked-pass-1' }),
      request(app).post(`/api/users/${stranger.id}/pin`).set(auth(admin)).send({ pin: '1234' }),
      request(app).post(`/api/users/${stranger.id}/zra-sync`).set(auth(admin)),
    ];
    for (const res of await Promise.all(calls)) expect(res.status).toBe(404);
    const after = await prisma.user.findUnique({ where: { id: stranger.id } });
    expect(after).toMatchObject({ isActive: before.isActive, role: before.role, password: before.password, pinHash: before.pinHash });
  });

  it('a person who belongs to two companies is visible but cannot be altered by either one alone', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const { user: shared } = await otherTenantMember({ alsoLegacy: true });
    expect((await request(app).get(`/api/users/${shared.id}`).set(auth(admin))).status).toBe(200);
    for (const res of [
      // Their name is part of the shared sign-in. (Their role and standing in THIS
      // company can be changed - see staffRoles.integration.test.js - since that
      // cannot reach the other company.)
      await request(app).put(`/api/users/${shared.id}`).set(auth(admin)).send({ name: 'Hijacked' }),
      await request(app).post(`/api/users/${shared.id}/reset-password`).set(auth(admin)).send({ newPassword: 'hijacked-pass-1' }),
      await request(app).post(`/api/users/${shared.id}/pin`).set(auth(admin)).send({ pin: '1234' }),
    ]) {
      expect(res.status).toBe(403);
      expect(res.body.code).toBe('SHARED_IDENTITY');
    }
    expect((await prisma.user.findUnique({ where: { id: shared.id } })).isActive).toBe(true);
  });

  it("an admin's own company users stay manageable", async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const cashier = await createTestUser({ role: 'CASHIER' });
    const res = await request(app).put(`/api/users/${cashier.id}`).set(auth(admin)).send({ name: 'Renamed' });
    expect(res.status).toBe(200);
  });

  it('users created by an admin join only that admin company', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const email = `new-${uniq()}@smartpos.test`;
    const res = await request(app).post('/api/users/register').set(auth(admin)).send({ email, name: 'New Cashier', password: 'longenough-pass', role: 'CASHIER' });
    expect(res.status).toBe(201);
    const legacy = await prisma.tenant.findFirst({ where: { isLegacyDataOwner: true } });
    const ms = await prisma.tenantMembership.findMany({ where: { userId: res.body.user.id } });
    expect(ms.map((m) => m.tenantId)).toEqual([legacy.id]);
    expect((await request(app).get('/api/users').set(auth(admin))).body.some((u) => u.email === email)).toBe(true);
  });

  it('a client-supplied tenant header cannot reach a company the user does not belong to', async () => {
    const admin = await createTestUser({ role: 'ADMIN' });
    const { tenant } = await otherTenantMember();
    const res = await request(app).get('/api/users').set(auth(admin)).set('X-Tenant-Id', tenant.id);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('TENANT_FORBIDDEN');
    expect((await request(app).get('/api/users').set(auth(admin)).set('X-Tenant-Id', 'nonsense')).status).toBe(403);
  });

  it('no platform response ever contains token hashes, tokens or password hashes', async () => {
    const created = await provision();
    const bodies = [
      (await request(app).get(`/api/platform/customers/${created.tenant.id}`).set(auth(owner))).text,
      (await request(app).get('/api/platform/customers').set(auth(owner))).text,
      (await request(app).get('/api/platform/audit').set(auth(owner))).text,
      (await request(app).get('/api/platform/overview').set(auth(owner))).text,
    ].join('\n');
    expect(bodies).not.toContain(created.invitation.token);
    expect(bodies).not.toContain(hashToken(created.invitation.token));
    expect(bodies).not.toMatch(/tokenHash|"password"|pinHash/);
  });
});

describe('platform reads', () => {
  it('lists, searches and filters customers; detail shows invitations and audit trail', async () => {
    const a = await provision({ tradingName: `TEST-Findme-${uniq()}` });
    await provision();
    const search = await request(app).get('/api/platform/customers?search=Findme').set(auth(owner));
    expect(search.body.items.map((c) => c.id)).toContain(a.tenant.id);
    expect(search.body.items.every((c) => /findme/i.test(c.tradingName))).toBe(true);
    const detail = await request(app).get(`/api/platform/customers/${a.tenant.id}`).set(auth(owner));
    expect(detail.body.invitations[0]).toMatchObject({ status: 'PENDING', email: a.invitation.email });
    expect(detail.body.audit.length).toBeGreaterThanOrEqual(3);
    expect((await request(app).get('/api/platform/customers/nope').set(auth(owner))).status).toBe(404);
    const suspended = await request(app).get('/api/platform/customers?status=SUSPENDED').set(auth(owner));
    expect(suspended.body.items.some((c) => c.id === a.tenant.id)).toBe(false);
  });

  it('overview counts reflect state', async () => {
    const before = (await request(app).get('/api/platform/overview').set(auth(owner))).body.counts;
    await request(app).post('/api/public/registrations').send(company());
    await provision();
    const after = (await request(app).get('/api/platform/overview').set(auth(owner))).body.counts;
    expect(after.pendingRegistrations).toBe(before.pendingRegistrations + 1);
    expect(after.activeCustomers).toBe(before.activeCustomers + 1);
    expect(after.awaitingAdmin).toBe(before.awaitingAdmin + 1);
  });

  it('audit log can be filtered by customer', async () => {
    const created = await provision();
    const res = await request(app).get(`/api/platform/audit?tenantId=${created.tenant.id}`).set(auth(owner));
    expect(res.body.items.length).toBeGreaterThanOrEqual(3);
    expect(res.body.items.every((i) => i.tenantId === created.tenant.id)).toBe(true);
  });
});

describe('bootstrap script', () => {
  const script = path.resolve(process.cwd(), 'scripts/create-platform-owner.js');
  const run = (args, env = {}) =>
    execFileSync('node', [script, ...args], { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });

  it('refuses a weak or missing password, and creates a separate platform-only account otherwise', () => {
    const email = `boot-${uniq()}@platform.test`;
    expect(() => run(['--email', email, '--name', 'Boot Owner'], { PLATFORM_OWNER_PASSWORD: '' })).toThrow(/rejected/);
    expect(() => run(['--email', email, '--name', 'Boot Owner'], { PLATFORM_OWNER_PASSWORD: 'short' })).toThrow(/rejected/);
    expect(run(['--email', email, '--name', 'Boot Owner'], { PLATFORM_OWNER_PASSWORD: 'a long platform passphrase' })).toContain('Platform owner ready');
    return prisma.user.findUnique({ where: { email }, include: { platformAccess: true, tenantMemberships: true } }).then((u) => {
      expect(u.platformAccess.isActive).toBe(true);
      expect(u.tenantMemberships).toHaveLength(0);
    });
  });

  it('will not turn a customer-company member into a platform owner', async () => {
    const staff = await createTestUser({ role: 'ADMIN' });
    expect(() => run(['--email', staff.email, '--existing'])).toThrow(/belongs to a customer company/);
  });
});

import { describe, it, expect, beforeAll, beforeEach, afterEach, afterAll, vi } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import removeWorkspaces from '../helpers/removeWorkspaces.js';
import platformRouter from '../../routes/platform.js';
import publicRoutes from '../../routes/public.js';
import { hashToken } from '../../lib/platformTokens.js';

// Service and worker modules are shared through Node's require cache, so tests
// must use the same instances the service uses (see platformOwner test).
const req = createRequire(import.meta.url);
const mailer = req('../../lib/mailer.js');
const outbox = req('../../services/emailOutbox.js');
const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;
const { buildPublicRouter } = publicRoutes;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 } };
const app = express();
app.use(express.json());
app.use('/api/platform', platformRouter);
app.use('/api/public', buildPublicRouter(BIG));

const EMAIL_ENV = {
  EMAIL_ENABLED: 'true',
  EMAIL_PROVIDER: 'smtp',
  EMAIL_HOST: '10.99.2.1',
  EMAIL_PORT: '2525',
  EMAIL_TLS_SERVERNAME: 'smtp-relay.brevo.com',
  EMAIL_USER: 'test-user',
  EMAIL_PASSWORD: 'test-password',
  EMAIL_FROM: 'no-reply@numz.site',
  PUBLIC_APP_URL: 'https://pos.lab.numz.site',
};
const EMAIL_KEYS = Object.keys(EMAIL_ENV);

let savedEnv;
function enableEmail(extra = {}) {
  for (const key of EMAIL_KEYS) delete process.env[key];
  Object.assign(process.env, EMAIL_ENV, extra);
}
function disableEmail() {
  for (const key of EMAIL_KEYS) delete process.env[key];
}

let sent = [];
let failing = null; // when set, every send fails with this error
function succeedSends() {
  mailer.setSenderForTests(async (message) => {
    if (failing) throw failing;
    sent.push(message);
    return { accepted: [message.to] };
  });
}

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
const tokenFor = (user) => jwt.sign({ userId: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });
const auth = (user) => ({ Authorization: `Bearer ${tokenFor(user)}` });

async function createPlatformOwner() {
  const n = uniq();
  const user = await prisma.user.create({
    data: { email: `owner-${n}@platform.test`, name: 'Platform Owner', password: 'x'.repeat(60), role: 'VIEWER' },
  });
  await prisma.platformAccess.create({ data: { userId: user.id, role: 'PLATFORM_OWNER' } });
  return user;
}

async function submitRegistration(over) {
  const body = company(over);
  const res = await request(app).post('/api/public/registrations').send(body);
  expect(res.status).toBe(202);
  return prisma.customerRegistration.findFirst({ where: { contactEmail: body.contactEmail } });
}

const approve = (registrationId) => request(app).post(`/api/platform/registrations/${registrationId}/approve`).set(auth(owner));
const TOKEN_IN_TEXT = /\/invite\/([A-Za-z0-9_-]{43})/;

let owner;
async function ensureLegacyActive() {
  await prisma.tenant.updateMany({ where: { isLegacyDataOwner: true }, data: { status: 'ACTIVE', suspendedAt: null, suspendedReason: null } });
}
async function cleanupPlatformData() {
  const tenants = { contactEmail: { endsWith: '@platform.test' } };
  await prisma.emailOutbox.deleteMany({ where: { tenant: tenants } });
  await prisma.adminInvitation.deleteMany({ where: { tenant: tenants } });
  await prisma.tenantMembership.deleteMany({ where: { tenant: tenants } });
  await removeWorkspaces(prisma, tenants);
  await prisma.tenant.deleteMany({ where: tenants });
  await prisma.customerRegistration.deleteMany({ where: { contactEmail: { endsWith: '@platform.test' } } });
  await prisma.user.deleteMany({ where: { email: { endsWith: '@platform.test' } } });
  // Only this file's own tenants. Test files run in parallel on one database, so a
  // time-window delete would also erase audit rows another test file is checking.
  const ids = (await prisma.tenant.findMany({ where: tenants, select: { id: true } })).map((t) => t.id);
  await prisma.platformAuditLog.deleteMany({ where: { tenantId: { in: ids } } });
}

beforeAll(async () => {
  await createTestBranch();
});
beforeEach(async () => {
  owner = await createPlatformOwner();
  sent = [];
  failing = null;
  succeedSends();
  savedEnv = EMAIL_KEYS.map((k) => [k, process.env[k]]);
});
afterEach(async () => {
  for (const [k, v] of savedEnv) {
    if (v === undefined) delete process.env[k];
    else process.env[k] = v;
  }
  vi.restoreAllMocks();
  mailer.setSenderForTests(null);
  await ensureLegacyActive();
  await cleanupPlatformData();
  await cleanupTestData();
});
afterAll(async () => {
  await ensureLegacyActive();
});

describe('email off by default: the manual link is unchanged', () => {
  it('approval still returns the one-time link and queues nothing', async () => {
    disableEmail();
    const reg = await submitRegistration();
    const res = await approve(reg.id);
    expect(res.status).toBe(201);
    expect(res.body.emailQueued).toBe(false);
    expect(res.body.invitation.token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(await prisma.emailOutbox.count({ where: { tenantId: res.body.tenant.id } })).toBe(0);
  });

  it('the public registration itself sends no email', async () => {
    disableEmail();
    const before = await prisma.emailOutbox.count();
    await submitRegistration();
    expect(await prisma.emailOutbox.count()).toBe(before);
  });
});

describe('approve sends the invitation automatically', () => {
  it('approval queues the email, the worker sends it, and the link works once', async () => {
    enableEmail();
    const reg = await submitRegistration();
    const res = await approve(reg.id);
    expect(res.status).toBe(201);
    expect(res.body.emailQueued).toBe(true);
    expect(res.body.invitation).toBeNull();

    await vi.waitFor(async () => {
      expect((await prisma.emailOutbox.findFirst({ where: { tenantId: res.body.tenant.id } })).status).toBe('SENT');
    }, { timeout: 5000, interval: 25 });
    expect(sent).toHaveLength(1);
    const message = sent[0];
    expect(message.to).toBe(reg.adminEmail);
    const token = message.text.match(TOKEN_IN_TEXT)[1];
    expect(message.text).toContain('https://pos.lab.numz.site/invite/');

    const tenantId = res.body.tenant.id;
    const invitation = await prisma.adminInvitation.findFirst({ where: { tenantId, usedAt: null, revokedAt: null } });
    expect(invitation.tokenHash).toBe(hashToken(token));
    expect(invitation.email).toBe(reg.adminEmail);
    const hours = (invitation.expiresAt.getTime() - Date.now()) / 3600000;
    expect(hours).toBeGreaterThan(71.9);
    expect(hours).toBeLessThanOrEqual(72);

    const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
    expect(row.status).toBe('SENT');
    expect(row.sentAt).toBeTruthy();
    expect(row.lastError).toBeNull();
    expect(JSON.stringify(row)).not.toContain(token);

    const info = await request(app).get(`/api/public/invitations/${token}`);
    expect(info.status).toBe(200);
    const accepted = await request(app)
      .post(`/api/public/invitations/${token}/accept`)
      .send({ name: 'Chanda Mwansa', password: 'Str0ng-Passphrase-2026' });
    expect(accepted.status).toBeLessThan(300);
    const reused = await request(app)
      .post(`/api/public/invitations/${token}/accept`)
      .send({ name: 'Chanda Mwansa', password: 'Str0ng-Passphrase-2026' });
    expect(reused.status).toBeGreaterThanOrEqual(400);
  });

  it('processing again never sends the same email twice', async () => {
    enableEmail();
    const reg = await submitRegistration();
    await approve(reg.id);
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000, interval: 25 });
    await outbox.processDue();
    await outbox.processDue();
    expect(sent).toHaveLength(1);
  });

  it('one queued email per registration (duplicate insert is refused)', async () => {
    enableEmail();
    outbox.stopWorker();
    const res = await request(app).post('/api/platform/customers').set(auth(owner)).send(company({ approveNow: false }));
    expect(res.status).toBe(201);
    const registrationId = res.body.registration.id;
    const args = { tenantId: await createTenantFor(registrationId), registrationId, recipientEmail: 'a@platform.test' };
    await outbox.enqueueInvitation(prisma, args);
    await expect(outbox.enqueueInvitation(prisma, args)).rejects.toThrow();
  });
});

async function createTenantFor(registrationId) {
  const tenant = await prisma.tenant.create({
    data: {
      slug: `t-${uniq()}`,
      legalName: 'TEST Ltd',
      tradingName: 'TEST',
      contactName: 'C',
      contactEmail: `t-${uniq()}@platform.test`,
      registrationId,
    },
  });
  return tenant.id;
}

describe('failures stay visible and recoverable', () => {
  it('a failed send keeps only a short code, revokes its link, retries, ends FAILED, and can be resent', async () => {
    enableEmail();
    const reg = await submitRegistration();
    failing = Object.assign(new Error(`relay rejected https://pos.lab.numz.site/invite/${'A'.repeat(43)}`), { code: 'EAUTH' });
    const res = await approve(reg.id);
    const tenantId = res.body.tenant.id;

    await vi.waitFor(async () => {
      const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
      expect(row.attempts).toBeGreaterThanOrEqual(1);
      expect(row.status).toBe('PENDING');
    }, { timeout: 5000, interval: 25 });

    const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
    // Only a short code is kept, never the provider's text (it can quote the address or a link).
    expect(row.lastError).toBe('AUTH');
    expect(await prisma.adminInvitation.count({ where: { tenantId, usedAt: null, revokedAt: null } })).toBe(0);

    // Burn through the remaining attempts without waiting for the real delays.
    await vi.waitFor(async () => {
      await prisma.emailOutbox.updateMany({ where: { tenantId, status: 'PENDING' }, data: { nextAttemptAt: new Date(0) } });
      await outbox.processDue();
      const current = await prisma.emailOutbox.findFirst({ where: { tenantId } });
      expect(current.status).toBe('FAILED');
    }, { timeout: 5000, interval: 25 });

    const failed = await request(app).get('/api/platform/emails?status=FAILED').set(auth(owner));
    expect(failed.status).toBe(200);
    const listed = failed.body.emails.find((e) => e.tenant && e.tenant.id === tenantId);
    expect(listed).toBeTruthy();
    expect(failed.body.counts.FAILED).toBeGreaterThanOrEqual(1);

    failing = null; // the relay recovers
    const resend = await request(app).post(`/api/platform/emails/${listed.id}/resend`).set(auth(owner));
    expect(resend.status).toBe(200);
    await vi.waitFor(async () => {
      expect((await prisma.emailOutbox.findFirst({ where: { tenantId } })).status).toBe('SENT');
    }, { timeout: 5000, interval: 25 });
    expect(sent).toHaveLength(1);
  });

  it('a sent email cannot be resent', async () => {
    enableEmail();
    const reg = await submitRegistration();
    const res = await approve(reg.id);
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000, interval: 25 });
    const row = await prisma.emailOutbox.findFirst({ where: { tenantId: res.body.tenant.id } });
    const again = await request(app).post(`/api/platform/emails/${row.id}/resend`).set(auth(owner));
    expect(again.status).toBe(409);
    expect(again.body.code).toBe('EMAIL_NOT_RESENDABLE');
  });

  it('missing configuration creates no link and says which setting is missing', async () => {
    enableEmail({ PUBLIC_APP_URL: '' });
    const reg = await submitRegistration();
    const res = await approve(reg.id);
    const tenantId = res.body.tenant.id;
    // attempts is set when the row is claimed; lastError only when the attempt has finished.
    await vi.waitFor(async () => {
      const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
      expect(row.status).toBe('PENDING');
      expect(row.lastError).toBeTruthy();
    }, { timeout: 5000, interval: 25 });
    const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
    expect(row.lastError).toContain('PUBLIC_APP_URL');
    expect(row.status).toBe('PENDING');
    expect(await prisma.adminInvitation.count({ where: { tenantId } })).toBe(0);
    expect(sent).toHaveLength(0);
  });
});

describe('suspended customers are not emailed', () => {
  it('cancels the email and creates no link', async () => {
    enableEmail();
    outbox.stopWorker();
    const created = await request(app).post('/api/platform/customers').set(auth(owner)).send(company({ approveNow: false }));
    const registrationId = created.body.registration.id;
    const tenantId = await createTenantFor(registrationId);
    await prisma.tenant.update({ where: { id: tenantId }, data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendedReason: 'test' } });
    await outbox.enqueueInvitation(prisma, { tenantId, registrationId, recipientEmail: 'nobody@platform.test' });

    await outbox.processDue();
    const row = await prisma.emailOutbox.findFirst({ where: { tenantId } });
    expect(row.status).toBe('CANCELLED');
    expect(sent).toHaveLength(0);
    expect(await prisma.adminInvitation.count({ where: { tenantId } })).toBe(0);
  });
});

describe('access and isolation', () => {
  it('customer administrators cannot list or resend platform emails', async () => {
    enableEmail();
    const admin = await createTestUser({ role: 'ADMIN' });
    expect((await request(app).get('/api/platform/emails').set(auth(admin))).status).toBe(403);
    expect((await request(app).post('/api/platform/emails/x/resend').set(auth(admin))).status).toBe(403);
  });

  it('the listing shows recipients and errors but never a link or token', async () => {
    enableEmail();
    const reg = await submitRegistration();
    await approve(reg.id);
    await vi.waitFor(() => expect(sent).toHaveLength(1), { timeout: 5000, interval: 25 });
    const list = await request(app).get('/api/platform/emails').set(auth(owner));
    expect(list.status).toBe(200);
    expect(JSON.stringify(list.body)).not.toMatch(/\/invite\//);
    expect(JSON.stringify(list.body)).not.toMatch(/[A-Za-z0-9_-]{43}/);
  });

  it('a queued email carries only its own tenant (no cross-tenant link)', async () => {
    enableEmail();
    const first = await submitRegistration();
    const second = await submitRegistration();
    const a = await approve(first.id);
    const b = await approve(second.id);
    await vi.waitFor(async () => {
      const done = await prisma.emailOutbox.count({ where: { tenantId: { in: [a.body.tenant.id, b.body.tenant.id] } }, })
      expect(done).toBe(2);
      expect(await prisma.emailOutbox.count({ where: { tenantId: { in: [a.body.tenant.id, b.body.tenant.id] }, status: 'SENT' } })).toBe(2);
    }, { timeout: 5000, interval: 25 });
    expect(sent).toHaveLength(2);
    const rows = await prisma.emailOutbox.findMany({ where: { tenantId: { in: [a.body.tenant.id, b.body.tenant.id] } } });
    for (const row of rows) {
      const inv = await prisma.adminInvitation.findMany({ where: { tenantId: row.tenantId } });
      expect(inv.every((i) => i.tenantId === row.tenantId)).toBe(true);
      expect(inv.map((i) => i.email)).toEqual([row.recipientEmail]);
    }
  });
});

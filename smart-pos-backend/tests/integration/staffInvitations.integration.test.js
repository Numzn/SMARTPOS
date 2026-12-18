import { describe, it, expect, beforeAll, beforeEach, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import settingsRoutes from '../../routes/settings.js';
import categoryRoutes from '../../routes/categories.js';
import publicRoutes from '../../routes/public.js';
import { hashToken } from '../../lib/platformTokens.js';

const req = createRequire(import.meta.url);
const mailer = req('../../lib/mailer.js');
const outbox = req('../../services/emailOutbox.js');
const context = req('../../lib/tenantContext.js');
const security = req('../../lib/securitySettings.js');
const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 } };
const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);
app.use('/api/settings', settingsRoutes);
app.use('/api/categories', categoryRoutes);
app.use('/api/public', publicRoutes.buildPublicRouter(BIG));

const EMAIL_ENV = {
  EMAIL_ENABLED: 'true', EMAIL_PROVIDER: 'smtp', EMAIL_HOST: '10.99.2.1', EMAIL_PORT: '2525',
  EMAIL_TLS_SERVERNAME: 'smtp-relay.brevo.com', EMAIL_USER: 'test-user', EMAIL_PASSWORD: 'test-password',
  EMAIL_FROM: 'no-reply@numz.site', PUBLIC_APP_URL: 'https://pos.lab.numz.site',
};
const EMAIL_KEYS = Object.keys(EMAIL_ENV);
let savedEnv;
const emailOn = () => { for (const k of EMAIL_KEYS) delete process.env[k]; Object.assign(process.env, EMAIL_ENV); };
const emailOff = () => { for (const k of EMAIL_KEYS) delete process.env[k]; };
let sent = [];
const sender = () => mailer.setSenderForTests(async (m) => { sent.push(m); return { accepted: [m.to] }; });

const PASSWORD = 'correct horse battery';
const GOOD = 'Another long passphrase 42';
let seq = 0;
const addr = () => `person${Date.now()}${++seq}@staffinv.test`;
const bearer = (u) => ({ Authorization: `Bearer ${jwt.sign({ userId: u.id, email: u.email, role: u.role }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
const person = async (role, extra = {}) => createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4), ...extra });
const owner = async () => {
  const u = await person('ADMIN');
  await prisma.tenantMembership.updateMany({ where: { userId: u.id }, data: { role: 'OWNER', staffRole: 'ADMIN' } });
  return u;
};
const invite = (u, body) => request(app).post('/api/users/invitations').set(bearer(u)).send(body);
const tokenFromPath = (p) => p.replace('/invite/', '');
const linkFromMail = (m) => (m.text.match(/\/invite\/([A-Za-z0-9_-]{43})/) || [])[1];
// The worker is also kicked in the background by each create call, so wait until nothing is in flight.
const idle = async (where = {}) => {
  for (let i = 0; i < 100; i += 1) {
    await outbox.processDue();
    const busy = await prisma.emailOutbox.count({ where: { ...where, OR: [{ status: 'SENDING' }, { status: 'PENDING', nextAttemptAt: { lte: new Date() } }] } });
    if (!busy) return;
    await new Promise((r) => setTimeout(r, 50));
  }
  throw new Error('email worker did not settle');
};
const accept = (token, body) => request(app).post(`/api/public/invitations/${token}/accept`).send(body);

beforeAll(async () => { await createTestBranch(); });
beforeEach(() => { savedEnv = EMAIL_KEYS.map((k) => [k, process.env[k]]); sent = []; sender(); emailOff(); });
afterEach(async () => {
  for (const [k, v] of savedEnv) { if (v === undefined) delete process.env[k]; else process.env[k] = v; }
  mailer.setSenderForTests(null);
  await prisma.businessProfile.updateMany({ where: { tenantId: 'tenant_legacy_default' }, data: { requireMfaForAdmins: false, idleLockMinutes: 10 } });
  security.forgetSecuritySettings('tenant_legacy_default');
  await cleanupTestData();
});

describe('who may invite whom', () => {
  it('an Owner may invite every staff role; an Admin everything but Admin; nobody invites cashiers', async () => {
    const o = await owner();
    const a = await person('ADMIN');
    for (const role of ['ADMIN', 'MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR']) {
      expect((await invite(o, { email: addr(), role })).status).toBe(201);
    }
    for (const role of ['MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR']) {
      expect((await invite(a, { email: addr(), role })).status).toBe(201);
    }
    const noAdmin = await invite(a, { email: addr(), role: 'ADMIN' });
    expect(noAdmin.status).toBe(403);
    expect(noAdmin.body.code).toBe('ROLE_NOT_ALLOWED');
    for (const u of [o, a]) {
      expect((await invite(u, { email: addr(), role: 'CASHIER' })).status).toBe(403);
      expect((await invite(u, { email: addr(), role: 'OWNER' })).status).toBe(403);
    }
  });

  it('managers and everyone else are refused outright', async () => {
    for (const role of ['MANAGER', 'SUPERVISOR', 'CASHIER', 'VIEWER', 'AUDITOR']) {
      const u = await person(role);
      expect((await invite(u, { email: addr(), role: 'VIEWER' })).status).toBe(403);
      expect((await request(app).get('/api/users/invitations').set(bearer(u))).status).toBe(403);
    }
  });

  it('the list tells the screen which roles this person may choose', async () => {
    const a = await person('ADMIN');
    const res = await request(app).get('/api/users/invitations').set(bearer(a));
    expect(res.body.allowedRoles).toEqual(['MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR']);
    expect((await request(app).get('/api/users/invitations').set(bearer(await owner()))).body.allowedRoles).toContain('ADMIN');
  });
});

describe('checks on the invitation', () => {
  it('refuses a bad address, an existing member, an unknown branch, and an auditor end date that is too far out', async () => {
    const a = await person('ADMIN');
    expect((await invite(a, { email: 'not-an-address', role: 'VIEWER' })).status).toBe(400);
    const member = await person('MANAGER', { email: `member${Date.now()}@staffinv.test` });
    const dup = await invite(a, { email: member.email.toUpperCase(), role: 'VIEWER' });
    expect(dup.status).toBe(409);
    expect(dup.body.code).toBe('ALREADY_MEMBER');
    expect((await invite(a, { email: addr(), role: 'VIEWER', branchId: 'nowhere' })).status).toBe(400);
    expect((await invite(a, { email: addr(), role: 'AUDITOR', accessEndsAt: new Date(Date.now() + 800 * 864e5) })).status).toBe(400);
    expect((await invite(a, { email: addr(), role: 'AUDITOR', accessEndsAt: new Date(Date.now() - 1000) })).status).toBe(400);
  });

  it('a new invitation for the same address replaces the old one, so one link is live', async () => {
    const a = await person('ADMIN');
    const email = addr();
    const first = (await invite(a, { email, role: 'VIEWER' })).body;
    const second = (await invite(a, { email, role: 'MANAGER' })).body;
    expect((await accept(tokenFromPath(first.invitePath), { name: 'Old Link', password: GOOD })).status).toBe(400);
    expect((await accept(tokenFromPath(second.invitePath), { name: 'New Link', password: GOOD })).status).toBe(200);
  });

  it('stops after ten invitations an hour from one person', async () => {
    const a = await person('ADMIN');
    for (let i = 0; i < 10; i += 1) expect((await invite(a, { email: addr(), role: 'VIEWER' })).status).toBe(201);
    const over = await invite(a, { email: addr(), role: 'VIEWER' });
    expect(over.status).toBe(429);
    expect(over.body.code).toBe('TOO_MANY_INVITATIONS');
  });
});

describe('accepting by link (email off: the inviter is shown the link once)', () => {
  it('a new person sets a name and password and joins with the invited role and branch', async () => {
    const a = await person('ADMIN');
    const email = addr();
    const res = await invite(a, { email, role: 'MANAGER', branchId: 'main' });
    expect(res.body.invitePath).toMatch(/^\/invite\/[A-Za-z0-9_-]{43}$/);
    const token = tokenFromPath(res.body.invitePath);
    const info = await request(app).get(`/api/public/invitations/${token}`);
    expect(info.body).toMatchObject({ kind: 'STAFF', email, role: 'MANAGER', roleLabel: 'Manager', accountExists: false });
    expect(info.body.invitedBy).toBe(a.name);
    const ok = await accept(token, { name: 'Mary Phiri', password: GOOD });
    expect(ok.status).toBe(200);
    const login = await request(app).post('/api/users/login').send({ email, password: GOOD });
    expect(login.status).toBe(200);
    expect(login.body.user.role).toBe('MANAGER');
    const m = await prisma.tenantMembership.findFirst({ where: { user: { email } } });
    expect(m).toMatchObject({ staffRole: 'MANAGER', role: 'MEMBER', branchId: 'main', isActive: true });
  });

  it('the link works once and is then dead; unknown, revoked and used links answer identically', async () => {
    const a = await person('ADMIN');
    const made = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    const token = tokenFromPath(made.invitePath);
    expect((await accept(token, { name: 'Once Only', password: GOOD })).status).toBe(200);
    const used = await accept(token, { name: 'Twice', password: GOOD });
    const unknown = await accept('A'.repeat(43), { name: 'Nobody', password: GOOD });
    const garbage = await accept('short', { name: 'Nobody', password: GOOD });
    const second = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    await request(app).delete(`/api/users/invitations/${second.id}`).set(bearer(a));
    const revoked = await accept(tokenFromPath(second.invitePath), { name: 'Revoked', password: GOOD });
    for (const r of [used, unknown, garbage, revoked]) {
      expect(r.status).toBe(400);
      expect(r.body).toEqual(unknown.body);
    }
    expect((await request(app).get(`/api/public/invitations/${token}`)).body).toEqual(unknown.body);
  });

  it('refuses a weak password and a missing name, and does not spend the link', async () => {
    const a = await person('ADMIN');
    const token = tokenFromPath((await invite(a, { email: addr(), role: 'VIEWER' })).body.invitePath);
    expect((await accept(token, { name: 'Weak One', password: 'short' })).body.code).toBe('WEAK_PASSWORD');
    expect((await accept(token, { name: '', password: GOOD })).body.code).toBe('VALIDATION_FAILED');
    expect((await accept(token, { name: 'Fine Now', password: GOOD })).status).toBe(200);
  });

  it('an expired link and a link whose inviter lost the right both fail the same way', async () => {
    const a = await person('ADMIN');
    const e1 = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    await prisma.staffInvitation.update({ where: { id: e1.id }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const expired = await accept(tokenFromPath(e1.invitePath), { name: 'Late One', password: GOOD });
    const e2 = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    await prisma.tenantMembership.updateMany({ where: { userId: a.id }, data: { staffRole: 'MANAGER', role: 'MEMBER' } });
    const demoted = await accept(tokenFromPath(e2.invitePath), { name: 'Orphan One', password: GOOD });
    expect(expired.status).toBe(400);
    expect(demoted.body).toEqual(expired.body);
  });

  it('an existing account must prove its password, keeps its other settings, and gets a role in this business', async () => {
    const a = await person('ADMIN');
    const existing = await person('CASHIER', { email: `existing${Date.now()}@staffinv.test` });
    // Someone with a login who does not (or no longer) work here; a current member is refused (ALREADY_MEMBER).
    await prisma.tenantMembership.updateMany({ where: { userId: existing.id }, data: { isActive: false } });
    const token = tokenFromPath((await invite(a, { email: existing.email, role: 'SUPERVISOR' })).body.invitePath);
    expect((await request(app).get(`/api/public/invitations/${token}`)).body.accountExists).toBe(true);
    expect((await accept(token, { password: '' })).body.code).toBe('PASSWORD_REQUIRED');
    expect((await accept(token, { password: 'not the password' })).body.code).toBe('INVALID_CREDENTIALS');
    expect((await accept(token, { password: PASSWORD })).status).toBe(200);
    const after = await prisma.user.findUnique({ where: { id: existing.id } });
    expect(after.password).toBe(existing.password);
    const m = await prisma.tenantMembership.findFirst({ where: { userId: existing.id } });
    expect(m.staffRole).toBe('SUPERVISOR');
  });

  it('platform accounts and PIN-only cashier accounts cannot take a staff invitation', async () => {
    const a = await person('ADMIN');
    const plat = await person('VIEWER', { email: `plat${Date.now()}@staffinv.test` });
    await prisma.tenantMembership.deleteMany({ where: { userId: plat.id } });
    await prisma.platformAccess.create({ data: { userId: plat.id, role: 'PLATFORM_OWNER' } });
    const t1 = tokenFromPath((await invite(a, { email: plat.email, role: 'VIEWER' })).body.invitePath);
    expect((await accept(t1, { password: PASSWORD })).body.code).toBe('PLATFORM_ACCOUNT');
    await prisma.platformAccess.deleteMany({ where: { userId: plat.id } });
    const pin = await person('CASHIER', { email: `pin${Date.now()}@staffinv.test`, pinOnly: true });
    await prisma.tenantMembership.updateMany({ where: { userId: pin.id }, data: { isActive: false } });
    const t2 = tokenFromPath((await invite(a, { email: pin.email, role: 'VIEWER' })).body.invitePath);
    expect((await accept(t2, { password: PASSWORD })).body.code).toBe('INVALID_CREDENTIALS');
  });
});

describe('accepting by email', () => {
  it('the email carries the role and inviter, the outbox row holds no link, and the link works once', async () => {
    emailOn();
    const a = await person('ADMIN');
    const email = addr();
    const res = await invite(a, { email, role: 'VIEWER' });
    expect(res.status).toBe(201);
    expect(res.body.invitePath).toBeUndefined();
    expect(res.body.status).toBe('WAITING');
    await idle();
    expect(sent).toHaveLength(1);
    expect(sent[0].to).toBe(email);
    expect(sent[0].subject).toMatch(/You are invited to/);
    expect(sent[0].text).toMatch(/as Viewer/);
    expect(sent[0].text).toContain(a.name);
    const token = linkFromMail(sent[0]);
    expect(token).toHaveLength(43);
    const rows = await prisma.emailOutbox.findMany({ where: { staffInvitationId: res.body.id } });
    expect(JSON.stringify(rows)).not.toContain(token);
    const stored = await prisma.staffInvitation.findUnique({ where: { id: res.body.id } });
    expect(stored.tokenHash).toBe(hashToken(token));
    expect(stored.expiresAt.getTime() - Date.now()).toBeGreaterThan(71 * 3600 * 1000);
    expect((await accept(token, { name: 'Emailed In', password: GOOD })).status).toBe(200);
    expect((await accept(token, { name: 'Twice', password: GOOD })).status).toBe(400);
    const list = await request(app).get('/api/users/invitations').set(bearer(a));
    expect(list.body.invitations.find((i) => i.id === res.body.id).status).toBe('ACCEPTED');
  });

  it('resend waits a minute, and only the newest link works', async () => {
    emailOn();
    const a = await person('ADMIN');
    const made = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    await idle();
    const first = linkFromMail(sent[0]);
    expect((await request(app).post(`/api/users/invitations/${made.id}/resend`).set(bearer(a))).body.code).toBe('RESEND_TOO_SOON');
    await prisma.staffInvitation.update({ where: { id: made.id }, data: { sentAt: new Date(Date.now() - 120000) } });
    expect((await request(app).post(`/api/users/invitations/${made.id}/resend`).set(bearer(a))).status).toBe(200);
    await idle();
    expect(sent).toHaveLength(2);
    const second = linkFromMail(sent[1]);
    expect(second).not.toBe(first);
    expect((await accept(first, { name: 'Old Link', password: GOOD })).status).toBe(400);
    expect((await accept(second, { name: 'New Link', password: GOOD })).status).toBe(200);
  });

  it('a failed send leaves no live link and shows as failed after the last attempt', async () => {
    emailOn();
    mailer.setSenderForTests(async () => { throw new Error('relay down'); });
    const a = await person('ADMIN');
    const made = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    for (let i = 0; i < 4; i += 1) {
      await prisma.emailOutbox.updateMany({ where: { staffInvitationId: made.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
      await idle();
    }
    const stored = await prisma.staffInvitation.findUnique({ where: { id: made.id } });
    expect(stored.tokenHash).toBeNull();
    const list = await request(app).get('/api/users/invitations').set(bearer(a));
    expect(list.body.invitations.find((i) => i.id === made.id).status).toBe('FAILED');
  });

  it('nothing is sent when the person who invited has lost the right by the time it goes out', async () => {
    emailOn();
    const a = await person('ADMIN');
    // Queued but not yet due, so the background worker cannot send it before the change below.
    const inv = await prisma.staffInvitation.create({ data: { tenantId: 'tenant_legacy_default', email: addr(), staffRole: 'VIEWER', invitedById: a.id, sendCount: 1 } });
    await prisma.emailOutbox.create({ data: { kind: 'STAFF_INVITATION', tenantId: 'tenant_legacy_default', recipientEmail: inv.email, staffInvitationId: inv.id, dedupeKey: `staff-invite:${inv.id}:1`, nextAttemptAt: new Date(Date.now() + 60000) } });
    await prisma.tenantMembership.updateMany({ where: { userId: a.id }, data: { staffRole: 'CASHIER', role: 'MEMBER' } });
    await prisma.emailOutbox.updateMany({ where: { staffInvitationId: inv.id }, data: { nextAttemptAt: new Date(Date.now() - 1000) } });
    await idle();
    expect(sent).toHaveLength(0);
    expect((await prisma.emailOutbox.findFirst({ where: { staffInvitationId: inv.id } })).status).toBe('CANCELLED');
  });
});

describe('auditors', () => {
  it('get a 90 day end date by default, read but cannot change anything, and lose access after it', async () => {
    const o = await owner();
    const email = addr();
    const made = (await invite(o, { email, role: 'AUDITOR' })).body;
    const days = (new Date(made.accessEndsAt).getTime() - Date.now()) / 864e5;
    expect(days).toBeGreaterThan(89.9);
    expect(days).toBeLessThan(90.1);
    await accept(tokenFromPath(made.invitePath), { name: 'Audit Person', password: GOOD });
    const login = await request(app).post('/api/users/login').send({ email, password: GOOD });
    const headers = { Authorization: `Bearer ${login.body.token}` };
    expect((await request(app).get('/api/categories').set(headers)).status).toBe(200);
    expect((await request(app).post('/api/categories').set(headers).send({ name: 'TEST-Cat-audit' })).status).toBe(403);
    expect((await request(app).get('/api/users').set(headers)).status).toBe(403);
    expect(login.body.user.permissions).toContain('audit:read');
    expect(login.body.user.permissions.filter((p) => /:(write|delete|refund|sync|submit|admin)$/.test(p))).toEqual([]);
    await prisma.tenantMembership.updateMany({ where: { user: { email } }, data: { endsAt: new Date(Date.now() - 1000) } });
    const after = await request(app).get('/api/categories').set(headers);
    expect(after.status).toBe(403);
    expect((await request(app).post('/api/users/login').send({ email, password: GOOD })).status).toBeGreaterThanOrEqual(400);
  });
});

describe('Owners are told', () => {
  const notices = async () => prisma.emailOutbox.findMany({ where: { kind: 'ACCESS_NOTICE' } });
  it('when an Admin or Auditor accepts, and not for a Manager', async () => {
    const o = await owner();
    const t1 = tokenFromPath((await invite(o, { email: addr(), role: 'ADMIN' })).body.invitePath);
    const t2 = tokenFromPath((await invite(o, { email: addr(), role: 'MANAGER' })).body.invitePath);
    await accept(t1, { name: 'New Admin', password: GOOD });
    await accept(t2, { name: 'New Manager', password: GOOD });
    const rows = (await notices()).filter((n) => n.recipientEmail === o.email);
    expect(rows).toHaveLength(1);
    expect(rows[0].detail).toMatchObject({ granteeName: 'New Admin', role: 'ADMIN', via: 'invitation' });
    expect(JSON.stringify(rows[0].detail)).not.toMatch(/invite\/|token/i);
  });

  it('when an existing person is made Admin, or an Owner, and the email says so without any link', async () => {
    emailOn();
    const o = await owner();
    const m = await person('MANAGER');
    await request(app).put(`/api/users/${m.id}`).set(bearer(o)).send({ role: 'ADMIN' });
    await request(app).post(`/api/users/${m.id}/ownership`).set(bearer(o)).send({ owner: true });
    const mine = (await notices()).filter((n) => n.recipientEmail === o.email);
    expect(mine.map((n) => n.detail.via).sort()).toEqual(['ownership', 'role']);
    await idle();
    const mail = sent.find((s) => s.to === o.email);
    expect(mail.subject).toMatch(/access given/);
    expect(mail.text).not.toMatch(/\/invite\//);
  });
});

describe('business security settings', () => {
  it('only an Admin changes them, with sensible limits, and the profile tells the till the lock time', async () => {
    const a = await person('ADMIN');
    const m = await person('MANAGER');
    expect((await request(app).put('/api/settings/security').set(bearer(m)).send({ idleLockMinutes: 15 })).status).toBe(403);
    expect((await request(app).put('/api/settings/security').set(bearer(a)).send({ idleLockMinutes: 2 })).status).toBe(400);
    expect((await request(app).put('/api/settings/security').set(bearer(a)).send({ idleLockMinutes: 90 })).status).toBe(400);
    expect((await request(app).put('/api/settings/security').set(bearer(a)).send({})).status).toBe(400);
    const ok = await request(app).put('/api/settings/security').set(bearer(a)).send({ idleLockMinutes: 20 });
    expect(ok.body).toMatchObject({ idleLockMinutes: 20, requireMfaForAdmins: false });
    const profile = await request(app).get('/api/users/profile').set(bearer(m));
    expect(profile.body.security.idleLockMinutes).toBe(20);
  });

  it('requiring two-step sign-in is refused until the Admin has it, then locks Admins without it out of business routes only', async () => {
    const a = await person('ADMIN');
    const b = await person('ADMIN');
    const m = await person('MANAGER');
    const refuse = await request(app).put('/api/settings/security').set(bearer(a)).send({ requireMfaForAdmins: true });
    expect(refuse.status).toBe(409);
    expect(refuse.body.code).toBe('MFA_REQUIRED_FIRST');
    await prisma.userMfa.create({ data: { userId: a.id, secretEnc: 'x', enabledAt: new Date() } });
    expect((await request(app).put('/api/settings/security').set(bearer(a)).send({ requireMfaForAdmins: true })).status).toBe(200);
    // Admin with it: fine. Admin without it: business routes refused, own profile and setup still work. Manager: unaffected.
    expect((await request(app).get('/api/categories').set(bearer(a))).status).toBe(200);
    const blocked = await request(app).get('/api/categories').set(bearer(b));
    expect(blocked.status).toBe(403);
    expect(blocked.body.code).toBe('MFA_SETUP_REQUIRED');
    const profile = await request(app).get('/api/users/profile').set(bearer(b));
    expect(profile.status).toBe(200);
    expect(profile.body.security.mfaSetupRequired).toBe(true);
    expect((await request(app).get('/api/categories').set(bearer(m))).status).toBe(200);
    // Once they have set it up, they are through.
    await prisma.userMfa.create({ data: { userId: b.id, secretEnc: 'x', enabledAt: new Date() } });
    expect((await request(app).get('/api/categories').set(bearer(b))).status).toBe(200);
  });
});

describe('business isolation', () => {
  it('invitations belong to one business: another business sees none of them', async () => {
    const a = await person('ADMIN');
    const made = (await invite(a, { email: addr(), role: 'VIEWER' })).body;
    const other = await prisma.tenant.create({ data: { slug: `inv-${Date.now()}`, legalName: 'Other', tradingName: 'Other', contactName: 'T', contactEmail: `t${Date.now()}@example.invalid`, status: 'ACTIVE' } });
    try {
      const seen = await context.runWithTenant(other.id, () => prisma.staffInvitation.findMany());
      expect(seen.find((i) => i.id === made.id)).toBeUndefined();
      const mine = await context.runWithTenant('tenant_legacy_default', () => prisma.staffInvitation.findMany());
      expect(mine.find((i) => i.id === made.id)).toBeDefined();
    } finally {
      await prisma.tenant.delete({ where: { id: other.id } });
    }
  });
});

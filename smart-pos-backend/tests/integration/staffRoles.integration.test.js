import { describe, it, expect, beforeAll, afterAll, afterEach } from 'vitest';
import request from 'supertest';
import express from 'express';
import bcrypt from 'bcryptjs';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import userRoutes from '../../routes/users.js';
import tillApprovalRoutes from '../../routes/tillApprovals.js';
import shiftRoutes from '../../routes/shifts.js';

const req = createRequire(import.meta.url);
const context = req('../../lib/tenantContext.js');
const staff = req('../../lib/staff.js');
const { requestApproval } = req('../../lib/approval.js');
const { createAttendant } = req('../../lib/forecourt/attendant.js');
const { evaluateTenantAccess } = req('../../lib/tenancy.js');

const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;

const A = 'tenant_legacy_default';
const PASSWORD = 'correct horse battery';
const tag = `staff-${Date.now().toString(36)}`;
let B;

const app = express();
app.use(express.json());
app.use('/api/users', userRoutes);
app.use('/api/till', tillApprovalRoutes);
app.use('/api/shifts', shiftRoutes);

const bearer = (t) => ({ Authorization: `Bearer ${t}` });
const person = async (role, membership = {}) => {
  const user = await createTestUser({ role, password: await bcrypt.hash(PASSWORD, 4), pinHash: await bcrypt.hash('1234', 4) });
  if (Object.keys(membership).length) {
    await prisma.tenantMembership.update({ where: { userId_tenantId: { userId: user.id, tenantId: A } }, data: membership });
  }
  return user;
};
const login = async (user) => (await request(app).post('/api/users/login').send({ email: user.email, password: PASSWORD })).body;
const tokenOf = async (user) => (await login(user)).token;
const as = (tenantId, fn) => context.runWithTenant(tenantId, fn);
const joinB = (userId, data = {}) => prisma.tenantMembership.create({ data: { userId, tenantId: B, ...data } });

beforeAll(async () => {
  await createTestBranch();
  B = (
    await prisma.tenant.create({
      data: { slug: `${tag}-b`, legalName: 'Staff Test B', tradingName: 'Staff Test B', contactName: 'T', contactEmail: `${tag}@example.invalid`, status: 'ACTIVE' },
    })
  ).id;
});
afterEach(cleanupTestData);
afterAll(async () => {
  await cleanupTestData();
  await prisma.tenantMembership.deleteMany({ where: { tenantId: B } });
  await prisma.tenant.delete({ where: { id: B } });
});

describe('a role belongs to the membership, not the login', () => {
  it('uses the role held in this business, falling back to the account role', async () => {
    const plain = await person('CASHIER');
    const promoted = await person('CASHIER', { staffRole: 'SUPERVISOR' });
    const a = await login(plain);
    const b = await login(promoted);
    expect(a.user.role).toBe('CASHIER');
    expect(b.user.role).toBe('SUPERVISOR');
    const prof = await request(app).get('/api/users/profile').set(bearer(b.token));
    expect(prof.body.role).toBe('SUPERVISOR');
    // the account-level role is untouched
    expect((await prisma.user.findUnique({ where: { id: promoted.id } })).role).toBe('CASHIER');
  });

  it('gives the same login a different role in each business', async () => {
    const user = await person('CASHIER', { staffRole: 'CASHIER' });
    await joinB(user.id, { staffRole: 'MANAGER' });
    expect((await as(A, () => staff.staffMember(prisma, user.id))).role).toBe('CASHIER');
    expect((await as(B, () => staff.staffMember(prisma, user.id))).role).toBe('MANAGER');
  });

  it('reports the role of the chosen business in the access decision', () => {
    const t = (id) => ({ id, slug: id, status: 'ACTIVE', isLegacyDataOwner: true });
    const memberships = [
      { isActive: true, role: 'MEMBER', staffRole: 'CASHIER', createdAt: new Date(1), tenant: t('x') },
      { isActive: true, role: 'MEMBER', staffRole: 'MANAGER', createdAt: new Date(2), tenant: t('y') },
    ];
    expect(evaluateTenantAccess(memberships, 'y')).toMatchObject({ ok: true, staffRole: 'MANAGER' });
    expect(evaluateTenantAccess(memberships, 'x')).toMatchObject({ ok: true, staffRole: 'CASHIER' });
  });

  it('roleOf: an owner always works as an administrator', () => {
    expect(staff.roleOf({ role: 'OWNER', staffRole: 'CASHIER' }, 'CASHIER')).toBe('ADMIN');
    expect(staff.roleOf({ role: 'MEMBER', staffRole: null }, 'MANAGER')).toBe('MANAGER');
    expect(staff.roleOf(null, 'VIEWER')).toBe('VIEWER');
  });
});

describe('staff lookups stay inside the business', () => {
  it('a person from another business is not found, listed or accepted as an approver', async () => {
    const stranger = await person('ADMIN');
    await prisma.tenantMembership.deleteMany({ where: { userId: stranger.id, tenantId: A } });
    await joinB(stranger.id, { role: 'TENANT_ADMIN', staffRole: 'ADMIN' });
    const cashier = await person('CASHIER');
    const colleague = await person('SUPERVISOR');

    // not found through business A, found through B
    expect(await as(A, () => staff.staffMember(prisma, stranger.id))).toBeNull();
    expect(await as(B, () => staff.staffMember(prisma, stranger.id))).not.toBeNull();

    // the till's pick-lists
    const approvers = await request(app).get('/api/till/approvers').set(bearer(await tokenOf(cashier)));
    const ids = approvers.body.approvers.map((p) => p.id);
    expect(ids).toContain(colleague.id);
    expect(ids).not.toContain(stranger.id);
    const handover = await request(app).get('/api/shifts/handover-candidates').set(bearer(await tokenOf(cashier)));
    expect(handover.body.candidates.map((p) => p.id)).not.toContain(stranger.id);

    // approving: the stranger's valid PIN does not count in business A
    const attempt = await as(A, () =>
      requestApproval(prisma, {
        approverUserId: stranger.id,
        requesterUserId: cashier.id,
        credential: '1234',
        method: 'PIN',
        actionType: 'SHIFT_END',
        sessionId: null,
        target: {},
      }).catch((e) => e)
    );
    expect(attempt.status).toBe(403);
    expect(String(attempt.message)).toMatch(/Approver must be an active supervisor/);
  });

  it('the approver list shows the role held in this business', async () => {
    const viewerAtLarge = await person('VIEWER', { staffRole: 'MANAGER' });
    const cashier = await person('CASHIER');
    const res = await request(app).get('/api/till/approvers').set(bearer(await tokenOf(cashier)));
    expect(res.body.approvers.find((p) => p.id === viewerAtLarge.id)).toMatchObject({ role: 'MANAGER' });
  });

  it('an attendant cannot be linked to someone who works for another business', async () => {
    const stranger = await person('CASHIER');
    await prisma.tenantMembership.deleteMany({ where: { userId: stranger.id, tenantId: A } });
    await joinB(stranger.id);
    const err = await as(A, () => createAttendant({ name: 'X', attendantCode: `${tag}-1`, userId: stranger.id }).catch((e) => e));
    expect(err.status).toBe(400);
    expect(String(err.message)).toMatch(/User not found/);
  });
});

describe('owners', () => {
  it('an owner signs in as an administrator and is flagged as owner', async () => {
    const owner = await person('CASHIER', { role: 'OWNER' });
    const body = await login(owner);
    expect(body.user.role).toBe('ADMIN');
    expect(body.user.isOwner).toBe(true);
    expect((await request(app).get('/api/users').set(bearer(body.token))).status).toBe(200);
  });

  it('other administrators cannot change, reset or deactivate an owner', async () => {
    const owner = await person('ADMIN', { role: 'OWNER', staffRole: 'ADMIN' });
    const admin = await person('ADMIN');
    const t = await tokenOf(admin);
    const put = await request(app).put(`/api/users/${owner.id}`).set(bearer(t)).send({ isActive: false });
    expect(put.status).toBe(403);
    expect(put.body.code).toBe('OWNER_PROTECTED');
    expect((await request(app).post(`/api/users/${owner.id}/reset-password`).set(bearer(t)).send({})).body.code).toBe('OWNER_PROTECTED');
    expect((await request(app).post(`/api/users/${owner.id}/pin`).set(bearer(t)).send({ pin: '5555' })).body.code).toBe('OWNER_PROTECTED');
    expect((await prisma.user.findUnique({ where: { id: owner.id } })).isActive).toBe(true);
  });

  it('only an owner can grant or remove ownership', async () => {
    const admin = await person('ADMIN');
    const target = await person('MANAGER');
    const res = await request(app).post(`/api/users/${target.id}/ownership`).set(bearer(await tokenOf(admin))).send({ owner: true });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OWNER_ONLY');
  });

  it('an owner can grant ownership, and a company is never left without one', async () => {
    const owner = await person('ADMIN', { role: 'OWNER' });
    const manager = await person('MANAGER');
    const t = await tokenOf(owner);

    const grant = await request(app).post(`/api/users/${manager.id}/ownership`).set(bearer(t)).send({ owner: true });
    expect(grant.status).toBe(200);
    const m = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: manager.id, tenantId: A } } });
    expect(m).toMatchObject({ role: 'OWNER', staffRole: 'ADMIN' });

    // two owners: one may step down
    const down = await request(app).post(`/api/users/${owner.id}/ownership`).set(bearer(t)).send({ owner: false });
    expect(down.status).toBe(200);

    // the one left cannot
    const t2 = await tokenOf(manager);
    const last = await request(app).post(`/api/users/${manager.id}/ownership`).set(bearer(t2)).send({ owner: false });
    expect(last.status).toBe(409);
    expect(last.body.code).toBe('LAST_OWNER');
  });

  it("an owner's role stays administrator, and one of two owners can be removed", async () => {
    const o1 = await person('ADMIN', { role: 'OWNER' });
    const o2 = await person('ADMIN', { role: 'OWNER' });
    const t = await tokenOf(o1);
    // role of an owner cannot be lowered
    const lower = await request(app).put(`/api/users/${o2.id}`).set(bearer(t)).send({ role: 'CASHIER' });
    expect(lower.status).toBe(409);
    expect(lower.body.code).toBe('OWNER_ROLE_FIXED');
    // one of two owners can be deactivated...
    const off = await request(app).put(`/api/users/${o2.id}`).set(bearer(t)).send({ isActive: false });
    expect(off.status).toBe(200);
  });
});

describe('managing staff', () => {
  it('creating staff records their role on the membership', async () => {
    const owner = await person('ADMIN', { role: 'OWNER' });
    const email = `${tag}-new@smartpos.test`;
    const res = await request(app).post('/api/users/register').set(bearer(await tokenOf(owner)))
      .send({ email, name: 'New Person', password: 'a long enough password', role: 'SUPERVISOR' });
    expect(res.status).toBe(201);
    const u = await prisma.user.findUnique({ where: { email }, include: { tenantMemberships: true } });
    expect(u.tenantMemberships).toHaveLength(1);
    expect(u.tenantMemberships[0]).toMatchObject({ tenantId: A, role: 'MEMBER', staffRole: 'SUPERVISOR' });
  });

  it('changing a role updates this business only and shows in the list', async () => {
    const admin = await person('ADMIN');
    const worker = await person('CASHIER');
    await joinB(worker.id, { staffRole: 'CASHIER' });
    const t = await tokenOf(admin);
    const res = await request(app).put(`/api/users/${worker.id}`).set(bearer(t)).send({ role: 'MANAGER' });
    expect(res.status).toBe(200);
    expect(res.body.user.role).toBe('MANAGER');
    const inA = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: worker.id, tenantId: A } } });
    const inB = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: worker.id, tenantId: B } } });
    expect(inA.staffRole).toBe('MANAGER');
    expect(inB.staffRole).toBe('CASHIER');
    // shared login: the account-level role is not rewritten
    expect((await prisma.user.findUnique({ where: { id: worker.id } })).role).toBe('CASHIER');
    const list = await request(app).get('/api/users').set(bearer(t));
    expect(list.body.find((u) => u.id === worker.id).role).toBe('MANAGER');
  });

  it('removing a shared login from this business leaves the account alive', async () => {
    const admin = await person('ADMIN');
    const worker = await person('CASHIER');
    await joinB(worker.id, { staffRole: 'CASHIER' });
    const res = await request(app).put(`/api/users/${worker.id}`).set(bearer(await tokenOf(admin))).send({ isActive: false });
    expect(res.status).toBe(200);
    expect((await prisma.user.findUnique({ where: { id: worker.id } })).isActive).toBe(true);
    const inA = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: worker.id, tenantId: A } } });
    const inB = await prisma.tenantMembership.findUnique({ where: { userId_tenantId: { userId: worker.id, tenantId: B } } });
    expect(inA.isActive).toBe(false);
    expect(inB.isActive).toBe(true);
  });

  it('a name on a shared login still cannot be changed by one business', async () => {
    const admin = await person('ADMIN');
    const worker = await person('CASHIER');
    await joinB(worker.id);
    const res = await request(app).put(`/api/users/${worker.id}`).set(bearer(await tokenOf(admin))).send({ name: 'Renamed' });
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('SHARED_IDENTITY');
  });

  it('the staff list never includes people from another business', async () => {
    const admin = await person('ADMIN');
    const stranger = await person('CASHIER');
    await prisma.tenantMembership.deleteMany({ where: { userId: stranger.id, tenantId: A } });
    await joinB(stranger.id);
    const list = await request(app).get('/api/users').set(bearer(await tokenOf(admin)));
    expect(list.body.map((u) => u.id)).not.toContain(stranger.id);
    expect((await request(app).get(`/api/users/${stranger.id}`).set(bearer(await tokenOf(admin)))).status).toBe(404);
  });
});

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

const req = createRequire(import.meta.url);
const context = req('../../lib/tenantContext.js');
const challenge = req('../../lib/registrationChallenge.js');
const { prisma, createTestBranch } = testData;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 }, challenge: { windowMs: 1000, max: 1000 } };
const app = express();
app.use(express.json());
app.use('/api/platform', platformRouter);
app.use('/api/public', publicRoutes.buildPublicRouter(BIG));

const tag = `hard${Date.now()}`;
const domain = '@harden.test';
let owner;
const auth = () => ({ Authorization: `Bearer ${jwt.sign({ userId: owner.id, email: owner.email, role: 'VIEWER' }, process.env.JWT_SECRET, { expiresIn: '1h' })}` });
let n = 0;
const company = (over = {}) => {
  n += 1;
  return {
    legalName: `${tag}-Co-${n} Limited`, tradingName: `${tag}-Co-${n}`, contactName: 'Chanda Mwansa',
    contactEmail: `contact-${tag}-${n}${domain}`, adminName: 'Chanda Mwansa', adminEmail: `admin-${tag}-${n}${domain}`, ...over,
  };
};
const pending = async (over) => {
  const res = await request(app).post('/api/platform/customers').set(auth()).send({ ...company(over), approveNow: false });
  expect(res.status).toBe(201);
  return res.body.registration;
};
const detail = async (id) => (await request(app).get(`/api/platform/registrations/${id}`).set(auth())).body;
const approve = (id, body = {}) => request(app).post(`/api/platform/registrations/${id}/approve`).set(auth()).send(body);

beforeAll(async () => {
  await createTestBranch();
  owner = await prisma.user.create({ data: { email: `po-${tag}${domain}`, name: 'PO', password: await bcrypt.hash('x'.repeat(14), 4), role: 'VIEWER' } });
  await prisma.platformAccess.create({ data: { userId: owner.id, role: 'PLATFORM_OWNER' } });
});

afterAll(async () => {
  const where = { OR: [{ contactEmail: { endsWith: domain } }] };
  await prisma.emailOutbox.deleteMany({ where: { tenant: where } });
  await prisma.adminInvitation.deleteMany({ where: { tenant: where } });
  await prisma.tenantMembership.deleteMany({ where: { tenant: where } });
  await removeWorkspaces(prisma, where);
  const ids = (await prisma.tenant.findMany({ where, select: { id: true } })).map((t) => t.id);
  await prisma.tenant.deleteMany({ where });
  await prisma.customerRegistration.deleteMany({ where: { contactEmail: { endsWith: domain } } });
  await prisma.platformAuditLog.deleteMany({ where: { OR: [{ tenantId: { in: ids } }, { actorUserId: owner.id }] } }).catch(() => {});
  await prisma.platformAccess.deleteMany({ where: { userId: owner.id } });
  await prisma.user.deleteMany({ where: { email: { endsWith: domain } } });
});

describe('the public sign-up puzzle', () => {
  let puzzles;
  beforeAll(async () => {
    process.env.REGISTRATION_CHALLENGE = 'on';
    puzzles = [];
    for (let i = 0; i < 4; i += 1) puzzles.push((await request(app).get('/api/public/registration-challenge')).body);
    await new Promise((r) => setTimeout(r, challenge.MIN_AGE_MS + 200)); // a form needs a moment to be filled in
  });
  afterAll(() => { process.env.REGISTRATION_CHALLENGE = 'off'; });

  const submit = (body) => request(app).post('/api/public/registrations').send(body);

  it('hands out a signed puzzle', () => {
    expect(puzzles[0].challenge.split('.')).toHaveLength(5);
    expect(puzzles[0].zeros).toBeGreaterThanOrEqual(1);
  });
  it('refuses a sign-up with no proof, and records nothing', async () => {
    const body = company();
    const res = await submit(body);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHALLENGE_FAILED');
    expect(await prisma.customerRegistration.count({ where: { contactEmail: body.contactEmail } })).toBe(0);
  });
  it('refuses a wrong answer', async () => {
    const res = await submit({ ...company(), challenge: puzzles[0].challenge, proof: 'nope' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('CHALLENGE_FAILED');
  });
  it('accepts a solved puzzle once', async () => {
    const body = { ...company(), challenge: puzzles[1].challenge, proof: challenge.solve(puzzles[1].challenge) };
    expect((await submit(body)).status).toBe(202);
    expect(await prisma.customerRegistration.count({ where: { contactEmail: body.contactEmail } })).toBe(1);
    const again = await submit({ ...company(), challenge: puzzles[1].challenge, proof: body.proof });
    expect(again.status).toBe(400);
  });
  it('still answers the hidden trap field like a success, without needing a puzzle', async () => {
    expect((await submit({ ...company(), website: 'http://spam.example' })).status).toBe(202);
  });
});

describe('review flags look-alike businesses', () => {
  it('shows nothing for a business that is new', async () => {
    const r = await pending({ tpin: `U${Date.now()}`.slice(0, 12) });
    expect((await detail(r.id)).duplicates).toEqual([]);
  });

  it('a tax number that already belongs to a customer is flagged and approval needs a deliberate yes', async () => {
    const tpin = `T${Date.now()}`.slice(0, 12);
    const first = await request(app).post('/api/platform/customers').set(auth()).send(company({ tpin }));
    expect(first.status).toBe(201);
    const second = await pending({ tpin: tpin.toLowerCase() });
    const d = await detail(second.id);
    expect(d.duplicates).toEqual(expect.arrayContaining([
      expect.objectContaining({ kind: 'TPIN', severity: 'block', with: expect.objectContaining({ type: 'CUSTOMER', id: first.body.tenant.id }) }),
    ]));
    const listed = (await request(app).get('/api/platform/registrations?status=PENDING&pageSize=50').set(auth())).body.items.find((x) => x.id === second.id);
    expect(listed.duplicates.some((x) => x.kind === 'TPIN')).toBe(true);

    const refused = await approve(second.id);
    expect(refused.status).toBe(409);
    expect(refused.body.code).toBe('DUPLICATE_REGISTRATION');
    expect(refused.body.details.duplicates.map((x) => x.with.id)).toEqual([first.body.tenant.id]);
    expect((await detail(second.id)).status).toBe('PENDING'); // nothing was created

    const confirmed = await approve(second.id, { acknowledgeDuplicates: true });
    expect(confirmed.status).toBe(201);
    const audit = await prisma.platformAuditLog.findFirst({ where: { targetId: second.id, action: 'REGISTRATION_APPROVED' } });
    expect(audit.metadata.acknowledgedDuplicateOf).toContain(first.body.tenant.id);
  });

  it('the same administrator address or company name on another application is a warning, not a block', async () => {
    const a = await pending();
    const b = await pending({ adminEmail: a.adminEmail });
    const c = await pending({ legalName: a.legalName.toUpperCase() });
    expect((await detail(b.id)).duplicates).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'ADMIN_EMAIL', severity: 'warn' })]));
    expect((await detail(c.id)).duplicates).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'COMPANY_NAME', severity: 'warn' })]));
    expect((await approve(b.id)).status).toBe(201);
  });

  it('two pending applications with one tax number warn, and the first approval is not blocked', async () => {
    const tpin = `P${Date.now()}`.slice(0, 12);
    const a = await pending({ tpin });
    const b = await pending({ tpin });
    expect((await detail(b.id)).duplicates).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'TPIN', severity: 'warn' })]));
    expect((await approve(a.id)).status).toBe(201);
    // Now a customer holds that number, so the second needs the deliberate yes.
    expect((await approve(b.id)).status).toBe(409);
  });

  it('an administrator address that already has an account is flagged', async () => {
    const r = await pending({ adminEmail: owner.email });
    expect((await detail(r.id)).duplicates).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'EXISTING_ACCOUNT' })]));
  });
});

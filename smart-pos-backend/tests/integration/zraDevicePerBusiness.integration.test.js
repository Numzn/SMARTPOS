import { describe, it, expect, beforeAll, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import zraDeviceRoutes from '../../routes/zraDevice.js';

const req = createRequire(import.meta.url);
const context = req('../../lib/tenantContext.js');
const vsdcService = req('../../services/vsdcService.js');
const zraDevice = req('../../lib/zraDevice.js');
const { allocateFiscalInvcNo } = req('../../lib/fiscalInvoiceNumber.js');
const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;

// New businesses cannot sign in yet (the workspace gate stays shut until they are opened to trading),
// so these tests stand in for sign-in: the same routes, with the business named by the test. What it
// replaces is only "who is asking"; everything the route and the connection do is the real code.
const asBusiness = {
  authenticateToken: (rq, rs, next) => {
    const t = rq.get('x-test-tenant');
    rq.user = { userId: rq.get('x-test-user'), tenantId: t, role: rq.get('x-test-role') };
    context.runWithTenant(t, async () => { await req('../../lib/zraDevice.js').prime(t); next(); });
  },
  requirePermission: () => (rq, rs, next) => (rq.user.role === 'ADMIN' ? next() : rs.status(403).json({ error: 'not allowed' })),
};
const app = express();
app.use(express.json());
app.use('/api/zra/device', zraDeviceRoutes.buildRouter(asBusiness));

const tag = `zrad${Date.now()}`;
const system = (fn) => context.runAsSystem('zra device test', fn);
const hdr = (u, tenant) => ({ 'x-test-user': u.id, 'x-test-tenant': tenant, 'x-test-role': u.role });

// A stand-in for a business's own VSDC: records what it is asked and answers like the test VSDC.
function startStub(name, password) {
  const calls = [];
  const state = { password };
  const server = http.createServer((rq, rs) => {
    let raw = '';
    rq.on('data', (c) => (raw += c));
    rq.on('end', () => {
      const body = raw ? JSON.parse(raw) : {};
      calls.push({ method: rq.method, url: rq.url, body, headers: rq.headers });
      const send = (obj) => { rs.setHeader('Content-Type', 'application/json'); rs.end(JSON.stringify(obj)); };
      if (rq.url === '/api/ping') return send({ ok: true });
      if (rq.url === '/api/login') {
        if (body.userPwd !== state.password) return send({ resultCd: '901', resultMsg: 'bad login' });
        return send({ resultCd: '000', resultMsg: 'ok', sessionToken: `tok-${name}-${body.tpin}`, sessionId: `sess-${name}` });
      }
      if (rq.url === '/api/initialize') {
        return send({ resultCd: '000', resultMsg: 'ok', data: { info: { sdicId: `SDC-${name}`, mrcNo: `MRC-${name}`, intrlKey: 'k', signKey: 's', cmcKey: 'c' } } });
      }
      return send({ resultCd: '000' });
    });
  });
  return new Promise((resolve) =>
    server.listen(0, '127.0.0.1', () => resolve({ calls, state, url: `http://127.0.0.1:${server.address().port}`, close: () => new Promise((r) => server.close(r)) }))
  );
}

const input = (stub, over = {}) => ({
  baseUrl: stub.url, username: 'vsdc-user', password: stub.state.password, tpin: '1000000000', bhfId: '000', dvcSrlNo: 'SER-A', ...over,
});

let B; let C; let D; let adminB; let adminC; let adminD; let managerB; let adminLegacy;
let stubB; let stubC;
const TPIN_B = '2000000001';
const TPIN_C = '2000000002';
const sessionFiles = [];

async function makeTenant(suffix) {
  const t = await prisma.tenant.create({
    data: { slug: `${tag}-${suffix}`, legalName: `Zra Test ${suffix}`, tradingName: `Zra Test ${suffix}`, contactName: 'Tester', contactEmail: `${tag}-${suffix}@example.invalid`, status: 'ACTIVE' },
  });
  return t.id;
}
async function memberOf(tenantId, role) {
  const u = await createTestUser({ role });
  await prisma.tenantMembership.deleteMany({ where: { userId: u.id } });
  await prisma.tenantMembership.create({ data: { userId: u.id, tenantId, role: 'MEMBER', staffRole: role } });
  return u;
}
const as = (tenantId, fn) => context.runWithTenant(tenantId, async () => { await vsdcService.prime(); return fn(); });
const rejection = async (p) => { try { await p; } catch (e) { return e; } throw new Error('expected a refusal'); };

beforeAll(async () => {
  await createTestBranch();
  stubB = await startStub('B', 'pw-for-b');
  stubC = await startStub('C', 'pw-for-c');
  B = await makeTenant('b'); C = await makeTenant('c'); D = await makeTenant('d');
  adminB = await memberOf(B, 'ADMIN'); managerB = await memberOf(B, 'MANAGER');
  adminC = await memberOf(C, 'ADMIN'); adminD = await memberOf(D, 'ADMIN');
  adminLegacy = await createTestUser({ role: 'ADMIN' });
  for (const t of [B, C, D]) sessionFiles.push(path.join(process.cwd(), 'tmp', `vsdc-session-${t}.json`));
});

afterAll(async () => {
  await stubB.close(); await stubC.close();
  for (const f of sessionFiles) fs.rmSync(f, { force: true });
  await system(async () => {
    const ids = [B, C, D];
    await prisma.vsdcDevice.deleteMany({ where: { tenantId: { in: ids } } });
    await prisma.zraDeviceSettings.deleteMany({ where: { tenantId: { in: ids } } });
  });
  const users = await prisma.user.findMany({ where: { tenantMemberships: { some: { tenantId: { in: [B, C, D] } } } }, select: { id: true } });
  await prisma.tenantMembership.deleteMany({ where: { tenantId: { in: [B, C, D] } } });
  await prisma.user.deleteMany({ where: { id: { in: users.map((u) => u.id) } } });
  // Audit entries are written in the background, so clear them last, right before the businesses go.
  await new Promise((r) => setTimeout(r, 300));
  await system(() => prisma.auditLog.deleteMany({ where: { tenantId: { in: [B, C, D] } } }));
  await prisma.tenant.deleteMany({ where: { id: { in: [B, C, D] } } });
  await cleanupTestData();
});

describe('saving a business\'s ZRA device settings', () => {
  it('only an administrator may, and the password is kept encrypted and never sent back', async () => {
    expect((await request(app).put('/api/zra/device').set(hdr(managerB, B)).send(input(stubB, { tpin: TPIN_B }))).status).toBe(403);
    const res = await request(app).put('/api/zra/device').set(hdr(adminB, B)).send(input(stubB, { tpin: TPIN_B, dvcSrlNo: 'SER-B' }));
    expect(res.status).toBe(200);
    expect(JSON.stringify(res.body)).not.toContain('pw-for-b');
    expect(res.body.settings).toMatchObject({ tpin: TPIN_B, dvcSrlNo: 'SER-B', passwordSet: true });

    const row = await system(() => prisma.zraDeviceSettings.findFirst({ where: { tenantId: B } }));
    expect(row.passwordEnc).not.toContain('pw-for-b');
    const view = await request(app).get('/api/zra/device').set(hdr(adminB, B));
    expect(view.status).toBe(200);
    expect(JSON.stringify(view.body)).not.toContain('pw-for-b');
    expect(view.body).toMatchObject({ managedByServer: false, configured: true });
  });

  it('says what is wrong, field by field', async () => {
    const res = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send({ baseUrl: 'ftp://x', username: '', tpin: '12', dvcSrlNo: '' });
    expect(res.status).toBe(400);
    expect(Object.keys(res.body.details)).toEqual(expect.arrayContaining(['baseUrl', 'username', 'password', 'tpin', 'dvcSrlNo']));
    const meta = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { baseUrl: 'http://169.254.169.254/latest', tpin: TPIN_C }));
    expect(meta.status).toBe(400);
    expect(meta.body.details.baseUrl).toMatch(/cannot be used/);
    const creds = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { baseUrl: 'http://user:pw@127.0.0.1:9', tpin: TPIN_C }));
    expect(creds.status).toBe(400);
  });

  it('a tax number belongs to one business only', async () => {
    const res = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { tpin: TPIN_B, dvcSrlNo: 'SER-C' }));
    expect(res.status).toBe(409);
    expect(res.body.code).toBe('TPIN_IN_USE');
    process.env.BUSINESS_TPIN = '9999999999';
    try {
      const own = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { tpin: '9999999999' }));
      expect(own.status).toBe(409);
    } finally { delete process.env.BUSINESS_TPIN; }
  });

  it('the original business keeps the server\'s settings and cannot change them here', async () => {
    const put = await request(app).put('/api/zra/device').set(hdr(adminLegacy, 'tenant_legacy_default')).send(input(stubB, { tpin: '3000000003' }));
    expect(put.status).toBe(409);
    expect(put.body.code).toBe('MANAGED_BY_SERVER');
    const get = await request(app).get('/api/zra/device').set(hdr(adminLegacy, 'tenant_legacy_default'));
    expect(get.status).toBe(200);
    expect(get.body.managedByServer).toBe(true);
  });
});

describe('each business uses only its own device', () => {
  it('an unset-up business fails closed and never touches anyone else\'s device', async () => {
    const before = stubB.calls.length + stubC.calls.length;
    const err = await context.runWithTenant(D, async () => { await vsdcService.prime(); return rejection(vsdcService.isDeviceReady()); });
    expect(err.code).toBe('ZRA_NOT_CONFIGURED');
    const sync = await context.runWithTenant(D, async () => { await vsdcService.prime(); return (() => { try { return vsdcService.tpin; } catch (e) { return e; } })(); });
    expect(sync.code).toBe('ZRA_NOT_CONFIGURED');
    const status = await request(app).get('/api/zra/device').set(hdr(adminD, D));
    expect(status.status).toBe(200);
    expect(status.body).toMatchObject({ configured: false, settings: null, status: null });
    expect(stubB.calls.length + stubC.calls.length).toBe(before);
  });

  it('two businesses sign in and initialise with their own tax number, serial and login', async () => {
    expect((await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { tpin: TPIN_C, dvcSrlNo: 'SER-C' }))).status).toBe(200);

    expect((await as(B, () => vsdcService.ensureDeviceInitialized())).success).toBe(true);
    expect((await as(C, () => vsdcService.ensureDeviceInitialized())).success).toBe(true);

    const loginB = stubB.calls.find((c) => c.url === '/api/login');
    const loginC = stubC.calls.find((c) => c.url === '/api/login');
    expect(loginB.body).toMatchObject({ tpin: TPIN_B, dvcSrlNo: 'SER-B', userPwd: 'pw-for-b' });
    expect(loginC.body).toMatchObject({ tpin: TPIN_C, dvcSrlNo: 'SER-C', userPwd: 'pw-for-c' });
    // Neither device ever saw the other's tax number.
    expect(JSON.stringify(stubB.calls.map((c) => c.body))).not.toContain(TPIN_C);
    expect(JSON.stringify(stubC.calls.map((c) => c.body))).not.toContain(TPIN_B);
    const initB = stubB.calls.find((c) => c.url === '/api/initialize');
    expect(initB.headers.authorization).toBe(`Bearer tok-B-${TPIN_B}`);

    const rows = await system(() => prisma.vsdcDevice.findMany({ where: { tenantId: { in: [B, C] } }, select: { tenantId: true, tpin: true, dvcSrlNo: true, sdicId: true, initialized: true } }));
    expect(rows).toHaveLength(2);
    expect(rows.find((r) => r.tenantId === B)).toMatchObject({ tpin: TPIN_B, dvcSrlNo: 'SER-B', sdicId: 'SDC-B', initialized: true });
    expect(rows.find((r) => r.tenantId === C)).toMatchObject({ tpin: TPIN_C, dvcSrlNo: 'SER-C', sdicId: 'SDC-C', initialized: true });
  });

  it('invoice numbers run separately for each business\'s device', async () => {
    expect(await as(B, () => allocateFiscalInvcNo())).toBe(1);
    expect(await as(B, () => allocateFiscalInvcNo())).toBe(2);
    expect(await as(C, () => allocateFiscalInvcNo())).toBe(1);
    expect(await as(B, () => allocateFiscalInvcNo())).toBe(3);
  });

  it('each business sees only its own device status', async () => {
    const b = await request(app).get('/api/zra/device').set(hdr(adminB, B));
    const c = await request(app).get('/api/zra/device').set(hdr(adminC, C));
    expect(b.body.status).toMatchObject({ initialized: true, tpin: TPIN_B, dvcSrlNo: 'SER-B' });
    expect(c.body.status).toMatchObject({ initialized: true, tpin: TPIN_C, dvcSrlNo: 'SER-C' });
  });

  it('the original business still uses the server\'s own settings', async () => {
    await context.runWithTenant('tenant_legacy_default', async () => {
      await vsdcService.prime();
      expect(vsdcService.isTenantDevice).toBe(false);
      expect(vsdcService.tpin).toBe(process.env.BUSINESS_TPIN);
      expect(vsdcService.tpin).not.toBe(TPIN_B);
    });
  });

  it('changing the saved password takes effect on the next call, with no restart', async () => {
    stubB.state.password = 'pw-for-b-new';
    const bad = await request(app).post('/api/zra/device/test').set(hdr(adminB, B));
    expect(bad.body.ok).toBe(false);
    const row = await system(() => prisma.zraDeviceSettings.findFirst({ where: { tenantId: B } }));
    expect(row.lastCheckOk).toBe(false);

    const save = await request(app).put('/api/zra/device').set(hdr(adminB, B)).send(input(stubB, { tpin: TPIN_B, dvcSrlNo: 'SER-B', password: 'pw-for-b-new' }));
    expect(save.status).toBe(200);
    const good = await request(app).post('/api/zra/device/test').set(hdr(adminB, B));
    expect(good.body).toMatchObject({ ok: true });
    const row2 = await system(() => prisma.zraDeviceSettings.findFirst({ where: { tenantId: B } }));
    expect(row2.lastCheckOk).toBe(true);
  });

  it('a blank password on update keeps the saved one', async () => {
    const res = await request(app).put('/api/zra/device').set(hdr(adminB, B)).send(input(stubB, { tpin: TPIN_B, dvcSrlNo: 'SER-B', password: '' }));
    expect(res.status).toBe(200);
    expect((await request(app).post('/api/zra/device/test').set(hdr(adminB, B))).body.ok).toBe(true);
  });

  it('switching a business\'s device off stops its ZRA work, and only its own', async () => {
    const off = await request(app).put('/api/zra/device').set(hdr(adminC, C)).send(input(stubC, { tpin: TPIN_C, dvcSrlNo: 'SER-C', password: '', enabled: false }));
    expect(off.status).toBe(200);
    const err = await context.runWithTenant(C, async () => { await vsdcService.prime(); return rejection(vsdcService.isDeviceReady()); });
    expect(err.code).toBe('ZRA_NOT_CONFIGURED');
    expect(err.message).toMatch(/switched off/);
    expect(await context.runWithTenant(B, async () => { await vsdcService.prime(); return vsdcService.isDeviceReady(); })).toBe(true);
  });
});

describe('a newly changed device must be proven again', () => {
  it('saving clears the last check result', async () => {
    await request(app).post('/api/zra/device/test').set(hdr(adminB, B));
    await request(app).put('/api/zra/device').set(hdr(adminB, B)).send(input(stubB, { tpin: TPIN_B, dvcSrlNo: 'SER-B', bhfId: '001' }));
    const row = await system(() => prisma.zraDeviceSettings.findFirst({ where: { tenantId: B } }));
    expect(row.lastCheckOk).toBeNull();
    expect(row.bhfId).toBe('001');
    // A different branch is a different device: it is not "ready" until it has been initialised.
    expect(await context.runWithTenant(B, async () => { await vsdcService.prime(); return vsdcService.isDeviceReady(); })).toBe(false);
  });
});

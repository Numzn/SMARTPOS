import { describe, it, expect, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import testData from '../helpers/testData.js';
import testApp from '../helpers/testApp.js';

const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;
const { createTestApp } = testApp;
const router = require('../../routes/scanSessions.js');

const tokenFor = (user) =>
  jwt.sign({ userId: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

describe('a phone as the barcode scanner', () => {
  const app = createTestApp('/api/scan-sessions', router);
  const base = '/api/scan-sessions';

  beforeAll(async () => {
    await createTestBranch();
  });

  afterEach(async () => {
    await prisma.scanEvent.deleteMany({});
    await prisma.scanSession.deleteMany({});
    await prisma.product.deleteMany({ where: { name: { startsWith: 'Scanme' } } });
    await cleanupTestData();
  });

  async function start(role = 'ADMIN') {
    const user = await createTestUser({ role });
    const auth = { Authorization: `Bearer ${tokenFor(user)}` };
    const res = await request(app).post(base).set(auth).send({});
    return { user, auth, res };
  }
  const pair = (code) => request(app).post(`${base}/pair`).send({ code });
  const send = (token, barcode, scanId) =>
    request(app).post(`${base}/scan`).set('X-Scan-Token', token).send({ barcode, scanId });
  const read = (id, auth, after = 0) => request(app).get(`${base}/${id}/events?after=${after}`).set(auth);

  it('pairs once, passes barcodes to the page and stops when closed', async () => {
    const { auth, res } = await start();
    expect(res.status).toBe(201);
    const { id, code } = res.body;
    expect((await read(id, auth)).body).toEqual({ status: 'WAITING', events: [] });

    const paired = await pair(code);
    expect(paired.status).toBe(200);
    expect((await pair(code)).status).toBe(400); // one phone per code
    const { token } = paired.body;

    const stored = await prisma.scanSession.findUnique({ where: { id } });
    expect([stored.codeHash, stored.tokenHash]).not.toContain(code);
    expect(stored.tokenHash).not.toBe(token);

    const first = await send(token, '6001234567890', 'scan-0001');
    expect(first.body).toEqual({ found: false, productName: null });
    await send(token, '6001234567890', 'scan-0001'); // the phone retrying
    const page = (await read(id, auth)).body;
    expect(page.status).toBe('CONNECTED');
    expect(page.events).toEqual([{ seq: expect.any(Number), barcode: '6001234567890', productId: null }]);
    expect((await read(id, auth, page.events[0].seq)).body.events).toEqual([]);

    expect((await request(app).delete(`${base}/${id}`).set(auth)).status).toBe(204);
    expect((await send(token, '6001234567890', 'scan-0002')).status).toBe(401);
  });

  it('names a product the shop already has', async () => {
    const { auth, res } = await start();
    const category = await prisma.category.create({ data: { name: `Scanme ${Date.now()}` } });
    const product = await prisma.product.create({
      data: { name: 'Scanme Cola', price: 10, barcode: '5449000000996', categoryId: category.id },
    });
    const { token } = (await pair(res.body.code)).body;

    const sent = await send(token, '5449000000996', 'scan-0003');
    expect(sent.body).toEqual({ found: true, productName: 'Scanme Cola' });
    expect((await read(res.body.id, auth)).body.events[0].productId).toBe(product.id);

    await prisma.product.delete({ where: { id: product.id } });
    await prisma.category.delete({ where: { id: category.id } });
  });

  it('refuses a stale code, a bad barcode, an idle session and someone else’s page', async () => {
    const { auth, res } = await start();
    await prisma.scanSession.update({ where: { id: res.body.id }, data: { codeExpiresAt: new Date(Date.now() - 1000) } });
    expect((await pair(res.body.code)).status).toBe(400);
    expect((await read(res.body.id, auth)).body.status).toBe('ENDED');

    const again = (await request(app).post(base).set(auth).send({})).body;
    const { token } = (await pair(again.code)).body;
    expect((await send(token, 'x', 'scan-0004')).status).toBe(400);

    const other = await createTestUser({ role: 'ADMIN', email: `other-${Date.now()}@test.com` });
    const theirs = { Authorization: `Bearer ${tokenFor(other)}` };
    expect((await read(again.id, theirs)).status).toBe(404);

    await prisma.scanSession.update({ where: { id: again.id }, data: { lastActivityAt: new Date(Date.now() - 31 * 60 * 1000) } });
    expect((await send(token, '6001234567890', 'scan-0005')).status).toBe(401);
  });

  it('stops working when the person who started it is disabled', async () => {
    const { user, res } = await start();
    const { token } = (await pair(res.body.code)).body;
    await prisma.user.update({ where: { id: user.id }, data: { isActive: false } });
    expect((await send(token, '6001234567890', 'scan-0006')).status).toBe(401);
  });

  it('is not open to a cashier', async () => {
    const { res } = await start('CASHIER');
    expect(res.status).toBe(403);
  });
});

import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import testData from '../helpers/testData.js';
import testApp from '../helpers/testApp.js';

const { createTestBranch, createTestUser, cleanupTestData, prisma } = testData;
const { createTestApp } = testApp;
const productsRouter = require('../../routes/products.js');

const tokenFor = (user) =>
  jwt.sign({ userId: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' });

// The short form: a new product needs a name and a price, and the server fills in the rest.
describe('POST /api/products with only a name and a price', () => {
  const app = createTestApp('/api/products', productsRouter);
  const mine = { name: { startsWith: 'Quickadd' } };

  beforeAll(async () => {
    await createTestBranch();
  });

  afterEach(async () => {
    await prisma.inventory.deleteMany({ where: { product: mine } });
    await prisma.stockMovement.deleteMany({ where: { product: mine } });
    await prisma.inventoryBatch.deleteMany({ where: { product: mine } });
    await prisma.product.deleteMany({ where: mine });
    await cleanupTestData();
    vi.unstubAllEnvs();
  });

  it('makes a SKU and uses one "General" category for them', async () => {
    vi.stubEnv('ZRA_SUBMISSION', 'off');
    const user = await createTestUser({ role: 'ADMIN' });
    const add = (body) =>
      request(app).post('/api/products').set('Authorization', `Bearer ${tokenFor(user)}`).send(body);

    const first = await add({ name: 'Quickadd bread', price: 20 });
    const second = await add({ name: 'Quickadd milk', price: 15, initialQuantity: 4 });

    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(first.body.product.sku).toMatch(/^QUICKA-[0-9A-F]{6}$/);
    expect(second.body.product.sku).not.toBe(first.body.product.sku);
    expect(first.body.product.category.name).toBe('General');
    expect(second.body.product.categoryId).toBe(first.body.product.categoryId);
    expect(second.body.inventory.currentStock).toBe(4);
  });

  it('still refuses a product with no price', async () => {
    const user = await createTestUser({ role: 'ADMIN' });
    const res = await request(app)
      .post('/api/products')
      .set('Authorization', `Bearer ${tokenFor(user)}`)
      .send({ name: 'Quickadd nothing' });
    expect(res.status).toBe(400);
  });
});

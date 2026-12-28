import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import request from 'supertest';
import jwt from 'jsonwebtoken';
import bcrypt from 'bcryptjs';
import testData from '../helpers/testData.js';
import testApp from '../helpers/testApp.js';
import shiftRoutes from '../../routes/shifts.js';
import salesRoutes from '../../routes/sales.js';
import reportsRoutes from '../../routes/reports.js';
import tillApprovalsRouter from '../../routes/tillApprovals.js';
import shiftLib from '../../lib/shift.js';

const {
  createTestBranch,
  createTestUser,
  createTestRegister,
  createTestTill,
  createSellableProduct,
  cleanupTestData,
  prisma,
  DEFAULT_BRANCH_CODE,
} = testData;
const { createTestApp } = testApp;

/**
 * The three rules of the till, walked through the real routes:
 *   1. you are on a till only when you say so;
 *   2. money belongs to the till you are on right now;
 *   3. whoever is left can finish a shift, and the report says who did.
 * The codes in the names (S1, D1, N1 ...) are the faults these replaced.
 */
describe('Till rules', () => {
  const shifts = createTestApp('/api/shifts', shiftRoutes);
  const sales = createTestApp('/api/sales', salesRoutes);
  const reports = createTestApp('/api/reports', reportsRoutes);
  const approvals = createTestApp('/api/till', tillApprovalsRouter);

  let product;
  let register;

  beforeEach(async () => {
    // Real sales and refunds, without a tax device to answer them.
    vi.stubEnv('ZRA_SUBMISSION', 'off');
    await createTestBranch();
    register = await createTestRegister({ branchId: DEFAULT_BRANCH_CODE });
    product = await createSellableProduct({ stock: 100 });
  });

  afterEach(async () => {
    vi.unstubAllEnvs();
    await cleanupTestData();
  });

  const as = (user) =>
    `Bearer ${jwt.sign({ userId: user.id, email: user.email, role: user.role }, process.env.JWT_SECRET, { expiresIn: '1h' })}`;
  const person = (role, name, extra = {}) => createTestUser({ role, name, ...extra });
  const withPin = async (role, name, pin = '4321') => person(role, name, { pinHash: await bcrypt.hash(pin, 4) });
  const till = (name) => createTestTill({ registerId: register.id, name });

  const openTill = (user, t, cash = 100) =>
    request(shifts).post('/api/shifts/open-for-till').set('Authorization', as(user)).send({ tillId: t.id, declaredOpeningCash: cash });
  const handOver = (from, to, shiftId, counted) =>
    request(shifts).post(`/api/shifts/${shiftId}/handover`).set('Authorization', as(from)).send({ toUserId: to.id, declaredTotal: counted });
  const sell = (user, { quantity = 1, paymentMethod = 'CASH', path = '/checkout' } = {}) =>
    request(sales)
      .post(`/api/sales${path}`)
      .set('Authorization', as(user))
      .send({ items: [{ productId: product.id, quantity, price: product.price }], paymentMethod });
  const refund = (user, sale, body = {}) =>
    request(sales).post(`/api/sales/${sale.id}/refund`).set('Authorization', as(user)).send({ reasonCode: '01', ...body });
  const report = (user, shiftId) => request(shifts).get(`/api/shifts/${shiftId}/report`).set('Authorization', as(user));

  /** Ends a shift the ordinary way: the cashier asks, a supervisor signs with their PIN. */
  async function endWithApproval(cashier, approver, shiftId, pin = '4321') {
    const ticket = await request(approvals)
      .post('/api/till/approvals')
      .set('Authorization', as(cashier))
      .send({ actionType: 'SHIFT_END', credential: pin, method: 'PIN', approverUserId: approver.id, target: { shiftId } });
    expect(ticket.status).toBe(201);
    return request(shifts).post(`/api/shifts/${shiftId}/end`).set('Authorization', as(cashier)).send({ approvalId: ticket.body.approvalId });
  }

  const salesCount = () => prisma.sale.count({ where: { saleItems: { some: { productId: product.id } } } });
  const stock = async () => (await prisma.inventory.findFirst({ where: { productId: product.id } })).currentStock;

  describe('rule 2: money belongs to the till you are on right now', () => {
    it('D1: after a handover, sales count in the till that was handed over, not the one opened last', async () => {
      const [alice, brian, carol] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian'), await person('CASHIER', 'Carol')];
      const one = await openTill(alice, await till('Till 1'));
      expect((await handOver(alice, brian, one.body.id, 100)).status).toBe(201);
      const two = await openTill(carol, await till('Till 2'));
      expect(two.status).toBe(201);

      const sale = await sell(brian);
      expect(sale.status).toBe(201);
      expect(sale.body.sale.shiftId).toBe(one.body.id);
      expect(sale.body.sale.tillId).toBe(one.body.tillId);
    });

    it('D2: once a shift is ended, the till it ran on cannot sell: nothing is saved and no stock moves', async () => {
      const alice = await person('CASHIER', 'Alice');
      const boss = await withPin('SUPERVISOR', 'Boss');
      const one = await openTill(alice, await till('Till 1'));
      expect((await endWithApproval(alice, boss, one.body.id)).status).toBe(200);
      // Another till is open in the same shop: the sale must not drift into it either.
      await openTill(await person('CASHIER', 'Carol'), await till('Till 2'));

      const before = { sales: await salesCount(), stock: await stock() };
      const sale = await sell(alice);
      expect(sale.status).toBe(409);
      expect(sale.body.code).toBe('NOT_ON_A_TILL');
      expect({ sales: await salesCount(), stock: await stock() }).toEqual(before);
    });

    it.each(['/checkout', ''])('D3: somebody on no till cannot sell (POST /api/sales%s), whatever their role', async (path) => {
      const manager = await person('MANAGER', 'Manager');
      await openTill(await person('CASHIER', 'Carol'), await till('Till 1'));

      const before = { sales: await salesCount(), stock: await stock() };
      const sale = await sell(manager, { path });
      expect(sale.status).toBe(409);
      expect(sale.body).toMatchObject({ code: 'NOT_ON_A_TILL', details: { reason: 'NONE' } });
      expect({ sales: await salesCount(), stock: await stock() }).toEqual(before);
    });

    it('says who the till was handed to when that is why there is none', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const one = await openTill(alice, await till('Till 1'));
      await handOver(alice, brian, one.body.id, 100);
      const sale = await sell(alice);
      expect(sale.status).toBe(409);
      expect(sale.body.details).toMatchObject({ reason: 'HANDED_OVER', tillName: 'Till 1', by: 'Brian' });
      expect(new Date(sale.body.details.at).getTime()).toBeGreaterThan(Date.now() - 60000);
    });

    it('S2: after handing a till over, the person who opened it can open another', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const one = await openTill(alice, await till('Till 1'));
      await handOver(alice, brian, one.body.id, 100);

      const second = await openTill(alice, await till('Till 2'));
      expect(second.status).toBe(201);
      const sale = await sell(alice);
      expect(sale.body.sale.shiftId).toBe(second.body.id);
    });

    it('a person is on one till at a time: opening a second, or being handed one, is refused by name', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const one = await openTill(alice, await till('Till 1'));
      const two = await openTill(brian, await till('Till 2'));

      const again = await openTill(alice, await till('Till 3'));
      expect(again.status).toBe(409);
      expect(again.body).toMatchObject({ code: 'ALREADY_ON_A_TILL', details: { tillName: 'Till 1', shiftId: one.body.id } });

      const over = await handOver(alice, brian, one.body.id, 100);
      expect(over.status).toBe(409);
      expect(over.body.code).toBe('ALREADY_ON_A_TILL');
      expect(over.body.error).toMatch(/Brian is already on Till 2/);
      // Nothing changed hands.
      expect((await shiftLib.getCurrentShiftCashier(one.body.id)).userId).toBe(alice.id);
      expect((await shiftLib.getCurrentShiftCashier(two.body.id)).userId).toBe(brian.id);
    });

    it('two tills opened by one person at the same moment: exactly one opens', async () => {
      const alice = await person('CASHIER', 'Alice');
      const tills = [await till('Till 1'), await till('Till 2'), await till('Till 3')];
      const results = await Promise.all(tills.map((t) => openTill(alice, t)));
      expect(results.map((r) => r.status).sort()).toEqual([201, 409, 409]);
      for (const r of results.filter((x) => x.status === 409)) expect(r.body.code).toBe('ALREADY_ON_A_TILL');
      expect(await prisma.shiftCashier.count({ where: { userId: alice.id, endedAt: null } })).toBe(1);
      expect(await prisma.shift.count({ where: { userId: alice.id } })).toBe(1);
    });

    it('REGRESSION: the database itself holds the rule (partial indexes, invisible to schema.prisma)', async () => {
      const rows = await prisma.$queryRaw`
        SELECT indexname, indexdef FROM pg_indexes
        WHERE indexname IN ('shift_cashiers_one_till_per_person', 'shifts_active_user_branch_key') ORDER BY indexname`;
      expect(rows.map((r) => r.indexname)).toEqual(['shift_cashiers_one_till_per_person', 'shifts_active_user_branch_key']);
      expect(rows[0].indexdef).toMatch(/UNIQUE INDEX .*"tenantId", "userId".*"endedAt" IS NULL/);
      expect(rows[1].indexdef).toMatch(/UNIQUE INDEX .*"tillId" IS NULL/);
    });

    it('a till can only be handed to somebody who works here in a role that may work one', async () => {
      const alice = await person('CASHIER', 'Alice');
      const viewer = await person('VIEWER', 'Viewer');
      const gone = await person('CASHIER', 'Gone');
      await prisma.tenantMembership.updateMany({ where: { userId: gone.id }, data: { isActive: false } });
      const one = await openTill(alice, await till('Till 1'));
      for (const to of [viewer, gone]) {
        const res = await handOver(alice, to, one.body.id, 100);
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('CANNOT_WORK_A_TILL');
      }
      const list = await request(shifts).get('/api/shifts/handover-candidates').set('Authorization', as(alice));
      expect(list.body.candidates.map((c) => c.id)).not.toContain(viewer.id);
    });

    it('the handover list says who is already on a till', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      await openTill(alice, await till('Till 1'));
      await openTill(brian, await till('Till 2'));
      const list = await request(shifts).get('/api/shifts/handover-candidates').set('Authorization', as(alice));
      expect(list.body.candidates.find((c) => c.id === brian.id).onTill).toBe('Till 2');
    });

    describe('refunds', () => {
      it('D4: a refund by whoever was handed the till comes out of that till', async () => {
        const [alice, manager] = [await person('CASHIER', 'Alice'), await person('MANAGER', 'Manager')];
        const one = await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice)).body.sale;
        await handOver(alice, manager, one.body.id, 100 + sale.total);

        const res = await refund(manager, sale);
        expect(res.status).toBe(201);
        expect(res.body.refund.shiftId).toBe(one.body.id);
      });

      it('D4: off the tills, a cash refund asks which open till; the chosen one pays for it', async () => {
        const [alice, brian, manager] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian'), await person('MANAGER', 'Manager')];
        const one = await openTill(alice, await till('Till 1'));
        const two = await openTill(brian, await till('Till 2'), 500);
        const sale = (await sell(alice)).body.sale;

        const asked = await refund(manager, sale);
        expect(asked.status).toBe(409);
        expect(asked.body.code).toBe('REFUND_NEEDS_A_TILL');
        expect(asked.body.details.tills).toEqual([
          expect.objectContaining({ shiftId: one.body.id, tillName: 'Till 1', cashier: 'Alice' }),
          expect.objectContaining({ shiftId: two.body.id, tillName: 'Till 2', cashier: 'Brian' }),
        ]);
        expect(await prisma.refund.count({ where: { originalSaleId: sale.id } })).toBe(0);

        const res = await refund(manager, sale, { shiftId: two.body.id });
        expect(res.status).toBe(201);
        expect(res.body.refund.shiftId).toBe(two.body.id);
        expect((await report(manager, two.body.id)).body.cash.expectedCash).toBeCloseTo(500 - sale.total, 2);
      });

      it('a till that has closed since cannot be chosen, and with none open the answer says so', async () => {
        const [alice, manager] = [await person('CASHIER', 'Alice'), await withPin('MANAGER', 'Manager')];
        const one = await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice)).body.sale;
        await endWithApproval(alice, manager, one.body.id);

        const res = await refund(manager, sale, { shiftId: one.body.id });
        expect(res.status).toBe(409);
        expect(res.body).toMatchObject({ code: 'REFUND_NEEDS_A_TILL', details: { tills: [] } });
        expect(res.body.error).toMatch(/No till is open/);
      });

      it('a card refund touches no drawer, so it needs no till', async () => {
        const [alice, manager] = [await person('CASHIER', 'Alice'), await person('MANAGER', 'Manager')];
        await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice, { paymentMethod: 'CARD' })).body.sale;
        const res = await refund(manager, sale);
        expect(res.status).toBe(201);
        expect(res.body.refund.shiftId).toBeNull();
      });

      it('D5: a sale refunded in full in the same shift leaves the drawer where it started', async () => {
        const manager = await person('MANAGER', 'Manager');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(manager, await till('Till 1'), 100);
        const sale = (await sell(manager)).body.sale;
        expect((await refund(manager, sale)).status).toBe(201);
        expect((await prisma.sale.findUnique({ where: { id: sale.id } })).status).toBe('REFUNDED');

        const live = (await report(boss, one.body.id)).body;
        expect(live.cash).toMatchObject({ cashSales: sale.total, cashRefunds: sale.total, expectedCash: 100 });
        expect(live.sales).toMatchObject({ transactionCount: 1, refundCount: 1 });

        await endWithApproval(manager, boss, one.body.id);
        const z = await prisma.zReport.findUnique({ where: { shiftId: one.body.id } });
        expect(z.expectedClosingCash).toBe(100);
        expect(z.transactionCount).toBe(1);

        const history = await request(reports).get('/api/reports/shifts').set('Authorization', as(manager));
        const row = history.body.shifts.find((s) => s.id === one.body.id);
        expect(row).toMatchObject({ salesCount: 1, salesTotal: sale.total, refundsCount: 1, refundsTotal: sale.total });
      });

      it('N3: a refund is recorded under whoever is signed in, whatever name the request gives', async () => {
        const [alice, manager] = [await person('CASHIER', 'Alice'), await person('MANAGER', 'Manager')];
        const one = await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice)).body.sale;
        const res = await refund(manager, sale, { userId: alice.id, shiftId: one.body.id });
        expect(res.status).toBe(201);
        expect((await prisma.refund.findUnique({ where: { id: res.body.refund.id } })).userId).toBe(manager.id);
      });
    });
  });

  describe('the right name', () => {
    it('N1: lists, the report and the Z-report name whoever was on the till last, and say who opened it', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const manager = await withPin('MANAGER', 'Manager');
      const one = await openTill(alice, await till('Till 1'));
      await handOver(alice, brian, one.body.id, 100);

      const active = await request(shifts).get('/api/shifts/active-tills').set('Authorization', as(manager));
      expect(active.body.shifts.find((s) => s.id === one.body.id)).toMatchObject({
        cashier: { name: 'Brian' }, openedBy: { name: 'Alice' }, till: { name: 'Till 1' },
      });
      expect((await report(manager, one.body.id)).body.shift).toMatchObject({
        cashier: { name: 'Brian' }, openedBy: { name: 'Alice' }, tillName: 'Till 1',
      });

      await endWithApproval(brian, manager, one.body.id);
      expect((await prisma.zReport.findUnique({ where: { shiftId: one.body.id } })).cashierUserId).toBe(brian.id);
      const list = await request(shifts).get('/api/shifts?status=PENDING_RECONCILIATION').set('Authorization', as(manager));
      expect(list.body.shifts.find((s) => s.id === one.body.id).cashier.name).toBe('Brian');
      const history = await request(reports).get('/api/reports/shifts').set('Authorization', as(manager));
      expect(history.body.shifts.find((s) => s.id === one.body.id).cashier.name).toBe('Brian');

      // Looking for a person finds every shift they worked, opened by them or not.
      for (const who of [alice, brian]) {
        const mine = await request(shifts).get(`/api/shifts?userId=${who.id}`).set('Authorization', as(manager));
        expect(mine.body.shifts.map((s) => s.id)).toContain(one.body.id);
        const report2 = await request(reports).get(`/api/reports/shifts?userId=${who.id}`).set('Authorization', as(manager));
        expect(report2.body.shifts.map((s) => s.id)).toContain(one.body.id);
      }
    });

    it('N2: a handover count is kept with what should have been there; only those allowed see the difference', async () => {
      const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const manager = await person('MANAGER', 'Manager');
      const one = await openTill(alice, await till('Till 1'), 100);
      const sale = (await sell(alice)).body.sale;

      const over = await handOver(alice, brian, one.body.id, 100 + sale.total - 5);
      expect(over.status).toBe(201);
      expect(over.body.declaration.declaredTotal).toBeCloseTo(95 + sale.total, 2);
      expect(over.body.declaration).not.toHaveProperty('expectedCash');
      expect(over.body.declaration).not.toHaveProperty('variance');

      const [seen] = (await report(manager, one.body.id)).body.handovers;
      expect(seen).toMatchObject({ from: { name: 'Alice' }, to: { name: 'Brian' }, difference: -5 });
      expect(seen.expectedCash).toBeCloseTo(100 + sale.total, 2);
      const [hidden] = (await report(brian, one.body.id)).body.handovers;
      expect(hidden).toMatchObject({ from: { name: 'Alice' }, to: { name: 'Brian' } });
      expect(hidden).not.toHaveProperty('difference');
      expect(hidden).not.toHaveProperty('expectedCash');
    });
  });
});

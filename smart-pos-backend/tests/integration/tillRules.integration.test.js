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

  describe('rule 1: you are on a till only when you say so', () => {
    const board = async (user) => {
      const res = await request(shifts).get('/api/shifts/tills').set('Authorization', as(user));
      expect(res.status).toBe(200);
      return Object.fromEntries(res.body.tills.map((t) => [t.name, t]));
    };

    it('S1: the list of tills says who is on each and since when, and looking at it takes none', async () => {
      const [admin, mary] = [await person('ADMIN', 'Admin'), await person('CASHIER', 'Mary Banda')];
      await till('Till 1');
      const two = await openTill(mary, await till('Till 2'));

      const before = await prisma.shift.count();
      const seen = await board(admin);
      expect(seen['Till 1'].shift).toBeNull();
      expect(seen['Till 2'].shift).toMatchObject({ id: two.body.id, cashier: { name: 'Mary Banda' }, till: { name: 'Till 2', registerName: 'Test Register' }, you: { mine: false, end: 'LEFT_SHIFT' } });
      expect(new Date(seen['Till 2'].shift.cashierSince).getTime()).toBeGreaterThan(Date.now() - 60000);
      expect(seen['Till 2']).toMatchObject({ registerName: 'Test Register' });
      expect(await prisma.shift.count()).toBe(before);
      expect(await prisma.shiftCashier.count({ where: { userId: admin.id } })).toBe(0);
      const mine = await request(shifts).get('/api/shifts/mine').set('Authorization', as(admin));
      expect(mine.body).toEqual({ current: null, toCount: [], lastTurn: null });
    });

    it('after a handover it names whoever took over, from when they did', async () => {
      const [admin, alice, brian] = [await person('ADMIN', 'Admin'), await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
      const one = await openTill(alice, await till('Till 1'));
      await prisma.shiftCashier.updateMany({ where: { shiftId: one.body.id }, data: { startedAt: new Date(Date.now() - 3600000) } });
      await handOver(alice, brian, one.body.id, 100);
      const { shift } = (await board(admin))['Till 1'];
      expect(shift).toMatchObject({ cashier: { name: 'Brian' }, openedBy: { name: 'Alice' } });
      expect(new Date(shift.cashierSince).getTime()).toBeGreaterThan(Date.now() - 60000);
    });

    it('a till that was switched off is not offered, unless a shift is still running on it', async () => {
      const [admin, alice] = [await person('ADMIN', 'Admin'), await person('CASHIER', 'Alice')];
      const [off, busy] = [await till('Old till'), await till('Busy till')];
      await openTill(alice, busy);
      await prisma.till.updateMany({ where: { id: { in: [off.id, busy.id] } }, data: { isActive: false } });
      expect(Object.keys(await board(admin))).toEqual(['Busy till']);
    });

    it('a person signed in on another device finds the till they are on, not a new one', async () => {
      const admin = await person('ADMIN', 'Admin');
      const one = await openTill(admin, await till('Till 1'));
      const mine = await request(shifts).get('/api/shifts/mine').set('Authorization', as(admin));
      expect(mine.body.current).toMatchObject({ id: one.body.id, till: { name: 'Till 1' }, you: { mine: true, end: 'SECOND_PERSON' } });
    });

  });

  describe('what the screens offer is what the server allows', () => {
    // An owner or manager opens the till and hands it to Alice; `who` then looks at Alice's shift.
    const PEOPLE = {
      'the cashier on it': ({ alice }) => alice,
      'a manager who worked it earlier': ({ opener }) => opener,
      'a supervisor who never worked it': async () => withPin('SUPERVISOR', 'Outside'),
      'the owner, who worked it earlier': ({ opener }) => opener,
      'another cashier': async () => withPin('CASHIER', 'Other'),
    };
    async function scene(who) {
      const opener = await withPin(who.startsWith('the owner') ? 'ADMIN' : 'MANAGER', 'Opener');
      if (who.startsWith('the owner')) {
        await prisma.tenantMembership.updateMany({ where: { userId: opener.id }, data: { role: 'OWNER' } });
      }
      const alice = await withPin('CASHIER', 'Alice');
      const boss = await withPin('SUPERVISOR', 'Boss');
      const { id } = (await openTill(opener, await till('Till 1'))).body;
      expect((await handOver(opener, alice, id, 100)).status).toBe(201);
      return { id, alice, boss, viewer: await PEOPLE[who]({ alice, opener }) };
    }
    const post = (user, path, body = {}) => request(shifts).post(`/api/shifts/${path}`).set('Authorization', as(user)).send(body);
    const endFor = (boss, id) => post(boss, `${id}/end`, { credential: '4321', reason: 'Left open' });
    // Cashiers have no list of ended shifts to read; for them only what the server does is checked.
    async function offered(user, id) {
      const res = await request(shifts).get('/api/shifts?status=PENDING_RECONCILIATION').set('Authorization', as(user));
      return res.status === 403 ? null : res.body.shifts.find((s) => s.id === id).you;
    }

    it.each([
      ['the cashier on it', 'SECOND_PERSON', true, null],
      ['a manager who worked it earlier', 'SECOND_PERSON', false, null],
      ['a supervisor who never worked it', 'LEFT_SHIFT', true, 'SECOND_PERSON'],
      ['the owner, who worked it earlier', 'OWNER_ALONE', true, 'OWNER_ALONE'],
      ['another cashier', null, false, null],
    ])('%s', async (who, endMode, counts, checks) => {
      // Ending.
      const a = await scene(who);
      const list = await request(shifts).get('/api/shifts/tills').set('Authorization', as(a.viewer));
      expect(list.body.tills.find((t) => t.shift?.id === a.id).shift.you.end).toBe(endMode);
      const ended = await post(a.viewer, `${a.id}/end`, { credential: '4321', reason: 'Closing' });
      const alone = ['LEFT_SHIFT', 'OWNER_ALONE'].includes(endMode);
      expect(ended.status).toBe(alone ? 200 : 403);
      if (alone) expect(ended.body.endMode).toBe(endMode);
      else await endFor(a.boss, a.id);

      // Counting.
      const seen = await offered(a.viewer, a.id);
      if (seen) expect(seen).toMatchObject({ count: counts, check: null, end: null });
      expect((await post(a.viewer, `${a.id}/declaration`, { declaredTotal: 100 })).status).toBe(counts ? 201 : 403);

      // Checking what somebody else counted.
      if (!counts) await post(a.alice, `${a.id}/declaration`, { declaredTotal: 100 });
      else if (a.viewer.id !== a.alice.id) {
        // They counted it themselves just now: only the owner may go on to check it.
        const self = await offered(a.viewer, a.id);
        expect(self.check).toBe(who.startsWith('the owner') ? 'OWNER_ALONE' : null);
        await prisma.cashierDeclaration.updateMany({ where: { shiftId: a.id, type: 'CLOSING' }, data: { declaredByUserId: a.alice.id } });
      }
      const last = await offered(a.viewer, a.id);
      if (last) expect(last).toMatchObject({ count: false, check: checks });
      const closed = await post(a.viewer, `${a.id}/close`);
      expect(closed.status).toBe(checks ? 200 : 403);
      if (checks) expect(closed.body.checkMode).toBe(checks);
    });

    it('somebody who may only look is offered nothing', async () => {
      const auditor = await person('AUDITOR', 'Auditor');
      const { id } = await scene('another cashier');
      const active = await request(shifts).get('/api/shifts/active-tills').set('Authorization', as(auditor));
      expect(active.body.shifts.find((s) => s.id === id).you).toEqual({ mine: false, end: null, count: false, check: null });
    });
  });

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

  describe('rule 3: whoever is left can finish a shift, and the report says who did', () => {
    const PIN = '4321';
    /** The person the business belongs to. Works as an admin, and can always finish. */
    async function owner(name, extra = {}) {
      const user = await person('ADMIN', name, { pinHash: await bcrypt.hash(PIN, 4), ...extra });
      await prisma.tenantMembership.updateMany({ where: { userId: user.id }, data: { role: 'OWNER' } });
      return user;
    }
    const end = (user, shiftId, body) =>
      request(shifts).post(`/api/shifts/${shiftId}/end`).set('Authorization', as(user)).send(body);
    const count = (user, shiftId, declaredTotal) =>
      request(shifts).post(`/api/shifts/${shiftId}/declaration`).set('Authorization', as(user)).send({ declaredTotal });
    const check = (user, shiftId) =>
      request(shifts).post(`/api/shifts/${shiftId}/close`).set('Authorization', as(user)).send({});
    const mine = async (user) => (await request(shifts).get('/api/shifts/mine').set('Authorization', as(user))).body;
    const statusOf = async (shiftId) => (await prisma.shift.findUnique({ where: { id: shiftId } })).status;
    const tries = (user) => prisma.approvalAttempt.count({ where: { requesterUserId: user.id } });

    describe('a person working alone', () => {
      it('S3: the owner ends, counts and checks their own shift, and the report says they did it alone', async () => {
        const boss = await owner('Boss');
        const one = await openTill(boss, await till('Till 1'), 100);
        const sale = (await sell(boss)).body.sale;

        const ended = await end(boss, one.body.id, { credential: PIN });
        expect(ended.status).toBe(200);
        expect(ended.body.endMode).toBe('OWNER_ALONE');
        expect((await count(boss, one.body.id, 100 + sale.total)).status).toBe(201);
        const closed = await check(boss, one.body.id);
        expect(closed.status).toBe(200);
        expect(closed.body).toMatchObject({ status: 'CLOSED', variance: 0, checkMode: 'OWNER_ALONE' });

        const z = await prisma.zReport.findUnique({ where: { shiftId: one.body.id } });
        expect(z).toMatchObject({
          endMode: 'OWNER_ALONE', endedByUserId: boss.id, authorizedByUserId: boss.id, supervisorApprovalId: null,
        });
        expect((await report(boss, one.body.id)).body.shift).toMatchObject({
          endMode: 'OWNER_ALONE', endedBy: { name: 'Boss' }, countedBy: { name: 'Boss' }, countedFor: null,
          closedBy: { name: 'Boss' }, checkMode: 'OWNER_ALONE', endApprovedBy: null,
        });
      });

      it('S3: an owner who never set a PIN uses their password', async () => {
        const boss = await owner('Boss', { pinHash: null, password: await bcrypt.hash('my long password', 4) });
        const one = await openTill(boss, await till('Till 1'));
        expect((await end(boss, one.body.id, { credential: 'my long password' })).status).toBe(200);
      });

      it.each(['CASHIER', 'SUPERVISOR', 'MANAGER', 'ADMIN'])(
        'a %s who is not the owner needs a second person for their own shift, and being told so costs no try',
        async (role) => {
          const worker = await withPin(role, 'Worker');
          const one = await openTill(worker, await till('Till 1'));
          const res = await end(worker, one.body.id, { credential: PIN, reason: 'Home time' });
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('SECOND_PERSON_NEEDED');
          expect(await statusOf(one.body.id)).toBe('OPEN');
          expect(await tries(worker)).toBe(0);
        }
      );

      it('nobody but the owner checks a shift they worked, even part of one', async () => {
        const [manager, boss] = [await withPin('MANAGER', 'Manager'), await owner('Boss')];
        const alice = await person('CASHIER', 'Alice');
        const one = await openTill(manager, await till('Till 1'));
        await handOver(manager, alice, one.body.id, 100);
        await endWithApproval(alice, boss, one.body.id);
        await count(alice, one.body.id, 100);
        const res = await check(manager, one.body.id);
        expect(res.status).toBe(403);
        expect(res.body.code).toBe('SELF_RECONCILE_DENIED');
        const closed = await check(boss, one.body.id);
        expect(closed.body).toMatchObject({ status: 'CLOSED', checkMode: 'SECOND_PERSON' });
      });
    });

    describe('a shift its cashier left open', () => {
      it('S4: one supervisor ends it from their own device with their own PIN and a reason', async () => {
        const alice = await person('CASHIER', 'Alice');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'));

        const res = await end(boss, one.body.id, { credential: PIN, reason: '  Went home without closing ' });
        expect(res.status).toBe(200);
        expect(res.body.endMode).toBe('LEFT_SHIFT');
        const z = await prisma.zReport.findUnique({ where: { shiftId: one.body.id } });
        expect(z).toMatchObject({
          endMode: 'LEFT_SHIFT', endReason: 'Went home without closing', endedByUserId: boss.id,
          authorizedByUserId: boss.id, cashierUserId: alice.id, supervisorApprovalId: null,
        });
        expect(await prisma.shiftCashier.count({ where: { shiftId: one.body.id, endedAt: null } })).toBe(0);

        // D2, seen from the till: Alice is told who ended it, on the next screen and on the next sale.
        const sale = await sell(alice);
        expect(sale.status).toBe(409);
        expect(sale.body.details).toMatchObject({ reason: 'ENDED_BY_OTHER', tillName: 'Till 1', by: 'Boss' });
        expect(await mine(alice)).toMatchObject({
          current: null, lastTurn: { reason: 'ENDED_BY_OTHER', by: 'Boss' },
          toCount: [{ shiftId: one.body.id, tillName: 'Till 1', endedBy: 'Boss' }],
        });
        // And the till is free for the next person.
        expect((await openTill(await person('CASHIER', 'Brian'), { id: one.body.tillId })).status).toBe(201);
      });

      it('asks why before it asks who', async () => {
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(await person('CASHIER', 'Alice'), await till('Till 1'));
        const res = await end(boss, one.body.id, { credential: 'wrong', reason: '   ' });
        expect(res.status).toBe(400);
        expect(res.body.code).toBe('REASON_REQUIRED');
        expect(await tries(boss)).toBe(0);
        expect(await statusOf(one.body.id)).toBe('OPEN');
      });

      it('whoever worked part of it earlier cannot end it alone; another cashier cannot end it at all', async () => {
        const [manager, alice, brian] = [await withPin('MANAGER', 'Manager'), await person('CASHIER', 'Alice'), await withPin('CASHIER', 'Brian')];
        const one = await openTill(manager, await till('Till 1'));
        await handOver(manager, alice, one.body.id, 100);
        const worked = await end(manager, one.body.id, { credential: PIN, reason: 'Left open' });
        expect(worked.status).toBe(403);
        expect(worked.body.code).toBe('SECOND_PERSON_NEEDED');
        expect((await end(brian, one.body.id, { credential: PIN, reason: 'Left open' })).status).toBe(403);
        expect(await statusOf(one.body.id)).toBe('OPEN');
      });

      it('a wrong PIN ends nothing, and guessing is stopped', async () => {
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(await person('CASHIER', 'Alice'), await till('Till 1'));
        for (let i = 0; i < 5; i += 1) {
          const res = await end(boss, one.body.id, { credential: `000${i}`, reason: 'Left open' });
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('WRONG_CREDENTIAL');
        }
        // Even the right one now waits.
        const res = await end(boss, one.body.id, { credential: PIN, reason: 'Left open' });
        expect(res.status).toBe(429);
        expect(res.body.code).toBe('APPROVAL_LOCKED');
        expect(Number(res.headers['retry-after'])).toBeGreaterThan(0);
        expect(await statusOf(one.body.id)).toBe('OPEN');
      });

      it('a right PIN forgets the wrong tries of nobody else, and leaves none of its own', async () => {
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(await person('CASHIER', 'Alice'), await till('Till 1'));
        await end(boss, one.body.id, { credential: '0000', reason: 'Left open' });
        expect(await tries(boss)).toBe(1);
        expect((await end(boss, one.body.id, { credential: PIN, reason: 'Left open' })).status).toBe(200);
        expect(await tries(boss)).toBe(1);
      });
    });

    describe('the count can wait', () => {
      it('S5/S6: the cashier is still owed their count at the next sign-in, until it is done', async () => {
        const alice = await person('CASHIER', 'Alice');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'));
        await endWithApproval(alice, boss, one.body.id);
        expect((await mine(alice)).toCount).toMatchObject([{ shiftId: one.body.id, tillName: 'Till 1', endedBy: null }]);

        // They can start the next shift with a count still waiting; it is not forgotten.
        await openTill(alice, await till('Till 2'));
        expect((await mine(alice)).toCount).toHaveLength(1);

        expect((await count(alice, one.body.id, 100)).status).toBe(201);
        expect((await mine(alice)).toCount).toEqual([]);
      });

      it('only whoever was on the till last owes the count', async () => {
        const [alice, brian] = [await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'));
        await handOver(alice, brian, one.body.id, 100);
        await endWithApproval(brian, boss, one.body.id);
        expect((await mine(alice)).toCount).toEqual([]);
        expect((await mine(brian)).toCount).toHaveLength(1);
        expect((await count(alice, one.body.id, 100)).status).toBe(403);
      });

      it('S5: a manager counts for a cashier who is gone; the report says both names; somebody else checks it', async () => {
        const alice = await person('CASHIER', 'Alice');
        const [manager, boss] = [await withPin('MANAGER', 'Manager'), await withPin('SUPERVISOR', 'Boss')];
        const one = await openTill(alice, await till('Till 1'), 100);
        await end(manager, one.body.id, { credential: PIN, reason: 'Left open' });

        const counted = await count(manager, one.body.id, 95);
        expect(counted.status).toBe(201);
        expect(await prisma.cashierDeclaration.findFirst({ where: { shiftId: one.body.id, type: 'CLOSING' } })).toMatchObject({
          declaredByUserId: manager.id, countedForUserId: alice.id, declaredTotal: 95,
        });
        expect((await mine(alice)).toCount).toEqual([]);

        const self = await check(manager, one.body.id);
        expect(self.status).toBe(403);
        expect(self.body.code).toBe('SELF_RECONCILE_DENIED');
        expect(self.body.error).toMatch(/counted/);
        const closed = await check(boss, one.body.id);
        expect(closed.body).toMatchObject({ status: 'CLOSED', variance: -5, checkMode: 'SECOND_PERSON' });
        expect((await report(boss, one.body.id)).body.shift).toMatchObject({
          endMode: 'LEFT_SHIFT', endReason: 'Left open', endedBy: { name: 'Manager' },
          countedBy: { name: 'Manager' }, countedFor: { name: 'Alice' }, closedBy: { name: 'Boss' },
        });
      });

      it('a cashier cannot count for another, and an early worker cannot count for the last', async () => {
        const [manager, alice, brian] = [await withPin('MANAGER', 'Manager'), await person('CASHIER', 'Alice'), await person('CASHIER', 'Brian')];
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(manager, await till('Till 1'));
        await handOver(manager, alice, one.body.id, 100);
        await endWithApproval(alice, boss, one.body.id);
        for (const who of [brian, manager]) {
          const res = await count(who, one.body.id, 100);
          expect(res.status).toBe(403);
          expect(res.body.code).toBe('COUNT_NOT_YOURS');
        }
      });

      it('two counts sent at the same moment: the first one stands', async () => {
        const alice = await person('CASHIER', 'Alice');
        const manager = await withPin('MANAGER', 'Manager');
        const one = await openTill(alice, await till('Till 1'));
        await end(manager, one.body.id, { credential: PIN, reason: 'Left open' });
        const results = await Promise.all([count(alice, one.body.id, 100), count(manager, one.body.id, 90)]);
        expect(results.map((r) => r.status).sort()).toEqual([201, 409]);
        expect(results.find((r) => r.status === 409).body.code).toBe('DECLARATION_ALREADY_SUBMITTED');
        expect(await prisma.cashierDeclaration.count({ where: { shiftId: one.body.id, type: 'CLOSING' } })).toBe(1);
      });
    });

    describe('ending while something else is happening', () => {
      it('waits for a sale that is still being sent, but not for one that got stuck', async () => {
        const alice = await person('CASHIER', 'Alice');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice)).body.sale;
        await prisma.sale.update({ where: { id: sale.id }, data: { status: 'FISCAL_SUBMITTING' } });
        const busy = await end(boss, one.body.id, { credential: PIN, reason: 'Left open' });
        expect(busy.status).toBe(409);
        expect(busy.body.code).toBe('SALE_IN_PROGRESS');
        expect(await statusOf(one.body.id)).toBe('OPEN');

        await prisma.sale.update({ where: { id: sale.id }, data: { createdAt: new Date(Date.now() - 3 * 60 * 1000) } });
        expect((await end(boss, one.body.id, { credential: PIN, reason: 'Left open' })).status).toBe(200);
      });

      it('a refused sign-off is not used up: the same one works once the sale is through', async () => {
        const alice = await person('CASHIER', 'Alice');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'));
        const sale = (await sell(alice)).body.sale;
        await prisma.sale.update({ where: { id: sale.id }, data: { status: 'PENDING' } });
        const ticket = await request(approvals).post('/api/till/approvals').set('Authorization', as(alice)).send({
          actionType: 'SHIFT_END', credential: PIN, method: 'PIN', approverUserId: boss.id, target: { shiftId: one.body.id },
        });
        const approvalId = ticket.body.approvalId;
        expect((await end(alice, one.body.id, { approvalId })).status).toBe(409);
        await prisma.sale.update({ where: { id: sale.id }, data: { status: 'COMPLETED' } });
        expect((await end(alice, one.body.id, { approvalId })).status).toBe(200);
      });

      it('ended twice at the same moment, by two people: one report', async () => {
        const [a, b] = [await withPin('SUPERVISOR', 'First'), await withPin('MANAGER', 'Second')];
        const one = await openTill(await person('CASHIER', 'Alice'), await till('Till 1'));
        const results = await Promise.all([a, b].map((u) => end(u, one.body.id, { credential: PIN, reason: 'Left open' })));
        expect(results.map((r) => r.status).sort()).toEqual([200, 409]);
        expect(results.find((r) => r.status === 409).body.code).toBe('SHIFT_NOT_OPEN');
        expect(await prisma.zReport.count({ where: { shiftId: one.body.id } })).toBe(1);
      });

      it('two shifts ended at the same moment each get their own Z number', async () => {
        const boss = await withPin('SUPERVISOR', 'Boss');
        const opened = [];
        for (const name of ['Alice', 'Brian', 'Carol']) {
          opened.push((await openTill(await person('CASHIER', name), await till(`Till ${name}`))).body.id);
        }
        const results = await Promise.all(opened.map((id) => end(boss, id, { credential: PIN, reason: 'Closing time' })));
        expect(results.map((r) => r.status)).toEqual([200, 200, 200]);
        expect(new Set(results.map((r) => r.body.zNumber)).size).toBe(3);
      });

      it('sales racing the end are either in the report or refused, never lost between', async () => {
        const alice = await person('CASHIER', 'Alice');
        const boss = await withPin('SUPERVISOR', 'Boss');
        const one = await openTill(alice, await till('Till 1'), 100);
        const work = [1, 2, 3].map(() => sell(alice));
        const ending = (async () => {
          for (let i = 0; i < 40; i += 1) {
            const res = await end(boss, one.body.id, { credential: PIN, reason: 'Closing time' });
            if (res.status !== 409 || res.body.code !== 'SALE_IN_PROGRESS') return res;
            await new Promise((r) => { setTimeout(r, 25); });
          }
          throw new Error('never ended');
        })();
        const [done, ...sold] = await Promise.all([ending, ...work]);
        expect(done.status).toBe(200);
        const through = sold.filter((r) => r.status === 201);
        expect(sold.filter((r) => r.status !== 201).every((r) => r.body.code === 'NOT_ON_A_TILL')).toBe(true);
        const z = await prisma.zReport.findUnique({ where: { shiftId: one.body.id } });
        expect(z.transactionCount).toBe(through.length);
        expect(z.expectedClosingCash).toBeCloseTo(100 + through.reduce((sum, r) => sum + r.body.sale.total, 0), 2);
      });
    });

    it('the ordinary end is unchanged: two people, and the report names both', async () => {
      const alice = await person('CASHIER', 'Alice');
      const boss = await withPin('SUPERVISOR', 'Boss');
      const one = await openTill(alice, await till('Till 1'));
      expect((await endWithApproval(alice, boss, one.body.id)).body.endMode).toBe('SECOND_PERSON');
      expect((await report(boss, one.body.id)).body.shift).toMatchObject({
        endMode: 'SECOND_PERSON', endedBy: { name: 'Alice' }, endApprovedBy: { name: 'Boss' }, endReason: null,
      });
      // Neither a sign-off nor a PIN: still refused, as before.
      const two = await openTill(alice, await till('Till 2'));
      const bare = await end(alice, two.body.id, {});
      expect(bare.status).toBe(403);
      expect(bare.body.code).toBe('APPROVAL_REQUIRED');
    });

    it('checking again after a shift was reopened starts clean', async () => {
      const [boss, manager] = [await owner('Boss'), await withPin('MANAGER', 'Manager')];
      const one = await openTill(boss, await till('Till 1'));
      await end(boss, one.body.id, { credential: PIN });
      await count(boss, one.body.id, 100);
      await check(boss, one.body.id);
      const reopened = await request(shifts).post(`/api/shifts/${one.body.id}/reopen`).set('Authorization', as(manager)).send({});
      expect(reopened.status).toBe(200);
      expect((await prisma.shift.findUnique({ where: { id: one.body.id } })).checkMode).toBeNull();
      expect((await check(manager, one.body.id)).body.checkMode).toBe('SECOND_PERSON');
    });

    it('the list of people who can approve never offers the person asking', async () => {
      const [boss, manager] = [await withPin('SUPERVISOR', 'Boss'), await withPin('MANAGER', 'Manager')];
      const list = await request(approvals).get('/api/till/approvers').set('Authorization', as(boss));
      const ids = list.body.approvers.map((a) => a.id);
      expect(ids).toContain(manager.id);
      expect(ids).not.toContain(boss.id);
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

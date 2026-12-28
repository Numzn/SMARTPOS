import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';

const vsdcService = require('../../services/vsdcService');
const stockSyncService = require('../../services/stockSyncService');
const zraInvoiceService = require('../../services/zraInvoice');
const { checkoutSale } = require('../../lib/saleFiscal');
const { refundSale } = require('../../lib/saleRefund');
const { createPendingDebitNote, finalizeDebitNoteFiscally } = require('../../lib/saleDebitNote');
const { registerProductWithVsdc, isRegistrationStrict } = require('../../lib/productRegistration');
const { reconcileStuckFiscalRecords } = require('../../lib/fiscalReconcile');
const loaders = require('../../lib/receipt/loaders');
const testData = require('../helpers/testData.js');

const { prisma, createTestUser, createSellableProduct, cleanupTestData } = testData;

const body = (userId, product) => ({
  userId,
  items: [{ productId: product.id, quantity: 2, price: 100 }],
  paymentMethod: 'CASH',
});

describe('ZRA switched off (ZRA_SUBMISSION=off)', () => {
  let user;
  let product;
  let send;

  beforeEach(async () => {
    vi.stubEnv('ZRA_SUBMISSION', 'off');
    send = vi.spyOn(vsdcService, 'makeAuthenticatedRequest').mockRejectedValue(new Error('nothing may be sent'));
    user = await createTestUser({ role: 'ADMIN' });
    // Never registered with ZRA.
    product = await createSellableProduct({ stock: 10 });
  });

  afterEach(async () => {
    await cleanupTestData();
    vi.unstubAllEnvs();
    vi.restoreAllMocks();
  });

  it('sells an unregistered product, deducts stock and sends nothing', async () => {
    const { success, sale, fiscal } = await checkoutSale(body(user.id, product));

    expect(success).toBe(true);
    expect(fiscal.sentToZra).toBe(false);
    expect(sale.status).toBe('COMPLETED');
    expect(sale.rcptNo).toMatch(/^NZ-[A-Z0-9]{8}$/);
    expect(sale.fiscalInvcNo).toBeNull();
    expect(sale.vsdcTimestamp).toBeNull();
    const stock = await prisma.inventory.findFirst({ where: { productId: product.id } });
    expect(stock.currentStock).toBe(8);
    expect(stock.reservedStock).toBe(0);
    expect(send).not.toHaveBeenCalled();
  });

  it('prints a sales receipt that does not claim to be a tax invoice', async () => {
    const { sale } = await checkoutSale(body(user.id, product));
    const source = await loaders.buildSaleReceiptSource(sale, { zraEnabled: true, footerLines: ['Thank you'] });

    expect(source.fiscal).toMatchObject({ enabled: false, notZra: true, fiscalReceiptNo: null });
    expect(source.footer.lines).toEqual(['This is not a ZRA tax invoice.', 'Thank you']);
  });

  it('is never sent later, even after ZRA is switched back on', async () => {
    const { sale } = await checkoutSale(body(user.id, product));
    vi.stubEnv('ZRA_SUBMISSION', 'on');

    const resend = await zraInvoiceService.submitFiscalForSale(sale.id);
    expect(resend.data?.rcptNo ?? resend.rcptNo ?? sale.rcptNo).toBe(sale.rcptNo);
    const status = await zraInvoiceService.getReceiptStatus(sale.id);
    expect(status).toMatchObject({ submitted: false, status: 'NOT_SENT' });
    expect(send).not.toHaveBeenCalled();
  });

  it('refunds and debit notes of such a sale stay out of ZRA, whether ZRA is off or on', async () => {
    const { sale } = await checkoutSale(body(user.id, product));
    vi.stubEnv('ZRA_SUBMISSION', 'on');

    const note = await createPendingDebitNote(sale.id, {
      userId: user.id,
      items: [{ productId: product.id, quantity: 1, price: 5 }],
    });
    const debit = await finalizeDebitNoteFiscally(note.id);
    expect(debit.debitNote.status).toBe('COMPLETED');
    expect(debit.debitNote.rcptNo).toMatch(/^NZ-/);

    const refund = await refundSale(sale.id, { userId: user.id });
    expect(refund.success).toBe(true);
    expect(refund.refund.status).toBe('COMPLETED');
    expect(refund.refund.rcptNo).toMatch(/^NZ-/);
    expect(send).not.toHaveBeenCalled();
  });

  it('does not refund a sale that did go to ZRA', async () => {
    const { sale } = await checkoutSale(body(user.id, product));
    await prisma.sale.update({ where: { id: sale.id }, data: { rcptNo: '123' } });

    await expect(refundSale(sale.id, { userId: user.id })).rejects.toMatchObject({ status: 409 });
  });

  it('leaves products unregistered without marking them failed, and reports no stock', async () => {
    expect(isRegistrationStrict()).toBe(false);
    expect(await registerProductWithVsdc(product.id)).toMatchObject({ success: false, code: 'ZRA_OFF' });
    const saved = await prisma.product.findUnique({ where: { id: product.id } });
    expect(saved.zraRegistrationStatus).not.toBe('FAILED');

    expect(await stockSyncService.syncMovementById('any')).toMatchObject({ skipped: true });
    expect((await reconcileStuckFiscalRecords()).actions).toEqual([]);
    expect(send).not.toHaveBeenCalled();
  });
});

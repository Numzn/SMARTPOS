import { describe, it, expect } from 'vitest';
import { taxTypeFor, taxRateFor, normaliseTaxFields, priceLines } from '../../lib/tax.js';
import { zraDate, zraDateTime } from '../../lib/zraTime.js';
import { productToVsdcPayload } from '../../lib/productRegistration.js';
import { buildSaveSalesPayload } from '../../lib/vsdc-gateway/payloadBuilders/saveSales.js';
import zraInvoiceService from '../../services/zraInvoice.js';

const CTX = { tpin: '1000000000', bhfId: '000' };

describe('tax types', () => {
  it('registers zero-rated as C3 and exempt as D, never B or C', () => {
    expect(taxTypeFor({ vatCategoryCode: 'ZERO_RATED' })).toBe('C3');
    expect(taxTypeFor({ vatCategoryCode: 'EXEMPT' })).toBe('D');
    expect(productToVsdcPayload({ sku: 'X', vatCategoryCode: 'ZERO_RATED' }).taxType).toBe('C3');
  });

  it('an explicit tax type wins and decides the rate', () => {
    expect(normaliseTaxFields({ taxType: 'D', vatCategoryCode: 'STANDARD', taxRate: 16 })).toEqual({
      taxType: 'D',
      vatCategoryCode: 'EXEMPT',
      taxRate: 0,
    });
    expect(taxRateFor('C3')).toBe(0);
    expect(taxRateFor('B')).toBe(16);
  });

  it('will not guess a type from a bare 0% rate', () => {
    expect(normaliseTaxFields({ taxRate: 0 }).error).toMatch(/tax type/);
  });
});

describe('VAT on a sale', () => {
  it('charges each line by its own type', () => {
    const sale = priceLines([
      { quantity: 1, unitPrice: 100, taxType: 'A' },
      { quantity: 1, unitPrice: 100, taxType: 'C3' },
      { quantity: 1, unitPrice: 100, taxType: 'D' },
    ]);
    expect(sale.tax).toBe(16);
    expect(sale.total).toBe(316);
  });

  it('shares a whole-sale discount across lines without losing a ngwee', () => {
    const sale = priceLines(
      [1, 2, 3].map(() => ({ quantity: 1, unitPrice: 10, taxType: 'A' })),
      10
    );
    expect(sale.discount).toBe(10);
    expect(sale.lines.reduce((a, l) => a + l.discount, 0)).toBeCloseTo(10, 4);
    expect(sale.total).toBeCloseTo(23.2, 3);
  });
});

describe('what ZRA is sent', () => {
  it('uses Zambian time whatever the server clock says', () => {
    expect(zraDateTime(new Date('2026-12-31T23:30:05Z'))).toBe('20270101013005');
    expect(zraDate(new Date('2026-12-31T23:30:05Z'))).toBe('20270101');
  });

  it.each([
    ['CASH', '01'],
    ['CARD', '05'],
    ['DIGITAL_WALLET', '06'],
    ['BANK_TRANSFER', '08'],
  ])('sends %s as payment code %s', (paymentMethod, code) => {
    expect(buildSaveSalesPayload({ invoiceNumber: 1, paymentMethod, items: [] }, CTX).pmtTyCd).toBe(code);
  });

  it('sends unit and supply prices including VAT', () => {
    const [item] = buildSaveSalesPayload(
      {
        invoiceNumber: 1,
        items: [{ quantity: 2, unitPrice: 50, supplyAmount: 100, taxType: 'A', taxableAmount: 100, taxAmount: 16, totalAmount: 116 }],
      },
      CTX
    ).itemList;
    expect(item).toMatchObject({ prc: 58, splyAmt: 116, dcAmt: 0, totAmt: 116 });
  });

  it('shows a discounted line on a credit note at its original price, less the discount', () => {
    const refund = {
      fiscalInvcNo: 2,
      total: 104.4,
      createdAt: new Date(),
      refundItems: [
        { qty: 1, prc: 100, splyAmt: 100, taxblAmt: 90, taxAmt: 14.4, totAmt: 104.4, taxType: 'A', itemClsCd: '50101500', product: { sku: 'X', name: 'X' } },
      ],
    };
    const data = zraInvoiceService.buildCreditNoteFromRefund(refund, { fiscalInvcNo: 1 });
    expect(buildSaveSalesPayload(data, CTX).itemList[0]).toMatchObject({ prc: 116, splyAmt: 116, dcAmt: 11.6, totAmt: 104.4 });
  });

  it('names the original buyer on credit and debit notes', () => {
    const sale = { customerName: 'Lusaka Traders', customerTpin: '2003004005', fiscalInvcNo: 1 };
    const note = { fiscalInvcNo: 2, total: 0, createdAt: new Date(), refundItems: [], items: [] };
    for (const data of [
      zraInvoiceService.buildCreditNoteFromRefund(note, sale),
      zraInvoiceService.buildDebitNoteFromDebitNote(note, sale),
    ]) {
      expect(data).toMatchObject({ customerName: 'Lusaka Traders', customerTpin: '2003004005' });
    }
  });
});

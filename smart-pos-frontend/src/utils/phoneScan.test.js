import { describe, it, expect } from 'vitest';
import { planScan, scanLink, withBarcode } from './phoneScan';
import { getInitialProductData } from './productUtils';

const cola = { id: 'p1', name: 'Cola', barcode: '5449000000996', sku: 'COLA' };
const scan = (barcode, productId = null) => ({ barcode, productId });
const on = (screen, data = {}) => ({
  products: [cola],
  addOpen: screen === 'add',
  editOpen: screen === 'edit',
  data: { ...getInitialProductData(), ...data },
});

describe('what a scan from the phone does', () => {
  it('opens a new product, or the one already in the catalogue', () => {
    expect(planScan(scan('600100'), on())).toEqual({ action: 'add' });
    expect(planScan(scan(cola.barcode, 'p1'), on())).toEqual({ action: 'edit', product: cola });
    expect(planScan(scan('COLA'), on()).action).toBe('edit');
  });

  it('fills an open form, and never throws typed details away', () => {
    expect(planScan(scan('600100'), on('add')).action).toBe('fill');
    expect(planScan(scan('600100'), on('add', { name: 'Bread' })).action).toBe('fill');
    expect(planScan(scan('600200'), on('add', { name: 'Bread', barcode: '600100' })).action).toBe('wait');
    expect(planScan(scan(cola.barcode), on('add', { name: 'Bread' })).action).toBe('wait');
    expect(planScan(scan('600100'), on('add', { barcode: '600100' })).action).toBe('skip');
    expect(planScan(scan('600100'), on('edit', { name: 'Salt' })).action).toBe('fill');
    expect(planScan(scan('600100'), on('edit', { barcode: '999' })).action).toBe('wait');
  });

  it('uses the barcode as the SKU unless one was typed', () => {
    expect(withBarcode({ sku: '', barcode: '' }, '600100').sku).toBe('600100');
    expect(withBarcode({ sku: '600100', barcode: '600100' }, '600200').sku).toBe('600200');
    expect(withBarcode({ sku: 'MINE', barcode: '' }, '600100').sku).toBe('MINE');
  });

  it('puts the server and one-time code in the QR link', () => {
    expect(scanLink('https://pos.lab.numz.site', 'sc_abc')).toBe(
      'numzpos://scan?v=1&server=https%3A%2F%2Fpos.lab.numz.site&code=sc_abc'
    );
  });
});

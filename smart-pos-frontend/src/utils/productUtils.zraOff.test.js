import { describe, it, expect } from 'vitest';
import { validateProductForm, isProductRegisteredForSale } from './productUtils';

const product = { name: 'Bread', sku: 'BRD-1', price: '20', categoryId: 'c1', zraClassificationCode: '' };

describe('ZRA switched off', () => {
  it('does not ask for a classification code', () => {
    expect(validateProductForm(product, { zraOff: true })).toEqual({});
    expect(validateProductForm(product)).toHaveProperty('zraClassificationCode');
  });

  it('lets an unregistered product be sold only when the server says ZRA is not required', () => {
    expect(isProductRegisteredForSale({ zraRegistrationStatus: 'PENDING', zraRequired: false })).toBe(true);
    expect(isProductRegisteredForSale({ zraRegistrationStatus: 'PENDING' })).toBe(false);
  });
});

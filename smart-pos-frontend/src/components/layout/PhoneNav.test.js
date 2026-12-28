import { describe, it, expect } from 'vitest';
import { phoneTabs, activePhoneTab } from './PhoneNav';

const cashier = { role: 'CASHIER' };
const admin = { role: 'ADMIN' };
const sells = { createSale: true, viewSales: true, operateShift: true, viewProducts: true };
const names = (tabs) => tabs.map((t) => t.label);

describe('the phone tabs', () => {
  it('gives a cashier the till screens', () => {
    expect(names(phoneTabs(sells, cashier))).toEqual(['Sell', 'Recent', 'Shift']);
  });

  it('gives a manager the places they manage', () => {
    expect(names(phoneTabs(sells, admin))).toEqual(['Home', 'Sell', 'Sales', 'Products']);
  });

  it('offers nothing the person may not open', () => {
    expect(names(phoneTabs({ viewSales: false }, admin))).toEqual(['Home']);
  });

  it('lights the tab for the screen shown', () => {
    const tabs = phoneTabs(sells, cashier);
    expect(activePhoneTab(tabs, cashier, '/cashier', '')).toBe('sell');
    expect(activePhoneTab(tabs, cashier, '/cashier', '?tab=tools')).toBe('shift');
    expect(activePhoneTab(tabs, cashier, '/cashier', '?tab=forecourt')).toBe('more');
    expect(activePhoneTab(phoneTabs(sells, admin), admin, '/cashier', '?tab=recent')).toBe('sell');
  });
});

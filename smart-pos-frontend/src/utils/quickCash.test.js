import { describe, it, expect } from 'vitest';
import { quickCashAmounts } from './cartTotals';

describe('quick cash amounts', () => {
  it('offers the exact money, then the notes a customer would reach for', () => {
    expect(quickCashAmounts(121.8)).toEqual([121.8, 130, 150, 200]);
    expect(quickCashAmounts(23.2)).toEqual([23.2, 30, 50, 100]);
    expect(quickCashAmounts(100)).toEqual([100, 200, 500]);
  });

  it('never offers less than is owed', () => {
    expect(quickCashAmounts(23.2345)[0]).toBe(23.24);
  });
});

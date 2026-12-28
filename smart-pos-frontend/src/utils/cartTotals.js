import { round4, taxTypeFor, taxRateFor } from './tax';

/**
 * Cart totals. Prices are VAT-exclusive; each line is taxed by its product's ZRA tax type, after
 * its share of any discount on the whole sale (matches backend lib/tax.js priceLines).
 */
export function calculateCartTotals(
  cart = [],
  { discountType = 'percentage', discountValue = '' } = {}
) {
  const gross = cart.map((item) => round4(Number(item.price) * Number(item.quantity)));
  const subtotal = round4(gross.reduce((sum, value) => sum + value, 0));

  let discount = 0;
  const raw = parseFloat(discountValue);
  if (!Number.isNaN(raw) && raw > 0) {
    if (discountType === 'percentage') {
      discount = round4((subtotal * Math.min(raw, 100)) / 100);
    } else {
      discount = Math.min(raw, subtotal);
    }
  }

  // The last line takes the rounding remainder, so the shares add up to the discount exactly.
  let shared = 0;
  const lastPaid = gross.reduce((last, value, i) => (value > 0 ? i : last), -1);
  const vat = round4(
    cart.reduce((sum, item, i) => {
      let share = 0;
      if (discount > 0 && gross[i] > 0) {
        share = i === lastPaid ? round4(discount - shared) : round4((discount * gross[i]) / subtotal);
        shared = round4(shared + share);
      }
      return sum + round4((Math.max(0, gross[i] - share) * taxRateFor(taxTypeFor(item))) / 100);
    }, 0)
  );
  const total = round4(Math.max(0, subtotal - discount) + vat);
  const itemCount = cart.reduce((sum, item) => sum + Number(item.quantity), 0);

  return { subtotal, discount, vat, total, itemCount, lineCount: cart.length };
}

export function formatZmw(amount) {
  return new Intl.NumberFormat('en-ZM', {
    style: 'currency',
    currency: 'ZMW',
    minimumFractionDigits: 2,
  }).format(Number.isFinite(amount) ? amount : 0);
}

/** The amounts a customer is likely to hand over for this total, the exact one first. */
export function quickCashAmounts(total) {
  // Rounded up to the ngwee: rounding down would leave the sale short.
  const exact = Math.ceil(total * 100 - 1e-6) / 100;
  const rounded = [10, 50, 100, 200, 500].map((note) => Math.ceil(exact / note) * note);
  return [...new Set([exact, ...rounded.filter((value) => value > exact)])].slice(0, 4);
}

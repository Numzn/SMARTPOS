/**
 * ZRA VAT tax types (VSDC spec 6.1) and the line arithmetic that goes with them.
 *
 * A product's tax type is the only thing that decides its VAT rate. Catalogue prices are
 * VAT-exclusive. The till (smart-pos-frontend/src/utils/tax.js) mirrors this file.
 */

const TAX_RATES = { A: 16, B: 16, C1: 0, C2: 0, C3: 0, D: 0, E: 0, RVAT: 16 };
// For products saved with only the older VAT Category.
const TYPE_BY_CATEGORY = { STANDARD: 'A', ZERO_RATED: 'C3', EXEMPT: 'D' };
const CATEGORY_BY_TYPE = {
  A: 'STANDARD', B: 'STANDARD', RVAT: 'STANDARD',
  C1: 'ZERO_RATED', C2: 'ZERO_RATED', C3: 'ZERO_RATED',
  D: 'EXEMPT', E: 'EXEMPT',
};

const round4 = (n) => Math.round((Number(n) + Number.EPSILON) * 10000) / 10000;

function knownTaxType(code) {
  const c = String(code || '').trim().toUpperCase();
  return Object.prototype.hasOwnProperty.call(TAX_RATES, c) ? c : null;
}

function taxTypeFor(product) {
  return knownTaxType(product?.taxType) || TYPE_BY_CATEGORY[product?.vatCategoryCode] || 'A';
}

const taxRateFor = (taxType) => TAX_RATES[knownTaxType(taxType) || 'A'];

/**
 * The three stored tax columns, made to agree, from whatever a caller sent.
 * An explicit tax type wins, then the VAT category, then what the product already had.
 * A bare rate never chooses a type: 0% could be zero-rated or exempt.
 */
function normaliseTaxFields({ taxType, vatCategoryCode, taxRate } = {}, existing = null) {
  let type;
  if (taxType) {
    type = knownTaxType(taxType);
    if (!type) return { error: `SmartPOS does not support tax type '${taxType}'` };
  } else if (vatCategoryCode) {
    if (!TYPE_BY_CATEGORY[vatCategoryCode]) return { error: `Unknown VAT category '${vatCategoryCode}'` };
    // Keep a more exact type the product already has in this category (B, C1…).
    const current = existing ? taxTypeFor(existing) : null;
    type = current && CATEGORY_BY_TYPE[current] === vatCategoryCode ? current : TYPE_BY_CATEGORY[vatCategoryCode];
  } else {
    type = existing ? taxTypeFor(existing) : 'A';
    const rate = taxRate === undefined || taxRate === null || taxRate === '' ? null : Number(taxRate);
    if (rate !== null && rate !== TAX_RATES[type]) {
      return { error: `Choose a tax type: a rate of ${rate}% does not say which one. Use C3 (zero-rated) or D (exempt) for 0%.` };
    }
  }
  return { taxType: type, vatCategoryCode: CATEGORY_BY_TYPE[type], taxRate: TAX_RATES[type] };
}

/**
 * Work out the VAT on a whole sale.
 *
 * A discount on the whole sale is shared across the lines in proportion to their value, so VAT is
 * charged on what the customer actually pays and the receipt and ZRA get the same figures.
 *
 * @param {{quantity:number, unitPrice:number, lineDiscount?:number, taxType:string}[]} lines
 * @param {number} orderDiscount VAT-exclusive amount off the whole sale
 */
function priceLines(lines, orderDiscount = 0) {
  const gross = lines.map((l) => round4(l.quantity * l.unitPrice));
  const net = lines.map((l, i) => Math.max(0, gross[i] - (l.lineDiscount || 0)));
  const netTotal = net.reduce((a, b) => a + b, 0);
  const off = round4(Math.max(0, Math.min(Number(orderDiscount) || 0, netTotal)));
  const lastPaid = net.reduce((last, n, i) => (n > 0 ? i : last), -1);

  let shared = 0;
  const priced = lines.map((line, i) => {
    let share = 0;
    if (off > 0 && net[i] > 0) {
      share = i === lastPaid ? round4(off - shared) : round4((off * net[i]) / netTotal);
      shared = round4(shared + share);
    }
    const discount = round4(gross[i] - net[i] + share);
    const taxblAmt = round4(gross[i] - discount);
    const taxAmt = round4((taxblAmt * taxRateFor(line.taxType)) / 100);
    return { splyAmt: gross[i], discount, taxblAmt, taxAmt, totAmt: round4(taxblAmt + taxAmt) };
  });

  const sum = (key) => round4(priced.reduce((a, p) => a + p[key], 0));
  return {
    lines: priced,
    subtotal: sum('splyAmt'),
    discount: sum('discount'),
    tax: sum('taxAmt'),
    total: sum('totAmt'),
  };
}

module.exports = { TAX_RATES, round4, knownTaxType, taxTypeFor, taxRateFor, normaliseTaxFields, priceLines };

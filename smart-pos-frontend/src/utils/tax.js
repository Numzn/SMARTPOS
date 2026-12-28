/** VAT by ZRA tax type. Mirrors smart-pos-backend/lib/tax.js, which has the final say on a sale. */
export const TAX_RATES = { A: 16, B: 16, C1: 0, C2: 0, C3: 0, D: 0, E: 0, RVAT: 16 };

export const TAX_TYPE_OPTIONS = [
  { value: 'A', label: 'A — Standard rated (16%)' },
  { value: 'B', label: 'B — Minimum taxable value (16%)' },
  { value: 'C1', label: 'C1 — Exports (0%)' },
  { value: 'C3', label: 'C3 — Zero-rated by nature (0%)' },
  { value: 'D', label: 'D — Exempt' },
];

const TYPE_BY_CATEGORY = { STANDARD: 'A', ZERO_RATED: 'C3', EXEMPT: 'D' };

export const round4 = (n) => Math.round((n + Number.EPSILON) * 10000) / 10000;

export function taxTypeFor(product) {
  const explicit = String(product?.taxType ?? '').trim().toUpperCase();
  if (explicit in TAX_RATES) return explicit;
  return TYPE_BY_CATEGORY[String(product?.vatCategoryCode ?? '').toUpperCase()] || 'A';
}

export const taxRateFor = (taxType) => TAX_RATES[taxType] ?? TAX_RATES.A;

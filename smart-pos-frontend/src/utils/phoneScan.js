// What the Products page does with a barcode sent by the phone.

/** The link the QR code carries; NUMZ Tap reads it (site/numz/tap/pos/ScanLink.kt). */
export const scanLink = (origin, code) =>
  `numzpos://scan?v=1&server=${encodeURIComponent(origin)}&code=${encodeURIComponent(code)}`;

const findProduct = (products, { barcode, productId }) =>
  products.find((p) => p.id === productId) ||
  products.find((p) => p.barcode === barcode) ||
  products.find((p) => p.sku === barcode) ||
  null;

/** The barcode goes into the form; it doubles as the SKU unless the user typed one. */
export const withBarcode = (data, barcode) => ({
  ...data,
  barcode,
  sku: !data.sku || data.sku === data.barcode ? barcode : data.sku,
});

/**
 * Decides what to do with one scan given what is on screen. Nothing typed is
 * ever thrown away: a scan that cannot be used yet waits.
 *   edit  - open this existing product
 *   add   - open a new product with the barcode
 *   fill  - put the barcode in the open form
 *   skip  - the open form already has it
 *   wait  - keep it until the form is closed
 */
export function planScan(event, { products, addOpen, editOpen, data }) {
  const product = findProduct(products, event);
  if ((addOpen || editOpen) && data.barcode === event.barcode) return { action: 'skip' };

  if (addOpen) {
    const untouched = !data.name.trim() && !data.price;
    if (product) return untouched ? { action: 'edit', product } : { action: 'wait' };
    return untouched || !data.barcode ? { action: 'fill' } : { action: 'wait' };
  }
  if (editOpen) {
    return !product && !data.barcode ? { action: 'fill' } : { action: 'wait' };
  }
  return product ? { action: 'edit', product } : { action: 'add' };
}

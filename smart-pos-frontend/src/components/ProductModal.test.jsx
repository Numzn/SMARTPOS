import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import ProductModal from './ProductModal';
import { getInitialProductData, validateProductForm } from '../utils/productUtils';

vi.mock('../api/zraCodesApi', () => ({
  fetchPackageUnits: vi.fn(async () => []),
  fetchQuantityUnits: vi.fn(async () => []),
}));
vi.mock('./products/ClassificationPicker', () => ({ default: () => <input aria-label="classification" /> }));
vi.mock('./products/ZraCodeSelect', () => ({ default: () => <select /> }));

const open = (props = {}) =>
  render(
    <ProductModal
      showModal
      setShowModal={() => {}}
      productData={getInitialProductData()}
      setProductData={() => {}}
      errors={{}}
      onSubmit={() => {}}
      onSubmitAndAdd={() => {}}
      categories={[]}
      zraOff
      {...props}
    />
  );

afterEach(cleanup);

describe('Add Product form', () => {
  it('asks only for what selling needs until "More options" is opened', () => {
    open();
    for (const label of [/product name/i, /selling price/i, /stock quantity/i, /category/i, /tax type/i]) {
      expect(screen.getByLabelText(label)).toBeTruthy();
    }
    expect(screen.queryByLabelText(/sku/i)).toBeNull();
    expect(screen.queryByLabelText(/barcode/i)).toBeNull();

    fireEvent.click(screen.getByRole('button', { name: /more options/i }));
    expect(screen.getByLabelText('SKU')).toBeTruthy();
    expect(screen.getByLabelText('Barcode')).toBeTruthy();
  });

  it('keeps the classification code in view while ZRA is on, because it is required then', () => {
    open({ zraOff: false });
    expect(screen.getByLabelText('classification')).toBeTruthy();
  });

  it('opens the extra fields by itself when one of them is wrong', () => {
    open({ errors: { shelfLifeDays: 'Shelf life days required for perishable items' } });
    expect(screen.getByRole('button', { name: /fewer options/i })).toBeTruthy();
  });

  it('can save and stay open for the next product', () => {
    const onSubmitAndAdd = vi.fn();
    open({ onSubmitAndAdd, addedName: 'Bread' });
    fireEvent.click(screen.getByRole('button', { name: /add another/i }));
    expect(onSubmitAndAdd).toHaveBeenCalled();
    expect(screen.getByRole('status').textContent).toMatch(/Added Bread/);
  });

  it('needs only a name and a price for a new product, but keeps SKU and category when editing', () => {
    const data = { ...getInitialProductData(), name: 'Bread', price: '20' };
    expect(validateProductForm(data, { zraOff: true })).toEqual({});
    expect(Object.keys(validateProductForm(data, { zraOff: true, isEdit: true }))).toEqual(['sku', 'categoryId']);
  });
});

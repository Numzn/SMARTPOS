import Modal from './ui/Modal';
import React, { useEffect, useRef, useState } from 'react';
import ClassificationPicker from './products/ClassificationPicker';
import ZraCodeSelect from './products/ZraCodeSelect';
import { fetchPackageUnits, fetchQuantityUnits } from '../api/zraCodesApi';
import { getInitialProductData, getRegistrationStatusBadge } from '../utils/productUtils';
import { TAX_TYPE_OPTIONS, taxTypeFor } from '../utils/tax';

const LABEL = 'block text-sm font-medium mb-1';
const ERROR = 'text-red-500 text-xs mt-1';
const CHECKBOX = 'rounded border-gray-300 text-blue-600 shadow-sm focus:border-blue-300 focus:ring focus:ring-blue-200 focus:ring-opacity-50';
const inputClass = (error) =>
  `w-full px-3 py-2 border rounded-md focus:ring-2 focus:ring-blue-500 focus:border-blue-500 ${
    error ? 'border-red-500' : 'border-gray-300'
  }`;

const ProductModal = ({ 
  showModal, 
  setShowModal, 
  isEdit = false, 
  productData, 
  setProductData, 
  errors, 
  loading, 
  onSubmit, 
  categories, 
  selectedProduct,
  getInventoryInfo,
  zraOff = false,
  onSubmitAndAdd,
  addedName = '',
  notice = ''
}) => {
  const [showMore, setShowMore] = useState(false);
  const nameRef = useRef(null);
  // Opened for the user when something in there needs fixing.
  const moreOpen =
    showMore ||
    ['sku', 'shelfLifeDays', 'zraPackageUnit', 'zraQuantityUnit'].some((key) => errors[key]) ||
    Boolean(zraOff && errors.zraClassificationCode);

  useEffect(() => {
    if (addedName) nameRef.current?.focus();
  }, [addedName]);

  const set = (field, value) => setProductData({ ...productData, [field]: value });

  const classificationField = (
    <>
      <label className={LABEL} htmlFor="productmodal-f9">
        {zraOff ? 'ZRA Classification Code (optional)' : 'ZRA Classification Code *'}
      </label>
      <ClassificationPicker
        id="productmodal-f9"
        value={productData.zraClassificationCode || null}
        onChange={(code) => set('zraClassificationCode', code || '')}
        error={errors.zraClassificationCode}
      />
      {errors.zraClassificationCode && <p className={ERROR}>{errors.zraClassificationCode}</p>}
    </>
  );

  const handleClose = () => {
    setShowModal(false);
    setShowMore(false);
    setProductData(getInitialProductData());
  };

  const footerActions = (
    <>
      <button
        onClick={handleClose}
        className="px-4 py-2 text-gray-600 bg-gray-100 rounded-md hover:bg-gray-200 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        Cancel
      </button>
      {!isEdit && onSubmitAndAdd && (
        <button
          onClick={onSubmitAndAdd}
          disabled={loading}
          className="px-4 py-2 text-blue-700 bg-blue-50 rounded-md hover:bg-blue-100 disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500"
        >
          Create &amp; add another
        </button>
      )}
      <button
        onClick={onSubmit}
        disabled={loading}
        className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50 transition-colors focus:outline-none focus:ring-2 focus:ring-blue-500"
      >
        {loading ? (isEdit ? 'Updating…' : 'Creating…') : (isEdit ? 'Update Product' : 'Create Product')}
      </button>
    </>
  );

  return (
    <Modal
      open={showModal}
      onClose={handleClose}
      title={isEdit ? 'Edit Product' : 'Add New Product'}
      size="xl"
      footer={footerActions}
      initialFocusRef={nameRef}
    >
        
        {addedName && (
          <p role="status" className="bg-green-50 border border-green-200 text-green-800 rounded-md px-3 py-2 text-sm mb-4">
            Added {addedName}. Enter the next one.
          </p>
        )}

        {notice && (
          <p role="status" className="bg-blue-50 border border-blue-200 text-blue-800 rounded-md px-3 py-2 text-sm mb-4">
            {notice}
          </p>
        )}

        <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
          {/* What it takes to sell something */}
          <div className="md:col-span-2">
            <label className={LABEL} htmlFor="productmodal-f1">Product Name *</label>
            <input id="productmodal-f1"
              ref={nameRef}
              type="text"
              placeholder="Enter product name"
              value={productData.name}
              onChange={(e) => set('name', e.target.value)}
              className={inputClass(errors.name)}
            />
            {errors.name && <p className={ERROR}>{errors.name}</p>}
          </div>

          <div>
            <label className={LABEL} htmlFor="productmodal-f3">Selling Price (K), before VAT *</label>
            <input id="productmodal-f3"
              type="number" inputMode="decimal"
              step="0.01"
              placeholder="Enter price"
              value={productData.price}
              onChange={(e) => set('price', e.target.value)}
              className={inputClass(errors.price)}
            />
            {errors.price && <p className={ERROR}>{errors.price}</p>}
          </div>

          {!isEdit && (
            <div>
              <label className={LABEL} htmlFor="productmodal-f12">Stock quantity</label>
              <input id="productmodal-f12"
                type="number" inputMode="decimal"
                placeholder="How many you have now"
                value={productData.initialQuantity || ''}
                onChange={(e) => set('initialQuantity', e.target.value)}
                className={inputClass()}
              />
            </div>
          )}

          <div>
            <label className={LABEL} htmlFor="productmodal-f5">{isEdit ? 'Category *' : 'Category'}</label>
            <select id="productmodal-f5"
              value={productData.categoryId}
              onChange={(e) => set('categoryId', e.target.value)}
              className={inputClass(errors.categoryId)}
            >
              <option value="">{isEdit ? 'Select category...' : 'General'}</option>
              {categories
                .filter((category) => isEdit || category.name !== 'General')
                .map((category) => (
                  <option key={category.id} value={category.id}>{category.name}</option>
                ))}
            </select>
            {errors.categoryId && <p className={ERROR}>{errors.categoryId}</p>}
          </div>

          <div>
            <label className={LABEL} htmlFor="productmodal-f8">Tax type</label>
            <select id="productmodal-f8"
              value={taxTypeFor(productData)}
              onChange={(e) => set('taxType', e.target.value)}
              className={inputClass()}
            >
              {!TAX_TYPE_OPTIONS.some((o) => o.value === taxTypeFor(productData)) && (
                <option value={taxTypeFor(productData)}>{taxTypeFor(productData)}</option>
              )}
              {TAX_TYPE_OPTIONS.map((o) => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
            {errors.taxType && <p className={ERROR}>{errors.taxType}</p>}
          </div>

          {/* Required while ZRA is on, so it cannot be tucked away then */}
          {!zraOff && <div className="md:col-span-2">{classificationField}</div>}

          {isEdit && selectedProduct && (
            <div className="md:col-span-2">
              <h4 className="font-medium text-gray-900 mb-2 border-b pb-2">Current Inventory Status</h4>
              <div className="bg-gray-50 p-3 rounded-md">
                <p className="text-sm text-gray-600">
                  Current Stock: <span className="font-medium">{getInventoryInfo(selectedProduct.id).currentStock || 0}</span> units
                </p>
                <p className="text-sm text-gray-600 mt-1">
                  To modify inventory levels, use the <strong>Inventory Management</strong> page.
                </p>
              </div>
            </div>
          )}

          {isEdit && selectedProduct && !zraOff && (
            <div className="md:col-span-2">
              <h4 className="font-medium text-gray-900 mb-2 border-b pb-2">ZRA Registration Status</h4>
              <div className="bg-gray-50 p-3 rounded-md">
                {(() => {
                  const reg = getRegistrationStatusBadge(selectedProduct.zraRegistrationStatus);
                  return (
                    <span className={`inline-flex px-2 py-1 text-xs rounded-full ${reg.className}`}>
                      {reg.label}
                    </span>
                  );
                })()}
                {selectedProduct.zraRegistrationStatus === 'FAILED' && selectedProduct.zraRegistrationError && (
                  <p className="text-xs text-red-600 mt-2">{selectedProduct.zraRegistrationError}</p>
                )}
              </div>
            </div>
          )}

          <div className="md:col-span-2 border-t pt-3">
            <button
              type="button"
              onClick={() => setShowMore(!moreOpen)}
              aria-expanded={moreOpen}
              className="text-sm font-medium text-blue-600 hover:text-blue-800"
            >
              {moreOpen ? 'Fewer options' : 'More options (SKU, barcode, cost, expiry…)'}
            </button>
          </div>

          {moreOpen && (
            <>
              <div>
                <label className={LABEL} htmlFor="productmodal-f2">{isEdit ? 'SKU *' : 'SKU'}</label>
                <input id="productmodal-f2"
                  type="text"
                  placeholder={isEdit ? 'Enter SKU' : 'Made for you if left blank'}
                  value={productData.sku}
                  onChange={(e) => set('sku', e.target.value)}
                  className={inputClass(errors.sku)}
                />
                {errors.sku && <p className={ERROR}>{errors.sku}</p>}
              </div>

              <div>
                <label className={LABEL} htmlFor="productmodal-barcode">Barcode</label>
                <input id="productmodal-barcode"
                  type="text"
                  placeholder="Type or scan"
                  value={productData.barcode || ''}
                  onChange={(e) => set('barcode', e.target.value)}
                  className={inputClass()}
                />
              </div>

              <div>
                <label className={LABEL} htmlFor="productmodal-f4">Cost Price (K)</label>
                <input id="productmodal-f4"
                  type="number" inputMode="decimal"
                  step="0.01"
                  placeholder="Enter cost"
                  value={productData.cost}
                  onChange={(e) => set('cost', e.target.value)}
                  className={inputClass()}
                />
              </div>

              {!isEdit && (
                <div>
                  <label className={LABEL} htmlFor="productmodal-f13">Minimum Stock Level</label>
                  <input id="productmodal-f13"
                    type="number" inputMode="decimal"
                    placeholder="Enter minimum stock alert level"
                    value={productData.minStockLevel || ''}
                    onChange={(e) => set('minStockLevel', e.target.value)}
                    className={inputClass()}
                  />
                </div>
              )}

              {zraOff && <div className="md:col-span-2">{classificationField}</div>}

              <div>
                <label className={LABEL} htmlFor="productmodal-f15">ZRA Package Unit</label>
                <ZraCodeSelect
                  id="productmodal-f15"
                  label="Package unit"
                  value={productData.zraPackageUnit || null}
                  onChange={(code) => set('zraPackageUnit', code || '')}
                  fetcher={fetchPackageUnits}
                  error={errors.zraPackageUnit}
                />
                {errors.zraPackageUnit && <p className={ERROR}>{errors.zraPackageUnit}</p>}
              </div>

              <div>
                <label className={LABEL} htmlFor="productmodal-f16">ZRA Quantity Unit</label>
                <ZraCodeSelect
                  id="productmodal-f16"
                  label="Quantity unit"
                  value={productData.zraQuantityUnit || null}
                  onChange={(code) => set('zraQuantityUnit', code || '')}
                  fetcher={fetchQuantityUnits}
                  error={errors.zraQuantityUnit}
                />
                {errors.zraQuantityUnit && <p className={ERROR}>{errors.zraQuantityUnit}</p>}
              </div>

              <div>
                <label className={LABEL} htmlFor="productmodal-f10">Excise Tax Code</label>
                <input id="productmodal-f10"
                  type="text"
                  placeholder="Enter excise tax code (if applicable)"
                  value={productData.exciseTaxCode}
                  onChange={(e) => set('exciseTaxCode', e.target.value)}
                  className={inputClass()}
                />
              </div>

              <div className="md:col-span-2">
                <label className={LABEL} htmlFor="productmodal-f7">Description</label>
                <textarea id="productmodal-f7"
                  placeholder="Enter product description"
                  value={productData.description}
                  onChange={(e) => set('description', e.target.value)}
                  className={inputClass()}
                  rows="2"
                />
              </div>

              <div>
                <label className="flex items-center">
                  <input
                    type="checkbox"
                    checked={productData.hasExpiry}
                    onChange={(e) => set('hasExpiry', e.target.checked)}
                    className={CHECKBOX}
                  />
                  <span className="ml-2 text-sm text-gray-600">Product has expiry date</span>
                </label>
              </div>

              {productData.hasExpiry && (
                <div>
                  <label className={LABEL} htmlFor="productmodal-f11">Shelf Life (Days) *</label>
                  <input id="productmodal-f11"
                    type="number" inputMode="decimal"
                    placeholder="Enter shelf life in days"
                    value={productData.shelfLifeDays}
                    onChange={(e) => set('shelfLifeDays', e.target.value)}
                    className={inputClass(errors.shelfLifeDays)}
                  />
                  {errors.shelfLifeDays && <p className={ERROR}>{errors.shelfLifeDays}</p>}
                </div>
              )}

              <div className="md:col-span-2">
                <label className="flex items-center">
                  <input
                    type="checkbox"
                    checked={productData.isActive}
                    onChange={(e) => set('isActive', e.target.checked)}
                    className={CHECKBOX}
                  />
                  <span className="ml-2 text-sm text-gray-600">Product is active</span>
                </label>
              </div>
            </>
          )}
        </div>

        {/* Display validation errors */}
        {Object.keys(errors).length > 0 && (
          <div className="bg-red-50 border border-red-200 rounded-md p-3 mt-4">
            <h4 className="text-red-800 font-medium text-sm">Please fix the following errors:</h4>
            <ul className="list-disc list-inside text-red-700 text-sm mt-1">
              {Object.values(errors).map((error, index) => (
                <li key={index}>{error}</li>
              ))}
            </ul>
          </div>
        )}

    </Modal>
  );
};

export default ProductModal;

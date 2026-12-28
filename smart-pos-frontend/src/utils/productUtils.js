// Product validation utilities

// A new product needs a name and a price; the server fills in a blank SKU or category.
export const validateProductForm = (productData, { zraOff = false, isEdit = false } = {}) => {
  const errors = {};
  
  if (!productData.name.trim()) errors.name = 'Product name is required';
  if (isEdit && !productData.sku.trim()) errors.sku = 'SKU is required';
  if (!productData.price || parseFloat(productData.price) <= 0) {
    errors.price = 'Valid price is required';
  }
  if (isEdit && !productData.categoryId) errors.categoryId = 'Category is required';
  // Mirrors lib/productRegistration.js validateRegistrationFields on the
  // backend (enforced there whenever ZRA_REGISTRATION_STRICT !== 'false',
  // the default) — catch it client-side too instead of round-tripping.
  // Not needed while ZRA is switched off on the server.
  if (!zraOff && !productData.zraClassificationCode) {
    errors.zraClassificationCode = 'ZRA classification code is required — search and select one';
  }
  if (productData.hasExpiry && (!productData.shelfLifeDays || parseInt(productData.shelfLifeDays) <= 0)) {
    errors.shelfLifeDays = 'Shelf life days required for perishable items';
  }
  
  return errors;
};

// Product filtering utilities
export const filterProducts = (products, categories, searchTerm, filterBy) => {
  return products.filter(product => {
    const category = categories.find(cat => cat.id === product.categoryId);
    const matchesSearch = product.name.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         product.sku.toLowerCase().includes(searchTerm.toLowerCase()) ||
                         (category?.name || '').toLowerCase().includes(searchTerm.toLowerCase());
    
    if (filterBy === 'active') return matchesSearch && product.isActive;
    if (filterBy === 'inactive') return matchesSearch && !product.isActive;
    if (filterBy === 'low-stock') {
      // This requires inventory info, will be handled in the component
      return matchesSearch;
    }
    if (filterBy === 'out-of-stock') {
      // This requires inventory info, will be handled in the component
      return matchesSearch;
    }
    
    return matchesSearch;
  });
};

// Product export now lives server-side (GET /api/products/export). It emits
// exactly the columns the importer accepts so a catalogue round-trips, and it
// escapes fields properly — this client-side version joined on commas with no
// quoting, so a single product name containing a comma corrupted the file.

// Initial product data
export const getInitialProductData = () => ({
  name: '',
  sku: '',
  barcode: '',
  price: '',
  cost: '',
  categoryId: '',
  description: '',
  taxRate: '16',
  isActive: true,
  // ZRA Compliance fields
  zraClassificationCode: '',
  taxType: '',
  zraPackageUnit: '',
  zraQuantityUnit: '',
  vatCategoryCode: 'STANDARD',
  exciseTaxCode: '',
  hasExpiry: false,
  shelfLifeDays: '',
  // Inventory fields
  minStockLevel: '',
  initialQuantity: ''
});


// Inventory utilities
export const getInventoryInfo = (inventory, productId) => {
  const inventoryItem = inventory.find(item => item.productId === productId);
  return inventoryItem || { currentStock: 0, totalValue: 0, lowStockAlert: false };
};

export const getStockStatus = (inventory, productId) => {
  const inventoryInfo = getInventoryInfo(inventory, productId);
  const stock = inventoryInfo.currentStock;
  
  if (stock === 0) return { label: 'Out of Stock', color: 'bg-red-100 text-red-800' };
  if (inventoryInfo.lowStockAlert) return { label: 'Low Stock', color: 'bg-yellow-100 text-yellow-800' };
  return { label: 'In Stock', color: 'bg-green-100 text-green-800' };
};

/** Cashier / product list: uses API lowStockAlert or minStockLevel vs current stock. */
// The server marks products zraRequired: false while ZRA is switched off.
export const isProductRegisteredForSale = (product) =>
  product?.zraRequired === false || product?.zraRegistrationStatus === 'REGISTERED';

export const getRegistrationStatusBadge = (status) => {
  switch (status) {
    case 'REGISTERED':
      return { label: 'Registered', className: 'bg-green-100 text-green-800' };
    case 'FAILED':
      return { label: 'Reg. failed', className: 'bg-red-100 text-red-800' };
    default:
      return { label: 'Pending', className: 'bg-yellow-100 text-yellow-800' };
  }
};

/**
 * Create/update product responses are shaped asymmetrically: create returns
 * {product, inventory, registration, message}, update returns a flat spread
 * {...productWithReg, registration, message} with no `product` wrapper
 * (see routes/products.js). This normalizes both to the saved product.
 */
export const getSavedProductFromResult = (result) => result?.product || result;

export const isProductLowStock = (product) => {
  const stock = product?.stock ?? 0;
  if (stock <= 0) return false;
  if (typeof product?.lowStockAlert === 'boolean') return product.lowStockAlert;
  return stock <= (product?.minStockLevel ?? 0);
};

export const getCashierStockStatus = (product) => {
  const stock = product?.stock ?? 0;

  if (stock <= 0) {
    return {
      status: 'out',
      label: 'Out of stock',
      color: 'text-red-700',
      bg: 'bg-red-50 border border-red-200',
    };
  }

  if (isProductLowStock(product)) {
    return {
      status: 'low',
      label: `Low stock · ${stock}`,
      color: 'text-orange-700',
      bg: 'bg-orange-50 border border-orange-200',
    };
  }

  return null;
};

export const navigateToInventory = (productId, productName) => {
  localStorage.setItem('inventoryFilter', productName || productId);
  window.location.href = '/inventory';
};

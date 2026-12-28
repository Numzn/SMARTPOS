import { notify } from '../lib/notify';
import React, { useState, useEffect, useCallback } from 'react';
import { useOutletContext } from 'react-router-dom';
import { Download, Upload, Satellite, Smartphone, Plus, Package, CheckCircle2, Tag, AlertTriangle, Search, MoreHorizontal } from 'lucide-react';
import Modal from '../components/ui/Modal';
import { useIsPhone } from '../hooks/useMediaQuery';
import ProductImportModal from '../components/products/ProductImportModal';
import BulkRegisterModal from '../components/products/BulkRegisterModal';
import { productImportApi } from '../services/productImportService';
import ProductModal from '../components/ProductModal';
import PhoneScanPanel from '../components/products/PhoneScanPanel';
import { planScan, withBarcode } from '../utils/phoneScan';
import ProductsTable from '../components/ProductsTable';
import ItemCompositionModal from '../components/products/ItemCompositionModal';
import StatCard from '../components/ui/StatCard';
import { productApi, categoryApi, inventoryApi } from '../services/productService';
import {
  validateProductForm,
  filterProducts,
  getInitialProductData,
  getInventoryInfo,
  getStockStatus,
  navigateToInventory,
  getSavedProductFromResult
} from '../utils/productUtils';
import { recall, useKeptState } from '../lib/screenCache';
import PageLoading from '../components/ui/PageLoading';

const ProductsPage = () => {
  const zraOff = useOutletContext()?.zraStatus === 'off';
  const phone = useIsPhone();
  const [toolsOpen, setToolsOpen] = useState(false);
  const [products, setProducts] = useKeptState('products:list', []);
  const [categories, setCategories] = useKeptState('products:categories', []);
  const [inventory, setInventory] = useKeptState('products:inventory', []);
  const [searchTerm, setSearchTerm] = useState('');
  const [filterBy, setFilterBy] = useState('all');
  // Only a first visit waits, and for all of it: a list ahead of its stock would read as sold out.
  const [loading, setLoading] = useState(() => !(recall('products:list') && recall('products:inventory')));
  const [deleting, setDeleting] = useState(false);
  const [saving, setSaving] = useState(false);
  const [showAddModal, setShowAddModal] = useState(false);
  const [showEditModal, setShowEditModal] = useState(false);
  const [selectedProduct, setSelectedProduct] = useState(null);
  const [errors, setErrors] = useState({});
  const [productData, setProductData] = useState(getInitialProductData());
  const [compositionProduct, setCompositionProduct] = useState(null);

  const fetchProducts = async () => {
    try {
      const data = await productApi.fetchProducts();
      setProducts(data);
    } catch (error) {
      console.error('Error fetching products:', error);
    }
  };

  const fetchCategories = async () => {
    try {
      console.log('📋 Starting to fetch categories...');
      const data = await categoryApi.fetchCategories();
      console.log('Categories fetched:', data);
      setCategories(data);
      
      // If no categories exist, create some default ones
      if (!data || data.length === 0) {
        console.log('No categories found, creating default categories...');
        try {
          const createdCategories = await categoryApi.createDefaultCategories();
          if (createdCategories && createdCategories.length > 0) {
            setCategories(createdCategories);
            console.log('Default categories created successfully:', createdCategories);
          }
        } catch (createError) {
          console.error('Error creating default categories:', createError);
          // Set some fallback categories if creation fails
          setCategories([
            { id: 'temp-1', name: 'General', description: 'General products' },
            { id: 'temp-2', name: 'Food & Beverages', description: 'Food items and drinks' }
          ]);
        }
      }
    } catch (error) {
      console.error('Error fetching categories:', error);
      // Set fallback categories if fetch fails
      setCategories([
        { id: 'temp-1', name: 'General', description: 'General products' },
        { id: 'temp-2', name: 'Food & Beverages', description: 'Food items and drinks' }
      ]);
    }
  };

  const fetchInventoryOverview = async () => {
    try {
      const data = await inventoryApi.fetchInventoryOverview();
      setInventory(data);
    } catch (error) {
      console.error('Error fetching inventory:', error);
    }
  };

  // Stock comes from the inventory overview, so a change to the catalogue refreshes both.
  const refreshCatalog = () => Promise.all([fetchProducts(), fetchInventoryOverview()]);

  const loadInitialData = useCallback(async () => {
    try {
      await Promise.all([
        fetchProducts(),
        fetchCategories(),
        fetchInventoryOverview()
      ]);
    } catch (error) {
      console.error('Error loading initial data:', error);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    loadInitialData();
  }, [loadInitialData]);

  const [addedName, setAddedName] = useState('');

  const validateForm = (isEdit = false) => {
    const newErrors = validateProductForm(productData, { zraOff, isEdit });
    setErrors(newErrors);
    return Object.keys(newErrors).length === 0;
  };

  const handleCreateProduct = async (addAnother = false) => {
    if (!validateForm()) return;

    setSaving(true);
    setAddedName('');
    try {
      const result = await productApi.createProduct(productData);
      if (addAnother) {
        // The category and tax type usually repeat from one product to the next.
        setProductData({ ...getInitialProductData(), categoryId: productData.categoryId, taxType: productData.taxType });
        setErrors({});
        setAddedName(productData.name.trim());
      } else {
        setShowAddModal(false);
        resetProductData();
      }
      refreshCatalog();
      const saved = getSavedProductFromResult(result);
      if (saved?.zraRegistrationStatus === 'FAILED') {
        notify(
          `Product saved, but ZRA registration failed: ${
            saved.zraRegistrationError || 'Unknown error'
          }. You can retry from the product list.`
        );
      }
    } catch (error) {
      console.error('Error creating product:', error);
      notify(`Error: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleUpdateProduct = async () => {
    if (!validateForm(true)) return;

    setSaving(true);
    try {
      const result = await productApi.updateProduct(selectedProduct.id, productData);
      setShowEditModal(false);
      setSelectedProduct(null);
      resetProductData();
      refreshCatalog();
      const saved = getSavedProductFromResult(result);
      if (saved?.zraRegistrationStatus === 'FAILED') {
        notify(
          `Product saved, but ZRA registration failed: ${
            saved.zraRegistrationError || 'Unknown error'
          }. You can retry from the product list.`
        );
      } else {
        notify(result.message || 'Product updated successfully!');
      }
    } catch (error) {
      console.error('Error updating product:', error);
      notify(`Error: ${error.message}`);
    } finally {
      setSaving(false);
    }
  };

  const handleDeleteProduct = async (productId) => {
    const productToDelete = products.find(p => p.id === productId);
    const productName = productToDelete ? productToDelete.name : 'this product';
    
    if (window.confirm(`Are you sure you want to delete "${productName}"? This action cannot be undone and will remove all related inventory and stock data.`)) {
      setDeleting(true);
      try {
        const result = await productApi.deleteProduct(productId);
        await refreshCatalog(); // Refresh the product list and its stock
        await fetchInventoryOverview(); // Refresh inventory overview
        notify(result.message || 'Product deleted successfully!');
      } catch (error) {
        console.error('Error deleting product:', error);
        
        // Provide more specific error messages
        if (error.message.includes('sales history')) {
          notify('Cannot delete this product because it has sales history. Consider marking it as inactive instead.');
        } else if (error.message.includes('existing references')) {
          notify('Cannot delete this product due to existing references. Please contact support if you need to remove this product.');
        } else {
          notify(`Error deleting product: ${error.message}`);
        }
      } finally {
        setDeleting(false);
      }
    }
  };

  const resetProductData = () => {
    setProductData(getInitialProductData());
    setErrors({});
  };

  const openEditModal = (product) => {
    setSelectedProduct(product);
    setProductData({
      name: product.name,
      sku: product.sku,
      barcode: product.barcode || '', // left out, saving would wipe it
      price: product.price.toString(),
      cost: product.cost ? product.cost.toString() : '',
      categoryId: product.categoryId,
      description: product.description || '',
      taxRate: product.taxRate ? product.taxRate.toString() : '16',
      isActive: product.isActive,
      // ZRA Compliance fields
      zraClassificationCode: product.zraClassificationCode || '',
      taxType: product.taxType || '',
      zraPackageUnit: product.zraPackageUnit || '',
      zraQuantityUnit: product.zraQuantityUnit || '',
      vatCategoryCode: product.vatCategoryCode || 'STANDARD',
      exciseTaxCode: product.exciseTaxCode || '',
      hasExpiry: product.hasExpiry || false,
      shelfLifeDays: product.shelfLifeDays ? product.shelfLifeDays.toString() : '',
      // Inventory fields
      minStockLevel: product.minStockLevel ? product.minStockLevel.toString() : '',
      initialQuantity: '' // Not applicable for edit
    });
    setShowEditModal(true);
  };

  // Barcodes from the phone, waiting to be used (see utils/phoneScan.js).
  const [phoneScanning, setPhoneScanning] = useState(false);
  const [scans, setScans] = useState([]);
  const [scanNote, setScanNote] = useState('');
  const addScan = useCallback((scan) => setScans((queue) => [...queue, scan]), []);

  useEffect(() => {
    // Not while saving: the form is about to be cleared.
    if (!scans.length || saving || loading) return;
    const [scan, ...rest] = scans;
    const plan = planScan(scan, { products, addOpen: showAddModal, editOpen: showEditModal, data: productData });
    if (plan.action === 'wait') {
      setScanNote(`Scanned ${scan.barcode}. Save or close this product first.`);
      return;
    }
    setScans(rest);
    if (plan.action === 'edit') {
      setShowAddModal(false);
      setErrors({});
      openEditModal(plan.product);
      setScanNote(`You already have ${plan.product.name}.`);
    } else if (plan.action === 'add' || plan.action === 'fill') {
      if (plan.action === 'add') {
        setErrors({});
        setAddedName('');
        setShowAddModal(true);
      }
      setProductData((data) => withBarcode(plan.action === 'add' ? getInitialProductData() : data, scan.barcode));
      setScanNote(`Barcode ${scan.barcode} scanned.`);
    }
  }, [scans, saving, loading, showAddModal, showEditModal, productData, products]);

  useEffect(() => {
    if (!showAddModal && !showEditModal) setScanNote('');
  }, [showAddModal, showEditModal]);

  // Utility functions using imported helpers
  const getInventoryInfoForProduct = (productId) => getInventoryInfo(inventory, productId);
  const getStockStatusForProduct = (productId) => getStockStatus(inventory, productId);

  const [showImportModal, setShowImportModal] = useState(false);
  const [showBulkRegisterModal, setShowBulkRegisterModal] = useState(false);
  const [exportError, setExportError] = useState('');

  // Cheap client-side count from the already-loaded product list, so the
  // toolbar button can show at a glance whether there's anything to do.
  const pendingRegistrationCount = products.filter(
    (p) => p.zraRegistrationStatus !== 'REGISTERED' && (p.zraClassificationCode || p.zraItemClassification)
  ).length;

  // Server-side export, which emits exactly the columns the importer accepts
  // so a catalogue can be exported, edited in a spreadsheet and fed back in.
  // The previous client-side helper produced a different shape that could not
  // be re-imported.
  const handleExport = async () => {
    setExportError('');
    try {
      await productImportApi.exportCsv();
    } catch (err) {
      setExportError(err.message || 'Export failed');
    }
  };

  // Enhanced filtering that includes inventory-based filters
  const getFilteredProducts = () => {
    let filtered = filterProducts(products, categories, searchTerm, filterBy);
    
    // Handle inventory-based filters
    if (filterBy === 'low-stock') {
      filtered = filtered.filter(product => {
        const inventoryInfo = getInventoryInfoForProduct(product.id);
        return inventoryInfo.lowStockAlert;
      });
    }
    if (filterBy === 'out-of-stock') {
      filtered = filtered.filter(product => {
        const inventoryInfo = getInventoryInfoForProduct(product.id);
        return inventoryInfo.currentStock === 0;
      });
    }
    
    return filtered;
  };

  const filteredProducts = getFilteredProducts();

  if (loading) {
    return <PageLoading />;
  }

  return (
    <div className="space-y-6 p-4 sm:p-6 max-md:p-0">
      {/* Header */}
      <div className="flex flex-col gap-3 sm:flex-row sm:justify-between sm:items-center">
        <div>
          <h1 className="text-2xl sm:text-3xl font-bold text-gray-900 max-md:hidden">Product Catalog</h1>
          <p className="text-gray-600 max-md:hidden">Manage your product information and pricing</p>
        </div>
        {/* On a phone the file tools move behind "⋯"; pairing a phone to scan is for a computer. */}
        {phone && (
          <div className="flex gap-2">
            <button onClick={() => { setAddedName(''); setShowAddModal(true); }} className="btn btn-primary flex-1 rounded-lg">
              <Plus className="w-4 h-4" strokeWidth={1.5} />
              Add product
            </button>
            <button onClick={() => setToolsOpen(true)} className="btn btn-secondary rounded-lg" aria-label="Import and export">
              <MoreHorizontal className="w-4 h-4" />
            </button>
          </div>
        )}
        <Modal open={phone && toolsOpen} onClose={() => setToolsOpen(false)} title="Products">
          <div className="space-y-2">
            {[
              ['Export to a spreadsheet', Download, handleExport],
              ['Import from a spreadsheet', Upload, () => setShowImportModal(true)],
              !zraOff && [`Register with ZRA (${pendingRegistrationCount} waiting)`, Satellite, () => setShowBulkRegisterModal(true)],
            ]
              .filter(Boolean)
              .map(([label, Icon, run]) => (
                <button
                  key={label}
                  type="button"
                  onClick={() => {
                    setToolsOpen(false);
                    run();
                  }}
                  className="btn btn-secondary w-full !justify-start rounded-lg"
                >
                  <Icon className="w-4 h-4" strokeWidth={1.5} />
                  {label}
                </button>
              ))}
          </div>
        </Modal>
        <div className="flex flex-wrap gap-2 max-md:hidden">
          <button onClick={handleExport} className="btn btn-secondary">
            <Download className="w-4 h-4" strokeWidth={1.5} />
            Export
          </button>
          <button onClick={() => setShowImportModal(true)} className="btn btn-secondary">
            <Upload className="w-4 h-4" strokeWidth={1.5} />
            Import
          </button>
          {!zraOff && (
            <button onClick={() => setShowBulkRegisterModal(true)} className="btn btn-secondary">
              <Satellite className="w-4 h-4" strokeWidth={1.5} />
              Register pending
              {pendingRegistrationCount > 0 && (
                <span className="inline-flex items-center justify-center px-1.5 py-0.5 text-xs font-semibold rounded-full bg-blue-100 text-blue-800">
                  {pendingRegistrationCount}
                </span>
              )}
            </button>
          )}
          <button onClick={() => setPhoneScanning(true)} disabled={phoneScanning} className="btn btn-secondary">
            <Smartphone className="w-4 h-4" strokeWidth={1.5} />
            Scan with phone
          </button>
          <button onClick={() => { setAddedName(''); setShowAddModal(true); }} className="btn btn-primary">
            <Plus className="w-4 h-4" strokeWidth={1.5} />
            Add Product
          </button>
        </div>
      </div>

      {phoneScanning && (
        <PhoneScanPanel
          onScan={addScan}
          onClose={() => {
            setPhoneScanning(false);
            setScans([]);
          }}
        />
      )}

      {/* Stats Cards: one line on a phone, so the list starts near the top */}
      {phone && (
        <p className="!mt-3 text-xs text-gray-500">
          {products.length} products · {products.filter((p) => getInventoryInfoForProduct(p.id).lowStockAlert).length} low on stock
        </p>
      )}
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3 max-md:hidden">
        <StatCard title="Total Products" value={products.length} icon={Package} mono />
        <StatCard
          title="Active Products"
          value={products.filter((p) => p.isActive).length}
          icon={CheckCircle2}
          mono
          tone="text-green-600"
        />
        <StatCard title="Categories" value={categories.length} icon={Tag} mono tone="text-blue-600" />
        <StatCard
          title="Low Stock Items"
          value={products.filter((p) => getInventoryInfoForProduct(p.id).lowStockAlert).length}
          icon={AlertTriangle}
          mono
          tone="text-orange-600"
        />
      </div>

      {/* Filters and Search */}
      <div className="panel max-md:!mt-2 max-md:border-0 max-md:bg-transparent max-md:shadow-none">
        <div className="panel-body flex flex-col md:flex-row gap-3 items-center max-md:flex-row max-md:gap-2 max-md:p-0">
          <div className="relative flex-1 w-full">
            <Search className="absolute left-2.5 top-1/2 -translate-y-1/2 w-3.5 h-3.5 text-gray-400" />
            <input
              type="text"
              placeholder="Search products…"
              value={searchTerm}
              onChange={(e) => setSearchTerm(e.target.value)}
              className="input-sys pl-8"
            />
          </div>
          <select
            value={filterBy}
            onChange={(e) => setFilterBy(e.target.value)}
            className="input-sys w-auto max-md:w-36 max-md:shrink-0"
          >
            <option value="all">All Products</option>
            <option value="active">Active Only</option>
            <option value="inactive">Inactive Only</option>
            <option value="low-stock">Low Stock</option>
            <option value="out-of-stock">Out of Stock</option>
          </select>
        </div>
      </div>

      {/* Products Table */}
      <ProductsTable
              products={filteredProducts}
              categories={categories}
              getInventoryInfo={getInventoryInfoForProduct}
              getStockStatus={getStockStatusForProduct}
              onEdit={openEditModal}
              onDelete={handleDeleteProduct}
              onComposition={setCompositionProduct}
              navigateToInventory={navigateToInventory}
            />

            <ItemCompositionModal
              open={Boolean(compositionProduct)}
              onClose={() => setCompositionProduct(null)}
              product={compositionProduct}
            />

            {exportError && (
              <div className="bg-red-50 border border-red-200 text-red-700 rounded-lg p-3 text-sm">
                {exportError}
              </div>
            )}

            <ProductImportModal
              show={showImportModal}
              onClose={() => setShowImportModal(false)}
              onImported={refreshCatalog}
            />

            <BulkRegisterModal
              show={showBulkRegisterModal}
              onClose={() => setShowBulkRegisterModal(false)}
              products={products}
              onDone={refreshCatalog}
            />

            {/* Add Product Modal */}
            <ProductModal
              showModal={showAddModal}
              setShowModal={setShowAddModal}
              isEdit={false}
              zraOff={zraOff}
              productData={productData}
              setProductData={setProductData}
              errors={errors}
              loading={saving}
              onSubmit={() => handleCreateProduct()}
              onSubmitAndAdd={() => handleCreateProduct(true)}
              addedName={addedName}
              notice={scanNote}
              categories={categories}
              getInventoryInfo={getInventoryInfoForProduct}
            />

            {/* Edit Product Modal */}
            <ProductModal
              showModal={showEditModal}
              setShowModal={setShowEditModal}
              isEdit={true}
              zraOff={zraOff}
              productData={productData}
              setProductData={setProductData}
              errors={errors}
              loading={saving}
              onSubmit={handleUpdateProduct}
              categories={categories}
              selectedProduct={selectedProduct}
              notice={scanNote}
              getInventoryInfo={getInventoryInfoForProduct}
            />
      {/* The list stays where it is while a delete runs, but cannot be pressed again. */}
      {deleting && (
        <div role="status" aria-label="Deleting" className="fixed inset-0 z-40 !mt-0 flex items-center justify-center bg-white/50">
          <div className="animate-spin rounded-full h-8 w-8 border-b-2 border-blue-600"></div>
        </div>
      )}
          </div>
        );
      };

      export default ProductsPage;

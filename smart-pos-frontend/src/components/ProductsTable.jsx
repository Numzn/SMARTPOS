import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import Modal from './ui/Modal';
import { useIsPhone } from '../hooks/useMediaQuery';
import { taxTypeFor, taxRateFor } from '../utils/tax';
import { Clock, BarChart2, Pencil, Puzzle, Trash2, MoreVertical, Boxes } from 'lucide-react';
import { getRegistrationStatusBadge } from '../utils/productUtils';

const ProductsTable = ({
  products,
  categories,
  getInventoryInfo,
  getStockStatus,
  onEdit,
  onDelete,
  onComposition,
  navigateToInventory
}) => {
  const phone = useIsPhone();
  const navigate = useNavigate();
  const [actionsFor, setActionsFor] = useState(null);

  if (phone) {
    const then = (action) => () => {
      action(actionsFor);
      setActionsFor(null);
    };
    const row = 'flex w-full items-center gap-3 py-3 text-left text-[15px]';

    return (
      <>
        <ul className="panel divide-y divide-gray-100 overflow-hidden rounded-xl">
          {products.map((product) => {
            const category = categories.find((cat) => cat.id === product.categoryId);
            const { currentStock, lowStockAlert } = getInventoryInfo(product.id);
            return (
              <li key={product.id} className="flex items-center">
                <button
                  type="button"
                  onClick={() => onEdit(product)}
                  className="flex min-w-0 flex-1 items-center gap-3 py-3 pl-3 text-left active:bg-gray-50"
                >
                  <span className="min-w-0 flex-1">
                    <span className="line-clamp-2 text-[15px] font-medium text-gray-900">{product.name}</span>
                    <span className="block truncate text-xs text-gray-500">
                      {category?.name || 'General'} ·{' '}
                      <span className={currentStock === 0 ? 'text-red-600' : lowStockAlert ? 'text-orange-600' : ''}>
                        {currentStock} in stock
                      </span>
                      {!product.isActive && ' · Inactive'}
                    </span>
                    {product.zraRequired !== false && product.zraRegistrationStatus !== 'REGISTERED' && (
                      <span className="block text-xs text-amber-700">Not registered with ZRA</span>
                    )}
                  </span>
                  <span className="whitespace-nowrap text-[15px] font-semibold text-gray-900">
                    K{product.price.toFixed(2)}
                  </span>
                </button>
                <button
                  type="button"
                  onClick={() => setActionsFor(product)}
                  aria-label={`More for ${product.name}`}
                  className="flex h-11 w-11 shrink-0 items-center justify-center text-gray-500"
                >
                  <MoreVertical className="h-4 w-4" />
                </button>
              </li>
            );
          })}
        </ul>
        {!products.length && <p className="py-10 text-center text-sm text-gray-500">No products match.</p>}

        <Modal open={Boolean(actionsFor)} onClose={() => setActionsFor(null)} title={actionsFor?.name}>
          <div className="divide-y divide-gray-100">
            <button type="button" className={row} onClick={then(onEdit)}>
              <Pencil className="h-5 w-5" strokeWidth={1.6} /> Edit
            </button>
            <button type="button" className={row} onClick={then(() => navigate('/inventory'))}>
              <Boxes className="h-5 w-5" strokeWidth={1.6} /> Stock
            </button>
            <button type="button" className={row} onClick={then(onComposition)}>
              <Puzzle className="h-5 w-5" strokeWidth={1.6} /> Composition
            </button>
            <button type="button" className={`${row} text-red-600`} onClick={then((product) => onDelete(product.id))}>
              <Trash2 className="h-5 w-5" strokeWidth={1.6} /> Delete
            </button>
          </div>
        </Modal>
      </>
    );
  }

  return (
    <div className="panel">
      <div className="panel-header">
        <h3 className="text-sm font-semibold text-gray-900">Product List</h3>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full">
          <thead className="bg-gray-50">
            <tr>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Product</th>
              <th className="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">SKU</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Price</th>
              <th className="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Category</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Stock</th>
              <th className="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">ZRA Status</th>
              <th className="hidden lg:table-cell px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Status</th>
              <th className="px-6 py-3 text-left text-xs font-medium text-gray-500 uppercase tracking-wider">Actions</th>
            </tr>
          </thead>
          <tbody className="bg-white divide-y divide-gray-200">
            {products.map((product) => {
              const category = categories.find(cat => cat.id === product.categoryId);
              const inventoryInfo = getInventoryInfo(product.id);
              const stockStatus = getStockStatus(product.id);
              
              return (
                <tr key={product.id} className="hover:bg-gray-50">
                  <td className="px-6 py-4 lg:whitespace-nowrap">
                    <div>
                      <div className="font-medium text-gray-900">{product.name}</div>
                      {/* Stands in for the ZRA column, which needs a wider screen */}
                      {product.zraRequired !== false && product.zraRegistrationStatus !== 'REGISTERED' && (
                        <div className="lg:hidden text-xs text-amber-700">Not registered with ZRA</div>
                      )}
                      <div className="text-sm text-gray-500">{product.description}</div>
                      {product.hasExpiry && (
                        <div className="text-xs text-orange-600 flex items-center gap-1">
                          <Clock className="w-3 h-3" strokeWidth={1.75} />
                          Expires in {product.shelfLifeDays} days
                        </div>
                      )}
                    </div>
                  </td>
                  <td className="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-gray-900">{product.sku}</td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div>
                      <div className="text-gray-900 font-medium">K{product.price.toFixed(2)}</div>
                      {product.cost && (
                        <div className="text-sm text-gray-500">Cost: K{product.cost.toFixed(2)}</div>
                      )}
                    </div>
                  </td>
                  <td className="hidden lg:table-cell px-6 py-4 whitespace-nowrap text-gray-900">
                    {category?.name || 'Unknown'}
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap">
                    <div className="flex items-center gap-2">
                      <span className={`font-medium ${
                        inventoryInfo.currentStock === 0 ? 'text-red-600' :
                        inventoryInfo.lowStockAlert ? 'text-yellow-600' :
                        'text-green-600'
                      }`}>
                        {inventoryInfo.currentStock}
                      </span>
                      <button
                        onClick={() => navigateToInventory(product.id, product.name)}
                        className="text-xs text-blue-600 hover:text-blue-800 inline-flex items-center gap-1"
                      >
                        <BarChart2 className="w-3 h-3" strokeWidth={1.75} />
                        View
                      </button>
                    </div>
                  </td>
                  <td className="hidden lg:table-cell px-6 py-4 whitespace-nowrap">
                    <div className="text-xs space-y-1">
                      {(() => {
                        if (product.zraRequired === false) {
                          return (
                            <span className="inline-flex px-2 py-1 rounded-full bg-amber-50 text-amber-800">ZRA off</span>
                          );
                        }
                        const reg = getRegistrationStatusBadge(product.zraRegistrationStatus);
                        return (
                          <div className="flex items-center gap-2">
                            <span className={`inline-flex px-2 py-1 rounded-full ${reg.className}`}>
                              {reg.label}
                            </span>
                            {product.zraRegistrationStatus === 'FAILED' && (
                              <button
                                type="button"
                                onClick={() => onEdit(product)}
                                className="text-blue-600 hover:text-blue-800 underline"
                              >
                                Retry
                              </button>
                            )}
                            {product.zraRegistrationStatus !== 'REGISTERED' &&
                              !product.zraClassificationCode &&
                              !product.zraItemClassification && (
                                <button
                                  type="button"
                                  onClick={() => onEdit(product)}
                                  className="text-blue-600 hover:text-blue-800 underline"
                                >
                                  Add classification code
                                </button>
                              )}
                          </div>
                        );
                      })()}
                      {product.zraRequired !== false && product.zraRegistrationError && (
                        <div className="text-red-600">{product.zraRegistrationError}</div>
                      )}
                      <div className="text-gray-500">
                        Tax: {taxTypeFor(product)} ({taxRateFor(taxTypeFor(product))}%)
                      </div>
                      {product.zraClassificationCode && (
                        <div className="text-gray-500">Class: {product.zraClassificationCode}</div>
                      )}
                    </div>
                  </td>
                  <td className="hidden lg:table-cell px-6 py-4 whitespace-nowrap">
                    <div className="space-y-1">
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${
                        product.isActive ? 'bg-green-100 text-green-800' : 'bg-red-100 text-red-800'
                      }`}>
                        {product.isActive ? 'Active' : 'Inactive'}
                      </span>
                      <span className={`inline-flex px-2 py-1 text-xs font-semibold rounded-full ${stockStatus.color}`}>
                        {stockStatus.label}
                      </span>
                    </div>
                  </td>
                  <td className="px-6 py-4 whitespace-nowrap text-sm font-medium">
                    <div className="flex gap-2">
                      <button
                        onClick={() => onEdit(product)}
                        className="btn btn-secondary !px-2.5 !py-1 !text-xs"
                      >
                        <Pencil className="w-3 h-3" strokeWidth={1.75} />
                        <span className="sr-only lg:not-sr-only">Edit</span>
                      </button>
                      <button
                        onClick={() => onComposition(product)}
                        className="btn btn-secondary !px-2.5 !py-1 !text-xs"
                      >
                        <Puzzle className="w-3 h-3" strokeWidth={1.75} />
                        <span className="sr-only lg:not-sr-only">Composition</span>
                      </button>
                      <button
                        onClick={() => onDelete(product.id)}
                        className="btn btn-secondary !px-2.5 !py-1 !text-xs !text-red-600 hover:!bg-red-50"
                      >
                        <Trash2 className="w-3 h-3" strokeWidth={1.75} />
                        <span className="sr-only lg:not-sr-only">Delete</span>
                      </button>
                    </div>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
};

export default ProductsTable;

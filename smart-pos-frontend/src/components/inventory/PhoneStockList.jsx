import { useState } from 'react';
import { Package, Plus, ChevronRight } from 'lucide-react';
import Modal from '../ui/Modal';

const ACTION = 'flex w-full items-center justify-center gap-2 rounded-lg border py-3 text-[15px] font-medium';

/** Stock on a phone: how many of each, and tapping one to adjust or receive it. */
const PhoneStockList = ({ items, products, getStockStatus, getExpiryStatus, onAdjust, onReceive }) => {
  const [item, setItem] = useState(null);
  const nameOf = (entry) => products.find((p) => p.id === entry.productId)?.name || 'Unknown Product';
  const then = (action) => () => {
    action(item);
    setItem(null);
  };

  if (!items.length) return <p className="py-10 text-center text-sm text-gray-500">No items match.</p>;

  return (
    <>
      <ul className="panel !mt-3 divide-y divide-gray-100 overflow-hidden rounded-xl">
        {items.map((entry) => {
          const status = getStockStatus(entry);
          const expiry = getExpiryStatus(entry);
          return (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => setItem(entry)}
                className="flex w-full items-center gap-3 px-3 py-3 text-left active:bg-gray-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="line-clamp-2 text-[15px] font-medium text-gray-900">{nameOf(entry)}</span>
                  <span className="mt-0.5 flex flex-wrap gap-1">
                    <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${status.color}`}>{status.label}</span>
                    {expiry && (
                      <span className={`rounded-full px-2 py-0.5 text-[11px] font-medium ${expiry.color}`}>{expiry.label}</span>
                    )}
                  </span>
                </span>
                <span className="text-right">
                  <span className="block text-lg font-semibold leading-tight text-gray-900">{entry.currentStock}</span>
                  <span className="block text-[11px] text-gray-500">in stock</span>
                </span>
                <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            </li>
          );
        })}
      </ul>

      <Modal open={Boolean(item)} onClose={() => setItem(null)} title={item ? nameOf(item) : ''}>
        {item && (
          <div className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              {[
                ['In stock', item.currentStock],
                ['Value', `K${item.totalValue.toFixed(2)}`],
                ['Minimum', item.minimumStock],
                ['Maximum', item.maximumStock],
                ['Reorder at', item.reorderPoint],
                ['Batches', item.batches?.length || 0],
              ].map(([label, value]) => (
                <div key={label}>
                  <dt className="text-xs text-gray-500">{label}</dt>
                  <dd className="font-medium text-gray-900">{value}</dd>
                </div>
              ))}
            </dl>
            <div className="space-y-2">
              <button type="button" onClick={then(onReceive)} className={`${ACTION} border-gray-900 bg-gray-900 text-white`}>
                <Package className="h-4 w-4" /> Receive stock
              </button>
              <button type="button" onClick={then(onAdjust)} className={`${ACTION} border-gray-300 text-gray-800`}>
                <Plus className="h-4 w-4" /> Adjust stock
              </button>
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};

export default PhoneStockList;

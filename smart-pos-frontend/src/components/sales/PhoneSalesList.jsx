import { useState } from 'react';
import { ChevronRight, FilePlus, Receipt, RotateCcw } from 'lucide-react';
import Modal from '../ui/Modal';
import { getSaleStatusBadge } from '../../api/salesApi';

const ACTION = 'flex w-full items-center justify-center gap-2 rounded-lg border py-3 text-[15px] font-medium';

/** Sales on a phone: a row per sale; tapping one shows its items and what can be done with it. */
const PhoneSalesList = ({
  sales,
  loading,
  formatMoney,
  formatDate,
  canViewReceipt,
  canRefund,
  canDebitNote,
  onReceipt,
  onRefund,
  onDebitNote,
}) => {
  const [sale, setSale] = useState(null);
  const then = (action) => () => {
    action(sale);
    setSale(null);
  };

  if (loading) return <p className="py-10 text-center text-sm text-gray-500">Loading sales…</p>;
  if (!sales.length) {
    return <p className="py-10 text-center text-sm text-gray-500">No sales match your search or filter.</p>;
  }

  return (
    <>
      <ul className="panel divide-y divide-gray-100 overflow-hidden rounded-xl">
        {sales.map((entry) => {
          const badge = getSaleStatusBadge(entry.status);
          return (
            <li key={entry.id}>
              <button
                type="button"
                onClick={() => setSale(entry)}
                className="flex w-full items-center gap-3 px-3 py-3 text-left active:bg-gray-50"
              >
                <span className="min-w-0 flex-1">
                  <span className="block text-[15px] font-semibold text-gray-900">{formatMoney(entry.total)}</span>
                  <span className="block truncate text-xs text-gray-500">
                    {formatDate(entry.createdAt)} · {entry.rcptNo || 'No receipt'}
                  </span>
                </span>
                <span className={`rounded-full px-2 py-0.5 text-xs font-medium ${badge.className}`}>{badge.label}</span>
                <ChevronRight className="h-4 w-4 shrink-0 text-gray-400" />
              </button>
            </li>
          );
        })}
      </ul>

      <Modal
        open={Boolean(sale)}
        onClose={() => setSale(null)}
        title={sale ? formatMoney(sale.total) : ''}
        description={
          sale
            ? `${sale.rcptNo || 'No receipt'} · ${formatDate(sale.createdAt)} · ${sale.user?.name || sale.user?.email || ''}`
            : ''
        }
      >
        {sale && (
          <div className="space-y-4">
            <ul className="divide-y divide-gray-100 text-sm">
              {(sale.saleItems || []).map((item) => (
                <li key={item.id} className="flex justify-between gap-4 py-2">
                  <span className="text-gray-700">
                    {item.product?.name || item.productId} × {item.quantity}
                  </span>
                  <span className="whitespace-nowrap font-medium text-gray-900">{formatMoney(item.total)}</span>
                </li>
              ))}
            </ul>
            <div className="space-y-2">
              {canViewReceipt(sale) && (
                <button type="button" onClick={then(onReceipt)} className={`${ACTION} border-gray-900 bg-gray-900 text-white`}>
                  <Receipt className="h-4 w-4" /> Receipt
                </button>
              )}
              {canRefund(sale) && (
                <button type="button" onClick={then(onRefund)} className={`${ACTION} border-red-200 text-red-700`}>
                  <RotateCcw className="h-4 w-4" /> Refund
                </button>
              )}
              {canDebitNote(sale) && (
                <button type="button" onClick={then(onDebitNote)} className={`${ACTION} border-amber-200 text-amber-700`}>
                  <FilePlus className="h-4 w-4" /> Debit note
                </button>
              )}
            </div>
          </div>
        )}
      </Modal>
    </>
  );
};

export default PhoneSalesList;

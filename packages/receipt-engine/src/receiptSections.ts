import { formatCurrency } from './formatCurrency';
import type { ReceiptViewModel } from './types';

export function copyLabel(vm: ReceiptViewModel): string | null {
  if (!vm.receiptMeta.isCopy) return null;
  const n = vm.receiptMeta.reprintCount;
  return n > 1 ? `COPY #${n}` : 'COPY';
}

export function receiptTitle(vm: ReceiptViewModel): string {
  // Never call a document that did not go to ZRA a tax invoice.
  if (vm.fiscal.notZra) {
    if (vm.receiptMeta.receiptType === 'CREDIT_NOTE') return 'REFUND RECEIPT';
    if (vm.receiptMeta.receiptType === 'DEBIT_NOTE') return 'ADDITIONAL CHARGE';
    return 'SALES RECEIPT';
  }
  switch (vm.receiptMeta.receiptType) {
    case 'CREDIT_NOTE':
      return 'CREDIT NOTE';
    case 'DEBIT_NOTE':
      return 'DEBIT NOTE';
    case 'PROFORMA':
      return 'PROFORMA INVOICE';
    case 'PURCHASE':
      return 'PURCHASE INVOICE';
    default:
      return 'TAX INVOICE';
  }
}

export function formatPaymentMethod(method: string): string {
  const map: Record<string, string> = {
    CASH: 'CASH',
    CARD: 'CARD',
    MOBILE: 'MOBILE MONEY',
    BANK: 'BANK TRANSFER',
    CREDIT: 'CREDIT',
  };
  return map[method.toUpperCase()] ?? method;
}

export function lineItemColumns(vm: ReceiptViewModel) {
  return vm.items.map((item) => ({
    name: item.name,
    qty: String(item.qty),
    price: formatCurrency(item.unitPrice),
    total: formatCurrency(item.lineTotal),
  }));
}

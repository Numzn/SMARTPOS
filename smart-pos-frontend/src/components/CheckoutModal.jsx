import React, { useState, useEffect, useMemo, useRef } from 'react';
import {
  X,
  Banknote,
  CreditCard,
  Smartphone,
  Landmark,
  CheckCircle2,
  AlertTriangle,
  Loader2,
  Printer,
  ArrowRight,
  ArrowLeft,
} from 'lucide-react';
import { checkoutSale, submitToZRA, mapPaymentMethod } from '../api/cashierApi';
import { fetchReceipt } from '../api/receiptsApi';
import { routeReceiptPrint } from '../lib/printReceipt';
import { ReceiptRenderer } from '@smartpos/receipt-engine/react';
import { useAuth } from '../contexts/AuthContext';
import { getConnectivity } from '../lib/connectivity';
import { calculateCartTotals, formatZmw, quickCashAmounts } from '../utils/cartTotals';
import { isPhoneScreen, useIsPhone } from '../hooks/useMediaQuery';
import { useBackToClose } from '../hooks/useBackToClose';
import { customerApi } from '../services/customerService';
import { whyNoTill } from '../lib/tillWords';
import SupervisorApprovalModal from './cashier/modern/SupervisorApprovalModal';

const PAYMENT_METHODS = [
  { id: 'cash', label: 'Cash', shortcut: '1', icon: Banknote, hint: 'Physical cash payment' },
  { id: 'card', label: 'Card', shortcut: '2', icon: CreditCard, hint: 'Credit / debit card' },
  { id: 'mobile', label: 'Mobile', shortcut: '3', icon: Smartphone, hint: 'MTN / Airtel money' },
  { id: 'bank', label: 'Bank', shortcut: '4', icon: Landmark, hint: 'Direct bank transfer' },
];

const STEP = {
  METHOD: 1,
  DETAILS: 2,
  CONFIRM: 3,
  RECEIPT: 4,
};

const formatCurrency = formatZmw;

const CheckoutModal = ({
  cart = [],
  cartTotals: cartTotalsProp,
  tillSessionId = null,
  onClose,
  onSuccess,
  usingMockData = false,
  awaitCartSync,
  onNoTill,
}) => {
  const { user } = useAuth();

  const totals = useMemo(
    () => cartTotalsProp ?? calculateCartTotals(cart),
    [cart, cartTotalsProp]
  );

  const [step, setStep] = useState(STEP.METHOD);
  const [paymentMethod, setPaymentMethod] = useState('cash');
  const [cashReceived, setCashReceived] = useState('');
  const [cardLast4, setCardLast4] = useState('');
  const [mobileNumber, setMobileNumber] = useState('');
  const [customerInfo, setCustomerInfo] = useState({ name: '', phone: '', tpin: '' });
  const [customerId, setCustomerId] = useState(null);
  const [customerQuery, setCustomerQuery] = useState('');
  const [customerResults, setCustomerResults] = useState([]);
  const [customerSearchOpen, setCustomerSearchOpen] = useState(false);
  const [error, setError] = useState(null);
  // The sale was refused because this person is no longer on a till: say so, and offer the way back to one.
  const [noTill, setNoTill] = useState(false);
  const [submitting, setSubmitting] = useState(false);
  const [zraState, setZraState] = useState('idle'); // idle | submitting | submitted | failed
  const [zraReceipt, setZraReceipt] = useState(null);
  const [saleId, setSaleId] = useState(null);
  const [receiptVm, setReceiptVm] = useState(null);
  const [receiptLoading, setReceiptLoading] = useState(false);
  const [receiptFormat, setReceiptFormat] = useState('thermal');
  // Discount-approval step-up (POS Control Phase 1) — set to true when the
  // backend reports the order-level discount needs supervisor sign-off.
  const [discountApprovalNeeded, setDiscountApprovalNeeded] = useState(false);
  const [discountApprovalId, setDiscountApprovalId] = useState(null);

  // On a phone the optional customer fields stay folded until asked for.
  const phone = useIsPhone();
  const [customerOpen, setCustomerOpen] = useState(false);
  const detailRef = useRef(null);
  // The very first print of a completed sale is the original tax invoice, not
  // a reprint — only the printer button's second-and-later click for the same
  // sale is a genuine reprint (which VSDC/audit expects to show a COPY banner).
  const hasPrintedRef = useRef(false);

  const change = useMemo(() => {
    if (paymentMethod !== 'cash') return 0;
    const received = parseFloat(cashReceived);
    if (Number.isNaN(received)) return 0;
    return Math.max(0, received - totals.total);
  }, [paymentMethod, cashReceived, totals.total]);

  const canAdvanceFromDetails = useMemo(() => {
    switch (paymentMethod) {
      case 'cash':
        return parseFloat(cashReceived) >= totals.total;
      case 'card':
        return /^\d{4}$/.test(cardLast4);
      case 'mobile':
        return /^\d{9,15}$/.test(mobileNumber.replace(/\s/g, ''));
      case 'bank':
        return true;
      default:
        return false;
    }
  }, [paymentMethod, cashReceived, cardLast4, mobileNumber, totals.total]);

  // Keyboard shortcuts: ESC close, 1-4 method select on first step
  useEffect(() => {
    const handler = (e) => {
      if (e.key === 'Escape' && step !== STEP.RECEIPT) {
        onClose?.();
      }
      if (step === STEP.METHOD) {
        const match = PAYMENT_METHODS.find((m) => m.shortcut === e.key);
        if (match) setPaymentMethod(match.id);
      }
    };
    window.addEventListener('keydown', handler);
    return () => window.removeEventListener('keydown', handler);
  }, [step, onClose]);

  // Auto-focus first input on details step. Not for cash on a phone: the keyboard
  // would cover the quick amounts.
  useEffect(() => {
    if (step === STEP.DETAILS && detailRef.current && !(isPhoneScreen() && paymentMethod === 'cash')) {
      detailRef.current.focus();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [step]);

  // Debounced customer search — only queries while the picker is open and
  // there's a non-empty term; selecting a result closes it (see selectCustomer).
  useEffect(() => {
    if (!customerSearchOpen || !customerQuery.trim()) {
      setCustomerResults([]);
      return;
    }
    const timeout = setTimeout(async () => {
      try {
        const results = await customerApi.fetchCustomers(customerQuery.trim());
        setCustomerResults(results);
      } catch (e) {
        console.error('Customer search failed:', e);
      }
    }, 300);
    return () => clearTimeout(timeout);
  }, [customerQuery, customerSearchOpen]);

  const selectCustomer = (customer) => {
    setCustomerId(customer.id);
    setCustomerInfo({ name: customer.name, phone: customer.phone || '', tpin: customer.tpin || '' });
    setCustomerQuery(customer.name);
    setCustomerSearchOpen(false);
    setCustomerResults([]);
  };

  const clearSelectedCustomer = () => {
    setCustomerId(null);
    setCustomerQuery('');
  };

  const goNext = () => {
    setError(null);
    if (step === STEP.METHOD) {
      setStep(STEP.DETAILS);
      return;
    }
    if (step === STEP.DETAILS) {
      if (!canAdvanceFromDetails) {
        setError(
          paymentMethod === 'cash'
            ? `Insufficient cash. Need ${formatCurrency(totals.total)}.`
            : 'Please complete the payment details.'
        );
        return;
      }
      setStep(STEP.CONFIRM);
      return;
    }
  };

  const goBack = () => {
    setError(null);
    if (step === STEP.DETAILS) setStep(STEP.METHOD);
    else if (step === STEP.CONFIRM) setStep(STEP.DETAILS);
  };

  const loadReceipt = async (id) => {
    setReceiptLoading(true);
    try {
      const vm = await fetchReceipt('sales', id);
      setReceiptVm(vm);
    } catch (e) {
      console.error('Failed to load receipt:', e);
    } finally {
      setReceiptLoading(false);
    }
  };

  const handlePrintReceipt = async () => {
    if (!saleId || usingMockData) {
      window.print();
      return;
    }
    try {
      const vm = await fetchReceipt('sales', saleId, { reprint: hasPrintedRef.current });
      hasPrintedRef.current = true;
      setReceiptVm(vm);
      if (vm) {
        await routeReceiptPrint(vm);
      } else {
        setTimeout(() => window.print(), 100);
      }
    } catch (e) {
      console.error('Reprint failed:', e);
      window.print();
    }
  };

  /**
   * overrideDiscountApprovalId is passed explicitly (not read from state)
   * when retrying immediately after handleDiscountApproved — React state
   * updates aren't synchronous, so reading `discountApprovalId` here right
   * after setDiscountApprovalId() would still see the stale (null) value.
   */
  const submitSale = async (overrideDiscountApprovalId) => {
    if (!user?.id) {
      setError('You must be logged in to complete a sale.');
      return;
    }
    // Server already known to be unreachable: nothing has been sent, so this is
    // safe to retry. (Completing a sale still needs the server; see
    // docs/OFFLINE_DESIGN_PROPOSAL.md for the offline roadmap.)
    if (getConnectivity().status === 'OFFLINE') {
      setError("Can't reach the server, so this sale was not sent. Check the connection, then try again. Your cart is kept.");
      return;
    }
    setSubmitting(true);
    setError(null);
    setNoTill(false);
    try {
      // The cashier's cart can legitimately be a few scans ahead of the
      // till-lock session's server-committed lines (see useScanPipeline's
      // background sync) — checkout is the one point that must be caught up
      // before submitting, or the server's tamper check rejects a perfectly
      // legitimate cart as "stale or tampered." Near-instant in normal
      // operation; only waits meaningfully if the backend is unreachable.
      if (awaitCartSync) {
        const settled = await awaitCartSync();
        if (!settled) {
          setError('Still syncing the last few scanned items — please wait a moment and try again.');
          setSubmitting(false);
          return;
        }
      }

      const payload = {
        userId: user.id,
        items: cart.map((item) => ({
          productId: item.id,
          quantity: item.quantity,
          price: item.price,
        })),
        paymentMethod: mapPaymentMethod(paymentMethod),
        tax: totals.vat,
        discount: totals.discount,
        customerId,
        customerInfo,
        paymentDetails: {
          method: paymentMethod,
          cashReceived: paymentMethod === 'cash' ? parseFloat(cashReceived) : null,
          change: paymentMethod === 'cash' ? change : null,
          cardLast4: paymentMethod === 'card' ? cardLast4 : null,
          mobileNumber: paymentMethod === 'mobile' ? mobileNumber : null,
        },
        tillSessionId,
        discountApprovalId:
          typeof overrideDiscountApprovalId === 'string' ? overrideDiscountApprovalId : discountApprovalId,
      };

      if (usingMockData) {
        setZraState('submitted');
        setZraReceipt('MOCK');
        setSaleId('mock-sale');
        setStep(STEP.RECEIPT);
        return;
      }

      setZraState('submitting');
      const result = await checkoutSale(payload);
      setSaleId(result.sale?.id);
      hasPrintedRef.current = false;

      if (result.fiscal?.success) {
        setZraReceipt(result.fiscal.rcptNo || result.fiscal.receiptNumber || 'OK');
        setZraState('submitted');
        setStep(STEP.RECEIPT);
        if (result.sale?.id) {
          await loadReceipt(result.sale.id);
        }
      } else {
        setZraState('failed');
        setError(result.fiscal?.error || 'Fiscal submission failed');
      }
    } catch (err) {
      console.error('Payment processing failed:', err);
      if (err.data?.code === 'APPROVAL_REQUIRED') {
        // The cart discount is over the threshold — collect a supervisor
        // approval ticket, then retry with discountApprovalId attached.
        setDiscountApprovalNeeded(true);
        return;
      }
      if (err.data?.code === 'NOT_ON_A_TILL') {
        // Refused before anything was recorded: there is no drawer for this money to go into.
        setZraState('idle');
        setNoTill(true);
        setError(`${whyNoTill(err.data.details)} This sale was not saved. Your basket is kept.`);
        return;
      }
      if (err.kind === 'network') {
        // The link dropped while the sale was in flight. The server may or may not
        // have recorded it, and there is no sale-level idempotency key yet, so a
        // blind retry could charge the customer twice.
        setZraState('failed');
        setError(
          'The connection dropped while this sale was being sent, so we cannot tell whether it went through. ' +
            'Do NOT charge the customer again yet: open Sales and check whether this sale is listed first.'
        );
        return;
      }
      if (err.data?.sale?.id) {
        setSaleId(err.data.sale.id);
        setZraState('failed');
      }
      if (err.data?.code === 'ZRA_NOT_CONFIGURED') {
        // Nothing was recorded: the server refuses before it reserves any stock.
        setZraState('failed');
        setError(
          'This business has not set up its ZRA tax device yet, so it cannot sell. No sale was recorded. ' +
            'Ask an administrator to set it up under ZRA Sync, "Your ZRA tax device".'
        );
        return;
      }
      setError(
        err.status === 409 || err.data?.code === 'PRODUCTS_NOT_REGISTERED'
          ? err.message || err.data?.error || 'One or more items are not registered with ZRA.'
          : err.message || err.data?.error || 'Payment processing failed. Please try again.'
      );
    } finally {
      setSubmitting(false);
    }
  };

  const retryFiscal = async () => {
    if (!saleId || usingMockData) return;
    setSubmitting(true);
    setError(null);
    setZraState('submitting');
    try {
      const result = await submitToZRA(saleId);
      const rcpt = result.zraResponse?.rcptNo || result.sale?.rcptNo || result.receiptNumber;
      if (rcpt) {
        setZraReceipt(rcpt);
        setZraState('submitted');
        setStep(STEP.RECEIPT);
        await loadReceipt(saleId);
      } else {
        setZraState('failed');
        setError('Fiscal retry did not return a receipt number');
      }
    } catch (err) {
      setZraState('failed');
      setError(err.message || 'Fiscal retry failed');
    } finally {
      setSubmitting(false);
    }
  };

  const handleComplete = () => {
    onSuccess?.(saleId);
    onClose?.();
  };

  const handleDiscountApproved = ({ approvalId }) => {
    setDiscountApprovalId(approvalId);
    setDiscountApprovalNeeded(false);
    // Retry immediately rather than making the cashier click "Complete
    // payment" a second time — approvalId is passed explicitly since the
    // state update above hasn't been applied yet at this point.
    submitSale(approvalId);
  };

  // The phone's back button goes back a step, never out of a payment in progress.
  useBackToClose(true, () => {
    if (submitting) return;
    if (step === STEP.RECEIPT) handleComplete();
    else if (step === STEP.METHOD) onClose?.();
    else goBack();
  });

  const renderStepDots = () => (
    <div className="flex items-center gap-1.5">
      {[STEP.METHOD, STEP.DETAILS, STEP.CONFIRM].map((s) => (
        <span
          key={s}
          className={`h-1.5 w-6 rounded-full ${
            step >= s ? 'bg-gray-800' : 'bg-gray-300'
          }`}
        />
      ))}
    </div>
  );

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/50 p-4 max-md:p-0">
      <div className="w-full max-w-2xl panel bg-white overflow-hidden max-md:animate-sheet-up motion-reduce:!animate-none max-md:flex max-md:h-full max-md:max-w-none max-md:flex-col max-md:rounded-none max-md:border-0 max-md:pt-[env(safe-area-inset-top)]">
        {/* Header */}
        <div className="panel-header flex items-center justify-between">
          <div>
            <h2 className="text-sm font-semibold text-gray-900">
              {step === STEP.RECEIPT ? 'Sale completed' : 'Checkout'}
            </h2>
            <p className="text-[11px] text-gray-500 mt-0.5">
              {cart.length} {cart.length === 1 ? 'line' : 'lines'} · Total{' '}
              <span className="font-mono font-medium text-gray-700">
                {formatCurrency(totals.total)}
              </span>
            </p>
          </div>
          <div className="flex items-center gap-3">
            {step !== STEP.RECEIPT && renderStepDots()}
            <button
              type="button"
              // After the sale, closing has to clear the sold cart, the same as "New sale".
              onClick={step === STEP.RECEIPT ? handleComplete : onClose}
              className="btn-ghost p-1.5"
              disabled={submitting}
              aria-label="Close"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        <div className="panel-body space-y-4 max-h-[70vh] overflow-y-auto max-md:max-h-none max-md:flex-1">
          {error && (
            <div className="flex items-start gap-2 border border-red-200 bg-red-50 text-red-800 text-xs p-2 rounded">
              <AlertTriangle className="w-4 h-4 mt-0.5 shrink-0" />
              <div className="flex-1">
                <span>{error}</span>
                {noTill && (
                  <button type="button" onClick={onNoTill} className="mt-2 block font-semibold underline max-md:min-h-[44px]">
                    Choose a till
                  </button>
                )}
                {zraState === 'failed' && saleId && !usingMockData && (
                  <button
                    type="button"
                    onClick={retryFiscal}
                    disabled={submitting}
                    className="mt-2 block text-left underline font-medium"
                  >
                    Retry fiscal submission
                  </button>
                )}
              </div>
            </div>
          )}

          {/* STEP 1 — METHOD */}
          {step === STEP.METHOD && (
            <div className="space-y-4">
              <div>
                <div className="label-sys">Select payment method</div>
                <div className="grid grid-cols-2 gap-2">
                  {PAYMENT_METHODS.map((m) => {
                    const Icon = m.icon;
                    const active = paymentMethod === m.id;
                    return (
                      <button
                        key={m.id}
                        type="button"
                        onClick={() => setPaymentMethod(m.id)}
                        className={`flex items-start gap-3 p-3 rounded border text-left transition-colors ${
                          active
                            ? 'border-gray-800 bg-gray-50'
                            : 'border-surface-border bg-white hover:border-gray-400'
                        }`}
                      >
                        <Icon className="w-4 h-4 mt-0.5 text-gray-700" strokeWidth={1.5} />
                        <div className="flex-1">
                          <div className="flex items-center gap-2">
                            <span className="text-sm font-medium text-gray-900">{m.label}</span>
                            <kbd className="text-[10px] font-mono px-1.5 py-0.5 border border-surface-border rounded text-gray-500 max-md:hidden">
                              {m.shortcut}
                            </kbd>
                          </div>
                          <div className="text-[11px] text-gray-500 mt-0.5">{m.hint}</div>
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {phone && !customerOpen && !customerId && !customerInfo.name && !customerInfo.phone && !customerInfo.tpin ? (
                <button
                  type="button"
                  onClick={() => setCustomerOpen(true)}
                  className="w-full rounded-lg border border-dashed border-gray-300 py-3 text-sm text-gray-700"
                >
                  + Add customer (optional)
                </button>
              ) : (
              <div>
                <div className="label-sys">Customer (optional)</div>
                <div className="relative mb-2">
                  {customerId ? (
                    <div className="flex items-center justify-between input-sys bg-gray-50">
                      <span className="text-sm text-gray-800">{customerInfo.name} — on file</span>
                      <button
                        type="button"
                        onClick={clearSelectedCustomer}
                        className="text-gray-400 hover:text-gray-600 text-xs"
                        aria-label="Clear selected customer"
                      >
                        ✕
                      </button>
                    </div>
                  ) : (
                    <input
                      type="text"
                      placeholder="Search existing customer..."
                      value={customerQuery}
                      onChange={(e) => {
                        setCustomerQuery(e.target.value);
                        setCustomerSearchOpen(true);
                      }}
                      onFocus={() => setCustomerSearchOpen(true)}
                      onBlur={() => setTimeout(() => setCustomerSearchOpen(false), 150)}
                      className="input-sys"
                    />
                  )}
                  {customerSearchOpen && customerResults.length > 0 && (
                    <div className="absolute z-10 mt-1 w-full bg-white border border-surface-border rounded shadow-lg max-h-40 overflow-y-auto">
                      {customerResults.map((c) => (
                        <button
                          key={c.id}
                          type="button"
                          onMouseDown={() => selectCustomer(c)}
                          className="w-full text-left px-3 py-2 text-sm hover:bg-gray-50 flex justify-between"
                        >
                          <span className="text-gray-900">{c.name}</span>
                          <span className="text-gray-400">{c.phone || c.tpin || ''}</span>
                        </button>
                      ))}
                    </div>
                  )}
                </div>
                <div className="grid grid-cols-2 gap-2">
                  <input
                    type="text"
                    placeholder="Name"
                    value={customerInfo.name}
                    onChange={(e) =>
                      setCustomerInfo({ ...customerInfo, name: e.target.value })
                    }
                    className="input-sys"
                  />
                  <input
                    type="tel"
                    placeholder="Phone"
                    value={customerInfo.phone}
                    onChange={(e) =>
                      setCustomerInfo({ ...customerInfo, phone: e.target.value })
                    }
                    className="input-sys"
                  />
                </div>
                <input
                  type="text"
                  placeholder="Customer TPIN (B2B, optional)"
                  value={customerInfo.tpin}
                  onChange={(e) =>
                    setCustomerInfo({ ...customerInfo, tpin: e.target.value })
                  }
                  className="input-sys mt-2 font-mono text-xs"
                />
              </div>
              )}
            </div>
          )}

          {/* STEP 2 — DETAILS */}
          {step === STEP.DETAILS && (
            <div className="space-y-4">
              {phone && (
                <div className="rounded-xl bg-gray-50 py-4 text-center">
                  <p className="text-xs uppercase tracking-wide text-gray-500">Amount due</p>
                  <p className="text-3xl font-semibold text-gray-900">{formatCurrency(totals.total)}</p>
                </div>
              )}
              <div className="text-xs text-gray-500 max-md:hidden">
                Paying by <span className="font-medium text-gray-700">
                  {PAYMENT_METHODS.find((m) => m.id === paymentMethod)?.label}
                </span>
                {' · '}
                <span className="font-mono">{formatCurrency(totals.total)}</span>
              </div>

              {paymentMethod === 'cash' && (
                <div className="space-y-3">
                  <div>
                    <label className="label-sys" htmlFor="checkoutmodal-f1">Cash received</label>
                    {phone && (
                      <div className="mb-2 grid grid-cols-4 gap-2">
                        {quickCashAmounts(totals.total).map((amount, index) => (
                          <button
                            key={amount}
                            type="button"
                            onClick={() => setCashReceived(amount.toFixed(2))}
                            className="rounded-lg border border-gray-300 py-3 text-sm font-medium text-gray-800"
                          >
                            {index === 0 ? 'Exact' : `K${amount}`}
                          </button>
                        ))}
                      </div>
                    )}
                    <input id="checkoutmodal-f1"
                      ref={detailRef}
                      inputMode="decimal"
                      type="number"
                      step="0.01"
                      min="0"
                      placeholder="0.00"
                      value={cashReceived}
                      onChange={(e) => setCashReceived(e.target.value)}
                      className="input-sys font-mono"
                    />
                  </div>
                  <div className="flex justify-between text-sm border-t border-surface-border pt-3 max-md:text-lg">
                    <span className="text-gray-600">Change due</span>
                    <span
                      className={`font-mono font-medium ${
                        change > 0 ? 'text-emerald-700' : 'text-gray-900'
                      }`}
                    >
                      {formatCurrency(change)}
                    </span>
                  </div>
                </div>
              )}

              {paymentMethod === 'card' && (
                <div>
                  <label className="label-sys" htmlFor="checkoutmodal-f2">Card last 4 digits</label>
                  <input id="checkoutmodal-f2"
                    ref={detailRef}
                    type="text"
                    inputMode="numeric"
                    maxLength={4}
                    placeholder="1234"
                    value={cardLast4}
                    onChange={(e) => setCardLast4(e.target.value.replace(/\D/g, ''))}
                    className="input-sys font-mono tracking-widest"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    For receipt reference only. Full PAN is captured by the card terminal.
                  </p>
                </div>
              )}

              {paymentMethod === 'mobile' && (
                <div>
                  <label className="label-sys" htmlFor="checkoutmodal-f3">Mobile money number</label>
                  <input id="checkoutmodal-f3"
                    ref={detailRef}
                    type="tel"
                    placeholder="0976 123 456"
                    value={mobileNumber}
                    onChange={(e) => setMobileNumber(e.target.value)}
                    className="input-sys font-mono"
                  />
                </div>
              )}

              {paymentMethod === 'bank' && (
                <div className="border border-surface-border bg-gray-50 rounded p-3 text-xs text-gray-600">
                  Confirm bank transfer is received before completing the sale.
                </div>
              )}
            </div>
          )}

          {/* STEP 3 — CONFIRM */}
          {step === STEP.CONFIRM && (
            <div className="space-y-4">
              <div className="border border-surface-border rounded">
                <div className="px-3 py-2 border-b border-surface-border text-[11px] font-medium uppercase tracking-wide text-gray-500 bg-gray-50">
                  Items
                </div>
                <ul className="divide-y divide-surface-border">
                  {cart.map((item) => (
                    <li
                      key={item.id}
                      className="flex justify-between px-3 py-1.5 text-xs"
                    >
                      <span className="text-gray-700">
                        {item.name} × {item.quantity}
                      </span>
                      <span className="font-mono text-gray-900">
                        {formatCurrency(item.price * item.quantity)}
                      </span>
                    </li>
                  ))}
                </ul>
              </div>

              <div className="border border-surface-border rounded p-3 space-y-1 text-xs">
                <div className="flex justify-between">
                  <span className="text-gray-500">Subtotal</span>
                  <span className="font-mono">{formatCurrency(totals.subtotal)}</span>
                </div>
                {totals.discount > 0 && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Discount</span>
                    <span className="font-mono text-emerald-700">
                      -{formatCurrency(totals.discount)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between">
                  <span className="text-gray-500">VAT</span>
                  <span className="font-mono">{formatCurrency(totals.vat)}</span>
                </div>
                <div className="flex justify-between border-t border-surface-border pt-1 mt-1">
                  <span className="font-medium text-gray-900">Total</span>
                  <span className="font-mono font-semibold text-gray-900">
                    {formatCurrency(totals.total)}
                  </span>
                </div>
              </div>

              <div className="border border-surface-border rounded p-3 text-xs space-y-1">
                <div className="flex justify-between">
                  <span className="text-gray-500">Method</span>
                  <span className="font-medium text-gray-800">
                    {PAYMENT_METHODS.find((m) => m.id === paymentMethod)?.label}
                  </span>
                </div>
                {paymentMethod === 'cash' && (
                  <>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Received</span>
                      <span className="font-mono">{formatCurrency(parseFloat(cashReceived) || 0)}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-gray-500">Change</span>
                      <span className="font-mono text-emerald-700">{formatCurrency(change)}</span>
                    </div>
                  </>
                )}
                {paymentMethod === 'card' && cardLast4 && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Card</span>
                    <span className="font-mono">···· {cardLast4}</span>
                  </div>
                )}
                {paymentMethod === 'mobile' && mobileNumber && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Mobile</span>
                    <span className="font-mono">{mobileNumber}</span>
                  </div>
                )}
                {customerInfo.name && (
                  <div className="flex justify-between">
                    <span className="text-gray-500">Customer</span>
                    <span>{customerInfo.name}</span>
                  </div>
                )}
              </div>
            </div>
          )}

          {/* STEP 4 — RECEIPT */}
          {step === STEP.RECEIPT && (
            <div className="space-y-4 py-2">
              <div className="flex justify-center">
                <div className="w-12 h-12 rounded-full bg-emerald-50 border border-emerald-200 flex items-center justify-center">
                  <CheckCircle2 className="w-6 h-6 text-emerald-600" strokeWidth={1.5} />
                </div>
              </div>
              <div className="text-center">
                <div className="text-sm font-semibold text-gray-900">
                  {formatCurrency(totals.total)} captured
                </div>
                {phone && paymentMethod === 'cash' && change > 0 && (
                  <div className="mt-2 text-3xl font-semibold text-emerald-700">
                    Change {formatCurrency(change)}
                  </div>
                )}
                {saleId && (
                  <div className="text-[11px] text-gray-500 mt-0.5 max-md:hidden">
                    Sale <span className="font-mono">{saleId}</span>
                  </div>
                )}
              </div>

              {receiptLoading && (
                <p className="text-center text-xs text-gray-500">Loading receipt…</p>
              )}

              {receiptVm && (
                <div>
                  <div className="flex justify-center gap-2 mb-2 max-md:hidden">
                    <button
                      type="button"
                      onClick={() => setReceiptFormat('thermal')}
                      className={`px-2 py-0.5 text-[10px] rounded border ${
                        receiptFormat === 'thermal'
                          ? 'bg-gray-900 text-white border-gray-900'
                          : 'border-gray-300 text-gray-600'
                      }`}
                    >
                      80mm
                    </button>
                    <button
                      type="button"
                      onClick={() => setReceiptFormat('a4')}
                      className={`px-2 py-0.5 text-[10px] rounded border ${
                        receiptFormat === 'a4'
                          ? 'bg-gray-900 text-white border-gray-900'
                          : 'border-gray-300 text-gray-600'
                      }`}
                    >
                      A4
                    </button>
                  </div>
                  <div className="max-h-[50vh] overflow-y-auto border border-surface-border rounded bg-white">
                    <ReceiptRenderer viewModel={receiptVm} format={receiptFormat} />
                  </div>
                </div>
              )}

              {!receiptVm && !receiptLoading && !usingMockData && (
                <div className="border border-surface-border rounded p-3 text-xs text-left max-w-xs mx-auto space-y-1">
                  <div className="flex justify-between">
                    <span className="text-gray-500">{zraReceipt?.startsWith('NZ-') ? 'Receipt (not sent to ZRA)' : 'ZRA'}</span>
                    <span className="font-medium text-emerald-700">
                      {zraReceipt || 'Submitted'}
                    </span>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>

        {/* Footer actions */}
        <div className="px-4 py-3 border-t border-surface-border flex items-center justify-between gap-2 max-md:pb-[max(0.75rem,env(safe-area-inset-bottom))] max-md:[&>button]:flex-1 max-md:[&>button:last-child]:flex-[2] max-md:[&>button]:rounded-lg max-md:[&>button]:py-3 max-md:[&>button]:text-base">
          {step === STEP.RECEIPT ? (
            <>
              <button
                type="button"
                onClick={handlePrintReceipt}
                className="btn-secondary"
              >
                <Printer className="w-4 h-4" /> Print receipt
              </button>
              <button type="button" onClick={handleComplete} className="btn-primary">
                New sale <ArrowRight className="w-4 h-4" />
              </button>
            </>
          ) : (
            <>
              <button
                type="button"
                onClick={step === STEP.METHOD ? onClose : goBack}
                className="btn-secondary"
                disabled={submitting}
              >
                {step === STEP.METHOD ? (
                  'Cancel'
                ) : (
                  <>
                    <ArrowLeft className="w-4 h-4" /> Back
                  </>
                )}
              </button>

              {step !== STEP.CONFIRM ? (
                <button type="button" onClick={goNext} className="btn-primary">
                  Continue <ArrowRight className="w-4 h-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={submitSale}
                  disabled={submitting}
                  className="btn-primary"
                >
                  {submitting ? (
                    <>
                      <Loader2 className="w-4 h-4 animate-spin" /> Processing…
                    </>
                  ) : (
                    <>
                      Complete payment <CheckCircle2 className="w-4 h-4" />
                    </>
                  )}
                </button>
              )}
            </>
          )}
        </div>
      </div>

      <SupervisorApprovalModal
        open={discountApprovalNeeded}
        onClose={() => setDiscountApprovalNeeded(false)}
        actionType="ORDER_DISCOUNT"
        sessionId={tillSessionId}
        target={{ discountAmount: totals.discount }}
        itemLabel={`Discount of ${formatCurrency(totals.discount)} needs approval`}
        onApproved={handleDiscountApproved}
      />
    </div>
  );
};

export default CheckoutModal;

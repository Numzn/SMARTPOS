import React, { useState, useEffect, useMemo, useCallback, useRef } from 'react';
import { useOutletContext, useNavigate, useSearchParams } from 'react-router-dom';
import CashierTopBar from './CashierTopBar';
import ProductGrid from './ProductGrid';
import PhoneBasketBar from './PhoneBasketBar';
import CartSection from './CartSection';
import Modal from '../../ui/Modal';
import { useIsPhone } from '../../../hooks/useMediaQuery';
import CheckoutModal from '../../CheckoutModal';
import SupervisorApprovalModal from './SupervisorApprovalModal';
import HandoverModal from './HandoverModal';
import CashMovementModal from '../../shifts/CashMovementModal';
import EndShiftSheet from '../../shifts/EndShiftSheet';
import CountsToDo from '../../shifts/CountsToDo';
import TillList from '../../shifts/TillList';
import OpeningCashPrompt from '../../shifts/OpeningCashPrompt';
import RegisterSelectPrompt from '../../shifts/RegisterSelectPrompt';
import ForecourtPanel from '../../forecourt/ForecourtPanel';
import { useBackToClose } from '../../../hooks/useBackToClose';
import { useRegisterShiftInit } from '../../../hooks/useRegisterShiftInit';
import { usePermissions } from '../../../hooks/usePermissions';
import { useAuth } from '../../../contexts/AuthContext';
import { shiftApi } from '../../../services/shiftService';
import {
  fetchProducts,
  fetchCategories,
  mockProducts,
  mockCategories,
  openTillSession,
  scanItem,
  reverseLine,
  abandonTillSession,
  fetchTillSession,
  fetchDiscountPolicy,
} from '../../../api/cashierApi';
import { fetchPrinterStatus } from '../../../api/printersApi';
import { mapPrinterStatusLabel } from '../../../lib/printReceipt';
import { calculateCartTotals } from '../../../utils/cartTotals';
import { useOnlineStatus } from '../../../hooks/useOnlineStatus';
import { useScanPipeline } from '../../../hooks/useScanPipeline';
import { useBarcodeScanner } from '../../../hooks/useBarcodeScanner';
import { buildBarcodeIndex, normalizeBarcode } from '../../../lib/barcodeIndex';
import * as scanJournal from '../../../lib/scanJournal';
import { forget, recall, useKeptState } from '../../../lib/screenCache';
import { money, refusal, shiftLine, since, whyNoTill } from '../../../lib/tillWords';
import { TillListSkeleton, TillSkeleton } from '../../ui/PageLoading';

const TILL_TABS = ['quickshop', 'forecourt', 'drafts', 'recent', 'tools'];
// These touch no drawer, so they open for anybody, on a till or not.
const NO_TILL_NEEDED = ['forecourt', 'drafts'];

const tillSessionStorageKey = (userId) => `smartpos:tillSession:${userId}`;
const localTxnStorageKey = (userId) => `smartpos:localTxn:${userId}`;

const CashierDashboard = () => {
  const { canAccess } = usePermissions();
  const { user, logout, lock } = useAuth();
  // MainLayout polls this once for the whole session (see useZraStatus.js)
  // and hands it down via Outlet context — this used to be a local poller
  // here, which reset to 'checking' every time /cashier unmounted/remounted.
  const { zraStatus = 'checking' } = useOutletContext() || {};
  const navigate = useNavigate();
  // Which till this person is on, and what to show when they are on none.
  // Signing in never takes a till, and neither does opening this screen:
  // somebody with other work to do sees the list of tills and chooses.
  const choosesTill = user?.role !== 'CASHIER' || !canAccess.operateShift;
  const registerInit = useRegisterShiftInit({
    canOperate: canAccess.operateShift,
    canSeeTills: canAccess.operateShift || canAccess.viewAllShifts || canAccess.reconcileShift,
    choosesTill,
  });
  const { shift, recheck: recheckTill } = registerInit;
  const onTill = registerInit.state === 'ready';
  // The shift being ended: this person's own, or one picked in the list of tills.
  const [endTarget, setEndTarget] = useState(null);
  const [tillNotice, setTillNotice] = useState('');
  const [handoverModalOpen, setHandoverModalOpen] = useState(false);
  // Shift & Cash tools — Cash In/Out, Paid Out, Safe Drop on the currently open shift.
  const [movementType, setMovementType] = useState(null);
  const [movementSaving, setMovementSaving] = useState(false);
  const [movementError, setMovementError] = useState('');
  // Recent tab — a bounded, current-shift-only window (last 20), distinct
  // from both the full Global Sales ledger (unscoped, see SalesPage) and
  // the complete Shift Transaction Journal (unbounded, back-office-only,
  // see CashRegisterPage). Never carries expectedCash/variance — the
  // underlying endpoint doesn't return those fields at all. Kept with the
  // shift it belongs to, so a new shift never opens on the last one's sales.
  const [recent, setRecent] = useKeptState('till:recent', null); // { shiftId, rows }
  const [recentLoading, setRecentLoading] = useState(false);
  const [recentError, setRecentError] = useState('');
  // Which till screen is showing lives in the address, so the phone's bottom tabs can point at it.
  const [searchParams, setSearchParams] = useSearchParams();
  const activeTab = TILL_TABS.includes(searchParams.get('tab')) ? searchParams.get('tab') : 'quickshop';
  const setActiveTab = (tab) => setSearchParams(tab === 'quickshop' ? {} : { tab }, { replace: true });
  const phone = useIsPhone();
  const [cartOpen, setCartOpen] = useState(false);
  const [showCheckout, setShowCheckout] = useState(false);
  const [usingMockData, setUsingMockData] = useState(false);

  const [products, setProducts] = useKeptState('till:products', []);
  const [categories, setCategories] = useKeptState('till:categories', []);
  // Only the first visit has nothing to show.
  const [isLoading, setIsLoading] = useState(() => !recall('till:products'));
  // The scan journal's own grouping key (see useScanPipeline) — a purely
  // local id, generated on the first scan of a fresh cart, independent of
  // whether the server-side till-lock session exists yet. Persisted so a
  // crash/reload can recover an in-progress cart before it ever synced.
  const [localTxnId, setLocalTxnId] = useState(null);

  const [discountType, setDiscountType] = useState('percentage');
  const [discountValue, setDiscountValue] = useState('');
  // NUMZ discount policy (not a ZRA rule) — fail-closed default (false)
  // until the real policy loads, so an unauthorized control never flashes.
  const [discountAllowed, setDiscountAllowed] = useState(false);

  // Till-lock (POS Control Phase 1) — the server-committed cart backing
  // this on-screen one. Opened lazily on the first scan of a transaction,
  // consumed by a successful checkout, abandoned on an explicit clear.
  const [tillSessionId, setTillSessionId] = useState(null);
  // A pending decrease/removal awaiting supervisor approval — set opens
  // SupervisorApprovalModal; { productId, toQuantity, name }.
  const [pendingReversal, setPendingReversal] = useState(null);

  // { state, name } — name is the configured printer's own label (real data
  // from PrinterProfile), shown in the top bar's status tooltip when known.
  const [printerStatus, setPrinterStatus] = useState({ state: 'unknown', name: null });
  const online = useOnlineStatus();
  const [stockNotice, setStockNotice] = useState('');

  // Dedupes concurrent ensureTillSession() calls — two rapid add-to-cart
  // clicks before tillSessionId state has updated would otherwise both see
  // it as null and each open their own orphaned session.
  const sessionOpenPromiseRef = useRef(null);
  const hadLocalTxn = useRef(false);

  // Silent refresh plumbing. Refs rather than state: these only coordinate
  // the polling loop and must never themselves trigger a re-render, which on
  // a till would mean the grid twitching under the cashier's finger.
  const refreshInFlight = useRef(false);
  const showCheckoutRef = useRef(false);
  showCheckoutRef.current = showCheckout;

  useEffect(() => {
    fetchInitialData();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetchDiscountPolicy()
      .then((res) => {
        if (!cancelled) setDiscountAllowed(Boolean(res.canApply || res.canRequest));
      })
      .catch(() => {
        // Fail closed — stays hidden if the policy can't be loaded.
      });
    return () => {
      cancelled = true;
    };
  }, []);

  useEffect(() => {
    let cancelled = false;

    const loadPrinter = async () => {
      try {
        const status = await fetchPrinterStatus();
        if (!cancelled) {
          setPrinterStatus({ state: mapPrinterStatusLabel(status), name: status?.printer?.name || null });
        }
      } catch {
        if (!cancelled) setPrinterStatus({ state: 'unknown', name: null });
      }
    };

    loadPrinter();
    const interval = setInterval(loadPrinter, 30000);
    return () => {
      cancelled = true;
      clearInterval(interval);
    };
  }, []);

  const fetchInitialData = async () => {
    const shown = recall('till:products');
    if (!shown) setIsLoading(true);
    try {
      const [productsData, categoriesData] = await Promise.all([
        fetchProducts(),
        fetchCategories(),
      ]);
      setProducts(productsData);
      setCategories(categoriesData);
      setUsingMockData(false);
    } catch (error) {
      console.error('Failed to fetch data:', error);
      // A dropped request must not swap a real catalogue for demo data.
      if (!shown) {
        setProducts(mockProducts);
        setCategories(mockCategories);
        setUsingMockData(true);
        // Demo data must not come back next visit without its "Demo data" label.
        forget('till:products');
        forget('till:categories');
      }
    } finally {
      setIsLoading(false);
    }
  };

  /**
   * Refresh product stock without disturbing the screen.
   *
   * Deliberately not fetchInitialData(): that flips isLoading, which makes
   * ProductGrid swap the whole grid for a loading state — unusable mid-service.
   * It also falls back to mock products on failure, so a momentary network
   * blip would silently replace the real catalogue with demo data. A refresh
   * keeps the last good data instead and simply tries again next tick.
   */
  const refreshProductsSilently = useCallback(async () => {
    if (refreshInFlight.current) return;
    refreshInFlight.current = true;
    try {
      const productsData = await fetchProducts();
      if (Array.isArray(productsData) && productsData.length > 0) {
        setProducts(productsData);
        setUsingMockData(false);
      }
    } catch {
      // Intentionally silent: stale stock for one tick is far better than an
      // error toast interrupting a queue, and the next tick will recover.
    } finally {
      refreshInFlight.current = false;
    }
  }, []);

  // Keep the till live, and notice when this person's shift has been ended or
  // handed over from another device. Paused while the tab is hidden (a till is
  // often left open all day) and while checkout is open, so nothing shifts under
  // a transaction that is already being confirmed.
  useEffect(() => {
    const POLL_MS = 20000;
    const tick = () => {
      if (document.visibilityState !== 'visible') return;
      if (showCheckoutRef.current) return;
      refreshProductsSilently();
      recheckTill();
    };
    const interval = setInterval(tick, POLL_MS);
    // Catch up immediately when the cashier returns to the tab.
    const onVisible = tick;
    document.addEventListener('visibilitychange', onVisible);
    return () => {
      clearInterval(interval);
      document.removeEventListener('visibilitychange', onVisible);
    };
  }, [refreshProductsSilently, recheckTill]);

  // Off the till: whatever acts on its drawer goes away with it. The basket is
  // this person's own and stays, for the next till they start.
  useEffect(() => {
    if (onTill) {
      setTillNotice('');
      return;
    }
    setCartOpen(false);
    setHandoverModalOpen(false);
    setMovementType(null);
  }, [onTill]);

  const getAvailableStock = (productId) =>
    products.find((product) => product.id === productId)?.stock ?? 0;

  const showStockNotice = (message) => {
    setStockNotice(message);
    window.setTimeout(() => setStockNotice(''), 3000);
  };

  // POS Control Phase 1 — the committed cart is server state, opened lazily
  // on the first scan of a transaction so browsing never creates an empty
  // session. Mock/demo mode (no real backend) is exempt — free local editing,
  // exactly as before this feature existed.
  const ensureTillSession = async () => {
    if (tillSessionId) return tillSessionId;
    if (!sessionOpenPromiseRef.current) {
      sessionOpenPromiseRef.current = openTillSession()
        .then(({ session }) => {
          setTillSessionId(session.id);
          return session.id;
        })
        .finally(() => {
          sessionOpenPromiseRef.current = null;
        });
    }
    return sessionOpenPromiseRef.current;
  };

  // Background half of the hot path (see docs/artifacts on the scan
  // pipeline redesign): never awaited by the cart-update path itself — the
  // pipeline calls this after the cashier has already seen the item appear.
  // clientScanId is what makes a retried call (e.g. this tab reconnecting
  // after a drop) a no-op server-side instead of a double-increment.
  const syncScan = async (entry) => {
    const sessionId = await ensureTillSession();
    await scanItem(sessionId, {
      productId: entry.productId,
      quantity: 1,
      unitPrice: entry.unitPrice,
      clientScanId: entry.scanId,
    });
    // Returned so the pipeline can stamp the journal entry with which server
    // session it actually landed in — the authoritative signal recovery
    // uses (see the recovery effect below), not the separately-persisted
    // tillSessionId, which goes stale the moment a session is consumed.
    return sessionId;
  };

  const pipeline = useScanPipeline({
    products,
    usingMockData,
    syncScan,
    onLocalTxnIdChange: setLocalTxnId,
  });
  const { cart, unresolved } = pipeline;

  const cartTotals = useMemo(
    () => calculateCartTotals(cart, { discountType, discountValue }),
    [cart, discountType, discountValue]
  );

  const barcodeIndex = useMemo(() => buildBarcodeIndex(products), [products]);
  const cartQuantities = useMemo(() => new Map(cart.map((item) => [item.id, item.quantity])), [cart]);

  // Recovery — runs once per (user, mount). A crash/reload before this tab's
  // in-flight scans ever synced must not lose them: reload the durable
  // journal and, if the till-lock session it was synced against is still
  // valid, resume background sync against it. Safe even if some entries had
  // actually already reached the server before the crash — clientScanId
  // idempotency (lib/tillLock.js) makes replaying them a no-op.
  //
  // The authoritative "was this ever committed, and is that still open"
  // signal is read from the journal itself (each SYNCED entry's own
  // serverSessionId, stamped by syncScan below) — not from the separately-
  // persisted tillSessionId in localStorage. That key is correctly cleared
  // the moment a consumed/abandoned session is detected, which means on any
  // *later* reload there is nothing left to compare against and a naive
  // "no stored session = nothing to contradict" check would wrongly treat
  // an already-resolved sale as fresh again — exactly the bug this replaced
  // (a phantom cart, restored against a brand-new empty till-lock session,
  // that trips validateAndLockTillSession()'s "stale or tampered" rejection
  // on checkout — a false positive, not a real tamper attempt). The journal
  // has no such blind spot: it still says which session an entry landed in
  // no matter how many reloads have happened since.
  //
  // A failed/unreachable status check is treated as inconclusive, not proof
  // of staleness — recover optimistically and let checkout-time validation
  // (plus awaitCartSync) be the final backstop, the same posture as a
  // genuine crash-before-first-sync (no serverSessionId recorded at all).
  // Only a *confirmed* non-OPEN status discards the local transaction.
  useEffect(() => {
    if (!user?.id) return;
    let cancelled = false;

    const restoring = (async () => {
      const storedLocalTxnId = localStorage.getItem(localTxnStorageKey(user.id));
      if (!storedLocalTxnId) return;

      const entries = await scanJournal.getEntriesForSession(storedLocalTxnId);
      if (cancelled) return;
      if (entries.length === 0) {
        localStorage.removeItem(localTxnStorageKey(user.id));
        return;
      }

      const lastSynced = entries
        .filter((e) => e.serverSessionId)
        .sort((a, b) => b.sequence - a.sequence)[0];

      const discard = async () => {
        localStorage.removeItem(localTxnStorageKey(user.id));
        localStorage.removeItem(tillSessionStorageKey(user.id));
        await scanJournal.clearSession(storedLocalTxnId).catch(() => {});
      };

      if (!lastSynced) {
        await pipeline.recoverTransaction(storedLocalTxnId);
        return;
      }

      try {
        // Bounded: items tapped meanwhile are waiting on this answer.
        const { session } = await fetchTillSession(lastSynced.serverSessionId, { timeoutMs: 5000 });
        if (cancelled) return;
        if (session?.status === 'OPEN') {
          setTillSessionId(lastSynced.serverSessionId);
          await pipeline.recoverTransaction(storedLocalTxnId);
        } else {
          await discard();
        }
      } catch (err) {
        if (cancelled) return;
        // No answer (offline, or slower than the limit) is not a "no". Keep the session these lines were
        // saved into, or the next item opens a second one and checkout rejects the cart as not matching it.
        if (!err?.status || err.status >= 500) setTillSessionId(lastSynced.serverSessionId);
        await pipeline.recoverTransaction(storedLocalTxnId);
      }
    })();
    // The till is usable at once, so items tapped or scanned meanwhile wait and join the restored cart.
    pipeline.holdUntil(restoring);

    return () => {
      cancelled = true;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [user?.id]);

  // Persist the two halves of "what was in progress" so the recovery effect
  // above has something to find after a crash/reload.
  useEffect(() => {
    if (!user?.id) return;
    const key = tillSessionStorageKey(user.id);
    if (tillSessionId) localStorage.setItem(key, tillSessionId);
    else localStorage.removeItem(key);
  }, [tillSessionId, user?.id]);

  useEffect(() => {
    if (!user?.id) return;
    const key = localTxnStorageKey(user.id);
    if (localTxnId) {
      hadLocalTxn.current = true;
      localStorage.setItem(key, localTxnId);
    } else if (hadLocalTxn.current) {
      // Only a cart that was cleared: on arrival the saved one is still being restored.
      localStorage.removeItem(key);
    }
  }, [localTxnId, user?.id]);

  // Never silently lose a scan that couldn't be resolved or was rejected on
  // sync — surfaced the same way any other till notice already is. Dedup by
  // scanId so a single failure doesn't re-announce itself on every re-render.
  const notifiedFailuresRef = useRef(new Set());
  useEffect(() => {
    for (const entry of unresolved) {
      if (notifiedFailuresRef.current.has(entry.scanId)) continue;
      notifiedFailuresRef.current.add(entry.scanId);
      if (entry.status === 'LOOKUP_FAILED') {
        showStockNotice(`Barcode not recognized: ${entry.barcode || entry.rawToken}`);
      } else if (entry.status === 'SYNC_REJECTED') {
        showStockNotice(entry.syncError || 'Could not add an item — please check the cart.');
      }
    }
  }, [unresolved]);

  const currentShiftId = shift?.id;
  const recentTransactions = recent && recent.shiftId === currentShiftId ? recent.rows : null;

  useEffect(() => {
    if (activeTab !== 'recent' || !currentShiftId) return;
    let cancelled = false;
    setRecentLoading(true);
    setRecentError('');
    shiftApi
      .fetchShiftTransactions(currentShiftId, { limit: 20, sort: 'time_desc' })
      .then((journal) => {
        if (!cancelled) setRecent({ shiftId: currentShiftId, rows: journal.transactions || [] });
      })
      .catch((err) => {
        if (!cancelled) setRecentError(refusal(err, 'Failed to load recent transactions'));
      })
      .finally(() => {
        if (!cancelled) setRecentLoading(false);
      });
    return () => {
      cancelled = true;
    };
  }, [activeTab, currentShiftId]);

  const addToCart = (product) => {
    if (product.stock <= 0) {
      showStockNotice(`${product.name} is out of stock.`);
      return;
    }

    const existingItem = cart.find((item) => item.id === product.id);
    const nextQuantity = (existingItem?.quantity ?? 0) + 1;
    if (nextQuantity > product.stock) {
      showStockNotice(`Only ${product.stock} of ${product.name} available.`);
      return;
    }

    pipeline.ingestProduct(product);
  };

  // Scanner driver — HID keyboard-wedge. Disabled while the till isn't
  // actually operable (opening-cash prompt) or while checkout already owns
  // the transaction, matching the existing product-refresh pause for the
  // same reason: nothing should add more lines once payment is underway.
  const handleBarcodeScanned = useCallback(
    (raw) => {
      const barcode = normalizeBarcode(raw);
      const product = barcodeIndex.get(barcode);
      if (!product) {
        // Still durably journaled (LOOKUP_FAILED) and surfaced above — never
        // silently dropped just because it didn't match the catalog.
        pipeline.ingestBarcode(raw);
        return;
      }
      if (product.stock <= 0) {
        showStockNotice(`${product.name} is out of stock.`);
        return;
      }
      const existingItem = cart.find((item) => item.id === product.id);
      const nextQuantity = (existingItem?.quantity ?? 0) + 1;
      if (nextQuantity > product.stock) {
        showStockNotice(`Only ${product.stock} of ${product.name} available.`);
        return;
      }
      pipeline.ingestProduct(product);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [barcodeIndex, cart, pipeline]
  );

  // Only somebody on a till can put things in the basket: there has to be a
  // drawer for the money to go into.
  useBarcodeScanner(handleBarcodeScanned, {
    enabled: onTill && !showCheckout,
  });

  /**
   * Increasing quantity is always free (scanItem, no approval). Decreasing
   * or removing an already-committed line opens SupervisorApprovalModal via
   * pendingReversal — see handleReversalApproved for the actual mutation.
   */
  const updateCartQuantity = (itemId, newQuantity) => {
    const item = cart.find((entry) => entry.id === itemId);
    if (!item) return;

    if (newQuantity <= 0) {
      removeFromCart(itemId);
      return;
    }

    if (newQuantity <= item.quantity) {
      setPendingReversal({ productId: itemId, toQuantity: newQuantity, name: item.name });
      return;
    }

    const availableStock = getAvailableStock(itemId);
    const cappedQuantity = Math.min(newQuantity, availableStock);
    if (cappedQuantity < newQuantity) {
      showStockNotice(`Only ${availableStock} of ${item.name} available.`);
    }
    const delta = cappedQuantity - item.quantity;
    if (delta <= 0) return;

    // A stepper increase is exactly as legitimate as N individual scans —
    // the transaction engine doesn't distinguish how an addition arrived.
    // ingestProduct is serialized, so calling it delta times in a row is
    // safe and preserves ordering the same way a rapid scan burst would.
    for (let i = 0; i < delta; i += 1) {
      pipeline.ingestProduct(item);
    }
  };

  const removeFromCart = (itemId) => {
    const item = cart.find((entry) => entry.id === itemId);
    if (!item) return;
    if (usingMockData) {
      pipeline.applyReversal(itemId, 0);
      return;
    }
    setPendingReversal({ productId: itemId, toQuantity: 0, name: item.name });
  };

  const handleReversalApproved = async ({ approvalId, reasonCode, reasonNote }) => {
    const { productId, toQuantity } = pendingReversal;
    try {
      await reverseLine(tillSessionId, productId, { toQuantity, approvalId, reasonCode, reasonNote });
      pipeline.applyReversal(productId, toQuantity);
    } catch (err) {
      showStockNotice(err?.data?.error || err.message || 'Reversal failed.');
    } finally {
      setPendingReversal(null);
    }
  };

  // Shift & Cash tools tab — Cash In/Out, Paid Out, Safe Drop against the
  // currently open shift. Safe Drop is its own movement type (SAFE_DROP),
  // not a relabeled Cash Out, so it routes through recordSafeDrop.
  const handleCashMovement = async ({ amount, reason }) => {
    if (!shift) return;
    setMovementSaving(true);
    setMovementError('');
    try {
      if (movementType === 'SAFE_DROP') {
        await shiftApi.recordSafeDrop(shift.id, { amount, reason });
      } else {
        await shiftApi.recordCashMovement(shift.id, movementType, { amount, reason });
      }
      setMovementType(null);
    } catch (err) {
      setMovementError(refusal(err, 'Failed to record cash movement'));
      // The usual cause is a shift that was ended from another device.
      recheckTill();
    } finally {
      setMovementSaving(false);
    }
  };

  const clearCart = () => {
    if (tillSessionId) {
      abandonTillSession(tillSessionId).catch(() => {}); // best-effort; local state clears regardless
    }
    pipeline.clearTransaction();
    setDiscountValue('');
    setTillSessionId(null);
  };

  // After a successful checkout, the session is already CONSUMED server-side
  // (see lib/saleFiscal.js) — this just resets local state for the next sale,
  // deliberately not clearCart(), which would call abandonTillSession on an
  // already-consumed session for no reason.
  const resetCartAfterSale = () => {
    pipeline.clearTransaction();
    setDiscountValue('');
    setTillSessionId(null);
  };

  const handleCheckout = () => {
    if (cart.length > 0) {
      setShowCheckout(true);
    }
  };

  const basketRef = useRef(null);
  const basketEndRef = useRef(null);

  const handleCheckoutSuccess = () => {
    setShowCheckout(false);
    resetCartAfterSale();
    // The sale just consumed stock; pull the new figures immediately rather
    // than leaving the next customer to be served against pre-sale numbers.
    refreshProductsSilently();
  };

  const handleCheckoutClose = () => {
    setShowCheckout(false);
  };

  // The sale was refused because this person is no longer on a till.
  const handleNoTill = () => {
    setShowCheckout(false);
    setActiveTab('quickshop');
    recheckTill();
  };

  const cartSection = (
    <CartSection
      cart={cart}
      onUpdateQuantity={updateCartQuantity}
      onRemoveItem={removeFromCart}
      onClearCart={clearCart}
      onCheckout={() => {
        setCartOpen(false);
        handleCheckout();
      }}
      onClose={phone ? () => setCartOpen(false) : undefined}
      discountType={discountType}
      discountValue={discountValue}
      onDiscountTypeChange={setDiscountType}
      onDiscountValueChange={setDiscountValue}
      usingMockData={usingMockData}
      getAvailableStock={getAvailableStock}
      discountAllowed={usingMockData || discountAllowed}
    />
  );

  const renderTabContent = () => {
    switch (activeTab) {
      case 'quickshop':
        // A phone shows the products alone; the cart is a sheet over them.
        if (phone) {
          return (
            <ProductGrid
              products={products}
              categories={categories}
              onAddToCart={addToCart}
              isLoading={isLoading}
              usingMockData={usingMockData}
              quantities={cartQuantities}
              phone
            />
          );
        }
        // Below lg, this is a plain stacked column and <main> scrolls the
        // whole tab normally (mobile has no room for a fixed side panel).
        // At lg+, it becomes a fixed-height row: only the product grid
        // scrolls internally, the cart pane stays fully in view the whole
        // time — a cashier shouldn't have to scroll away from their cart
        // just to browse more products.
        return (
          <div className="flex flex-col gap-6 lg:flex-row lg:gap-3 lg:h-full lg:min-h-0">
            <div className="lg:flex-1 lg:min-h-0 lg:flex lg:flex-col lg:py-2 lg:pl-3">
              <ProductGrid
                products={products}
                categories={categories}
                onAddToCart={addToCart}
                isLoading={isLoading}
                usingMockData={usingMockData}
              />
            </div>
            <div ref={basketRef} className="lg:w-[380px] lg:shrink-0 lg:h-full lg:min-h-0 lg:py-2 lg:pr-3">
              {cartSection}
              <div ref={basketEndRef} />
            </div>
            <PhoneBasketBar
              className="lg:hidden sticky -bottom-4 z-20 -mx-4 -mt-2"
              endRef={basketEndRef}
              totals={cartTotals}
              onViewCart={() => basketRef.current?.scrollIntoView({ behavior: 'smooth' })}
              onCheckout={handleCheckout}
            />
          </div>
        );

      case 'forecourt':
        return <ForecourtPanel active={activeTab === 'forecourt'} />;

      case 'drafts':
        return (
          <div className="bg-white rounded-xl border shadow-sm p-6">
            <div className="text-center py-12">
              <h3 className="text-lg font-medium text-gray-900 mb-2">Draft Transactions</h3>
              <p className="text-gray-500">Saved transactions will appear here...</p>
            </div>
          </div>
        );

      case 'recent': {
        const TYPE_LABEL = {
          SALE: 'Sale',
          REFUND: 'Refund',
          CANCELLED: 'Cancelled',
          CASH_IN: 'Cash In',
          CASH_OUT: 'Cash Out',
          PAID_OUT: 'Paid Out',
          SAFE_DROP: 'Safe Drop',
        };
        return (
          <div className="bg-white rounded-xl border shadow-sm p-6 max-md:p-4">
            <h3 className="text-lg font-medium text-gray-900 mb-1 max-md:hidden">Recent Transactions</h3>
            <p className="text-sm text-gray-500 mb-5">
              Your last 20 transactions on this shift — for the full history, see Sales.
            </p>

            {recentLoading && !recentTransactions ? (
              <div className="text-sm text-gray-500">Loading…</div>
            ) : recentError ? (
              <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{recentError}</div>
            ) : !recentTransactions || recentTransactions.length === 0 ? (
              <div className="text-sm text-gray-500 bg-gray-50 border border-gray-200 rounded-lg p-4">
                No transactions on this shift yet.
              </div>
            ) : (
              <div className="divide-y divide-gray-100 -mx-6 max-md:-mx-4">
                {recentTransactions.map((t) => (
                  <div key={t.id} className="px-6 py-3 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <div className="text-sm font-medium text-gray-900">
                        {TYPE_LABEL[t.type] || t.type}
                        {t.receiptNumber ? ` · ${t.receiptNumber}` : ''}
                      </div>
                      <div className="text-xs text-gray-500">
                        {new Date(t.time).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
                        {t.cashier ? ` · ${t.cashier}` : ''}
                        {t.note ? ` · ${t.note}` : ''}
                      </div>
                    </div>
                    <div
                      className={`text-sm font-medium shrink-0 ${t.total < 0 ? 'text-red-600' : 'text-gray-900'}`}
                    >
                      {money(t.total)}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        );
      }

      case 'tools':
        return (
          <div className="space-y-3">
            <CountsToDo counts={registerInit.toCount} onCounted={recheckTill} />
            <div className="bg-white rounded-xl border shadow-sm p-6 max-md:p-4">
              <h3 className="text-lg font-medium text-gray-900 mb-1 max-md:hidden">Shift & Cash</h3>
              <p className="text-sm text-gray-500 mb-5">Cash in and out of the drawer, and ending your shift.</p>

              <div className="flex flex-wrap items-center gap-2 mb-4">
                <span className="px-2 py-0.5 rounded text-xs font-medium bg-green-100 text-green-800">Open</span>
                <span className="text-sm text-gray-600">{shiftLine(shift)}</span>
              </div>
              <div className="flex flex-wrap gap-2 max-md:grid max-md:grid-cols-2 max-md:[&>button]:min-h-[3.5rem]">
                <button
                  onClick={() => setMovementType('CASH_IN')}
                  className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cash In
                </button>
                <button
                  onClick={() => setMovementType('CASH_OUT')}
                  className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Cash Out
                </button>
                <button
                  onClick={() => setMovementType('PAID_OUT')}
                  className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50"
                >
                  Paid Out
                </button>
                <button
                  onClick={() => setMovementType('SAFE_DROP')}
                  className="px-4 py-2 border border-indigo-300 rounded-md text-sm font-medium text-indigo-700 hover:bg-indigo-50"
                >
                  Safe Drop
                </button>
                {/* Only meaningful for a till-based shift — a legacy
                    (userId, branchId) shift has no ShiftCashier turns to
                    hand between. Leaves the shift OPEN; doesn't end it. */}
                {registerInit.till && (
                  <button
                    onClick={() => setHandoverModalOpen(true)}
                    className="px-4 py-2 border border-blue-300 rounded-md text-sm font-medium text-blue-700 hover:bg-blue-50"
                  >
                    Hand Over
                  </button>
                )}
                {/* Never permission-gated: it takes a second person's PIN,
                    or their own when they may finish alone (EndShiftSheet). */}
                <button
                  onClick={() => setEndTarget(shift)}
                  className="max-md:col-span-2 px-4 py-2 bg-amber-600 text-white rounded-md text-sm font-medium hover:bg-amber-700"
                >
                  End Shift
                </button>
              </div>
              {movementError && (
                <div className="mt-4 text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">
                  {movementError}
                </div>
              )}
            </div>
          </div>
        );

      default:
        return null;
    }
  };

  // The till's own screens need a till. Until this person is on one, this
  // stands in their place.
  const gate = !onTill && !NO_TILL_NEEDED.includes(activeTab);
  // On a phone, back from the opening cash returns to the list it was reached from.
  useBackToClose(gate && choosesTill && registerInit.state === 'needsOpen', registerInit.backToTills);

  const handleOpeningConfirm = ({ openingFloat, notes }) =>
    registerInit.openShift({ declaredOpeningCash: openingFloat, notes });

  const handleHandedOver = async (payload) => {
    const result = await registerInit.handOver(payload);
    if (result) {
      setHandoverModalOpen(false);
      // The outgoing cashier's session ends here — the incoming cashier
      // authenticates themselves on this same device next.
      logout();
      navigate('/login');
    }
  };

  const renderGate = () => {
    const { state, till, tills, toCount, error, backToTills, canChangeTill } = registerInit;
    // A count still to do already says who ended the shift.
    const lastTurn = toCount.some((c) => c.endedBy) ? null : registerInit.lastTurn;
    if (state === 'loading') {
      if (!phone) {
        return <div className="h-full flex items-center justify-center text-sm text-gray-500">Loading till…</div>;
      }
      return (
        <div className="min-h-0 flex-1 overflow-hidden">{choosesTill ? <TillListSkeleton /> : <TillSkeleton />}</div>
      );
    }

    const counts = <CountsToDo counts={toCount} onCounted={recheckTill} />;
    const list = state === 'tillList';
    return (
      <main className="flex-1 overflow-auto p-4">
        <div className={`mx-auto flex w-full flex-col gap-3 ${list ? 'max-w-lg' : 'min-h-full max-w-sm justify-center'}`}>
          {tillNotice && (
            <p role="status" className="rounded-xl border border-green-200 bg-green-50 p-3 text-sm text-green-800">
              {tillNotice}
            </p>
          )}
          {!list && lastTurn && (
            <p className="rounded-xl border border-surface-border bg-white p-3 text-sm text-gray-700">
              {whyNoTill(lastTurn)}
            </p>
          )}
          {!list && counts}

          {list && (
            <TillList
              tills={tills}
              lastTurn={lastTurn}
              canStart={canAccess.operateShift}
              onStart={registerInit.selectTill}
              onEnd={setEndTarget}
              error={error}
            >
              {counts}
            </TillList>
          )}

          {state === 'needsRegisterSelection' && (
            <RegisterSelectPrompt tills={tills} onSelect={registerInit.selectTill} error={error} />
          )}

          {state === 'needsOpen' && (
            <OpeningCashPrompt
              tillName={till?.name}
              confirming={registerInit.opening}
              error={error}
              onConfirm={handleOpeningConfirm}
              onBack={canChangeTill ? backToTills : undefined}
              backLabel={choosesTill ? 'Back to tills' : 'Choose another till'}
            />
          )}

          {state === 'blockedOtherCashier' && (
            <div className="bg-white rounded-xl border shadow-sm p-6 max-md:p-4 space-y-3 text-center">
              <h2 className="text-lg font-semibold text-gray-900">{till.name} is in use</h2>
              <p className="text-sm text-gray-500">
                {till.shift.cashier?.name || 'Another cashier'} has been on it {since(till.shift.cashierSince)}. Ask them
                to hand it over to you, or a supervisor to end their shift.
              </p>
              {canChangeTill && (
                <button type="button" onClick={backToTills} className="btn-secondary w-full">
                  Choose another till
                </button>
              )}
            </div>
          )}

          {state === 'notAllowed' && (
            <div className="bg-white rounded-xl border shadow-sm p-6 max-md:p-4 text-center text-sm text-gray-500">
              Your role can&apos;t work a till. An admin can allow it under Roles.
            </div>
          )}

          {state === 'error' && (
            <div role="alert" className="space-y-3 text-sm text-red-700 bg-red-50 border border-red-200 rounded-xl p-4">
              <p>{error}</p>
              <button type="button" onClick={() => registerInit.refresh()} className="btn-secondary">
                Try again
              </button>
            </div>
          )}
        </div>
      </main>
    );
  };

  return (
    <div className="h-full flex flex-col bg-surface">
      <CashierTopBar
        activeTab={activeTab}
        onTabChange={setActiveTab}
        // Forecourt and Drafts open without a till; on a phone they are under More instead.
        showTabs={onTill || (choosesTill && !phone)}
        printerStatus={printerStatus}
        zraStatus={zraStatus}
        online={online}
        onLock={user?.pinOnly ? lock : undefined}
        phone={phone}
        // The blank line holds the title still until the till's name arrives.
        subtitle={
          [registerInit.till?.registerName, registerInit.till?.name].filter(Boolean).join(' · ') ||
          (registerInit.state === 'loading' ? '\u00a0' : '')
        }
        showSegments={user?.role !== 'CASHIER'}
      />

      {gate ? (
        renderGate()
      ) : (
        <>
          {stockNotice && (
            <div className="mx-4 mt-3 px-3 py-2 text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded">
              {stockNotice}
            </div>
          )}

          <main
            className={`flex-1 p-4 overflow-auto ${activeTab === 'quickshop' ? 'max-md:p-0 lg:overflow-hidden lg:p-0' : ''}`}
          >
            {/* The same wrapper at every width: turning the phone must not rebuild the tab and lose its picks. */}
            <div
              key={activeTab}
              className={`max-md:animate-screen-in motion-reduce:!animate-none ${activeTab === 'quickshop' ? 'lg:h-full lg:min-h-0' : ''}`}
            >
              {renderTabContent()}
            </div>
          </main>
          {phone && activeTab === 'quickshop' && (
            <PhoneBasketBar totals={cartTotals} onViewCart={() => setCartOpen(true)} onCheckout={handleCheckout} />
          )}
        </>
      )}

      {/* Before the approval dialog below, which has to open on top of it. */}
      <Modal open={phone && cartOpen && cart.length > 0} onClose={() => setCartOpen(false)} flush label="Cart">
        {cartSection}
      </Modal>

      <HandoverModal
        open={handoverModalOpen}
        onClose={() => setHandoverModalOpen(false)}
        onHandedOver={handleHandedOver}
        submitting={registerInit.handingOver}
        error={registerInit.error}
      />

      {showCheckout && (
        <CheckoutModal
          cart={cart}
          cartTotals={cartTotals}
          tillSessionId={tillSessionId}
          onSuccess={handleCheckoutSuccess}
          onClose={handleCheckoutClose}
          usingMockData={usingMockData}
          awaitCartSync={pipeline.awaitSync}
          onNoTill={handleNoTill}
        />
      )}

      <SupervisorApprovalModal
        open={Boolean(pendingReversal)}
        onClose={() => setPendingReversal(null)}
        actionType="LINE_REVERSAL"
        sessionId={tillSessionId}
        target={
          pendingReversal
            ? {
                productId: pendingReversal.productId,
                quantity:
                  (cart.find((item) => item.id === pendingReversal.productId)?.quantity ?? 0) -
                  pendingReversal.toQuantity,
              }
            : undefined
        }
        itemLabel={pendingReversal?.name}
        onApproved={handleReversalApproved}
      />

      <EndShiftSheet
        shift={endTarget}
        onEnded={() => registerInit.refresh()}
        onClose={(text) => {
          setEndTarget(null);
          if (text) setTillNotice(text);
        }}
      />

      <CashMovementModal
        show={!!movementType}
        type={movementType}
        onClose={() => setMovementType(null)}
        loading={movementSaving}
        onSubmit={handleCashMovement}
      />
    </div>
  );
};

export default CashierDashboard;

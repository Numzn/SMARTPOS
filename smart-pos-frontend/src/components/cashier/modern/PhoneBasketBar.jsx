import React, { useEffect, useState } from 'react';
import { ChevronUp } from 'lucide-react';
import { formatZmw } from '../../../utils/cartTotals';

/**
 * What's in the cart, at the foot of the screen, wherever the cart itself is out
 * of sight: a sheet on a phone, below the products on a tablet. `endRef` marks
 * the cart's own Checkout button, and the bar hides once that is on screen.
 */
const PhoneBasketBar = ({ endRef, totals, onViewCart, onCheckout, className = '' }) => {
  const [cartInView, setCartInView] = useState(false);
  const count = totals.itemCount;

  useEffect(() => {
    if (!endRef?.current || typeof IntersectionObserver === 'undefined') return undefined;
    const observer = new IntersectionObserver(([entry]) => setCartInView(entry.isIntersecting));
    observer.observe(endRef.current);
    return () => observer.disconnect();
  }, [endRef]);

  if (!totals.lineCount || cartInView) return null;

  return (
    <div className={`flex shrink-0 items-center gap-3 border-t border-surface-border bg-white px-4 py-2.5 ${className}`}>
      <button type="button" onClick={onViewCart} className="flex-1 text-left">
        <span className="block text-sm font-semibold text-gray-900">
          {count} {count === 1 ? 'item' : 'items'} · {formatZmw(totals.total)}
        </span>
        <span className="flex items-center gap-0.5 text-xs text-blue-600">
          View cart <ChevronUp className="h-3 w-3" />
        </span>
      </button>
      <button type="button" onClick={onCheckout} className="btn-primary rounded-lg px-6 py-3 text-sm">
        Checkout
      </button>
    </div>
  );
};

export default PhoneBasketBar;

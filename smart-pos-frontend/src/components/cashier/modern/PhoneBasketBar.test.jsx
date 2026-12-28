import { describe, it, expect, vi, afterEach } from 'vitest';
import { render, screen, fireEvent, cleanup } from '@testing-library/react';
import PhoneBasketBar from './PhoneBasketBar';

const show = (totals, handlers = {}) =>
  render(<PhoneBasketBar totals={totals} onViewCart={() => {}} onCheckout={() => {}} {...handlers} />);

describe('the cart bar on narrow screens', () => {
  afterEach(cleanup);

  it('stays out of the way while the cart is empty', () => {
    const view = show({ lineCount: 0, itemCount: 0, total: 0 });
    expect(view.container.innerHTML).toBe('');
  });

  it('says what is in the cart, opens it, and takes it to checkout', () => {
    const onViewCart = vi.fn();
    const onCheckout = vi.fn();
    show({ lineCount: 2, itemCount: 3, total: 121.8 }, { onViewCart, onCheckout });
    expect(screen.getByText(/3 items · K\s?121\.80/)).toBeTruthy();
    fireEvent.click(screen.getByRole('button', { name: /view cart/i }));
    fireEvent.click(screen.getByRole('button', { name: 'Checkout' }));
    expect(onViewCart).toHaveBeenCalled();
    expect(onCheckout).toHaveBeenCalled();
  });
});

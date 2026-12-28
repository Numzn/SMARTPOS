import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';

const checkoutSale = vi.fn();
vi.mock('../api/cashierApi', async (original) => ({ ...(await original()), checkoutSale, fetchApprovers: async () => ({ approvers: [] }) }));
vi.mock('../api/receiptsApi', () => ({ fetchReceipt: async () => null }));
vi.mock('../lib/connectivity', async (original) => ({ ...(await original()), getConnectivity: () => ({ status: 'ONLINE' }) }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'alice' } }) }));
const { default: CheckoutModal } = await import('./CheckoutModal');

const cart = [{ id: 'p1', name: 'Bread', price: 12, quantity: 1 }];
const refused = (data) => Object.assign(new Error(data.error), { status: data.status, data });

let onNoTill;
let onSuccess;
async function pay() {
  onNoTill = vi.fn();
  onSuccess = vi.fn();
  render(<CheckoutModal cart={cart} onClose={() => {}} onSuccess={onSuccess} onNoTill={onNoTill} />);
  const next = () => fireEvent.click(screen.getByRole('button', { name: /^Continue/ }));
  next();
  fireEvent.change(await screen.findByPlaceholderText(/0\.00/), { target: { value: '100' } });
  next();
  fireEvent.click(await screen.findByRole('button', { name: /^Complete payment/ }));
}

beforeEach(() => {
  checkoutSale.mockReset();
});

describe('paying when the shift has just been ended from another device (D2)', () => {
  it('says who ended it, that nothing was saved, and leads back to the tills', async () => {
    checkoutSale.mockRejectedValue(
      refused({
        status: 409,
        code: 'NOT_ON_A_TILL',
        error: 'Boss ended your shift on Till 1, so this was not saved. Start a till to carry on.',
        details: { reason: 'ENDED_BY_OTHER', tillName: 'Till 1', by: 'Boss', at: new Date().toISOString() },
      })
    );
    await pay();
    const said = await screen.findByText(/^Boss ended your shift on Till 1 at .* This sale was not saved\. Your basket is kept\.$/);
    expect(said).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Choose a till' }));
    expect(onNoTill).toHaveBeenCalled();
    expect(onSuccess).not.toHaveBeenCalled();
  });

  it('other refusals do not offer a till', async () => {
    checkoutSale.mockRejectedValue(refused({ status: 409, error: 'Only 2 left of Bread' }));
    await pay();
    expect(await screen.findByText('Only 2 left of Bread')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Choose a till' })).toBeNull();
  });

  it('a discount over the limit still opens the sign-off', async () => {
    checkoutSale.mockRejectedValue(refused({ status: 403, code: 'APPROVAL_REQUIRED', error: 'Supervisor approval is required' }));
    await pay();
    expect(await screen.findByRole('dialog', { name: 'Supervisor approval — discount' })).toBeInTheDocument();
  });
});

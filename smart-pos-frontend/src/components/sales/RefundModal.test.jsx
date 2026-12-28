import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = { fetchSaleRefunds: vi.fn(), refundSale: vi.fn() };
vi.mock('../../api/salesApi', async (original) => ({ ...(await original()), ...api }));
vi.mock('../../api/receiptsApi', () => ({ fetchReceipt: async () => null }));
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ user: { id: 'boss' } }) }));
const { default: RefundModal } = await import('./RefundModal');

const sale = { id: 'x1', rcptNo: 'NZ-12', saleItems: [{ id: 'l1', productId: 'p1', product: { name: 'Bread' }, quantity: 1, price: 12 }] };
const tills = [
  { shiftId: 's1', tillName: 'Till 1', cashier: 'Alice', since: new Date().toISOString() },
  { shiftId: 's2', tillName: 'Till 2', cashier: 'Mary Banda', since: new Date().toISOString() },
];
const needsATill = (open, error = "You're not on a till. Choose which till this cash is coming from.") =>
  Object.assign(new Error(error), { status: 409, data: { code: 'REFUND_NEEDS_A_TILL', error, details: { tills: open } } });
const issue = () => fireEvent.click(screen.getByRole('button', { name: 'Issue credit note' }));

beforeEach(() => {
  api.fetchSaleRefunds.mockReset().mockResolvedValue([]);
  api.refundSale.mockReset();
});

describe('a cash refund by somebody who is on no till (D4)', () => {
  it('asks which open till the cash comes from, then refunds from that one', async () => {
    api.refundSale.mockRejectedValueOnce(needsATill(tills)).mockResolvedValueOnce({ fiscal: { rcptNo: 'NZ-13' } });
    render(<RefundModal sale={sale} onClose={() => {}} />);
    await screen.findByText('Bread');
    issue();
    const choice = await screen.findByLabelText(/^Take the cash from/);
    expect(screen.getByRole('option', { name: /^Till 2: Mary Banda, since/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Issue credit note' })).toBeDisabled(); // nothing chosen yet
    expect(api.refundSale.mock.calls[0][1].shiftId).toBeUndefined();

    fireEvent.change(choice, { target: { value: 's2' } });
    issue();
    expect(await screen.findByText('Credit note issued')).toBeInTheDocument();
    expect(api.refundSale.mock.calls[1][1]).toMatchObject({ shiftId: 's2', items: [{ saleItemId: 'l1', quantity: 1 }] });
  });

  it('with one till open, has already chosen it', async () => {
    api.refundSale.mockRejectedValueOnce(needsATill(tills.slice(0, 1))).mockResolvedValueOnce({ fiscal: {} });
    render(<RefundModal sale={sale} onClose={() => {}} />);
    await screen.findByText('Bread');
    issue();
    expect(await screen.findByLabelText(/^Take the cash from/)).toHaveValue('s1');
    issue();
    await waitFor(() => expect(api.refundSale).toHaveBeenCalledTimes(2));
    expect(api.refundSale.mock.calls[1][1].shiftId).toBe('s1');
  });

  it('with none open, says what to do instead of offering an empty list', async () => {
    api.refundSale.mockRejectedValueOnce(needsATill([], 'No till is open, so there is no drawer to take this cash from. Open a till first, then refund.'));
    render(<RefundModal sale={sale} onClose={() => {}} />);
    await screen.findByText('Bread');
    issue();
    expect(await screen.findByText(/^No till is open/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/^Take the cash from/)).toBeNull();
  });

  it('N3: does not say who is refunding: the server knows who is signed in', async () => {
    api.refundSale.mockResolvedValueOnce({ fiscal: {} });
    render(<RefundModal sale={sale} onClose={() => {}} />);
    await screen.findByText('Bread');
    issue();
    await waitFor(() => expect(api.refundSale).toHaveBeenCalled());
    expect(api.refundSale.mock.calls[0][1]).not.toHaveProperty('userId');
  });
});

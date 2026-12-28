import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const shiftApi = {
  fetchMyTill: vi.fn(),
  fetchTills: vi.fn(),
  openShiftForTill: vi.fn(),
  submitDeclaration: vi.fn(),
  endShift: vi.fn(),
  closeShift: vi.fn(),
  fetchShiftTransactions: vi.fn(),
};
let user;
vi.mock('../../../services/shiftService', () => ({ shiftApi }));
vi.mock('../../../services/forecourtService', () => ({ forecourtApi: { fetchTransactions: async () => [] } }));
vi.mock('../../../contexts/AuthContext', () => ({ useAuth: () => ({ user, logout: vi.fn(), lock: vi.fn() }) }));
vi.mock('../../../api/printersApi', () => ({ fetchPrinterStatus: async () => ({}) }));
vi.mock('../../../api/cashierApi', async (original) => ({
  ...(await original()),
  fetchProducts: async () => [{ id: 'p1', name: 'Bread Loaf', price: 12, stock: 5, category: 'Bakery', zraRequired: false }],
  fetchCategories: async () => [],
  fetchDiscountPolicy: async () => ({}),
}));
const { default: CashierDashboard } = await import('./CashierDashboard');

const now = () => new Date().toISOString();
const OPERATE = ['sales:write', 'sales:read', 'shifts:operate'];
const admin = { id: 'boss', name: 'Boss', role: 'ADMIN', permissions: [...OPERATE, 'shifts:reconcile', 'shifts:viewAll'] };
const alice = { id: 'alice', name: 'Alice', role: 'CASHIER', permissions: OPERATE };
const free = { id: 't1', name: 'Till 1', registerName: 'Front counter', registerCode: 'REG-01', shift: null };
const busy = {
  ...free,
  id: 't2',
  name: 'Till 2',
  shift: { id: 's2', shiftNumber: 'SHIFT-000014', till: { id: 't2', name: 'Till 2' }, cashier: { id: 'mary', name: 'Mary Banda' }, cashierSince: now(), you: { mine: false, end: 'LEFT_SHIFT' } },
};
const off = { current: null, toCount: [], lastTurn: null };
const on = {
  ...off,
  current: { id: 's1', shiftNumber: 'SHIFT-000015', tillId: 't1', till: { id: 't1', name: 'Till 1', registerName: 'Front counter' }, cashier: alice, cashierSince: now(), you: { mine: true, end: 'SECOND_PERSON' } },
};

const sell = (who, at = '/cashier') => {
  user = who;
  return render(
    <MemoryRouter initialEntries={[at]}>
      <CashierDashboard />
    </MemoryRouter>
  );
};
const lookAgain = () => act(async () => document.dispatchEvent(new Event('visibilitychange')));

beforeEach(() => {
  Object.values(shiftApi).forEach((f) => f.mockReset());
  localStorage.clear();
  shiftApi.fetchMyTill.mockResolvedValue(off);
  shiftApi.fetchTills.mockResolvedValue([free, busy]);
});

describe('Sell, for somebody with other work to do', () => {
  it('S1: shows the tills and who is on them, instead of asking for opening cash', async () => {
    sell(admin);
    expect(await screen.findByText("You're not on a till")).toBeInTheDocument();
    const [one, two] = [screen.getByRole('region', { name: 'Till 1' }), screen.getByRole('region', { name: 'Till 2' })];
    expect(one).toHaveTextContent('Free');
    expect(two).toHaveTextContent(/Mary Banda, since \d/);
    expect(within(two).getByRole('button', { name: 'End this shift' })).toBeInTheDocument();
    expect(screen.queryByText('Opening Cash')).toBeNull();
    expect(screen.queryByText('Bread Loaf')).toBeNull();
    expect(shiftApi.openShiftForTill).not.toHaveBeenCalled();
  });

  it('takes a till only after "Start selling" and the opening cash', async () => {
    sell(admin);
    fireEvent.click(await screen.findByRole('button', { name: 'Start selling on Till 1' }));
    expect(screen.getByText('Opening Cash')).toBeInTheDocument();
    expect(shiftApi.openShiftForTill).not.toHaveBeenCalled();
    fireEvent.change(screen.getByLabelText(/^Opening Cash/), { target: { value: '200' } });
    shiftApi.openShiftForTill.mockResolvedValue({ id: 's1', tillId: 't1' });
    shiftApi.fetchMyTill.mockResolvedValue(on);
    fireEvent.click(screen.getByRole('button', { name: 'Confirm Opening Balance' }));
    expect(await screen.findByText('Bread Loaf')).toBeInTheDocument();
  });

  it('can go back to the tills without taking one', async () => {
    sell(admin);
    fireEvent.click(await screen.findByRole('button', { name: 'Start selling on Till 1' }));
    fireEvent.click(screen.getByRole('button', { name: 'Back to tills' }));
    expect(await screen.findByText("You're not on a till")).toBeInTheDocument();
    expect(shiftApi.openShiftForTill).not.toHaveBeenCalled();
  });

  it('opens Forecourt and Drafts without a till: no drawer is involved', async () => {
    sell(admin, '/cashier?tab=drafts');
    expect(await screen.findByText('Draft Transactions')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Forecourt' }));
    await waitFor(() => expect(screen.queryByText('Draft Transactions')).toBeNull());
    expect(screen.queryByText("You're not on a till")).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Recent' }));
    expect(await screen.findByText("You're not on a till")).toBeInTheDocument();
  });

  it('D3: a role that does not work a till can look, and nothing more', async () => {
    shiftApi.fetchTills.mockResolvedValue([free, { ...busy, shift: { ...busy.shift, you: { mine: false, end: null } } }]);
    sell({ id: 'a', role: 'AUDITOR', permissions: ['sales:read', 'shifts:viewAll'] });
    expect(await screen.findByText(/Your role does not sell on one/)).toBeInTheDocument();
    expect(screen.queryByText('Bread Loaf')).toBeNull();
    expect(screen.queryByRole('button', { name: /Start selling|End this shift/ })).toBeNull();
  });
});

describe('a cashier on the till', () => {
  it('D2: stops being able to sell when the shift was ended elsewhere, and is told who did it', async () => {
    shiftApi.fetchMyTill.mockResolvedValue(on);
    localStorage.setItem('smartpos:resolvedTillId', 't1');
    sell(alice);
    expect(await screen.findByText('Bread Loaf')).toBeInTheDocument();
    const lastTurn = { reason: 'ENDED_BY_OTHER', tillName: 'Till 1', by: 'Boss', at: now() };
    shiftApi.fetchMyTill.mockResolvedValue({
      current: null,
      toCount: [{ shiftId: 's1', tillName: 'Till 1', endedAt: now(), endedBy: 'Boss' }],
      lastTurn,
    });
    await lookAgain();
    expect(await screen.findByText('Count the cash from Till 1')).toBeInTheDocument();
    expect(screen.getAllByText(/Boss ended your shift/)).toHaveLength(1); // said once
    expect(screen.queryByText('Bread Loaf')).toBeNull();
    expect(screen.getByText('Opening Cash')).toBeInTheDocument();

    // Counted by somebody else meanwhile: who ended it is still worth knowing.
    shiftApi.fetchMyTill.mockResolvedValue({ current: null, toCount: [], lastTurn });
    await lookAgain();
    expect(await screen.findByText(/^Boss ended your shift on Till 1 at/)).toBeInTheDocument();
  });

  it('ending and counting in one go leaves nothing behind asking for the count', async () => {
    const owner = { ...admin, isOwner: true };
    const mine = { ...on.current, cashier: owner, you: { mine: true, end: 'OWNER_ALONE' } };
    shiftApi.fetchMyTill.mockResolvedValue({ ...off, current: mine });
    sell(owner, '/cashier?tab=tools');
    fireEvent.click(await screen.findByRole('button', { name: 'End Shift' }));
    // The server owes a count until it has one, whenever it is asked.
    let state = { ...off, current: mine };
    const ended = { shiftId: 's1', tillName: 'Till 1', endedAt: now(), endedBy: null };
    shiftApi.fetchMyTill.mockImplementation(async () => state);
    shiftApi.endShift.mockImplementation(async () => { state = { ...off, toCount: [ended] }; return { zNumber: 'Z-1', endMode: 'OWNER_ALONE' }; });
    shiftApi.submitDeclaration.mockImplementation(async () => { state = off; });
    shiftApi.closeShift.mockResolvedValue({ variance: 0 });
    fireEvent.change(await screen.findByLabelText(/^Cash counted in the drawer/), { target: { value: '100' } });
    fireEvent.change(screen.getByLabelText(/^Your PIN or password/), { target: { value: 'secret' } });
    fireEvent.click(screen.getByRole('button', { name: 'End shift' }));
    expect(await screen.findByText('Your shift is ended, counted and checked (Z-1).')).toBeInTheDocument();
    expect(await screen.findByText("You're not on a till")).toBeInTheDocument();
    expect(screen.queryByText(/^Count the cash from/)).toBeNull();
  });

  it('S6: a count put off is asked for again, here, until it is done', async () => {
    const owed = { shiftId: 's1', tillName: 'Till 1', endedAt: now(), endedBy: null };
    shiftApi.fetchMyTill.mockResolvedValue({ ...off, toCount: [owed] });
    localStorage.setItem('smartpos:resolvedTillId', 't1');
    sell(alice);
    expect(await screen.findByText('Count the cash from Till 1')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Count now' }));
    fireEvent.click(await screen.findByRole('button', { name: 'Count later' }));
    expect(screen.getByText('Count the cash from Till 1')).toBeInTheDocument();

    fireEvent.click(screen.getByRole('button', { name: 'Count now' }));
    fireEvent.change(await screen.findByLabelText(/^Counted cash/), { target: { value: '480' } });
    shiftApi.submitDeclaration.mockResolvedValue({});
    shiftApi.fetchMyTill.mockResolvedValue(off);
    fireEvent.click(screen.getByRole('button', { name: 'Save count' }));
    await waitFor(() => expect(screen.queryByText('Count the cash from Till 1')).toBeNull());
    expect(shiftApi.submitDeclaration).toHaveBeenCalledWith('s1', { declaredTotal: 480 });
  });

  it('is told who is on the till when somebody else is', async () => {
    localStorage.setItem('smartpos:resolvedTillId', 't2');
    sell(alice);
    expect(await screen.findByText('Till 2 is in use')).toBeInTheDocument();
    expect(screen.getByText(/Mary Banda has been on it since/)).toBeInTheDocument();
  });
});

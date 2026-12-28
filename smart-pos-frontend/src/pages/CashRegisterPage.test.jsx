import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const names = ['fetchPendingReconciliation', 'fetchActiveTills', 'fetchTills', 'fetchShifts', 'fetchZReport', 'fetchShiftReport', 'endShift', 'closeShift', 'submitDeclaration', 'createAdjustment'];
const shiftApi = Object.fromEntries(names.map((n) => [n, vi.fn()]));
let user;
vi.mock('../services/shiftService', () => ({ shiftApi }));
vi.mock('../contexts/AuthContext', () => ({ useAuth: () => ({ user }) }));
const { default: CashRegisterPage } = await import('./CashRegisterPage');

const manager = { id: 'boss', role: 'MANAGER', permissions: ['shifts:operate', 'shifts:reconcile', 'shifts:viewAll', 'shifts:viewExpected', 'shifts:viewVariance', 'shifts:countCash'] };
const supervisor = { ...manager, role: 'SUPERVISOR', permissions: manager.permissions.filter((p) => p !== 'shifts:viewAll') };
const now = new Date().toISOString();
const none = { mine: false, end: null, count: false, check: null };
const row = (n, over = {}) => ({
  id: `s${n}`,
  shiftNumber: `SHIFT-00000${n}`,
  status: 'OPEN',
  till: { name: `Till ${n}` },
  user: { name: 'Alice' },
  openedBy: { id: 'alice', name: 'Alice' },
  cashier: { id: 'brian', name: 'Brian' },
  cashierSince: now,
  openedAt: now,
  you: { ...none, end: 'LEFT_SHIFT' },
  ...over,
});
const waiting = (n, over) => row(n, { status: 'PENDING_RECONCILIATION', endedAt: now, hasDeclaration: false, you: none, ...over });

beforeEach(() => {
  Object.values(shiftApi).forEach((f) => f.mockReset().mockResolvedValue([]));
  user = manager;
});

describe('Cash Register', () => {
  it('N1: names whoever is on the till now, not whoever opened it', async () => {
    shiftApi.fetchActiveTills.mockResolvedValue([row(1)]);
    render(<CashRegisterPage />);
    expect(await screen.findByText('SHIFT-000001 · Brian')).toBeInTheDocument();
    expect(screen.queryByText(/Alice/)).toBeNull();
    expect(screen.getByText(/^Till 1 · since/)).toBeInTheDocument();
  });

  it('a supervisor, who may not list every shift, still sees who is on each till and can end a left one', async () => {
    user = supervisor;
    const { status, ...shift } = row(2);
    shiftApi.fetchTills.mockResolvedValue([{ id: 't1', name: 'Till 1', shift: null }, { id: 't2', name: 'Till 2', shift }]);
    render(<CashRegisterPage />);
    expect(status).toBe('OPEN');
    expect(await screen.findByText('SHIFT-000002 · Brian')).toBeInTheDocument();
    expect(shiftApi.fetchActiveTills).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'End shift' }));
    expect(await screen.findByRole('dialog', { name: "End Brian's shift" })).toBeInTheDocument();
  });

  it('S5: lets somebody allowed to count do it for a cashier who left, and says whose count is still awaited otherwise', async () => {
    shiftApi.fetchPendingReconciliation.mockResolvedValue([
      waiting(3, { you: { ...none, count: true } }),
      waiting(4, { cashier: { id: 'me', name: 'Chanda' } }),
    ]);
    render(<CashRegisterPage />);
    expect(await screen.findByText('Waiting for Chanda')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Count' }));
    const dialog = await screen.findByRole('dialog', { name: 'Count the cash for Brian' });
    fireEvent.change(within(dialog).getByLabelText(/^Counted cash/), { target: { value: '480' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Save count' }));
    expect(await screen.findByText(/The cash of SHIFT-000003 is counted/)).toBeInTheDocument();
    expect(shiftApi.submitDeclaration).toHaveBeenCalledWith('s3', { declaredTotal: 480 });
  });

  it('offers a check only to somebody who may do it, and tells the owner when they are checking themselves', async () => {
    shiftApi.fetchPendingReconciliation.mockResolvedValue([
      waiting(5, { hasDeclaration: true, you: { ...none, check: 'OWNER_ALONE' } }),
      waiting(6, { hasDeclaration: true }),
    ]);
    shiftApi.fetchZReport.mockResolvedValue({
      zNumber: 'Z-000009',
      expectedClosingCash: 500,
      cashier: { name: 'Brian' },
      declaration: { declaredTotal: 480, declaredBy: { name: 'Boss' }, countedFor: { name: 'Brian' } },
    });
    render(<CashRegisterPage />);
    expect(await screen.findByText('Somebody else has to check this one')).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Check' }));
    const dialog = await screen.findByRole('dialog', { name: "Check Brian's shift" });
    expect(dialog).toHaveTextContent('Counted by Boss, for Brian');
    expect(dialog).toHaveTextContent('SHORTK20.00');
    expect(dialog).toHaveTextContent(/As the owner you can still close it/);
    shiftApi.closeShift.mockResolvedValue({});
    shiftApi.fetchShiftReport.mockRejectedValue(new Error('Failed to fetch'));
    fireEvent.click(within(dialog).getByRole('button', { name: 'Close shift' }));
    // It is closed even when its report cannot be shown just then.
    expect(await screen.findByText('SHIFT-000005 is closed. Its Z-report is in Shift History.')).toBeInTheDocument();
    expect(shiftApi.closeShift).toHaveBeenCalledWith('s5', { notes: '' });
  });

  it('keeps the count on screen while the lists behind it refresh', async () => {
    shiftApi.fetchActiveTills.mockResolvedValue([row(1, { cashier: { id: 'boss', name: 'Boss' }, you: { ...none, mine: true, end: 'OWNER_ALONE' } })]);
    shiftApi.endShift.mockResolvedValue({ zNumber: 'Z-000010', endMode: 'OWNER_ALONE' });
    shiftApi.submitDeclaration.mockRejectedValueOnce(new Error('Failed to fetch'));
    render(<CashRegisterPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'End shift' }));
    fireEvent.change(await screen.findByLabelText(/^Cash counted in the drawer/), { target: { value: '480' } });
    fireEvent.change(screen.getByLabelText(/^Your PIN or password/), { target: { value: 'secret' } });
    fireEvent.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'End shift' }));
    expect(await screen.findByRole('dialog', { name: 'Count the cash' })).toBeInTheDocument();
    await waitFor(() => expect(shiftApi.fetchActiveTills).toHaveBeenCalledTimes(2));
    expect(screen.getByRole('dialog', { name: 'Count the cash' })).toBeInTheDocument();
  });

  it('explaining a difference opens on top of the report, not hidden behind it', async () => {
    user = { ...manager, permissions: [...manager.permissions, 'shifts:adjust'] };
    const closed = row(7, { status: 'CLOSED', closedAt: now, variance: -5, you: none });
    shiftApi.fetchShifts.mockResolvedValue([closed]);
    shiftApi.fetchShiftReport.mockResolvedValue({ shift: closed, cash: { expectedCash: 500, countedCash: 495, variance: -5 } });
    render(<CashRegisterPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Report' }));
    const report = await screen.findByText('Expected Cash in Drawer');
    fireEvent.click(screen.getByRole('button', { name: 'Add Adjustment' }));
    const dialog = await screen.findByRole('dialog', { name: 'Add Adjustment' });
    // Both layers share a z-index, so the one that comes later in the page is on top.
    expect(report.compareDocumentPosition(dialog) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  });
});

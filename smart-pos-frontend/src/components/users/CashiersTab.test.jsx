import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

let auth;
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => auth }));
const api = { list: vi.fn(), add: vi.fn(), resetPin: vi.fn(), deactivate: vi.fn(), activate: vi.fn() };
vi.mock('../../services/userService', () => ({ cashierApi: api }));
const fetchBranches = vi.fn();
vi.mock('../../api/branchesApi', () => ({ fetchBranches: (...a) => fetchBranches(...a) }));

const { default: CashiersTab } = await import('./CashiersTab');

const mary = { id: 'u1', name: 'Mary Phiri', branchId: 'main', isActive: true, lastLoginAt: null, pinOnly: true };

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  fetchBranches.mockReset().mockResolvedValue([{ code: 'main', name: 'Main' }, { code: 'north', name: 'North' }]);
  api.list.mockResolvedValue([mary]);
  auth = { user: { id: 'a1', role: 'ADMIN' } };
});

describe('CashiersTab', () => {
  it('lists cashiers as PIN only, with no email or password actions', async () => {
    api.list.mockResolvedValue([mary, { ...mary, id: 'u2', name: 'Locked Lee', locked: true }]);
    render(<CashiersTab />);
    expect(await screen.findByText('Mary Phiri')).toBeInTheDocument();
    expect(screen.getAllByText('PIN only')).toHaveLength(2);
    expect(screen.getByText('Locked')).toBeInTheDocument();
    expect(screen.queryByText(/password/i, { selector: 'button' })).not.toBeInTheDocument();
  });

  it('an Admin picks the branch; the generated PIN is shown once, with a warning it cannot be shown again', async () => {
    api.add.mockResolvedValue({ user: { name: 'New Nora' }, temporaryPin: '482915' });
    render(<CashiersTab />);
    await screen.findByText('Mary Phiri');
    fireEvent.click(screen.getByRole('button', { name: '+ Add cashier' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'New Nora' } });
    await waitFor(() => expect(within(dialog).getByLabelText(/Branch/)).toBeInTheDocument());
    fireEvent.change(within(dialog).getByLabelText(/Branch/), { target: { value: 'north' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add cashier' }));
    expect(await screen.findByTestId('issued-pin')).toHaveTextContent('482915');
    expect(api.add).toHaveBeenCalledWith({ name: 'New Nora', branchId: 'north', pin: undefined });
    expect(screen.getByText(/cannot be shown again/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('issued-pin')).not.toBeInTheDocument());
  });

  it('a Manager has no branch choice (their own branch is used) and never loads the branch list', async () => {
    auth = { user: { id: 'm1', role: 'MANAGER', branchId: 'main' } };
    api.add.mockResolvedValue({ user: { name: 'New Nora' }, temporaryPin: '482915' });
    render(<CashiersTab />);
    await screen.findByText('Mary Phiri');
    fireEvent.click(screen.getByRole('button', { name: '+ Add cashier' }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByLabelText(/Branch/)).not.toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Name/), { target: { value: 'New Nora' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Add cashier' }));
    await screen.findByTestId('issued-pin');
    expect(api.add).toHaveBeenCalledWith({ name: 'New Nora', branchId: 'main', pin: undefined });
    expect(fetchBranches).not.toHaveBeenCalled();
  });

  it('a hand-set PIN must be exactly six digits before anything is sent', async () => {
    render(<CashiersTab />);
    await screen.findByText('Mary Phiri');
    fireEvent.click(screen.getByRole('button', { name: 'Reset PIN' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByLabelText(/Set it myself/));
    fireEvent.change(within(dialog).getByLabelText(/^PIN/), { target: { value: '12345' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set PIN' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('exactly 6 digits');
    expect(api.resetPin).not.toHaveBeenCalled();
  });

  it('shows the server\'s reason when a PIN is refused (for example a weak one)', async () => {
    api.resetPin.mockRejectedValue({ data: { error: 'That PIN is too easy to guess.' } });
    render(<CashiersTab />);
    await screen.findByText('Mary Phiri');
    fireEvent.click(screen.getByRole('button', { name: 'Reset PIN' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.click(within(dialog).getByRole('button', { name: 'Set PIN' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('too easy to guess');
  });

  it('deactivating asks first; cancelling changes nothing', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    render(<CashiersTab />);
    await screen.findByText('Mary Phiri');
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    expect(confirm).toHaveBeenCalled();
    expect(api.deactivate).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    api.deactivate.mockResolvedValue({});
    fireEvent.click(screen.getByRole('button', { name: 'Deactivate' }));
    await waitFor(() => expect(api.deactivate).toHaveBeenCalledWith('u1'));
    confirm.mockRestore();
  });

  it('a deactivated cashier can be reactivated', async () => {
    api.list.mockResolvedValue([{ ...mary, isActive: false }]);
    api.activate.mockResolvedValue({});
    render(<CashiersTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Reactivate' }));
    await waitFor(() => expect(api.activate).toHaveBeenCalledWith('u1'));
  });
});

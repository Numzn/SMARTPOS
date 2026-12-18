import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const refreshUser = vi.fn();
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ refreshUser }) }));
const api = { get: vi.fn(), save: vi.fn() };
vi.mock('../../services/userService', () => ({ securityApi: api }));
const { default: SecurityTab } = await import('./SecurityTab');

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  refreshUser.mockReset();
  api.get.mockResolvedValue({ idleLockMinutes: 10, requireMfaForAdmins: false });
});

describe('SecurityTab', () => {
  it('saves a new lock time and refreshes the profile so tills pick it up', async () => {
    api.save.mockResolvedValue({ idleLockMinutes: 20, requireMfaForAdmins: false });
    render(<SecurityTab />);
    const input = await screen.findByLabelText(/Lock after/);
    expect(screen.getByRole('button', { name: 'Save' })).toBeDisabled();
    fireEvent.change(input, { target: { value: '20' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith({ idleLockMinutes: 20 }));
    expect(await screen.findByRole('status')).toHaveTextContent('Lock time saved.');
    expect(refreshUser).toHaveBeenCalled();
  });

  it('requires two-step sign-in, and explains when the server asks for the admin\'s own setup first', async () => {
    api.save.mockRejectedValue({ data: { error: 'Set up two-step sign-in on your own account first, then require it.' } });
    render(<SecurityTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Require it' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('your own account first');
    expect(api.save).toHaveBeenCalledWith({ requireMfaForAdmins: true });
  });

  it('can stop requiring it', async () => {
    api.get.mockResolvedValue({ idleLockMinutes: 10, requireMfaForAdmins: true });
    api.save.mockResolvedValue({ idleLockMinutes: 10, requireMfaForAdmins: false });
    render(<SecurityTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Stop requiring it' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith({ requireMfaForAdmins: false }));
  });
});

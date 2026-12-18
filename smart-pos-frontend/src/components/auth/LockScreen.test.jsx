import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, fireEvent, act } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

let auth;
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => auth }));
const { default: IdleLockGuard } = await import('./LockScreen');
const { saveTillDevice } = await import('../../lib/tillDevice');

const renderIt = () => render(<MemoryRouter><IdleLockGuard /></MemoryRouter>);

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.clear();
  saveTillDevice({ secret: 's'.repeat(43), tillId: 't1' });
  auth = { user: { id: 'u1', name: 'Mary Phiri', pinOnly: true }, locked: false, lock: vi.fn(), pinLogin: vi.fn(), logout: vi.fn() };
});
afterEach(() => vi.useRealTimers());

const idle = (ms) => act(() => { vi.advanceTimersByTime(ms); });

describe('screen lock', () => {
  it('does nothing for an ordinary email sign-in, or on a device that is not a till', () => {
    auth.user = { id: 'u2', name: 'Boss', pinOnly: false };
    renderIt();
    idle(60 * 60 * 1000);
    expect(auth.lock).not.toHaveBeenCalled();
    auth.user = { id: 'u1', name: 'Mary', pinOnly: true };
    localStorage.clear();
    renderIt();
    idle(60 * 60 * 1000);
    expect(auth.lock).not.toHaveBeenCalled();
  });

  it('warns 30 seconds before locking, and any input cancels the warning', () => {
    renderIt();
    idle(9 * 60 * 1000 + 40 * 1000);
    expect(screen.getByRole('status')).toHaveTextContent(/will lock soon/);
    act(() => { window.dispatchEvent(new Event('pointerdown')); });
    idle(1000);
    expect(screen.queryByRole('status')).not.toBeInTheDocument();
    expect(auth.lock).not.toHaveBeenCalled();
  });

  it('locks after ten idle minutes', () => {
    renderIt();
    idle(10 * 60 * 1000 + 1000);
    expect(auth.lock).toHaveBeenCalledTimes(1);
  });

  it('while locked, the same cashier\'s PIN opens it, and a wrong one is refused', async () => {
    vi.useRealTimers();
    auth.locked = true;
    auth.pinLogin.mockResolvedValueOnce({ success: false, code: 'INVALID_PIN' }).mockResolvedValueOnce({ success: true });
    renderIt();
    expect(screen.getByRole('dialog', { name: 'Screen locked' })).toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/PIN for/), { target: { value: '000111' } });
    expect(await screen.findByRole('alert')).toHaveTextContent('That PIN is not right.');
    await vi.waitFor(() => expect(screen.getByLabelText(/PIN for/)).toHaveValue('')); // the pad clears after a wrong PIN
    fireEvent.change(screen.getByLabelText(/PIN for/), { target: { value: '481516' } });
    await vi.waitFor(() => expect(auth.pinLogin).toHaveBeenLastCalledWith('u1', '481516'));
    expect(auth.pinLogin).toHaveBeenCalledTimes(2); // the wrong PIN was sent once, not again
  });

  it('"Not you?" signs out so the next cashier can pick their name', () => {
    auth.locked = true;
    renderIt();
    fireEvent.click(screen.getByRole('button', { name: 'Not you? Switch cashier' }));
    expect(auth.logout).toHaveBeenCalled();
  });
});

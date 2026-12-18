import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const pinLogin = vi.fn();
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ pinLogin }) }));
const fetchTillStaff = vi.fn();
vi.mock('../../api/devicesApi', () => ({ fetchTillStaff: (...a) => fetchTillStaff(...a) }));

const { default: PinSignIn } = await import('./PinSignIn');
const { saveTillDevice, getTillDevice } = await import('../../lib/tillDevice');

const renderIt = (props = {}) =>
  render(
    <MemoryRouter initialEntries={['/login']}>
      <Routes>
        <Route path="/login" element={<PinSignIn onUseEmail={props.onUseEmail || (() => {})} onDeviceGone={props.onDeviceGone || (() => {})} />} />
        <Route path="/cashier" element={<div>Till screen</div>} />
      </Routes>
    </MemoryRouter>
  );
const type = (pin) => fireEvent.change(screen.getByLabelText(/PIN for/), { target: { value: pin } });

beforeEach(() => {
  localStorage.clear();
  pinLogin.mockReset();
  fetchTillStaff.mockReset();
  saveTillDevice({ secret: 's'.repeat(43), tillId: 't1', tillName: 'Till 1', branchId: 'main' });
  fetchTillStaff.mockResolvedValue({ staff: [{ id: 'u1', name: 'Mary Phiri' }, { id: 'u2', name: 'Peter Banda' }] });
});

describe('PinSignIn', () => {
  it('shows a tile for each cashier, then the PIN pad for the one chosen', async () => {
    renderIt();
    expect(await screen.findByRole('button', { name: /Mary Phiri/ })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: /Peter Banda/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /Mary Phiri/ }));
    expect(screen.getByText('Hello, Mary Phiri')).toBeInTheDocument();
    expect(screen.getByLabelText('PIN for Mary Phiri')).toBeInTheDocument();
  });

  it('signs in with the chosen cashier and PIN, then goes to the till', async () => {
    pinLogin.mockResolvedValue({ success: true, user: { role: 'CASHIER' } });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /Mary Phiri/ }));
    type('481516');
    await waitFor(() => expect(pinLogin).toHaveBeenCalledWith('u1', '481516'));
    expect(await screen.findByText('Till screen')).toBeInTheDocument();
  });

  it('a wrong PIN shows one plain message and clears the pad', async () => {
    pinLogin.mockResolvedValue({ success: false, code: 'INVALID_PIN', error: 'x' });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /Mary Phiri/ }));
    type('000111');
    expect(await screen.findByRole('alert')).toHaveTextContent('That PIN is not right.');
    await waitFor(() => expect(screen.getByLabelText(/PIN for/)).toHaveValue(''));
    expect(pinLogin).toHaveBeenCalledTimes(1); // a wrong PIN is never re-sent by itself
  });

  it('a locked cashier is told to wait or ask a manager', async () => {
    pinLogin.mockResolvedValue({ success: false, code: 'PIN_LOCKED', error: 'x' });
    renderIt();
    fireEvent.click(await screen.findByRole('button', { name: /Mary Phiri/ }));
    type('000111');
    expect(await screen.findByRole('alert')).toHaveTextContent(/Wait a few minutes/);
  });

  it('a switched-off device is forgotten and the screen is handed back for set-up', async () => {
    const onDeviceGone = vi.fn();
    fetchTillStaff.mockRejectedValue({ status: 401, data: { code: 'DEVICE_NOT_ENROLLED' } });
    renderIt({ onDeviceGone });
    await waitFor(() => expect(onDeviceGone).toHaveBeenCalled());
    expect(getTillDevice()).toBeNull();
  });

  it('offers a way back to email sign-in, and a retry when the server is unreachable', async () => {
    const onUseEmail = vi.fn();
    fetchTillStaff.mockRejectedValueOnce({ kind: 'network' });
    renderIt({ onUseEmail });
    expect(await screen.findByRole('alert')).toHaveTextContent(/Cannot reach the server/);
    fetchTillStaff.mockResolvedValue({ staff: [{ id: 'u1', name: 'Mary Phiri' }] });
    fireEvent.click(screen.getByRole('button', { name: 'Try again' }));
    expect(await screen.findByRole('button', { name: /Mary Phiri/ })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Use email and password' }));
    expect(onUseEmail).toHaveBeenCalled();
  });

  it('says so when no cashiers are set up', async () => {
    fetchTillStaff.mockResolvedValue({ staff: [] });
    renderIt();
    expect(await screen.findByText(/No cashiers are set up/)).toBeInTheDocument();
  });
});

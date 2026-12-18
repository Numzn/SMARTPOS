import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const d = { fetchDevices: vi.fn(), fetchEnrollableTills: vi.fn(), createEnrolmentCode: vi.fn(), revokeDevice: vi.fn() };
vi.mock('../../api/devicesApi', () => d);
const { default: TillsTab } = await import('./TillsTab');

const device = { id: 'd1', name: 'Front till', branchId: 'main', till: { id: 't1', name: 'Till 1', code: 'T1' }, enrolledAt: '2026-12-18T08:00:00Z', lastSeenAt: null, revokedAt: null };

beforeEach(() => {
  Object.values(d).forEach((f) => f.mockReset());
  d.fetchDevices.mockResolvedValue([device]);
  d.fetchEnrollableTills.mockResolvedValue([{ id: 't1', name: 'Till 1', registerName: 'Register A', branchId: 'main~017uvki10i' }]);
});

describe('TillsTab', () => {
  it('lists set-up devices with their till and status', async () => {
    d.fetchDevices.mockResolvedValue([device, { ...device, id: 'd2', name: 'Old tablet', revokedAt: '2026-12-17T08:00:00Z' }]);
    render(<TillsTab />);
    expect(await screen.findByText('Front till')).toBeInTheDocument();
    expect(screen.getByText('Active')).toBeInTheDocument();
    expect(screen.getByText('Switched off')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Switch off' })).toHaveLength(1);
  });

  it('creates a code for the chosen till and shows it once with its use-by time', async () => {
    d.createEnrolmentCode.mockResolvedValue({ code: 'ABCD-2345', expiresAt: '2026-12-18T09:15:00Z', till: { id: 't1', name: 'Till 1' } });
    render(<TillsTab />);
    await screen.findByText('Front till');
    fireEvent.click(screen.getByRole('button', { name: 'Set up a till' }));
    const dialog = await screen.findByRole('dialog');
    // The hidden suffix that keeps branch codes unique across businesses is never shown to people.
    expect(within(dialog).getByRole('option', { name: /Till 1 — Register A \(main\)/ })).toBeInTheDocument();
    expect(dialog.textContent).not.toMatch(/~/);
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create code' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('Choose a till.');
    fireEvent.change(within(dialog).getByLabelText(/Which till/), { target: { value: 't1' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Create code' }));
    expect(await screen.findByTestId('enrol-code')).toHaveTextContent('ABCD-2345');
    expect(d.createEnrolmentCode).toHaveBeenCalledWith('t1');
    expect(screen.getByText(/works once and lasts 15 minutes/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Done' }));
    await waitFor(() => expect(screen.queryByTestId('enrol-code')).not.toBeInTheDocument());
  });

  it('switching a device off asks first, then refreshes', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    d.revokeDevice.mockResolvedValue({});
    render(<TillsTab />);
    fireEvent.click(await screen.findByRole('button', { name: 'Switch off' }));
    expect(d.revokeDevice).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Switch off' }));
    await waitFor(() => expect(d.revokeDevice).toHaveBeenCalledWith('d1'));
    await waitFor(() => expect(d.fetchDevices).toHaveBeenCalledTimes(2));
    confirm.mockRestore();
  });

  it('says so when nothing is set up, and shows a load failure plainly', async () => {
    d.fetchDevices.mockResolvedValue([]);
    const { unmount } = render(<TillsTab />);
    expect(await screen.findByText('No tills are set up yet.')).toBeInTheDocument();
    unmount();
    d.fetchDevices.mockRejectedValue({ data: { error: 'Not allowed.' } });
    render(<TillsTab />);
    expect(await screen.findByRole('alert')).toHaveTextContent('Not allowed.');
  });
});

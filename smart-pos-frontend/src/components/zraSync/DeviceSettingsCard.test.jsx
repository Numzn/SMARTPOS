import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';

const api = { get: vi.fn(), save: vi.fn(), test: vi.fn() };
vi.mock('../../api/zraDeviceApi', () => ({ zraDeviceApi: api }));
const { default: DeviceSettingsCard } = await import('./DeviceSettingsCard');

const saved = {
  enabled: true, baseUrl: 'http://10.0.0.5:8080', basePath: '', username: 'vsdc', passwordSet: true,
  tpin: '2000000001', bhfId: '000', dvcSrlNo: 'SER-1', lastCheckAt: null, lastCheckOk: null,
};
const fill = (label, value) => fireEvent.change(screen.getByLabelText(label), { target: { value } });

beforeEach(() => Object.values(api).forEach((f) => f.mockReset()));

describe('DeviceSettingsCard', () => {
  it('a business without a device is told so, and saves its own details with the password', async () => {
    api.get.mockResolvedValue({ managedByServer: false, configured: false, settings: null, status: null });
    api.save.mockResolvedValue({ settings: saved });
    const onChanged = vi.fn();
    render(<DeviceSettingsCard onChanged={onChanged} />);
    expect(await screen.findByText(/not set up yet, so sales cannot be sent to ZRA/)).toBeInTheDocument();
    fill(/Device address/, 'http://10.0.0.5:8080');
    fill(/Tax number/, '2000000001');
    fill(/Device serial/, 'SER-1');
    fill(/Device username/, 'vsdc');
    fill(/Device password/, 'secret-pw');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ baseUrl: 'http://10.0.0.5:8080', tpin: '2000000001', dvcSrlNo: 'SER-1', username: 'vsdc', password: 'secret-pw', bhfId: '000' })));
    expect(await screen.findByRole('status')).toHaveTextContent('Saved.');
    expect(onChanged).toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeInTheDocument();
  });

  it('shows each problem next to its field', async () => {
    api.get.mockResolvedValue({ managedByServer: false, configured: false, settings: null });
    api.save.mockRejectedValue({ data: { error: 'Some details need fixing.', details: { tpin: 'A tax number (TPIN) has 10 digits.', baseUrl: 'That address cannot be used for a tax device.' } } });
    render(<DeviceSettingsCard />);
    await screen.findByLabelText(/Device address/);
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('A tax number (TPIN) has 10 digits.')).toBeInTheDocument();
    expect(screen.getByText('That address cannot be used for a tax device.')).toBeInTheDocument();
  });

  it('an existing setup never shows the password and keeps it when left empty', async () => {
    api.get.mockResolvedValue({ managedByServer: false, configured: true, settings: saved });
    api.save.mockResolvedValue({ settings: saved });
    render(<DeviceSettingsCard />);
    const password = await screen.findByLabelText(/Device password/);
    expect(password).toHaveValue('');
    expect(screen.getByText(/A password is saved/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Tax number/)).toHaveValue('2000000001');
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.save).toHaveBeenCalledWith(expect.objectContaining({ password: '' })));
  });

  it('reports the result of a connection test', async () => {
    api.get.mockResolvedValue({ managedByServer: false, configured: true, settings: saved });
    api.test.mockResolvedValue({ ok: false, message: 'The device answered, but the username or password was refused.' });
    render(<DeviceSettingsCard />);
    fireEvent.click(await screen.findByRole('button', { name: 'Test connection' }));
    expect(await screen.findByText(/username or password was refused/)).toBeInTheDocument();
  });

  it('the original business is told its device is set on the server', async () => {
    api.get.mockResolvedValue({ managedByServer: true, configured: true, settings: null });
    render(<DeviceSettingsCard />);
    expect(await screen.findByText(/set up on the server/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/Device address/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Test connection' })).toBeInTheDocument();
  });
});

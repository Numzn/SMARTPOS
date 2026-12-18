import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent, within } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const registrations = vi.fn();
const approve = vi.fn();
vi.mock('../../lib/platformApi', async (orig) => ({
  ...(await orig()),
  platformApi: { registrations: (...a) => registrations(...a), approve: (...a) => approve(...a) },
}));
const Page = (await import('./PlatformRegistrationsPage')).default;

const item = (over) => ({
  id: 'r1', tradingName: 'Acme', legalName: 'Acme Ltd', tpin: '1234567890', contactName: 'A', contactEmail: 'a@acme.zm',
  adminName: 'A', adminEmail: 'a@acme.zm', source: 'SELF_SERVICE', status: 'PENDING', createdAt: new Date().toISOString(), duplicates: [], ...over,
});
const setup = (items) => {
  registrations.mockResolvedValue({ total: items.length, page: 1, pageSize: 20, items });
  return render(<MemoryRouter><Page /></MemoryRouter>);
};

beforeEach(() => { registrations.mockReset(); approve.mockReset(); });

describe('registration review', () => {
  it('shows nothing extra for a business that looks new', async () => {
    setup([item()]);
    await screen.findByRole('button', { name: /approve/i });
    expect(screen.queryByLabelText(/looks like a business we already know/i)).toBeNull();
  });

  it('says in plain words why an application looks like one we know', async () => {
    setup([item({ duplicates: [{ kind: 'ADMIN_EMAIL', severity: 'warn', with: { type: 'APPLICATION', id: 'r0', name: 'Old Acme', status: 'REJECTED' } }] })]);
    const note = await screen.findByLabelText(/looks like a business we already know/i);
    expect(note).toHaveTextContent(/same administrator email: old acme \(application, rejected\)/i);
  });

  it('a tax number that belongs to a customer needs a deliberate yes before approval', async () => {
    approve.mockResolvedValue({ created: true, tenant: { tradingName: 'Acme' }, registration: { adminEmail: 'a@acme.zm' } });
    setup([item({ duplicates: [{ kind: 'TPIN', severity: 'block', with: { type: 'CUSTOMER', id: 't1', name: 'Other Shop', status: 'ACTIVE' } }] })]);
    fireEvent.click(await screen.findByRole('button', { name: /approve/i }));
    const dialog = await screen.findByRole('dialog');
    const go = within(dialog).getByRole('button', { name: /approve and create customer/i });
    expect(go).toBeDisabled();
    fireEvent.click(within(dialog).getByRole('checkbox'));
    expect(go).toBeEnabled();
    fireEvent.click(go);
    await waitFor(() => expect(approve).toHaveBeenCalledWith('r1', { acknowledgeDuplicates: true }));
  });

  it('an ordinary approval needs no extra step and sends no acknowledgement', async () => {
    approve.mockResolvedValue({ created: true, tenant: { tradingName: 'Acme' }, registration: { adminEmail: 'a@acme.zm' } });
    setup([item()]);
    fireEvent.click(await screen.findByRole('button', { name: /approve/i }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).queryByRole('checkbox')).toBeNull();
    fireEvent.click(within(dialog).getByRole('button', { name: /approve and create customer/i }));
    await waitFor(() => expect(approve).toHaveBeenCalledWith('r1', {}));
  });
});

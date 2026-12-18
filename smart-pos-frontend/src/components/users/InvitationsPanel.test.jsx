import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';

const api = { list: vi.fn(), create: vi.fn(), resend: vi.fn(), revoke: vi.fn() };
vi.mock('../../services/userService', async () => {
  const actual = await vi.importActual('../../services/userService');
  return { ...actual, invitationApi: api };
});
const fetchBranches = vi.fn();
vi.mock('../../api/branchesApi', () => ({ fetchBranches: (...a) => fetchBranches(...a) }));
const { default: InvitationsPanel } = await import('./InvitationsPanel');

const row = (over = {}) => ({ id: 'i1', email: 'lee@example.com', role: 'MANAGER', status: 'SENT', invitedBy: 'Boss', expiresAt: '2026-12-21T08:00:00Z', ...over });
const list = (over = {}) => ({ emailEnabled: true, allowedRoles: ['MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR'], invitations: [row()], ...over });

beforeEach(() => {
  Object.values(api).forEach((f) => f.mockReset());
  fetchBranches.mockReset().mockResolvedValue({ branches: [{ code: 'main', name: 'Main' }] });
  api.list.mockResolvedValue(list());
});

describe('InvitationsPanel', () => {
  it('lists invitations with their status, and offers resend and cancel only while open', async () => {
    api.list.mockResolvedValue(list({ invitations: [row(), row({ id: 'i2', email: 'done@example.com', status: 'ACCEPTED' }), row({ id: 'i3', email: 'bad@example.com', status: 'FAILED' })] }));
    render(<InvitationsPanel />);
    expect(await screen.findByText('lee@example.com')).toBeInTheDocument();
    expect(screen.getByText('Accepted')).toBeInTheDocument();
    expect(screen.getByText('Email failed')).toBeInTheDocument();
    expect(screen.getAllByRole('button', { name: 'Resend' })).toHaveLength(2);
    expect(screen.getAllByRole('button', { name: 'Cancel' })).toHaveLength(2);
  });

  it('offers only the roles the server says this person may invite, and no Invite button when none', async () => {
    api.list.mockResolvedValue(list({ allowedRoles: [] }));
    const { unmount } = render(<InvitationsPanel />);
    await screen.findByText('lee@example.com');
    expect(screen.queryByRole('button', { name: '+ Invite staff' })).not.toBeInTheDocument();
    unmount();
    api.list.mockResolvedValue(list());
    render(<InvitationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    const options = within(dialog).getAllByRole('option').map((o) => o.textContent);
    expect(options).toEqual(expect.arrayContaining(['Manager', 'Supervisor', 'Viewer', 'Auditor']));
    expect(options).not.toContain('Administrator');
    expect(options).not.toContain('Cashier');
  });

  it('checks the address, sends the invitation, and says it went by email', async () => {
    api.create.mockResolvedValue(row({ email: 'new@example.com' }));
    render(<InvitationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Email address/), { target: { value: 'nope' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('valid email');
    expect(api.create).not.toHaveBeenCalled();
    fireEvent.change(within(dialog).getByLabelText(/Email address/), { target: { value: 'new@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(api.create).toHaveBeenCalledWith({ email: 'new@example.com', role: 'MANAGER', branchId: undefined, accessEndsAt: undefined }));
    expect(await screen.findByRole('status')).toHaveTextContent('Invitation sent to new@example.com');
  });

  it('an auditor invitation carries an end date', async () => {
    api.create.mockResolvedValue(row({ role: 'AUDITOR' }));
    render(<InvitationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Role/), { target: { value: 'AUDITOR' } });
    expect(within(dialog).getByLabelText(/Access ends on/)).toBeInTheDocument();
    fireEvent.change(within(dialog).getByLabelText(/Email address/), { target: { value: 'aud@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    await waitFor(() => expect(api.create).toHaveBeenCalled());
    expect(api.create.mock.calls[0][0].accessEndsAt).toMatch(/^\d{4}-\d{2}-\d{2}T/);
  });

  it('while email is off, the link is shown once for the inviter to hand over', async () => {
    api.list.mockResolvedValue(list({ emailEnabled: false }));
    api.create.mockResolvedValue(row({ email: 'link@example.com', invitePath: `/invite/${'A'.repeat(43)}` }));
    render(<InvitationsPanel />);
    expect(await screen.findByText(/Email is switched off/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: '+ Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Email address/), { target: { value: 'link@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await screen.findByTestId('invite-link')).toHaveTextContent(`/invite/${'A'.repeat(43)}`);
    expect(screen.getByText(/cannot be shown again/)).toBeInTheDocument();
  });

  it('shows the server\'s reason when an invitation is refused', async () => {
    api.create.mockRejectedValue({ data: { error: 'This person already works in this business.' } });
    render(<InvitationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: '+ Invite staff' }));
    const dialog = await screen.findByRole('dialog');
    fireEvent.change(within(dialog).getByLabelText(/Email address/), { target: { value: 'dup@example.com' } });
    fireEvent.click(within(dialog).getByRole('button', { name: 'Send invitation' }));
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('already works');
  });

  it('cancel asks first; resend reports the cooldown', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    api.revoke.mockResolvedValue({ revoked: true });
    api.resend.mockRejectedValue({ data: { error: 'Wait a minute before sending it again.' } });
    render(<InvitationsPanel />);
    fireEvent.click(await screen.findByRole('button', { name: 'Cancel' }));
    expect(api.revoke).not.toHaveBeenCalled();
    confirm.mockReturnValue(true);
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    await waitFor(() => expect(api.revoke).toHaveBeenCalledWith('i1'));
    fireEvent.click(screen.getByRole('button', { name: 'Resend' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Wait a minute');
    confirm.mockRestore();
  });
});

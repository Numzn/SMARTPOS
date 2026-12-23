import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const invitation = vi.fn();
const accept = vi.fn();
vi.mock('../../lib/platformApi', () => ({
  publicApi: { invitation: (...a) => invitation(...a), accept: (...a) => accept(...a) },
  readError: (e, fallback) => ({ message: e?.data?.error || fallback || 'Failed', fields: e?.data?.details || {} }),
}));
const { default: AcceptInvitationPage } = await import('./AcceptInvitationPage');

const renderIt = () =>
  render(
    <MemoryRouter initialEntries={['/invite/tok']}>
      <Routes><Route path="/invite/:token" element={<AcceptInvitationPage />} /></Routes>
    </MemoryRouter>
  );
const staff = { kind: 'STAFF', company: 'Acme Shop', email: 'lee@example.com', role: 'AUDITOR', roleLabel: 'Auditor', invitedBy: 'Boss Bwalya', accessEndsAt: '2027-03-18T00:00:00Z', accountExists: false, expiresAt: '2026-12-21T08:00:00Z' };

beforeEach(() => { invitation.mockReset(); accept.mockReset(); });

describe('AcceptInvitationPage (staff invitation)', () => {
  it('says who invited you, as what, and until when, and asks a new person for a name and password', async () => {
    invitation.mockResolvedValue(staff);
    renderIt();
    expect(await screen.findByRole('heading', { name: 'Join Acme Shop' })).toBeInTheDocument();
    expect(screen.getByText(/Boss Bwalya invited you as Auditor, with access until/)).toBeInTheDocument();
    expect(screen.getByLabelText(/Your full name/)).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Create my account' })).toBeInTheDocument();
  });

  it('joins, then tells a staff member to sign in (no "workspace not ready" message)', async () => {
    invitation.mockResolvedValue(staff);
    accept.mockResolvedValue({ kind: 'STAFF', company: 'Acme Shop', email: 'lee@example.com', newAccount: true });
    renderIt();
    fireEvent.change(await screen.findByLabelText(/Your full name/), { target: { value: 'Lee Banda' } });
    fireEvent.change(screen.getByLabelText(/Choose a password/), { target: { value: 'a long passphrase here' } });
    fireEvent.change(screen.getByLabelText(/Repeat the password/), { target: { value: 'a long passphrase here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('tok', { name: 'Lee Banda', password: 'a long passphrase here' }));
    expect(await screen.findByText(/Your account is ready/)).toBeInTheDocument();
    expect(screen.queryByText(/not available yet/)).not.toBeInTheDocument();
  });

  it('tells a new company administrator their workspace is ready', async () => {
    invitation.mockResolvedValue({ ...staff, kind: 'COMPANY_ADMIN' });
    accept.mockResolvedValue({ kind: 'COMPANY_ADMIN', company: 'Acme Shop', email: 'lee@example.com', newAccount: true });
    renderIt();
    fireEvent.change(await screen.findByLabelText(/Your full name/), { target: { value: 'Lee Banda' } });
    fireEvent.change(screen.getByLabelText(/Choose a password/), { target: { value: 'a long passphrase here' } });
    fireEvent.change(screen.getByLabelText(/Repeat the password/), { target: { value: 'a long passphrase here' } });
    fireEvent.click(screen.getByRole('button', { name: 'Create my account' }));
    expect(await screen.findByText(/workspace is ready/)).toBeInTheDocument();
    expect(screen.queryByText(/not available yet/)).not.toBeInTheDocument();
  });

  it('an existing account is asked only for its current password', async () => {
    invitation.mockResolvedValue({ ...staff, accountExists: true });
    renderIt();
    expect(await screen.findByLabelText(/Your current password/)).toBeInTheDocument();
    expect(screen.queryByLabelText(/full name/)).not.toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Confirm and join' })).toBeInTheDocument();
    expect(screen.getByText(/lee@example.com already has an account here, so there is no new password to create/)).toBeInTheDocument();
    expect(screen.getByText(/Forgotten it\? Ask Boss Bwalya/)).toBeInTheDocument();
  });

  it('a platform login is told to use another email, and is never asked for a password', async () => {
    invitation.mockResolvedValue({ ...staff, kind: 'COMPANY_ADMIN', accountExists: true, needsOtherEmail: true });
    renderIt();
    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('lee@example.com is already used to sign in to the NUMZ platform');
    expect(alert).toHaveTextContent('Ask NUMZ to send the invitation for Acme Shop to a different email address');
    expect(screen.queryByLabelText(/password/i)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('a dead link shows the plain message', async () => {
    invitation.mockRejectedValue({ data: { error: 'This invitation link is invalid or has expired.' } });
    renderIt();
    expect(await screen.findByRole('alert')).toHaveTextContent('invalid or has expired');
  });
});

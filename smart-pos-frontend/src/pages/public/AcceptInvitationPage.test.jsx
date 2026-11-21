import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const invitation = vi.fn();
const accept = vi.fn();
vi.mock('../../lib/platformApi', async (orig) => ({
  ...(await orig()),
  publicApi: { invitation: (...a) => invitation(...a), accept: (...a) => accept(...a) },
}));
const AcceptInvitationPage = (await import('./AcceptInvitationPage')).default;

const setup = () =>
  render(
    <MemoryRouter initialEntries={['/invite/abc']}>
      <Routes><Route path="/invite/:token" element={<AcceptInvitationPage />} /></Routes>
    </MemoryRouter>
  );

beforeEach(() => {
  invitation.mockReset();
  accept.mockReset();
});

describe('AcceptInvitationPage', () => {
  it('shows one message for any bad link', async () => {
    invitation.mockRejectedValue({ data: { error: 'This invitation link is invalid or has expired. Ask NUMZ to send a new one.' } });
    setup();
    expect(await screen.findByRole('alert')).toHaveTextContent(/invalid or has expired/i);
  });

  it('a new administrator chooses a name and password; mismatching passwords are caught before sending', async () => {
    invitation.mockResolvedValue({ company: 'Acme Ltd', email: 'chanda@acme.zm', accountExists: false, expiresAt: '2030-01-01T00:00:00Z' });
    setup();
    fireEvent.change(await screen.findByLabelText(/your full name/i), { target: { value: 'Chanda Mwansa' } });
    fireEvent.change(screen.getByLabelText(/choose a password/i), { target: { value: 'correct horse battery' } });
    fireEvent.change(screen.getByLabelText(/repeat the password/i), { target: { value: 'something else entirely' } });
    fireEvent.click(screen.getByRole('button', { name: /create my account/i }));
    expect(await screen.findByText(/do not match/i)).toBeInTheDocument();
    expect(accept).not.toHaveBeenCalled();

    accept.mockResolvedValue({ company: 'Acme Ltd', newAccount: true });
    fireEvent.change(screen.getByLabelText(/repeat the password/i), { target: { value: '' } });
    fireEvent.change(screen.getByLabelText(/repeat the password/i), { target: { value: 'correct horse battery' } });
    fireEvent.click(screen.getByRole('button', { name: /create my account/i }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('abc', { name: 'Chanda Mwansa', password: 'correct horse battery' }));
    expect(await screen.findByText(/you are all set/i)).toBeInTheDocument();
    expect(screen.getByText(/workspace is not available yet/i)).toBeInTheDocument();
  });

  it('an existing identity only proves its current password', async () => {
    invitation.mockResolvedValue({ company: 'Acme Ltd', email: 'chanda@acme.zm', accountExists: true, expiresAt: '2030-01-01T00:00:00Z' });
    accept.mockResolvedValue({ company: 'Acme Ltd', newAccount: false });
    setup();
    expect(await screen.findByLabelText(/your current password/i)).toBeInTheDocument();
    expect(screen.queryByLabelText(/your full name/i)).not.toBeInTheDocument();
    fireEvent.change(screen.getByLabelText(/your current password/i), { target: { value: 'my old password' } });
    fireEvent.click(screen.getByRole('button', { name: /become administrator/i }));
    await waitFor(() => expect(accept).toHaveBeenCalledWith('abc', { password: 'my old password' }));
  });

  it('asks browsers not to send the link onward as a referrer', async () => {
    invitation.mockResolvedValue({ company: 'Acme Ltd', email: 'a@b.zm', accountExists: false, expiresAt: '2030-01-01T00:00:00Z' });
    setup();
    await screen.findByLabelText(/your full name/i);
    expect(document.head.querySelector('meta[name="referrer"][content="no-referrer"]')).not.toBeNull();
  });
});

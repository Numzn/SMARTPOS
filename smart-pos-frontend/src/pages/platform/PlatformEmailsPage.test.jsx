import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import PlatformEmailsPage from './PlatformEmailsPage';
import { platformApi } from '../../lib/platformApi';

vi.mock('../../lib/platformApi', () => ({
  platformApi: { emails: vi.fn(), resendEmail: vi.fn() },
  readError: (e) => ({ message: e?.message || 'Something went wrong.' }),
}));

const failed = {
  id: 'e1',
  status: 'FAILED',
  recipientEmail: 'chanda@acme.zm',
  attempts: 4,
  lastError: 'ECONNREFUSED',
  updatedAt: '2030-01-08T10:00:00.000Z',
  tenant: { id: 't1', tradingName: 'Acme Ltd' },
};

describe('PlatformEmailsPage', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    platformApi.emails.mockResolvedValue({ emails: [failed], counts: { FAILED: 1, PENDING: 0, SENT: 0, CANCELLED: 0 } });
    platformApi.resendEmail.mockResolvedValue({ id: 'e1', status: 'PENDING' });
  });

  it('lists failed emails by default and offers Resend', async () => {
    render(<PlatformEmailsPage />);
    expect(await screen.findByText('Acme Ltd')).toBeInTheDocument();
    expect(platformApi.emails).toHaveBeenCalledWith({ status: 'FAILED' });
    expect(screen.getByRole('button', { name: 'Resend invitation to chanda@acme.zm' })).toBeInTheDocument();
    expect(screen.getByText('ECONNREFUSED')).toBeInTheDocument();
  });

  it('resends a failed email and reloads the list', async () => {
    render(<PlatformEmailsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resend invitation to chanda@acme.zm' }));
    await waitFor(() => expect(platformApi.resendEmail).toHaveBeenCalledWith('e1'));
    expect(await screen.findByText(/queued again/)).toBeInTheDocument();
    expect(platformApi.emails).toHaveBeenCalledTimes(2);
  });

  it('shows the server message when a resend is refused', async () => {
    platformApi.resendEmail.mockRejectedValue(new Error('Only a failed email can be resent.'));
    render(<PlatformEmailsPage />);
    fireEvent.click(await screen.findByRole('button', { name: 'Resend invitation to chanda@acme.zm' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Only a failed email can be resent.');
  });

  it('never shows a link or token', async () => {
    render(<PlatformEmailsPage />);
    await screen.findByText('Acme Ltd');
    expect(document.body.textContent).not.toMatch(/\/invite\//);
  });
});

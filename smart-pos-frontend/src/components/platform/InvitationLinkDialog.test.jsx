import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import InvitationLinkDialog from './InvitationLinkDialog';

const inv = { token: 'T'.repeat(43), email: 'chanda@acme.zm', expiresAt: '2030-01-08T10:00:00.000Z' };

describe('InvitationLinkDialog', () => {
  it('shows the one-time link, who it is for, and says it is shown once', () => {
    render(<InvitationLinkDialog invitation={inv} company="Acme Ltd" onClose={vi.fn()} />);
    expect(screen.getByLabelText(/one-time link/i).value).toBe(`${window.location.origin}/invite/${'T'.repeat(43)}`);
    expect(screen.getByText(/chanda@acme.zm/)).toBeInTheDocument();
    expect(screen.getByText(/only once/i)).toBeInTheDocument();
    expect(screen.getByText(/no password is created or sent/i)).toBeInTheDocument();
  });
  it('renders nothing without an invitation', () => {
    const { container } = render(<InvitationLinkDialog invitation={null} onClose={vi.fn()} />);
    expect(container).toBeEmptyDOMElement();
  });
});

import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const logout = vi.fn();
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ logout, refreshUser: vi.fn(), replaceToken: vi.fn() }) }));
vi.mock('../../lib/apiClient', () => ({ api: { get: vi.fn().mockResolvedValue({ data: { enabled: false } }), post: vi.fn() } }));
const { default: MfaRequiredGate } = await import('./MfaRequiredGate');

describe('MfaRequiredGate', () => {
  it('explains the rule, offers the setup, and lets the person sign out', async () => {
    render(<MemoryRouter><MfaRequiredGate /></MemoryRouter>);
    expect(screen.getByRole('heading', { name: /Two-step sign-in is required/ })).toBeInTheDocument();
    expect(await screen.findByRole('button', { name: 'Set it up' })).toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: 'Sign out' }));
    expect(logout).toHaveBeenCalled();
  });
});

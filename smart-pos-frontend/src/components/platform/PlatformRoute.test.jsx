import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let mockAuth;
vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => mockAuth }));
const PlatformRoute = (await import('./PlatformRoute')).default;

const renderIt = () =>
  render(
    <MemoryRouter initialEntries={['/platform']}>
      <Routes>
        <Route path="/platform" element={<PlatformRoute><div>Platform area</div></PlatformRoute>} />
        <Route path="/login" element={<div>Login page</div>} />
      </Routes>
    </MemoryRouter>
  );

describe('PlatformRoute', () => {
  it('sends signed-out visitors to the login page', () => {
    mockAuth = { isAuthenticated: false, loading: false, user: null };
    renderIt();
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });
  it('refuses a customer user, even an administrator', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'ADMIN', platform: null } };
    renderIt();
    expect(screen.queryByText('Platform area')).not.toBeInTheDocument();
    expect(screen.getByText(/platform administrators/i)).toBeInTheDocument();
  });
  it('lets a platform owner in', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'VIEWER', platform: { role: 'PLATFORM_OWNER' } } };
    renderIt();
    expect(screen.getByText('Platform area')).toBeInTheDocument();
  });
  it('waits while the session is loading', () => {
    mockAuth = { isAuthenticated: false, loading: true, user: null };
    renderIt();
    expect(screen.queryByText('Login page')).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toBeInTheDocument();
  });
});

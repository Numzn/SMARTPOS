import React from 'react';
import { describe, it, expect, vi } from 'vitest';
import { render, screen } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let mockAuth = { isAuthenticated: true, loading: false, user: { role: 'CASHIER', permissions: [] } };
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

const ProtectedRoute = (await import('./ProtectedRoute')).default;

function renderAt(path, element) {
  return render(
    <MemoryRouter initialEntries={[path]}>
      <Routes>
        <Route path={path} element={element} />
        <Route path="/login" element={<div>Login page</div>} />
      </Routes>
    </MemoryRouter>
  );
}

describe('ProtectedRoute', () => {
  it('redirects to /login when not authenticated', () => {
    mockAuth = { isAuthenticated: false, loading: false, user: null };
    renderAt('/zra-sync', <ProtectedRoute requiredPermission="zra:read"><div>ZRA Sync</div></ProtectedRoute>);
    expect(screen.getByText('Login page')).toBeInTheDocument();
  });

  it('denies a zra:status-only user (e.g. a Cashier) access to a zra:read-gated route — the direct fix for zra:status never implying page access', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'CASHIER', permissions: ['zra:status'] } };
    renderAt('/zra-sync', <ProtectedRoute requiredPermission="zra:read"><div>ZRA Sync</div></ProtectedRoute>);
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
    expect(screen.queryByText('ZRA Sync')).not.toBeInTheDocument();
  });

  it('allows a manager (zra:read) onto the same route', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'MANAGER', permissions: ['zra:read'] } };
    renderAt('/zra-sync', <ProtectedRoute requiredPermission="zra:read"><div>ZRA Sync</div></ProtectedRoute>);
    expect(screen.getByText('ZRA Sync')).toBeInTheDocument();
  });

  it('requiredPermission as an array is any-of', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'CASHIER', permissions: ['sales:read'] } };
    renderAt('/sales', <ProtectedRoute requiredPermission={['sales:read', 'sales:refund']}><div>Sales</div></ProtectedRoute>);
    expect(screen.getByText('Sales')).toBeInTheDocument();
  });

  it('requiredRole as an array denies a role not in the list — CASHIER cannot reach /dashboard directly', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'CASHIER', permissions: [] } };
    renderAt('/dashboard', <ProtectedRoute requiredRole={['SUPERVISOR', 'MANAGER', 'ADMIN', 'VIEWER']}><div>Dashboard</div></ProtectedRoute>);
    expect(screen.getByText('Access Denied')).toBeInTheDocument();
  });

  it('requiredRole as an array allows a role in the list', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'MANAGER', permissions: [] } };
    renderAt('/dashboard', <ProtectedRoute requiredRole={['SUPERVISOR', 'MANAGER', 'ADMIN', 'VIEWER']}><div>Dashboard</div></ProtectedRoute>);
    expect(screen.getByText('Dashboard')).toBeInTheDocument();
  });
});

describe('ProtectedRoute: platform owners and unavailable workspaces', () => {
  it('sends a platform owner to the platform area instead of the customer POS', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'VIEWER', platform: { role: 'PLATFORM_OWNER' }, permissions: [] } };
    render(
      <MemoryRouter initialEntries={['/customers']}>
        <Routes>
          <Route path="/customers" element={<ProtectedRoute><div>Customers</div></ProtectedRoute>} />
          <Route path="/platform" element={<div>Platform home</div>} />
        </Routes>
      </MemoryRouter>
    );
    expect(screen.getByText('Platform home')).toBeInTheDocument();
    expect(screen.queryByText('Customers')).not.toBeInTheDocument();
  });

  it('explains a suspended company instead of rendering the POS', () => {
    mockAuth = {
      isAuthenticated: true,
      loading: false,
      logout: vi.fn(),
      user: {
        role: 'ADMIN',
        permissions: ['sales:read'],
        tenant: { name: 'Acme Ltd', status: 'SUSPENDED' },
        workspace: { ok: false, code: 'TENANT_SUSPENDED', message: 'This company account is suspended.' },
      },
    };
    renderAt('/x', <ProtectedRoute><div>POS content</div></ProtectedRoute>);
    expect(screen.queryByText('POS content')).not.toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/suspended/i);
    expect(screen.getByText('Acme Ltd')).toBeInTheDocument();
  });

  it('a normal customer user (workspace ok or unspecified) is unaffected', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'ADMIN', permissions: [], workspace: { ok: true } } };
    renderAt('/x', <ProtectedRoute><div>POS content</div></ProtectedRoute>);
    expect(screen.getByText('POS content')).toBeInTheDocument();
  });
});

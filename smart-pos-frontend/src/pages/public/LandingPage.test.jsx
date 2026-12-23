import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, within } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

let mockAuth;
vi.mock('../../contexts/AuthContext', () => ({
  useAuth: () => mockAuth,
}));

const LandingPage = (await import('./LandingPage')).default;
const LandingGate = (await import('../../components/auth/LandingGate')).default;

const renderPage = () =>
  render(
    <MemoryRouter>
      <LandingPage />
    </MemoryRouter>
  );

describe('LandingPage', () => {
  it('has one main heading and leads to registration and sign-in', () => {
    renderPage();
    expect(screen.getAllByRole('heading', { level: 1 })).toHaveLength(1);
    const register = screen.getAllByRole('link', { name: 'Register your interest' });
    expect(register.length).toBeGreaterThanOrEqual(2);
    register.forEach((a) => expect(a).toHaveAttribute('href', '/register'));
    screen.getAllByRole('link', { name: 'Sign in' }).forEach((a) => expect(a).toHaveAttribute('href', '/login'));
  });

  it('lists only the agreed features', () => {
    renderPage();
    for (const title of ['Sales and receipts', 'Stock and products', 'Cash drawer and shifts', 'Staff roles and permissions']) {
      expect(screen.getByRole('heading', { name: title })).toBeInTheDocument();
    }
  });

  it('is honest: new businesses register for approval, ZRA is only "in development", and nothing is claimed that does not exist', () => {
    renderPage();
    const text = document.body.textContent;
    expect(text).toMatch(/New businesses can register/);
    expect(text).toMatch(/sets up its own ZRA tax device before it can sell/);
    expect(text).not.toMatch(/not yet open/i);
    expect(text).toMatch(/Support for ZRA Smart Invoice is in development/);
    expect(text).not.toMatch(/compliant|certified|approved by|fully integrated|guarantee/i);
    expect(text).not.toMatch(/offline/i);
    expect(text).not.toMatch(/\bfree\b|trial|\$|K\s?\d|per month/i);
  });

  it('loads nothing from outside the app', () => {
    const { container } = renderPage();
    expect(container.querySelector('script, iframe, link[href^="http"]')).toBeNull();
    container.querySelectorAll('img, source').forEach((el) => {
      expect(el.getAttribute('src') || el.getAttribute('srcset')).not.toMatch(/^(https?:)?\/\//);
    });
    container.querySelectorAll('a').forEach((a) => expect(a.getAttribute('href')).toMatch(/^\//));
  });
});

describe('LandingGate', () => {
  const Inside = () => <div>The signed-in app</div>;
  const at = (path) =>
    render(
      <MemoryRouter initialEntries={[path]}>
        <Routes>
          <Route path="*" element={<LandingGate><Inside /></LandingGate>} />
        </Routes>
      </MemoryRouter>
    );

  beforeEach(() => {
    mockAuth = { isAuthenticated: false, loading: false, user: null };
  });

  it('shows the landing page at the root to a signed-out visitor', async () => {
    at('/');
    expect(await screen.findByRole('heading', { level: 1 })).toBeInTheDocument();
    expect(screen.queryByText('The signed-in app')).not.toBeInTheDocument();
  });

  it('leaves a signed-in user alone at the root', () => {
    mockAuth = { isAuthenticated: true, loading: false, user: { role: 'ADMIN' } };
    at('/');
    expect(screen.getByText('The signed-in app')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });

  it('does not flash the landing page while a saved session is being checked', () => {
    mockAuth = { isAuthenticated: false, loading: true, user: null };
    at('/');
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
    expect(screen.queryByText('The signed-in app')).not.toBeInTheDocument();
  });

  it('does not touch other paths, so protected pages still redirect to sign-in as before', () => {
    at('/dashboard');
    expect(screen.getByText('The signed-in app')).toBeInTheDocument();
    expect(screen.queryByRole('heading', { level: 1 })).not.toBeInTheDocument();
  });
});

describe('LandingPage look', () => {
  it('is a still page: no animation classes, timers or drawn "live" widgets', () => {
    vi.useFakeTimers();
    const { container, unmount } = renderPage();
    expect(container.innerHTML).not.toMatch(/animate-|blur-3xl|bg-clip-text|backdrop-blur/);
    expect(vi.getTimerCount()).toBe(0);
    unmount();
    vi.useRealTimers();
  });

  it('describes every picture, reserves its space, and says the shop is made up', () => {
    const { container } = renderPage();
    const pictures = container.querySelectorAll('img');
    expect(pictures.length).toBe(5);
    pictures.forEach((img) => {
      expect(img.getAttribute('alt')).toBeTruthy();
      expect(img).toHaveAttribute('width');
      expect(img).toHaveAttribute('height');
    });
    expect(screen.getByText(/All pictures on this page show a made-up shop/)).toBeInTheDocument();
  });

  it('shows the default access of each role, matching the backend defaults', () => {
    renderPage();
    const row = (name) => within(screen.getByRole('row', { name: new RegExp(name) })).getAllByRole('cell').map((c) => c.textContent);
    expect(row('Sell and print receipts')).toEqual(['Yes', 'Yes', 'Yes', 'Yes']); // sales:write
    expect(row('Check a shift against')).toEqual(['No', 'Yes', 'Yes', 'Yes']); // shifts:reconcile
    expect(row('Refund a sale')).toEqual(['No', 'No', 'Yes', 'Yes']); // sales:refund
    expect(row('Change products and prices')).toEqual(['No', 'No', 'Yes', 'Yes']); // products:write
    expect(row('Decide who can do what')).toEqual(['No', 'No', 'No', 'Yes']); // roles:manage
  });

  it('describes how to get started in three plain steps', () => {
    renderPage();
    expect(screen.getAllByRole('listitem')).toHaveLength(3);
    expect(document.body.textContent).toMatch(/one-time link/);
  });
});

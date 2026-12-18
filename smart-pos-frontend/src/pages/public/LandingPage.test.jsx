import React from 'react';
import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import { render, screen, act } from '@testing-library/react';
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
    expect(container.querySelector('script, img, iframe, link[href^="http"]')).toBeNull();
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

describe('LandingPage motion', () => {
  const setReducedMotion = (reduce) => {
    window.matchMedia = (query) => ({
      matches: reduce && /prefers-reduced-motion/.test(query),
      media: query,
      addEventListener: () => {},
      removeEventListener: () => {},
    });
  };

  afterEach(() => {
    vi.useRealTimers();
    delete window.matchMedia;
  });

  it('rings up the sample items, takes payment and starts again', () => {
    setReducedMotion(false);
    vi.useFakeTimers();
    renderPage();
    expect(screen.getByText('Ready for the next customer…')).toBeInTheDocument();
    expect(screen.getByText('Take payment')).toBeInTheDocument();

    // Each step schedules the next only after React has re-rendered, so advance one step at a time.
    for (const ms of [900, 1000, 1000]) act(() => { vi.advanceTimersByTime(ms); }); // one, two, three items
    expect(screen.getByText('Bread')).toBeInTheDocument();
    expect(screen.getByText('Sugar')).toBeInTheDocument();
    expect(screen.getByText('124.00')).toBeInTheDocument();

    act(() => { vi.advanceTimersByTime(1200); });
    expect(screen.getByText('Paid ✓')).toBeInTheDocument();

    for (const ms of [1800, 1600]) act(() => { vi.advanceTimersByTime(ms); }); // rest, then around again
    expect(screen.getByText('Ready for the next customer…')).toBeInTheDocument();
  });

  it('shows a still, complete till when the visitor asks for reduced motion', () => {
    setReducedMotion(true);
    vi.useFakeTimers();
    renderPage();
    expect(screen.getByText('Bread')).toBeInTheDocument();
    expect(screen.getByText('124.00')).toBeInTheDocument();
    act(() => { vi.advanceTimersByTime(20000); });
    expect(screen.getByText('124.00')).toBeInTheDocument();
    expect(screen.queryByText('Paid ✓')).not.toBeInTheDocument();
    expect(screen.getAllByRole('heading', { level: 3 }).length).toBeGreaterThanOrEqual(7);
  });

  it('stops its timers when the page is left', () => {
    setReducedMotion(false);
    vi.useFakeTimers();
    const { unmount } = renderPage();
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });
});

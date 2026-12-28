import React from 'react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

vi.mock('../../contexts/AuthContext', () => ({ useAuth: () => ({ isAuthenticated: false, loading: false, pinLogin: vi.fn(), login: vi.fn() }) }));
const { default: LoginForm } = await import('./LoginForm');
const { saveTillDevice } = await import('../../lib/tillDevice');
const { reportReachable, __resetConnectivityForTests } = await import('../../lib/connectivity');

const answer = (body, status = 200) => Promise.resolve(new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } }));
const wait = (ms) => act(() => new Promise((r) => { setTimeout(r, ms); }));

// The real sign-in form around the real till screen, on a till a manager has set up.
describe('Sign-in on a till while the server cannot be reached', () => {
  beforeEach(() => {
    localStorage.clear();
    __resetConnectivityForTests();
    saveTillDevice({ secret: 's'.repeat(43), tillId: 't1', tillName: 'Till 1', branchId: 'main' });
  });
  afterEach(() => { vi.unstubAllGlobals(); });

  it.each([
    ['the line is down', () => Promise.reject(new TypeError('Failed to fetch'))],
    ['the server is restarting', () => answer({}, 502)],
  ])('asks once when %s, and fetches the names by itself when it is back', async (_, failure) => {
    const fetch = vi.fn(failure);
    vi.stubGlobal('fetch', fetch);
    render(<MemoryRouter><LoginForm /></MemoryRouter>);
    expect(await screen.findByRole('alert')).toBeInTheDocument();
    await wait(150);
    expect(fetch).toHaveBeenCalledTimes(1); // it used to ask again at once, for ever, until the browser froze

    fetch.mockImplementation(() => answer({ staff: [{ id: 'u1', name: 'Mary Phiri' }] }));
    act(() => reportReachable());
    expect(await screen.findByRole('button', { name: /Mary Phiri/ }, { timeout: 3500 })).toBeInTheDocument();
    expect(fetch).toHaveBeenCalledTimes(2);
  });

  it('leaves a refusal by the server alone: it was reached, and somebody can press Try again', async () => {
    const fetch = vi.fn(() => answer({ error: 'Failed to list staff' }, 500));
    vi.stubGlobal('fetch', fetch);
    render(<MemoryRouter><LoginForm /></MemoryRouter>);
    expect(await screen.findByText('Failed to list staff')).toBeInTheDocument();
    await wait(2300);
    expect(fetch).toHaveBeenCalledTimes(1);
    expect(screen.getByRole('button', { name: 'Try again' })).toBeInTheDocument();
  });
});

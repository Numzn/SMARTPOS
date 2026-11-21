import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, waitFor, fireEvent } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';

const register = vi.fn();
// Indirection so a test can swap in a plain (non-spied) rejecting function: the
// spy library re-wraps rejected promises in a way the runner reports as unhandled.
let impl = (...a) => register(...a);
vi.mock('../../lib/platformApi', async (orig) => ({ ...(await orig()), publicApi: { register: (...a) => impl(...a) } }));
const RegisterCustomerPage = (await import('./RegisterCustomerPage')).default;

const setup = () => render(<MemoryRouter><RegisterCustomerPage /></MemoryRouter>);

beforeEach(() => {
  register.mockReset();
  impl = (...a) => register(...a);
});

describe('RegisterCustomerPage', () => {
  it('submits the company, uses the contact as administrator by default, and thanks the visitor without promising approval', async () => {
    register.mockResolvedValue({ message: 'ok' });
    setup();
    fireEvent.change(screen.getByLabelText(/registered company name/i), { target: { value: 'Acme Trading Ltd' } });
    fireEvent.change(screen.getByLabelText(/^full name/i), { target: { value: 'Chanda Mwansa' } });
    fireEvent.change(screen.getByLabelText(/^email/i), { target: { value: 'chanda@acme.zm' } });
    fireEvent.click(screen.getByRole('button', { name: /submit registration/i }));
    await waitFor(() => expect(register).toHaveBeenCalled());
    const body = register.mock.calls[0][0];
    expect(body).toMatchObject({ legalName: 'Acme Trading Ltd', adminName: 'Chanda Mwansa', adminEmail: 'chanda@acme.zm', website: '' });
    expect(await screen.findByText(/registration received/i)).toBeInTheDocument();
    expect(screen.getByText(/no password is sent by email/i)).toBeInTheDocument();
    expect(document.body.textContent).not.toMatch(/compliant|certified/i);
  });

  it('shows field errors from the server next to the fields', async () => {
    const apiError = {
      data: { error: 'Please correct the highlighted fields.', details: { contactEmail: 'Enter a valid contact email address.' } },
    };
    impl = async () => {
      throw apiError;
    };
    setup();
    fireEvent.click(screen.getByRole('button', { name: /submit registration/i }));
    expect(await screen.findByText('Enter a valid contact email address.')).toBeInTheDocument();
    expect(screen.getByRole('alert')).toHaveTextContent(/correct the highlighted/i);
  });

  it('contains a honeypot that people and screen readers cannot reach', () => {
    setup();
    const trap = document.querySelector('input[tabindex="-1"]');
    expect(trap).not.toBeNull();
    expect(trap.closest('[aria-hidden="true"]')).not.toBeNull();
  });
});

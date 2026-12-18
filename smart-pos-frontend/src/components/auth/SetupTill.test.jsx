import React from 'react';
import { describe, it, expect, vi, beforeEach } from 'vitest';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { MemoryRouter, Routes, Route } from 'react-router-dom';

const enrolDevice = vi.fn();
vi.mock('../../api/devicesApi', () => ({ enrolDevice: (...a) => enrolDevice(...a) }));
const { default: SetupTill } = await import('./SetupTill');
const { getTillDevice } = await import('../../lib/tillDevice');

const renderIt = () =>
  render(
    <MemoryRouter initialEntries={['/setup-till']}>
      <Routes>
        <Route path="/setup-till" element={<SetupTill />} />
        <Route path="/login" element={<div>Sign in page</div>} />
      </Routes>
    </MemoryRouter>
  );
const enter = (code) => fireEvent.change(screen.getByLabelText('Till code'), { target: { value: code } });

beforeEach(() => {
  localStorage.clear();
  enrolDevice.mockReset();
});

describe('SetupTill', () => {
  it('keeps the button off until the code is complete', () => {
    renderIt();
    const button = screen.getByRole('button', { name: 'Set up this till' });
    expect(button).toBeDisabled();
    enter('abcd-23');
    expect(button).toBeDisabled();
    enter('abcd-2345');
    expect(button).toBeEnabled();
    expect(screen.getByLabelText('Till code')).toHaveValue('ABCD-2345');
  });

  it('stores the device and goes to sign-in when the code is accepted', async () => {
    enrolDevice.mockResolvedValue({
      deviceSecret: 's'.repeat(43),
      device: { id: 'd1', name: 'Front', branchId: 'main', till: { id: 't1', name: 'Till 1', code: 'T1' } },
    });
    renderIt();
    enter('ABCD-2345');
    fireEvent.click(screen.getByRole('button', { name: 'Set up this till' }));
    expect(await screen.findByText('Sign in page')).toBeInTheDocument();
    expect(enrolDevice).toHaveBeenCalledWith('ABCD-2345', '');
    expect(getTillDevice()).toMatchObject({ tillId: 't1', tillName: 'Till 1', branchId: 'main' });
  });

  it('a bad or used code gets one plain message and nothing is stored', async () => {
    enrolDevice.mockRejectedValue({ status: 400, data: { code: 'ENROL_CODE_INVALID' } });
    renderIt();
    enter('ABCD-2345');
    fireEvent.click(screen.getByRole('button', { name: 'Set up this till' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(/not valid or has expired/);
    expect(getTillDevice()).toBeNull();
  });

  it('too many tries are told to wait', async () => {
    enrolDevice.mockRejectedValue({ status: 429, data: { code: 'RATE_LIMITED' } });
    renderIt();
    enter('ABCD-2345');
    fireEvent.click(screen.getByRole('button', { name: 'Set up this till' }));
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent(/Wait a few minutes/));
  });
});

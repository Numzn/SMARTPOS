import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor } from '@testing-library/react';

vi.mock('../api/cashierApi', () => ({ fetchVsdcStatus: vi.fn() }));
import { fetchVsdcStatus } from '../api/cashierApi';
import { useZraStatus, announceZraStatusChanged } from './useZraStatus';

describe('useZraStatus', () => {
  beforeEach(() => vi.clearAllMocks());

  it('says "not set up" for a business that has no ZRA tax device, not "offline"', async () => {
    fetchVsdcStatus.mockRejectedValue({ status: 409, data: { code: 'ZRA_NOT_CONFIGURED' } });
    const { result } = renderHook(() => useZraStatus({ enabled: true }));
    await waitFor(() => expect(result.current).toBe('not set up'));
  });

  it('still says "offline" when the fiscal service is down', async () => {
    fetchVsdcStatus.mockRejectedValue({ status: 502, data: {} });
    const { result } = renderHook(() => useZraStatus({ enabled: true }));
    await waitFor(() => expect(result.current).toBe('offline'));
  });

  it('says "connected" when the device is initialised', async () => {
    fetchVsdcStatus.mockResolvedValue({ initialized: true });
    const { result } = renderHook(() => useZraStatus({ enabled: true }));
    await waitFor(() => expect(result.current).toBe('connected'));
  });

  it('updates at once when the ZRA Sync page says the device changed', async () => {
    fetchVsdcStatus.mockRejectedValueOnce({ status: 409, data: { code: 'ZRA_NOT_CONFIGURED' } });
    const { result } = renderHook(() => useZraStatus({ enabled: true }));
    await waitFor(() => expect(result.current).toBe('not set up'));
    fetchVsdcStatus.mockResolvedValue({ initialized: true });
    announceZraStatusChanged();
    await waitFor(() => expect(result.current).toBe('connected'));
  });
});

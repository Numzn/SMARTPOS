import { describe, it, expect, vi } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('../services/shiftService', () => ({
  shiftApi: {
    fetchCurrentShift: vi.fn(),
    fetchRegisters: vi.fn(),
    fetchShiftForTill: vi.fn(),
    fetchCurrentCashier: vi.fn(),
    openShiftForTill: vi.fn(),
  },
}));

import { shiftApi } from '../services/shiftService';
import { useRegisterShiftInit } from './useRegisterShiftInit';

const registers = [{ id: 'r1', code: 'R1', name: 'Front', tills: [{ id: 't1', name: 'T1' }] }];

describe('coming back to the till', () => {
  it('shows it as it was left, and a slow check does not undo a shift just opened', async () => {
    shiftApi.fetchCurrentShift.mockResolvedValue(null);
    shiftApi.fetchRegisters.mockResolvedValue(registers);
    shiftApi.fetchShiftForTill.mockResolvedValue(null);

    const first = renderHook(() => useRegisterShiftInit());
    await waitFor(() => expect(first.result.current.state).toBe('needsOpen'));
    first.unmount();

    // Second visit: the check is still out when the cashier opens the shift.
    let answer;
    shiftApi.fetchShiftForTill.mockReturnValue(new Promise((resolve) => { answer = resolve; }));
    shiftApi.openShiftForTill.mockResolvedValue({ id: 's1', tillId: 't1' });
    const again = renderHook(() => useRegisterShiftInit());
    expect(again.result.current.state).toBe('needsOpen');
    await waitFor(() => expect(answer).toBeDefined());

    await act(async () => {
      await again.result.current.openShift({ declaredOpeningCash: 500 });
    });
    await act(async () => { answer(null); });
    expect(again.result.current.state).toBe('ready');
  });
});

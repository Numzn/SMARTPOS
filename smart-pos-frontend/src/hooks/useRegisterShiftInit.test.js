import { describe, it, expect, vi, beforeEach } from 'vitest';
import { renderHook, waitFor, act } from '@testing-library/react';

vi.mock('../services/shiftService', () => ({
  shiftApi: { fetchMyTill: vi.fn(), fetchTills: vi.fn(), openShiftForTill: vi.fn(), handoverShift: vi.fn() },
}));

import { shiftApi } from '../services/shiftService';
import { useRegisterShiftInit } from './useRegisterShiftInit';

const DEVICE_TILL = 'smartpos:resolvedTillId';
const till = (n, shift = null) => ({ id: `t${n}`, name: `Till ${n}`, registerName: 'Front', registerCode: 'REG-01', shift });
const marys = { id: 's2', cashier: { id: 'mary', name: 'Mary Banda' }, cashierSince: new Date().toISOString(), you: { mine: false, end: 'LEFT_SHIFT' } };
const offTills = { current: null, toCount: [], lastTurn: null };
const onTill1 = { current: { id: 's1', tillId: 't1', till: { id: 't1', name: 'Till 1' }, you: { mine: true } }, toCount: [], lastTurn: null };
const refused = (code, message) => Object.assign(new Error(message), { status: 409, data: { code, error: message } });

const cashier = { canOperate: true, choosesTill: false };
const admin = { canOperate: true, choosesTill: true };
const open = (who) => renderHook((props) => useRegisterShiftInit(props), { initialProps: who });
const settled = async (view, state) => waitFor(() => expect(view.result.current.state).toBe(state));

beforeEach(() => {
  vi.clearAllMocks();
  localStorage.clear();
  shiftApi.fetchMyTill.mockResolvedValue(offTills);
  shiftApi.fetchTills.mockResolvedValue([till(1), till(2, marys)]);
});

describe('somebody with other work to do (supervisor, manager, admin)', () => {
  it('S1: opening Sell shows the tills and takes none, and does not make this device a till', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    expect(view.result.current.tills).toHaveLength(2);
    expect(shiftApi.openShiftForTill).not.toHaveBeenCalled();
    expect(localStorage.getItem(DEVICE_TILL)).toBeNull();
  });

  it('is asked for the opening cash only after choosing a till, and can go back', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    act(() => view.result.current.selectTill(till(1)));
    expect(view.result.current).toMatchObject({ state: 'needsOpen', till: { name: 'Till 1' }, canChangeTill: true });
    expect(shiftApi.openShiftForTill).not.toHaveBeenCalled();

    await act(async () => view.result.current.backToTills());
    expect(view.result.current).toMatchObject({ state: 'tillList', till: null });
  });

  it('a check behind the screen leaves the opening cash alone while the till is free, and says when it is not', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    act(() => view.result.current.selectTill(till(1)));
    await act(async () => view.result.current.recheck());
    expect(view.result.current.state).toBe('needsOpen');

    shiftApi.fetchTills.mockResolvedValue([till(1, marys), till(2)]);
    await act(async () => view.result.current.recheck());
    expect(view.result.current.state).toBe('tillList');
  });

  it('is on the till once the opening cash is confirmed', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    act(() => view.result.current.selectTill(till(1)));
    shiftApi.openShiftForTill.mockResolvedValue({ id: 's1', tillId: 't1' });
    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    await act(async () => view.result.current.openShift({ declaredOpeningCash: 200 }));
    expect(shiftApi.openShiftForTill).toHaveBeenCalledWith({ tillId: 't1', declaredOpeningCash: 200, notes: undefined });
    await settled(view, 'ready');
    expect(view.result.current.shift.id).toBe('s1');
  });

  it('when somebody else opened it first, goes back to the list and says so', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    act(() => view.result.current.selectTill(till(1)));
    shiftApi.fetchTills.mockResolvedValue([till(1, marys), till(2)]);
    shiftApi.openShiftForTill.mockRejectedValue(refused('TILL_ALREADY_HAS_ACTIVE_SHIFT', 'Mary Banda is already on Till 1.'));
    await act(async () => view.result.current.openShift({ declaredOpeningCash: 200 }));
    expect(view.result.current).toMatchObject({ state: 'tillList', error: 'Mary Banda is already on Till 1.' });
    expect(view.result.current.tills[0].shift).toBeTruthy();
  });

  it('coming back later starts at the list again, not at the opening cash', async () => {
    const first = open(admin);
    await settled(first, 'tillList');
    act(() => first.result.current.selectTill(till(1)));
    first.unmount();
    shiftApi.fetchMyTill.mockReturnValue(new Promise(() => {}));
    expect(open(admin).result.current.state).toBe('tillList');
  });

  it('may look without being allowed to sell', async () => {
    const view = open({ canOperate: false, canSeeTills: true, choosesTill: true });
    await settled(view, 'tillList');
    expect(shiftApi.fetchMyTill).not.toHaveBeenCalled(); // that one needs the permission to work a till
  });

  it('with no part in tills at all, is told so', async () => {
    await settled(open({ canOperate: false, canSeeTills: false, choosesTill: true }), 'notAllowed');
    expect(shiftApi.fetchTills).not.toHaveBeenCalled();
  });
});

describe('a cashier', () => {
  it('goes straight to the till this device is, as before', async () => {
    localStorage.setItem(DEVICE_TILL, 't1');
    const view = open(cashier);
    await settled(view, 'needsOpen');
    expect(view.result.current.till.name).toBe('Till 1');
  });

  it('picks the till once on a device that is none yet', async () => {
    const view = open(cashier);
    await settled(view, 'needsRegisterSelection');
    act(() => view.result.current.selectTill(till(1)));
    await settled(view, 'needsOpen');
    expect(localStorage.getItem(DEVICE_TILL)).toBe('t1');
  });

  it('is told who is on it when somebody is, and may point the device at another till', async () => {
    localStorage.setItem(DEVICE_TILL, 't2');
    const view = open(cashier);
    await settled(view, 'blockedOtherCashier');
    expect(view.result.current.till.shift.cashier.name).toBe('Mary Banda');
    expect(view.result.current.canChangeTill).toBe(true);
    act(() => view.result.current.backToTills());
    expect(view.result.current.state).toBe('needsRegisterSelection');
    expect(localStorage.getItem(DEVICE_TILL)).toBeNull();
  });

  it('shows it as it was left, and a slow check does not undo a shift just opened', async () => {
    shiftApi.fetchTills.mockResolvedValue([till(1)]);
    const first = open(cashier);
    await settled(first, 'needsOpen');
    first.unmount();

    // Second visit: the check is still out when the cashier opens the shift.
    let answer;
    shiftApi.fetchTills.mockReturnValueOnce(new Promise((resolve) => { answer = resolve; }));
    shiftApi.openShiftForTill.mockResolvedValue({ id: 's1', tillId: 't1' });
    const again = open(cashier);
    expect(again.result.current.state).toBe('needsOpen');
    await waitFor(() => expect(answer).toBeDefined());

    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    await act(async () => again.result.current.openShift({ declaredOpeningCash: 500 }));
    await act(async () => { answer([till(1)]); });
    expect(again.result.current.state).toBe('ready');
  });
});

describe('anybody already on a till', () => {
  it('finds it on whatever device they sign in on, without changing which till the device is', async () => {
    localStorage.setItem(DEVICE_TILL, 't2');
    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    for (const who of [cashier, admin]) {
      const view = open(who);
      await settled(view, 'ready');
      expect(view.result.current.till.name).toBe('Till 1');
      expect(localStorage.getItem(DEVICE_TILL)).toBe('t2');
      view.unmount();
    }
    expect(shiftApi.fetchTills).not.toHaveBeenCalled();
  });

  it('D2: stops selling as soon as a check finds the shift was ended elsewhere, and says who did it', async () => {
    localStorage.setItem(DEVICE_TILL, 't1');
    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    const view = open(cashier);
    await settled(view, 'ready');
    const lastTurn = { reason: 'ENDED_BY_OTHER', tillName: 'Till 1', by: 'Boss', at: new Date().toISOString() };
    const toCount = [{ shiftId: 's1', tillName: 'Till 1', endedAt: lastTurn.at, endedBy: 'Boss' }];
    shiftApi.fetchMyTill.mockResolvedValue({ current: null, toCount, lastTurn });
    await act(async () => view.result.current.recheck());
    expect(view.result.current).toMatchObject({ state: 'needsOpen', shift: null, lastTurn, toCount });
  });

  it('a check that gets no answer changes nothing', async () => {
    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    const view = open(cashier);
    await settled(view, 'ready');
    shiftApi.fetchMyTill.mockRejectedValue(new Error('Failed to fetch'));
    await act(async () => view.result.current.recheck());
    expect(view.result.current).toMatchObject({ state: 'ready', error: '' });
  });

  it('but not knowing after ending a shift is not a reason to go on selling', async () => {
    shiftApi.fetchMyTill.mockResolvedValue(onTill1);
    const view = open(cashier);
    await settled(view, 'ready');
    shiftApi.fetchMyTill.mockRejectedValue(new Error('Failed to fetch'));
    await act(async () => view.result.current.refresh());
    expect(view.result.current).toMatchObject({ state: 'error', error: 'Failed to fetch' });

    // The line is back: the next check behind the screen clears the message with it.
    shiftApi.fetchMyTill.mockResolvedValue(offTills);
    localStorage.setItem(DEVICE_TILL, 't1');
    await act(async () => view.result.current.recheck());
    expect(view.result.current).toMatchObject({ state: 'needsOpen', error: '' });
  });

  it('opening a till here after having opened one elsewhere shows that one, not an error', async () => {
    const view = open(admin);
    await settled(view, 'tillList');
    act(() => view.result.current.selectTill(till(1)));
    shiftApi.openShiftForTill.mockRejectedValue(refused('ALREADY_ON_A_TILL', "You're already on Till 3."));
    shiftApi.fetchMyTill.mockResolvedValue({ ...onTill1, current: { ...onTill1.current, tillId: 't3', till: { id: 't3', name: 'Till 3' } } });
    await act(async () => view.result.current.openShift({ declaredOpeningCash: 1 }));
    expect(view.result.current).toMatchObject({ state: 'ready', till: { name: 'Till 3' }, error: '' });
  });
});

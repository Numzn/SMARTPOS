import { describe, it, expect } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useKeptState, forgetScreens } from './screenCache';

describe('what a screen last showed', () => {
  it('is there when the screen is opened again, until sign-out', () => {
    const first = renderHook(() => useKeptState('sales', []));
    act(() => first.result.current[1]([1, 2]));
    first.unmount();

    expect(renderHook(() => useKeptState('sales', [])).result.current[0]).toEqual([1, 2]);

    forgetScreens();
    expect(renderHook(() => useKeptState('sales', [])).result.current[0]).toEqual([]);
  });

  it('keeps an answer that arrives after the screen has been left', () => {
    const screen = renderHook(() => useKeptState('customers', []));
    const set = screen.result.current[1];
    screen.unmount();
    set(['Chanda']);
    expect(renderHook(() => useKeptState('customers', [])).result.current[0]).toEqual(['Chanda']);
    forgetScreens();
  });

  it('ignores an answer meant for whoever was signed in before', () => {
    const screen = renderHook(() => useKeptState('customers', []));
    const set = screen.result.current[1];
    screen.unmount();
    forgetScreens();
    set(['Chanda']);
    expect(renderHook(() => useKeptState('customers', [])).result.current[0]).toEqual([]);
  });
});

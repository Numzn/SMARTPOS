import { describe, it, expect, beforeEach } from 'vitest';
import { getTillDevice, saveTillDevice, clearTillDevice, tillDeviceHeaders } from './tillDevice';

beforeEach(() => localStorage.clear());

describe('tillDevice store', () => {
  it('is empty until a device is saved, and sends no header', () => {
    expect(getTillDevice()).toBeNull();
    expect(tillDeviceHeaders()).toEqual({});
  });

  it('saves the device, sends its secret, and remembers the till for the till picker', () => {
    saveTillDevice({ secret: 's'.repeat(43), deviceId: 'd1', name: 'Front', tillId: 't1', tillName: 'Till 1', branchId: 'main' });
    expect(getTillDevice().tillName).toBe('Till 1');
    expect(tillDeviceHeaders()).toEqual({ 'X-Till-Device': 's'.repeat(43) });
    expect(localStorage.getItem('smartpos:resolvedTillId')).toBe('t1');
  });

  it('forgets the device, and ignores damaged storage', () => {
    saveTillDevice({ secret: 'abc', tillId: 't1' });
    clearTillDevice();
    expect(getTillDevice()).toBeNull();
    localStorage.setItem('smartpos:tillDevice', '{not json');
    expect(getTillDevice()).toBeNull();
    localStorage.setItem('smartpos:tillDevice', JSON.stringify({ secret: '' }));
    expect(getTillDevice()).toBeNull();
  });
});

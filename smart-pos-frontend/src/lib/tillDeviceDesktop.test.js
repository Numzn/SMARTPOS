import { describe, it, expect, vi, beforeEach } from 'vitest';

let bridge;
vi.mock('./desktop', () => ({ getDesktopBridge: () => bridge }));
const { getTillDevice, saveTillDevice, clearTillDevice, hydrateTillDevice, tillDeviceHeaders } = await import('./tillDevice');

const fakeBridge = () => {
  const store = new Map();
  return {
    store,
    secureStore: {
      get: vi.fn(async (k) => store.get(k) ?? null),
      set: vi.fn(async (k, v) => { store.set(k, v); }),
      delete: vi.fn(async (k) => { store.delete(k); }),
    },
  };
};
const flush = () => new Promise((r) => setTimeout(r, 0));
const device = { secret: 's'.repeat(43), tillId: 't1', tillName: 'Till 1' };

beforeEach(() => {
  localStorage.clear();
  bridge = fakeBridge();
  clearTillDevice();
});

describe('till device in the desktop app', () => {
  it('is kept in the secure store, not in local storage', async () => {
    saveTillDevice(device);
    await flush();
    expect(bridge.store.get('till.device')).toContain(device.secret);
    expect(localStorage.getItem('smartpos:tillDevice')).toBeNull();
    expect(tillDeviceHeaders()).toEqual({ 'X-Till-Device': device.secret });
  });

  it('is loaded back from the secure store at start-up', async () => {
    saveTillDevice(device);
    await flush();
    clearTillDevice();
    bridge.store.set('till.device', JSON.stringify(device));
    expect(getTillDevice()).toBeNull();
    await hydrateTillDevice();
    expect(getTillDevice()).toMatchObject({ tillId: 't1' });
  });

  it('an older desktop build that refuses the key keeps it in local storage instead', async () => {
    bridge.secureStore.set = vi.fn(async () => { throw new Error('Unknown secure storage key.'); });
    saveTillDevice(device);
    await flush();
    expect(JSON.parse(localStorage.getItem('smartpos:tillDevice')).secret).toBe(device.secret);
  });

  it('switching the till off removes it from both places', async () => {
    saveTillDevice(device);
    await flush();
    clearTillDevice();
    await flush();
    expect(bridge.store.has('till.device')).toBe(false);
    expect(getTillDevice()).toBeNull();
  });
});

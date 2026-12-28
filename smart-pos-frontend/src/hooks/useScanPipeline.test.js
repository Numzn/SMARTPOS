import { describe, it, expect, vi } from 'vitest';
import { renderHook, act } from '@testing-library/react';
import { useScanPipeline } from './useScanPipeline';
import * as scanJournal from '../lib/scanJournal';

// The on-device journal needs IndexedDB, which the test browser does not have.
vi.mock('../lib/scanJournal', () => ({
  generateScanId: vi.fn(() => 'scan-1'),
  appendScan: vi.fn(async () => {}),
  updateScan: vi.fn(async (scanId, patch) => ({ scanId, productId: 'p1', ...patch })),
  getEntriesForSession: vi.fn(async () => []),
  clearSession: vi.fn(async () => {}),
}));

const bread = { id: 'p1', name: 'Bread', price: 25, barcode: '600100' };
const products = [bread];

describe('adding items while an unfinished cart is being restored', () => {
  it('waits for the restore, then adds the item', async () => {
    // Demo mode keeps the test off the on-device journal; the queue is the same.
    const { result } = renderHook(() =>
      useScanPipeline({ products, usingMockData: true, syncScan: async () => {} })
    );
    let restored;
    act(() => result.current.holdUntil(new Promise((resolve) => { restored = resolve; })));

    let added;
    await act(async () => {
      added = result.current.ingestProduct(bread);
    });
    expect(result.current.cart).toHaveLength(0);

    await act(async () => {
      restored();
      await added;
    });
    expect(result.current.cart).toHaveLength(1);
  });

  it('drops the waiting item if the screen is left first, rather than starting a second cart', async () => {
    const syncScan = vi.fn(async () => 'session-2');
    const started = vi.fn();
    const screen = renderHook(() =>
      useScanPipeline({ products, usingMockData: false, syncScan, onLocalTxnIdChange: started })
    );
    let restored;
    act(() => screen.result.current.holdUntil(new Promise((resolve) => { restored = resolve; })));
    let added;
    await act(async () => {
      added = screen.result.current.ingestProduct(bread);
    });
    screen.unmount();

    await act(async () => {
      restored();
      await added;
    });
    expect(scanJournal.appendScan).not.toHaveBeenCalled();
    expect(started).not.toHaveBeenCalled();
    expect(syncScan).not.toHaveBeenCalled();
  });
});

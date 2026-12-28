import { describe, it, expect, vi, afterEach, beforeEach } from 'vitest';
import { render, screen, cleanup, act } from '@testing-library/react';
import PhoneScanPanel, { POLL_MS } from './PhoneScanPanel';
import { scanApi } from '../../services/scanService';

vi.mock('../../services/scanService', () => ({ scanApi: { start: vi.fn(), events: vi.fn(), stop: vi.fn() } }));

const tick = (ms = 0) => act(() => vi.advanceTimersByTimeAsync(ms));

describe('PhoneScanPanel', () => {
  beforeEach(() => {
    vi.useFakeTimers();
    scanApi.start.mockResolvedValue({ id: 's1', code: 'sc_abc' });
    scanApi.stop.mockResolvedValue();
  });
  afterEach(() => {
    cleanup();
    vi.useRealTimers();
    vi.clearAllMocks();
  });

  it('shows the code, hands each scan over once and ends the session when closed', async () => {
    scanApi.events
      .mockResolvedValueOnce({ status: 'WAITING', events: [] })
      .mockResolvedValueOnce({ status: 'CONNECTED', events: [{ seq: 7, barcode: '600100', productId: null }] })
      .mockResolvedValue({ status: 'CONNECTED', events: [] });
    const onScan = vi.fn();
    const view = render(<PhoneScanPanel onScan={onScan} onClose={() => {}} />);

    await tick();
    expect(screen.getByText('Scan this with NUMZ Tap')).toBeTruthy();
    expect(screen.getByTitle('Code for NUMZ Tap')).toBeTruthy();

    await tick(POLL_MS);
    expect(screen.getByText('Phone connected')).toBeTruthy();
    await tick(POLL_MS);
    expect(onScan).toHaveBeenCalledTimes(1);
    expect(scanApi.events).toHaveBeenLastCalledWith('s1', 7);

    view.unmount();
    expect(scanApi.stop).toHaveBeenCalledWith('s1');
  });

  it('offers a new code once the session is over', async () => {
    scanApi.events.mockResolvedValue({ status: 'ENDED', events: [] });
    render(<PhoneScanPanel onScan={() => {}} onClose={() => {}} />);
    await tick();
    expect(screen.getByRole('button', { name: 'Show a new code' })).toBeTruthy();
    await tick(POLL_MS * 3);
    expect(scanApi.events).toHaveBeenCalledTimes(1);
  });
});

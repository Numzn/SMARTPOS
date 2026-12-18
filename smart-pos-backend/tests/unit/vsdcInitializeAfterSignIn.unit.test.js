import { describe, it, expect, vi, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const vsdcService = req('../../services/vsdcService.js');

// "Test connection" signs the device in and saves the session. Pressing "Initialize" straight afterwards used to
// find that session, say "initialized", and save nothing, so a new business's first sale then failed.
describe('initialising a device that is already signed in', () => {
  afterEach(() => vi.restoreAllMocks());

  const signedIn = (ready) => {
    vi.spyOn(vsdcService, 'loadSessionFromFile').mockResolvedValue(true);
    vi.spyOn(vsdcService, 'healthCheck').mockResolvedValue({ connected: true, sessionValid: true });
    vi.spyOn(vsdcService, 'isDeviceReady').mockResolvedValue(ready);
    vi.spyOn(vsdcService, 'ping').mockResolvedValue({ success: true });
    const authenticate = vi.spyOn(vsdcService, 'authenticate').mockResolvedValue({ success: true });
    const send = vi.spyOn(vsdcService, 'makeAuthenticatedRequest').mockResolvedValue({
      success: true,
      data: { resultCd: '000', data: { info: { sdicId: 'SDC', mrcNo: 'MRC', intrlKey: 'k', signKey: 's', cmcKey: 'c' } } },
    });
    const persist = vi.spyOn(vsdcService, 'persistDeviceFromInit').mockResolvedValue(undefined);
    return { authenticate, send, persist };
  };

  it('really initialises and saves the device, without signing in a second time', async () => {
    const { authenticate, send, persist } = signedIn(false);
    const out = await vsdcService.initialize();
    expect(out.success).toBe(true);
    expect(send).toHaveBeenCalledTimes(1);
    expect(persist).toHaveBeenCalledTimes(1);
    expect(authenticate).not.toHaveBeenCalled();
  });

  it('an already initialised device is left alone', async () => {
    const { send, persist } = signedIn(true);
    const out = await vsdcService.initialize();
    expect(out).toMatchObject({ success: true, sessionRecovered: true });
    expect(send).not.toHaveBeenCalled();
    expect(persist).not.toHaveBeenCalled();
  });

  it('reports a failed initialisation instead of claiming success', async () => {
    const { persist, send } = signedIn(false);
    send.mockResolvedValue({ success: true, data: { resultCd: '901', resultMsg: 'rejected' } });
    const out = await vsdcService.initialize();
    expect(out.success).toBe(false);
    expect(persist).not.toHaveBeenCalled();
  });
});

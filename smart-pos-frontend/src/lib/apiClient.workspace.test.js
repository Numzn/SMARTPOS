import { describe, it, expect, vi, afterEach } from 'vitest';
import { apiFetch } from './apiClient';

afterEach(() => vi.restoreAllMocks());

const respond = (status, body) =>
  vi.stubGlobal('fetch', vi.fn(async () => ({ ok: status < 400, status, statusText: '', json: async () => body })));

describe('workspace refusals', () => {
  it.each(['TENANT_SUSPENDED', 'WORKSPACE_NOT_AVAILABLE', 'TENANT_REQUIRED'])('%s announces itself so the app can show the reason', async (code) => {
    respond(403, { error: 'no', code });
    const seen = vi.fn();
    window.addEventListener('smartpos:workspace-blocked', seen);
    await expect(apiFetch('/customers')).rejects.toMatchObject({ status: 403 });
    window.removeEventListener('smartpos:workspace-blocked', seen);
    expect(seen).toHaveBeenCalledTimes(1);
    expect(seen.mock.calls[0][0].detail.code).toBe(code);
  });
  it('an ordinary permission 403 does not', async () => {
    respond(403, { error: 'Insufficient permissions', code: 'PERMISSION_DENIED' });
    const seen = vi.fn();
    window.addEventListener('smartpos:workspace-blocked', seen);
    await expect(apiFetch('/customers')).rejects.toBeTruthy();
    window.removeEventListener('smartpos:workspace-blocked', seen);
    expect(seen).not.toHaveBeenCalled();
  });
});

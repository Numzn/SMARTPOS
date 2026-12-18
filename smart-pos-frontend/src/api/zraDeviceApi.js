import { apiFetch } from '../lib/apiClient';

/** A business's own ZRA tax device settings (Admins and Owners). The password is never returned. */
export const zraDeviceApi = {
  get: () => apiFetch('/zra/device'),
  save: (settings) => apiFetch('/zra/device', { method: 'PUT', body: JSON.stringify(settings) }),
  test: () => apiFetch('/zra/device/test', { method: 'POST' }),
};

import { apiFetch } from '../lib/apiClient';

export const scanApi = {
  start: () => apiFetch('/scan-sessions', { method: 'POST', body: JSON.stringify({}) }),
  events: (id, after) => apiFetch(`/scan-sessions/${id}/events?after=${after}`, { timeoutMs: 8000 }),
  stop: (id) => apiFetch(`/scan-sessions/${id}`, { method: 'DELETE' }),
};

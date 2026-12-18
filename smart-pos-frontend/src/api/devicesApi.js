import { apiFetch } from '../lib/apiClient';
import { tillDeviceHeaders } from '../lib/tillDevice';

/** Tills and cashier PIN sign-in. See backend routes/devices.js. */

// ── The till itself (device secret, no sign-in) ────────────────────────────
export const enrolDevice = (code, name) =>
  apiFetch('/devices/enrol', { method: 'POST', body: JSON.stringify({ code, name: name || undefined }) });

export const fetchTillStaff = () => apiFetch('/devices/me/staff', { headers: tillDeviceHeaders() });

// ── Managers ───────────────────────────────────────────────────────────────
export const fetchEnrollableTills = () => apiFetch('/devices/tills');
export const createEnrolmentCode = (tillId) =>
  apiFetch('/devices/enrolments', { method: 'POST', body: JSON.stringify({ tillId }) });
export const fetchDevices = () => apiFetch('/devices');
export const revokeDevice = (id) => apiFetch(`/devices/${id}/revoke`, { method: 'POST' });

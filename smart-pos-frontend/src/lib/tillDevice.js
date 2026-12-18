/**
 * This browser or app, enrolled as a till (backend: routes/devices.js).
 *
 * After a manager's one-time code is accepted the server hands back a long
 * device secret once. It is kept here and sent as `X-Till-Device` on the
 * till-only requests (name tiles, PIN sign-in). A cashier can sign in with a
 * PIN only on a device that holds one; revoking the device on the server makes
 * the secret useless.
 *
 * Storage: localStorage. (The desktop app will move this into its OS secure
 * store once that key is allowed there; until then it lives in the app's own
 * profile, which is acceptable for a revocable device secret.)
 */
const DEVICE_KEY = 'smartpos:tillDevice';
// Shared with the till picker (hooks/useRegisterShiftInit.js).
const RESOLVED_TILL_KEY = 'smartpos:resolvedTillId';

/** Minutes of no input before a PIN-only cashier's screen locks. */
export const IDLE_LOCK_MINUTES = 10;

export function getTillDevice() {
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    if (!raw) return null;
    const device = JSON.parse(raw);
    return device && typeof device.secret === 'string' && device.secret ? device : null;
  } catch {
    return null;
  }
}

/** Remember an enrolled device: { secret, deviceId, name, tillId, tillName, branchId }. */
export function saveTillDevice(device) {
  localStorage.setItem(DEVICE_KEY, JSON.stringify(device));
  // The server now knows which till this is, so the "pick your till" step is skipped.
  if (device.tillId) localStorage.setItem(RESOLVED_TILL_KEY, device.tillId);
}

export function clearTillDevice() {
  localStorage.removeItem(DEVICE_KEY);
}

export function tillDeviceHeaders() {
  const device = getTillDevice();
  return device ? { 'X-Till-Device': device.secret } : {};
}

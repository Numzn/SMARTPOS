/**
 * This browser or app, enrolled as a till (backend: routes/devices.js).
 *
 * After a manager's one-time code is accepted the server hands back a long
 * device secret once. It is kept here and sent as `X-Till-Device` on the
 * till-only requests (name tiles, PIN sign-in). A cashier can sign in with a
 * PIN only on a device that holds one; revoking the device on the server makes
 * the secret useless.
 *
 * Storage: localStorage in a browser; the OS secure store in the desktop app (older
 * desktop builds that lack the key fall back to local storage).
 */
import { getDesktopBridge } from './desktop';

const DEVICE_KEY = 'smartpos:tillDevice';
// Desktop app: the secret is kept in the OS-backed secure store (key allowed in desktop/config/constants.js).
const SECURE_KEY = 'till.device';
let memoryDevice;
// Shared with the till picker (hooks/useRegisterShiftInit.js).
const RESOLVED_TILL_KEY = 'smartpos:resolvedTillId';

/** Minutes of no input before a PIN-only cashier's screen locks. */
export const IDLE_LOCK_MINUTES = 10;

const valid = (device) => (device && typeof device.secret === 'string' && device.secret ? device : null);

/** Call once before first render. Desktop: loads the device record from the OS secure store. Browser: no-op. */
export async function hydrateTillDevice() {
  const bridge = getDesktopBridge();
  if (!bridge) return;
  try {
    const raw = await bridge.secureStore.get(SECURE_KEY);
    memoryDevice = raw ? valid(JSON.parse(raw)) : undefined;
  } catch {
    memoryDevice = undefined; // an older desktop build that does not know the key: use local storage
  }
}

export function getTillDevice() {
  if (memoryDevice) return memoryDevice;
  try {
    const raw = localStorage.getItem(DEVICE_KEY);
    return raw ? valid(JSON.parse(raw)) : null;
  } catch {
    return null;
  }
}

/** Remember an enrolled device: { secret, deviceId, name, tillId, tillName, branchId }. */
export function saveTillDevice(device) {
  const bridge = getDesktopBridge();
  if (bridge) {
    memoryDevice = device;
    // Secure store first; only if this build cannot hold it does the record stay in local storage.
    bridge.secureStore.set(SECURE_KEY, JSON.stringify(device)).then(
      () => localStorage.removeItem(DEVICE_KEY),
      () => localStorage.setItem(DEVICE_KEY, JSON.stringify(device))
    );
  } else {
    localStorage.setItem(DEVICE_KEY, JSON.stringify(device));
  }
  // The server now knows which till this is, so the "pick your till" step is skipped.
  if (device.tillId) localStorage.setItem(RESOLVED_TILL_KEY, device.tillId);
}

export function clearTillDevice() {
  memoryDevice = undefined;
  const bridge = getDesktopBridge();
  if (bridge) bridge.secureStore.delete(SECURE_KEY).catch(() => {});
  localStorage.removeItem(DEVICE_KEY);
}

export function tillDeviceHeaders() {
  const device = getTillDevice();
  return device ? { 'X-Till-Device': device.secret } : {};
}

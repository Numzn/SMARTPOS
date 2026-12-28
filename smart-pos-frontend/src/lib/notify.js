import { isPhoneScreen } from '../hooks/useMediaQuery';

export const NOTIFY_EVENT = 'smartpos:notify';

/** A message for the user: a toast on a phone, the browser's own box elsewhere. */
export function notify(message) {
  if (!isPhoneScreen()) {
    window.alert(message);
    return;
  }
  window.dispatchEvent(new CustomEvent(NOTIFY_EVENT, { detail: String(message) }));
}

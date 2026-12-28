import { useEffect, useState } from 'react';

// Android offers installation through an event that fires once, early: keep it for the button.
let offer = null;
const listeners = new Set();
const tell = () => listeners.forEach((redraw) => redraw());

if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', (event) => {
    event.preventDefault();
    offer = event;
    tell();
  });
  window.addEventListener('appinstalled', () => {
    offer = null;
    tell();
  });
}

const isInstalled = () =>
  Boolean(window.matchMedia?.('(display-mode: standalone)').matches || window.navigator.standalone);

/** How this device can add the app to its home screen, if it can and hasn't yet. */
export function useInstallApp() {
  const [, setCount] = useState(0);
  useEffect(() => {
    const redraw = () => setCount((n) => n + 1);
    listeners.add(redraw);
    return () => listeners.delete(redraw);
  }, []);

  if (isInstalled()) return null;
  if (offer) {
    return {
      install: async () => {
        const event = offer;
        offer = null;
        await event.prompt();
        tell();
      },
    };
  }
  // iPhones have no prompt: the person adds it from Safari's Share menu.
  if (/iphone|ipad|ipod/i.test(window.navigator.userAgent)) {
    return { hint: 'In Safari, tap Share, then “Add to Home Screen”.' };
  }
  return null;
}

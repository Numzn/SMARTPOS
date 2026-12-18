import { useEffect, useRef, useState } from 'react';

const EVENTS = ['pointerdown', 'keydown', 'wheel', 'touchstart', 'mousemove'];

/**
 * Locks a cashier's screen after `minutes` with no input. Gives `warnSeconds`
 * of notice (`warning` is true, any input cancels it), so a time limit never
 * lands without warning (WCAG 2.2.1). `enabled` false stops everything.
 */
export function useIdleLock({ enabled, minutes, onLock, warnSeconds = 30 }) {
  const [warning, setWarning] = useState(false);
  const last = useRef(Date.now());
  const lockRef = useRef(onLock);
  lockRef.current = onLock;

  useEffect(() => {
    if (!enabled) {
      setWarning(false);
      return undefined;
    }
    last.current = Date.now();
    const touch = () => {
      last.current = Date.now();
      setWarning(false);
    };
    EVENTS.forEach((e) => window.addEventListener(e, touch, { passive: true }));
    const limit = minutes * 60 * 1000;
    const timer = setInterval(() => {
      const idle = Date.now() - last.current;
      if (idle >= limit) {
        setWarning(false);
        clearInterval(timer);
        lockRef.current();
      } else {
        setWarning(limit - idle <= warnSeconds * 1000);
      }
    }, 1000);
    return () => {
      EVENTS.forEach((e) => window.removeEventListener(e, touch));
      clearInterval(timer);
    };
  }, [enabled, minutes, warnSeconds]);

  return { warning };
}

import { useEffect, useRef } from 'react';
import { holdBack } from '../lib/backStack';
import { isPhoneScreen } from './useMediaQuery';

/** While `active` on a phone, the back button calls `onBack` instead of leaving the screen. */
export function useBackToClose(active, onBack) {
  const handler = useRef(onBack);
  useEffect(() => {
    handler.current = onBack;
  });

  useEffect(() => {
    if (!active || !isPhoneScreen()) return undefined;
    return holdBack(() => handler.current?.());
  }, [active]);
}

import { useEffect, useState } from 'react';

// Below this the app behaves like a phone app: bottom tabs, sheets, lists.
export const PHONE_QUERY = '(max-width: 767px)';

export const isPhoneScreen = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.(PHONE_QUERY).matches);

export const prefersReducedMotion = () =>
  typeof window !== 'undefined' && Boolean(window.matchMedia?.('(prefers-reduced-motion: reduce)').matches);

// Lets a component branch its rendered DOM structure (not just CSS) on the
// current breakpoint — e.g. the sidebar's persisted rail-collapsed flag must
// only ever visually collapse on desktop, never the mobile drawer, and pure
// Tailwind `lg:` classes can't express "render different markup below lg."
export function useMediaQuery(query) {
  const [matches, setMatches] = useState(
    () => typeof window !== 'undefined' && Boolean(window.matchMedia?.(query).matches)
  );

  useEffect(() => {
    const mql = window.matchMedia?.(query);
    if (!mql) return undefined;
    const handleChange = (e) => setMatches(e.matches);
    setMatches(mql.matches);
    mql.addEventListener('change', handleChange);
    return () => mql.removeEventListener('change', handleChange);
  }, [query]);

  return matches;
}

export const useIsPhone = () => useMediaQuery(PHONE_QUERY);

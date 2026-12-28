import { useCallback, useState } from 'react';

/**
 * What each screen last showed, so going back to it paints at once and refreshes
 * quietly. Held in memory only, and emptied at sign-in and sign-out.
 */
const kept = new Map();
// Goes up at each sign-in and sign-out, so a late answer meant for the last person is not stored.
let era = 0;

export const recall = (key) => kept.get(key);
export const keep = (key, value) => kept.set(key, value);
export const forget = (key) => kept.delete(key);
export const forgetScreens = () => {
  era += 1;
  kept.clear();
};

/** The till's remembered state: dropped when a shift changes. */
export const forgetTill = () => ['till:init', 'till:shift', 'till:recent'].forEach(forget);

/** `keep` for an answer that may arrive late: ignored once someone has signed out since the screen opened. */
export function useKeep() {
  const [opened] = useState(() => era);
  return useCallback(
    (key, value) => {
      if (opened === era) kept.set(key, value);
    },
    [opened]
  );
}

/** useState whose value is still there when the screen is opened again. */
export function useKeptState(key, initial) {
  const keepHere = useKeep();
  const [value, setValue] = useState(() => (kept.has(key) ? kept.get(key) : initial));
  const set = useCallback(
    (next) => {
      // Stored at once: an answer can arrive after the screen has been left.
      if (typeof next !== 'function') {
        keepHere(key, next);
        setValue(next);
        return;
      }
      setValue((previous) => {
        const resolved = next(previous);
        keepHere(key, resolved);
        return resolved;
      });
    },
    [key, keepHere]
  );
  return [value, set];
}

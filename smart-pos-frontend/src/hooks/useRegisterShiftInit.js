import { useCallback, useEffect, useRef, useState } from 'react';
import { shiftApi } from '../services/shiftService';
import { getTillDevice } from '../lib/tillDevice';
import { forget, keep, recall } from '../lib/screenCache';
import { refusal } from '../lib/tillWords';

// Device-level, deliberately NOT keyed by userId — a till is a physical
// station; the next cashier logging in on the same machine should find the
// same register/till already resolved, not be asked to pick one again.
const RESOLVED_TILL_KEY = 'smartpos:resolvedTillId';

const START = { state: 'loading', tills: [], till: null, shift: null, toCount: [], lastTurn: null };

// Somebody got there first: look again instead of leaving a till on screen that cannot be opened.
const TAKEN = ['TILL_ALREADY_HAS_ACTIVE_SHIFT', 'ALREADY_ON_A_TILL'];

/**
 * Which till is this person on, and if none, what should Sell show them?
 *
 * Signing in or out never opens or closes a shift. This hook reads what is
 * already true, on any device, and only opens a shift when somebody has said so
 * and counted the opening cash.
 *
 * `choosesTill`: supervisors, managers and admins. They have other work to do,
 * so on no till they see the list of tills, and take one only by choosing it.
 * A cashier's screen goes straight to the till this device is.
 *
 * States:
 *   'loading'
 *   'ready'                  — on a till: `shift`, `till`
 *   'tillList'               — on no till, and choosing: `tills`
 *   'needsRegisterSelection' — a cashier on a device that is no till yet
 *   'needsOpen'              — a free till, waiting for its opening cash
 *   'blockedOtherCashier'    — a cashier whose till somebody else is on
 *   'notAllowed'             — may not work a till, and may not see them
 *   'error'
 */
export function useRegisterShiftInit({ canOperate = true, canSeeTills = canOperate, choosesTill = false } = {}) {
  // Coming back to the till shows it as it was left, while it checks again behind the screen.
  const [view, setView] = useState(() => recall('till:init') ?? START);
  const [error, setError] = useState('');
  const [opening, setOpening] = useState(false);
  const [handingOver, setHandingOver] = useState(false);
  // Bumped whenever a newer answer exists, so a slow check cannot overwrite it.
  const run = useRef(0);
  // The till somebody pressed "Start selling" on, until it is open or they go back.
  const chosen = useRef(null);

  /**
   * Look again, and answer with the state that was found.
   * `quiet`: a check nobody asked for. It never blanks the screen, and says nothing if the line drops.
   */
  const resolve = useCallback(async ({ quiet = false } = {}) => {
    const mine = (run.current += 1);
    const stale = () => mine !== run.current;
    const show = (next) => {
      setView(next);
      return next.state;
    };
    if (!canOperate && !canSeeTills) return show({ ...START, state: 'notAllowed' });
    if (!quiet) {
      setView((now) => (now.state === 'error' ? START : now));
      setError('');
    }
    try {
      const { current, toCount, lastTurn } = canOperate ? await shiftApi.fetchMyTill() : START;
      if (stale()) return null;
      const found = { ...START, toCount: toCount || [], lastTurn: lastTurn || null };

      if (current) {
        chosen.current = null;
        if (!choosesTill && current.tillId && !localStorage.getItem(RESOLVED_TILL_KEY)) {
          localStorage.setItem(RESOLVED_TILL_KEY, current.tillId);
        }
        return show({ ...found, state: 'ready', shift: current, till: current.till || null });
      }

      const tills = await shiftApi.fetchTills();
      if (stale()) return null;
      const byId = (id) => (id ? tills.find((t) => t.id === id) : null);

      if (choosesTill) {
        const till = byId(chosen.current);
        if (till && !till.shift) return show({ ...found, state: 'needsOpen', tills, till });
        chosen.current = null;
        return show({ ...found, state: 'tillList', tills });
      }

      if (tills.length === 0) {
        return show({ ...found, state: 'error', failure: 'No tills are set up for this branch yet.' });
      }
      // An enrolled device knows its till from the server; otherwise whatever was picked here before.
      const till =
        byId(getTillDevice()?.tillId || localStorage.getItem(RESOLVED_TILL_KEY)) || (tills.length === 1 ? tills[0] : null);
      if (!till) return show({ ...found, state: 'needsRegisterSelection', tills });
      localStorage.setItem(RESOLVED_TILL_KEY, till.id);
      return show({ ...found, state: till.shift ? 'blockedOtherCashier' : 'needsOpen', tills, till });
    } catch (err) {
      if (stale() || quiet) return null;
      return show({ ...START, state: 'error', failure: refusal(err, 'Failed to read the tills') });
    }
  }, [canOperate, canSeeTills, choosesTill]);

  useEffect(() => {
    resolve();
  }, [resolve]);

  useEffect(() => {
    if (view.state === 'loading') return;
    if (view.state === 'error') forget('till:init');
    // Coming back later starts at the list again: having pressed "Start selling" once is not being on a till.
    else keep('till:init', choosesTill && view.state === 'needsOpen' ? { ...view, state: 'tillList', till: null } : view);
  }, [view, choosesTill]);

  /** Go to a till's opening cash. Nothing is taken until that is confirmed. */
  const selectTill = useCallback(
    (till) => {
      setError('');
      if (choosesTill) {
        run.current += 1;
        chosen.current = till.id;
        setView((now) => ({ ...now, state: 'needsOpen', till }));
        return;
      }
      localStorage.setItem(RESOLVED_TILL_KEY, till.id);
      setView((now) => ({ ...now, state: 'loading', till }));
      resolve();
    },
    [choosesTill, resolve]
  );

  /** Back out of a till that was chosen but not opened. */
  const backToTills = useCallback(() => {
    run.current += 1;
    chosen.current = null;
    setError('');
    if (!choosesTill) localStorage.removeItem(RESOLVED_TILL_KEY);
    setView((now) => ({ ...now, state: choosesTill ? 'tillList' : 'needsRegisterSelection', till: null }));
    if (choosesTill) resolve({ quiet: true });
  }, [choosesTill, resolve]);

  const { till, shift } = view;

  const openShift = useCallback(
    async ({ declaredOpeningCash, notes }) => {
      if (!till) return;
      setOpening(true);
      setError('');
      try {
        const opened = await shiftApi.openShiftForTill({ tillId: till.id, declaredOpeningCash, notes });
        run.current += 1;
        setView((now) => ({ ...now, state: 'ready', shift: { ...opened, till, you: { mine: true } } }));
        // Who is on it and what they may do comes from the server, like on any other visit.
        resolve({ quiet: true });
      } catch (err) {
        if (TAKEN.includes(err?.data?.code)) {
          chosen.current = null;
          // On a till already, taken from another device: this screen is that till now.
          if ((await resolve({ quiet: true })) === 'ready') return;
        }
        setError(refusal(err, 'Failed to open shift'));
      } finally {
        setOpening(false);
      }
    },
    [till, resolve]
  );

  const handOver = useCallback(
    async ({ toUserId, declaredTotal, notes }) => {
      if (!shift) return null;
      setHandingOver(true);
      setError('');
      try {
        return await shiftApi.handoverShift(shift.id, { toUserId, declaredTotal, note: notes });
      } catch (err) {
        setError(refusal(err, 'Failed to hand over shift'));
        return null;
      } finally {
        setHandingOver(false);
      }
    },
    [shift]
  );

  const recheck = useCallback(() => resolve({ quiet: true }), [resolve]);

  // An enrolled device is one till for good; any other can be pointed at another one.
  const canChangeTill = choosesTill || (view.tills.length > 1 && !getTillDevice()?.tillId);

  return {
    ...view,
    error: view.failure || error,
    opening,
    handingOver,
    canChangeTill,
    selectTill,
    backToTills,
    openShift,
    handOver,
    refresh: resolve,
    recheck,
  };
}

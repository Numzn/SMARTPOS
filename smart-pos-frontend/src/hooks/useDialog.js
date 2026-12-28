import { useEffect, useRef } from 'react';
import { useBackToClose } from './useBackToClose';
import { isPhoneScreen } from './useMediaQuery';

const FOCUSABLE =
  'a[href], button:not([disabled]), textarea:not([disabled]), input:not([disabled]), select:not([disabled]), [tabindex]:not([tabindex="-1"])';

/**
 * Dialog behaviour — Escape to close, focus trapped inside while open, focus
 * restored to the opener on close, and background scroll locked.
 *
 * Extracted so components that already have their own bespoke chrome (the
 * refund and receipt dialogs each have a custom sticky header/footer layout)
 * can adopt the behaviour without being restructured onto the shared Modal
 * component. ui/Modal uses this too, so the two can never drift apart.
 *
 * Returns a ref to attach to the dialog panel.
 */
export function useDialog(open, onClose) {
  const panelRef = useRef(null);
  const previouslyFocused = useRef(null);
  // Callers pass a new onClose on every render. Depending on it would set the dialog up again
  // after each keystroke and pull the cursor out of the field being typed in.
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });

  useBackToClose(open, onClose);

  useEffect(() => {
    if (!open) return undefined;

    previouslyFocused.current = document.activeElement;
    // On a phone the sheet itself takes focus: there's no Tab key, and a ring on ✕ reads as selected.
    const focusTarget = (!isPhoneScreen() && panelRef.current?.querySelector(FOCUSABLE)) || panelRef.current;
    focusTarget?.focus?.();

    const onKeyDown = (e) => {
      if (e.key === 'Escape' && close.current) {
        e.stopPropagation();
        close.current();
        return;
      }
      if (e.key !== 'Tab') return;

      const focusable = Array.from(panelRef.current?.querySelectorAll(FOCUSABLE) || []).filter(
        (el) => el.offsetParent !== null
      );
      if (focusable.length === 0) {
        e.preventDefault();
        return;
      }
      const first = focusable[0];
      const last = focusable[focusable.length - 1];

      if (e.shiftKey && document.activeElement === first) {
        e.preventDefault();
        last.focus();
      } else if (!e.shiftKey && document.activeElement === last) {
        e.preventDefault();
        first.focus();
      }
    };

    document.addEventListener('keydown', onKeyDown, true);
    const previousOverflow = document.body.style.overflow;
    document.body.style.overflow = 'hidden';

    return () => {
      document.removeEventListener('keydown', onKeyDown, true);
      document.body.style.overflow = previousOverflow;
      previouslyFocused.current?.focus?.();
    };
  }, [open]);

  return panelRef;
}

export default useDialog;

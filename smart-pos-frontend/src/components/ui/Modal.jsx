import React, { useEffect, useRef, useId, useState } from 'react';
import { useDialog } from '../../hooks/useDialog';
import { isPhoneScreen, prefersReducedMotion } from '../../hooks/useMediaQuery';

const SIZES = {
  sm: 'max-w-md',
  md: 'max-w-lg',
  lg: 'max-w-2xl',
  xl: 'max-w-3xl',
};

// On a phone a dialog is a sheet rising from the bottom edge, full width.
// `!mt-0`: a page that spaces its parts (space-y-*) would push this layer down and leave a strip of the page showing.
export const SHEET_OVERLAY = '!mt-0 max-md:items-end max-md:p-0';
export const SHEET_PANEL =
  'max-md:max-w-none max-md:rounded-b-none max-md:rounded-t-2xl max-md:max-h-[92dvh] max-md:animate-sheet-up motion-reduce:!animate-none';

export const SheetHandle = () => (
  <div aria-hidden="true" className="md:hidden mx-auto mt-2 h-1 w-10 shrink-0 rounded-full bg-gray-300" />
);

/**
 * Accessible dialog primitive.
 *
 * The app previously had 13 hand-rolled modals, none of which announced
 * themselves as dialogs, trapped focus, or closed on Escape — so a keyboard or
 * screen-reader user could tab straight out of an open modal into the page
 * behind it with no way back and no way to dismiss.
 *
 * Provides:
 *  - role="dialog" + aria-modal so assistive tech announces it as a dialog
 *  - aria-labelledby pointing at the real title element
 *  - Escape to close
 *  - focus moved in on open, cycled inside while open, and restored to the
 *    element that opened it on close
 *  - a backdrop click target that is a real button, not a bare div
 *
 * `onClose` is optional: pass nothing for a modal that must be dismissed via
 * its own actions (a destructive confirm, say), and Escape/backdrop become
 * inert rather than silently doing nothing surprising.
 */
const Modal = ({
  open,
  onClose,
  title,
  description,
  size = 'md',
  children,
  footer,
  initialFocusRef,
  // `flush`: the children lay out the whole panel themselves; `label` then names it.
  flush = false,
  label,
}) => {
  const panelRef = useDialog(open, onClose);

  // On a phone the sheet slides away instead of vanishing: it stays for that moment, with
  // what it last showed (the caller has often cleared its data by then).
  const [shown, setShown] = useState(open);
  if (open !== shown && (open || !isPhoneScreen() || prefersReducedMotion())) setShown(open);
  const leaving = shown && !open;
  const last = useRef(null);
  if (open) last.current = { title, description, children, footer };
  const content = open ? { title, description, children, footer } : last.current;
  useEffect(() => {
    if (!leaving) return undefined;
    const timer = setTimeout(() => setShown(false), 200);
    return () => clearTimeout(timer);
  }, [leaving]);
  const titleId = useId();
  const descId = useId();

  // Optional caller-chosen initial focus, applied after the hook's default.
  useEffect(() => {
    if (open && initialFocusRef?.current) initialFocusRef.current.focus();
  }, [open, initialFocusRef]);

  if (!open && !leaving) return null;

  const backdrop = `absolute inset-0 bg-black bg-opacity-50 ${leaving ? 'animate-fade-out' : 'max-md:animate-fade-in'}`;

  return (
    <div
      className={`fixed inset-0 z-50 flex items-center justify-center p-4 ${SHEET_OVERLAY} ${leaving ? 'pointer-events-none' : ''}`}
      aria-hidden={leaving || undefined}
    >
      {onClose ? (
        <button
          type="button"
          aria-label="Close dialog"
          tabIndex={-1}
          onClick={onClose}
          className={`${backdrop} cursor-default`}
        />
      ) : (
        <div className={backdrop} />
      )}

      <div
        ref={panelRef}
        role="dialog"
        aria-modal="true"
        aria-label={label}
        aria-labelledby={content.title ? titleId : undefined}
        aria-describedby={content.description ? descId : undefined}
        tabIndex={-1}
        className={`relative bg-white rounded-lg shadow-xl w-full ${SIZES[size] || SIZES.md} max-h-[90vh] focus:outline-none ${SHEET_PANEL} ${
          flush ? 'flex flex-col overflow-hidden h-[90vh] max-md:h-[92dvh]' : 'overflow-y-auto'
        } ${leaving ? '!animate-sheet-down' : ''}`}
      >
        <SheetHandle />
        {flush && content.children}
        {!flush && (content.title || onClose) && (
          <div className="flex items-start justify-between gap-4 px-6 pt-6 max-md:sticky max-md:top-0 max-md:z-10 max-md:bg-white max-md:px-4 max-md:pt-3 max-md:pb-2">
            <div>
              {content.title && (
                <h2 id={titleId} className="text-lg font-semibold text-gray-900">
                  {content.title}
                </h2>
              )}
              {content.description && (
                <p id={descId} className="text-sm text-gray-500 mt-1">
                  {content.description}
                </p>
              )}
            </div>
            {onClose && (
              <button
                type="button"
                onClick={onClose}
                aria-label="Close"
                className="text-gray-400 hover:text-gray-600 rounded focus:outline-none focus:ring-2 focus:ring-blue-500 shrink-0 max-md:-m-2 max-md:p-3"
              >
                <span aria-hidden="true">✕</span>
              </button>
            )}
          </div>
        )}

        {!flush && <div className="px-6 py-4 max-md:px-4">{content.children}</div>}

        {!flush && content.footer && (
          <div className="px-6 pb-6 flex justify-end gap-2 max-md:sticky max-md:bottom-0 max-md:flex-wrap max-md:border-t max-md:border-surface-border max-md:bg-white max-md:px-4 max-md:pt-3 max-md:pb-[max(1rem,env(safe-area-inset-bottom))] max-md:[&>button]:min-h-[44px] max-md:[&>button]:flex-1 max-md:[&>button]:whitespace-nowrap">
            {content.footer}
          </div>
        )}
      </div>
    </div>
  );
};

export default Modal;

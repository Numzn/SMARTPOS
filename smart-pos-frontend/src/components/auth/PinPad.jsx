import React, { useEffect, useRef, useState } from 'react';
import { Delete } from 'lucide-react';

export const PIN_LENGTH = 6;
const KEYS = ['1', '2', '3', '4', '5', '6', '7', '8', '9'];

/**
 * A 6-digit PIN entry: big touch keys AND a real input, so it works with a
 * finger, a keyboard, a numeric keypad, paste and password managers.
 * Keys are 56px square (above the 44px WCAG 2.5.5 size).
 *
 * `onComplete(pin)` fires once when the sixth digit is in. Change `resetKey`
 * to clear the entry (after a wrong PIN, say).
 */
const PinPad = ({ onComplete, disabled = false, resetKey = 0, label = 'PIN' }) => {
  const [value, setValue] = useState('');
  const inputRef = useRef(null);
  const sent = useRef(false);

  useEffect(() => {
    setValue('');
    inputRef.current?.focus();
  }, [resetKey]);

  // Sends the PIN once when it is complete. `sent` is cleared only when the entry
  // is no longer complete, so clearing the pad after a wrong PIN cannot send the
  // old PIN a second time (which would also count as another wrong try).
  useEffect(() => {
    if (value.length < PIN_LENGTH) {
      sent.current = false;
      return;
    }
    if (!sent.current && !disabled) {
      sent.current = true;
      onComplete(value);
    }
  }, [value, disabled, onComplete]);

  const set = (next) => {
    if (disabled) return;
    setValue(String(next).replace(/\D/g, '').slice(0, PIN_LENGTH));
  };

  const keyClass =
    'h-14 w-14 sm:h-16 sm:w-16 rounded-full border border-gray-300 bg-white text-xl font-semibold text-gray-900 ' +
    'hover:bg-gray-50 active:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500 disabled:opacity-50';

  return (
    <div className="flex flex-col items-center gap-4">
      <div className="flex gap-2" aria-hidden="true">
        {Array.from({ length: PIN_LENGTH }, (_, i) => (
          <span key={i} className={`h-3 w-3 rounded-full border ${i < value.length ? 'bg-gray-900 border-gray-900' : 'border-gray-400'}`} />
        ))}
      </div>
      <label className="sr-only" htmlFor="pin-input">{label}</label>
      <input
        id="pin-input"
        ref={inputRef}
        type="password"
        inputMode="numeric"
        autoComplete="one-time-code"
        autoFocus
        maxLength={PIN_LENGTH}
        value={value}
        disabled={disabled}
        onChange={(e) => set(e.target.value)}
        placeholder="••••••"
        className="w-40 text-center tracking-[0.5em] text-lg border border-gray-300 rounded-md py-2 focus:outline-none focus:ring-2 focus:ring-blue-500"
      />
      <div className="grid grid-cols-3 gap-3" role="group" aria-label="PIN keypad">
        {KEYS.map((k) => (
          <button key={k} type="button" className={keyClass} disabled={disabled} onClick={() => set(value + k)}>
            {k}
          </button>
        ))}
        <span />
        <button type="button" className={keyClass} disabled={disabled} onClick={() => set(value + '0')}>0</button>
        <button type="button" className={keyClass} disabled={disabled} onClick={() => set(value.slice(0, -1))} aria-label="Delete last digit">
          <Delete className="w-5 h-5 mx-auto" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
};

export default PinPad;

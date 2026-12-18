import React, { useState } from 'react';

/** A PIN shown once: it is stored hashed and cannot be read again. */
const IssuedPin = ({ name, pin }) => {
  const [copied, setCopied] = useState(false);
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(pin);
      setCopied(true);
    } catch {
      setCopied(false);
    }
  };
  return (
    <div className="space-y-3">
      <p className="text-sm text-gray-700">
        Give this PIN to <strong>{name}</strong> now. It is stored hashed and cannot be shown again; you would
        have to set a new one.
      </p>
      <div className="flex items-center gap-2">
        <code data-testid="issued-pin" className="flex-1 px-3 py-2 bg-gray-100 rounded font-mono text-lg tracking-widest text-center">
          {pin}
        </code>
        <button onClick={copy} className="px-3 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 shrink-0">
          {copied ? 'Copied' : 'Copy'}
        </button>
      </div>
    </div>
  );
};

export default IssuedPin;

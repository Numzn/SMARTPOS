import { Monitor } from 'lucide-react';

/**
 * Which till is this device? Asked once per device for a cashier (remembered
 * afterwards via localStorage, see useRegisterShiftInit), when there is more
 * than one till and none has been picked here yet.
 */
const RegisterSelectPrompt = ({ tills, onSelect, error }) => (
  <div className="bg-white rounded-xl border shadow-sm p-6 max-md:p-4 space-y-4">
    <div className="flex items-center gap-2 text-gray-900">
      <Monitor className="w-5 h-5" strokeWidth={1.75} />
      <h2 className="text-lg font-semibold">Select This Till</h2>
    </div>
    <p className="text-sm text-gray-500">
      This device isn&apos;t linked to a register yet. Pick which till you&apos;re working on. This only needs to be done
      once per device.
    </p>

    <div className="space-y-2">
      {tills.map((till) => (
        <button
          key={till.id}
          type="button"
          onClick={() => onSelect(till)}
          className="w-full text-left px-4 py-3 border border-gray-300 rounded-md hover:bg-gray-50 hover:border-blue-400"
        >
          <div className="text-sm font-medium text-gray-900">{till.registerName}</div>
          <div className="text-xs text-gray-500">
            {till.registerCode} · {till.name}
            {till.shift ? ` · in use by ${till.shift.cashier?.name || 'somebody'}` : ''}
          </div>
        </button>
      ))}
    </div>

    {error && <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{error}</div>}
  </div>
);

export default RegisterSelectPrompt;

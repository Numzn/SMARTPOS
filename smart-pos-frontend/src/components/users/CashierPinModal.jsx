import React, { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { TextField, SelectField } from '../ui/Field';
import IssuedPin from './IssuedPin';

/**
 * Add a PIN-only cashier, or reset one's PIN. Cashiers sign in with a name and a
 * 6-digit PIN on an enrolled till: no email, no password.
 * mode 'add' needs `branches` (Admin picks; a Manager's branch is fixed by `fixedBranch`).
 */
const CashierPinModal = ({ open, mode, cashier, branches = [], fixedBranch, onClose, onSubmit, busy, issued, error }) => {
  const [name, setName] = useState('');
  const [branchId, setBranchId] = useState('');
  const [how, setHow] = useState('generate');
  const [pin, setPin] = useState('');
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (open) {
      setName('');
      setBranchId(fixedBranch || (branches.length === 1 ? branches[0].code : ''));
      setHow('generate');
      setPin('');
      setProblem('');
    }
  }, [open, cashier?.id, fixedBranch, branches]);

  const isAdd = mode === 'add';
  const submit = () => {
    if (isAdd && name.trim().length < 2) return setProblem('Enter the cashier’s name.');
    if (isAdd && !(fixedBranch || branchId)) return setProblem('Choose a branch.');
    if (how === 'manual' && !/^\d{6}$/.test(pin)) return setProblem('The PIN must be exactly 6 digits.');
    setProblem('');
    onSubmit({ name: name.trim(), branchId: fixedBranch || branchId, pin: how === 'manual' ? pin : undefined });
  };

  const title = issued ? (isAdd ? 'Cashier added' : 'PIN set') : isAdd ? 'Add cashier' : `Reset PIN — ${cashier?.name || ''}`;
  return (
    <Modal
      open={open}
      onClose={onClose}
      title={title}
      size="sm"
      footer={
        issued ? (
          <button onClick={onClose} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700">Done</button>
        ) : (
          <>
            <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
            <button onClick={submit} disabled={busy} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50">
              {busy ? 'Saving…' : isAdd ? 'Add cashier' : 'Set PIN'}
            </button>
          </>
        )
      }
    >
      {issued ? (
        <div className="space-y-3">
          {issued.pin ? (
            <IssuedPin name={issued.name} pin={issued.pin} />
          ) : (
            <p className="text-sm text-gray-700"><strong>{issued.name}</strong> can sign in with the PIN you chose.</p>
          )}
        </div>
      ) : (
        <div className="space-y-4">
          {isAdd && (
            <TextField label="Name" required value={name} onChange={(e) => setName(e.target.value)} maxLength={80} hint="This is the name on the till’s sign-in tile." />
          )}
          {isAdd && !fixedBranch && (
            <SelectField label="Branch" required value={branchId} onChange={(e) => setBranchId(e.target.value)}>
              <option value="">Choose a branch…</option>
              {branches.map((b) => (<option key={b.code} value={b.code}>{b.name} ({b.displayCode || b.code})</option>))}
            </SelectField>
          )}
          <fieldset>
            <legend className="text-sm font-medium text-gray-700 mb-2">How should the PIN be set?</legend>
            <div className="space-y-2">
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="cashier-pin-mode" checked={how === 'generate'} onChange={() => setHow('generate')} className="mt-1" />
                <span><span className="font-medium">Generate one for me</span><span className="block text-xs text-gray-500">Shown once, so you can pass it on</span></span>
              </label>
              <label className="flex items-start gap-2 text-sm">
                <input type="radio" name="cashier-pin-mode" checked={how === 'manual'} onChange={() => setHow('manual')} className="mt-1" />
                <span className="font-medium">Set it myself</span>
              </label>
            </div>
          </fieldset>
          {how === 'manual' && (
            <TextField label="PIN" required inputMode="numeric" maxLength={6} value={pin} onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))} hint="Exactly 6 digits. Not 123456, 000000 or repeats." />
          )}
          {(problem || error) && <p role="alert" className="text-red-600 text-xs">{problem || error}</p>}
        </div>
      )}
    </Modal>
  );
};

export default CashierPinModal;

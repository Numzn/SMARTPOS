import React, { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { TextField, SelectField } from '../ui/Field';
import { ROLE_LABELS, ROLE_DESCRIPTIONS } from '../../services/userService';

const dayInput = (daysAhead) => new Date(Date.now() + daysAhead * 864e5).toISOString().slice(0, 10);

/** Invite someone to join this business by email. Roles are limited to what the caller may invite. */
const InviteStaffModal = ({ open, allowedRoles, branches, onClose, onSubmit, busy, error }) => {
  const [email, setEmail] = useState('');
  const [role, setRole] = useState('');
  const [branchId, setBranchId] = useState('');
  const [endsOn, setEndsOn] = useState(dayInput(90));
  const [problem, setProblem] = useState('');

  useEffect(() => {
    if (open) {
      setEmail('');
      setRole(allowedRoles[0] || '');
      setBranchId('');
      setEndsOn(dayInput(90));
      setProblem('');
    }
  }, [open, allowedRoles]);

  const submit = () => {
    if (!/^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/.test(email.trim())) return setProblem('Enter a valid email address.');
    if (!role) return setProblem('Choose a role.');
    setProblem('');
    onSubmit({
      email: email.trim(),
      role,
      branchId: branchId || undefined,
      accessEndsAt: role === 'AUDITOR' ? new Date(`${endsOn}T23:59:59`).toISOString() : undefined,
    });
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title="Invite staff"
      description="They get a one-time link that works once and lasts 72 hours. Cashiers are added with a PIN instead, on the Cashiers tab."
      size="md"
      footer={
        <>
          <button onClick={onClose} className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50">Cancel</button>
          <button onClick={submit} disabled={busy} className="px-4 py-2 bg-blue-600 text-white rounded-md hover:bg-blue-700 disabled:opacity-50">
            {busy ? 'Inviting…' : 'Send invitation'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        <TextField label="Email address" type="email" required value={email} onChange={(e) => setEmail(e.target.value)} autoComplete="off" />
        <SelectField label="Role" required value={role} onChange={(e) => setRole(e.target.value)} hint={role ? ROLE_DESCRIPTIONS[role] : undefined}>
          {allowedRoles.map((r) => (<option key={r} value={r}>{ROLE_LABELS[r]}</option>))}
        </SelectField>
        {branches.length > 0 && (
          <SelectField label="Branch (optional)" value={branchId} onChange={(e) => setBranchId(e.target.value)}>
            <option value="">Not tied to a branch</option>
            {branches.map((b) => (<option key={b.code} value={b.code}>{b.name} ({b.displayCode || b.code})</option>))}
          </SelectField>
        )}
        {role === 'AUDITOR' && (
          <TextField label="Access ends on" type="date" required value={endsOn} min={dayInput(1)} max={dayInput(365)} onChange={(e) => setEndsOn(e.target.value)} hint="90 days by default. After this date the auditor can no longer sign in." />
        )}
        {(problem || error) && <p role="alert" className="text-red-600 text-xs">{problem || error}</p>}
      </div>
    </Modal>
  );
};

export default InviteStaffModal;

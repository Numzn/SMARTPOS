import React from 'react';

const TONES = {
  ACTIVE: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  PENDING: 'bg-amber-50 text-amber-800 border-amber-200',
  APPROVED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  ACCEPTED: 'bg-emerald-50 text-emerald-800 border-emerald-200',
  SUSPENDED: 'bg-red-50 text-red-800 border-red-200',
  REJECTED: 'bg-red-50 text-red-800 border-red-200',
  REVOKED: 'bg-gray-100 text-gray-700 border-gray-300',
  EXPIRED: 'bg-gray-100 text-gray-700 border-gray-300',
};
const LABELS = { SELF_SERVICE: 'Self-registered', MANUAL: 'Added by NUMZ' };

/** Status is always spelled out in text; colour is only reinforcement. */
const StatusBadge = ({ value }) => (
  <span
    className={`inline-block px-2 py-0.5 text-[11px] font-medium rounded border ${TONES[value] || 'bg-gray-100 text-gray-700 border-gray-300'}`}
  >
    {LABELS[value] || String(value || '').charAt(0) + String(value || '').slice(1).toLowerCase()}
  </span>
);

export default StatusBadge;

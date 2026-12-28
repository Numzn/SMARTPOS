import React, { useState, useEffect } from 'react';
import Modal from '../../ui/Modal';
import { fetchApprovers, requestApproval } from '../../../api/cashierApi';

const REVERSAL_REASON_CODES = [
  { code: 'CUSTOMER_CHANGED_MIND', label: 'Customer changed mind' },
  { code: 'WRONG_ITEM', label: 'Wrong product' },
  { code: 'DUPLICATE_SCAN', label: 'Duplicate scan' },
  { code: 'PRICING_ERROR', label: 'Pricing error' },
  { code: 'OTHER', label: 'Other' },
];

/**
 * Supervisor step-up (POS Control Phase 1) — collects an approver + PIN
 * (+ reason, for a line reversal) and mints a short-lived, action-bound
 * approval ticket via POST /api/till/approvals. Never hands the raw PIN to
 * anything else; the caller only ever receives the resulting approvalId.
 *
 * actionType: 'LINE_REVERSAL' | 'ORDER_DISCOUNT' | 'SHIFT_END'
 * target: { productId, quantity } for a reversal, { discountAmount } for a
 * discount, { shiftId } to end a shift
 *
 * `onApproved` may return a promise: this stays open until it settles, and shows
 * what went wrong if it fails.
 */
const canSign = (person) => person.hasPin !== false;

const SupervisorApprovalModal = ({ open, onClose, actionType, sessionId, target, itemLabel, onApproved }) => {
  const [approvers, setApprovers] = useState(null); // null until they are known
  const [approverUserId, setApproverUserId] = useState('');
  const [pin, setPin] = useState('');
  const [reasonCode, setReasonCode] = useState(REVERSAL_REASON_CODES[0].code);
  const [reasonNote, setReasonNote] = useState('');
  const [error, setError] = useState('');
  const [submitting, setSubmitting] = useState(false);

  useEffect(() => {
    if (!open) return;
    setApproverUserId('');
    setPin('');
    setReasonCode(REVERSAL_REASON_CODES[0].code);
    setReasonNote('');
    setError('');
    setApprovers(null);
    fetchApprovers()
      .then((res) => {
        const people = res.approvers || [];
        setApprovers(people);
        const able = people.filter(canSign);
        if (able.length === 1) setApproverUserId(able[0].id);
      })
      .catch((err) => setError(err?.data?.error || err.message || 'Could not find out who can approve this'));
  }, [open]);

  const isReversal = actionType === 'LINE_REVERSAL';

  const MODAL_TITLES = {
    LINE_REVERSAL: 'Supervisor approval — reverse item',
    ORDER_DISCOUNT: 'Supervisor approval — discount',
    SHIFT_END: 'Supervisor approval — end shift',
  };

  const canSubmit = approverUserId && /^\d{4,6}$/.test(pin) && (!isReversal || reasonCode);

  const handleSubmit = async () => {
    setSubmitting(true);
    setError('');
    try {
      const res = await requestApproval({
        actionType,
        credential: pin,
        method: 'PIN',
        approverUserId,
        sessionId,
        target,
      });
      await onApproved({ approvalId: res.approvalId, reasonCode, reasonNote });
    } catch (err) {
      setError(err?.data?.error || err.message || 'Approval failed');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={MODAL_TITLES[actionType] || 'Supervisor approval'}
      description={itemLabel}
      size="sm"
      footer={
        <>
          <button
            onClick={onClose}
            disabled={submitting}
            className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={!canSubmit || submitting}
            className="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {submitting ? 'Verifying…' : 'Approve'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {approvers && !approvers.some(canSign) && (
          <p className="text-sm text-amber-800 bg-amber-50 border border-amber-200 rounded p-3">
            {approvers.length === 0
              ? 'Nobody else here can sign this off. It takes another supervisor, manager or admin, added under Users, with a PIN of their own.'
              : 'Nobody who could sign this off has a PIN yet. An admin can set one under Users.'}
            {approvers.length > 0 &&
              actionType === 'SHIFT_END' &&
              ' Or they can end this shift from their own device: Sell, then “End this shift”.'}
          </p>
        )}
        <label className="block">
          <span className="text-sm font-medium text-gray-700">Supervisor</span>
          <select
            value={approverUserId}
            onChange={(e) => setApproverUserId(e.target.value)}
            className="mt-1 block w-full border border-gray-300 rounded-md px-3 py-2 text-sm"
          >
            <option value="">Select who is approving…</option>
            {(approvers || []).map((a) => (
              <option key={a.id} value={a.id} disabled={!canSign(a)}>
                {a.name || a.id} ({a.role}){canSign(a) ? '' : ', no PIN yet'}
              </option>
            ))}
          </select>
        </label>

        <label className="block">
          <span className="text-sm font-medium text-gray-700">Supervisor PIN</span>
          <input
            type="password"
            inputMode="numeric"
            maxLength={6}
            value={pin}
            onChange={(e) => setPin(e.target.value.replace(/\D/g, ''))}
            placeholder="••••"
            autoFocus
            className="mt-1 block w-full border border-gray-300 rounded-md px-3 py-2 text-sm font-mono tracking-widest"
          />
          <span className="text-xs text-gray-500">Hand the device to the supervisor to enter their PIN.</span>
        </label>

        {isReversal && (
          <div className="grid grid-cols-1 gap-3">
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Reason</span>
              <select
                value={reasonCode}
                onChange={(e) => setReasonCode(e.target.value)}
                className="mt-1 block w-full border border-gray-300 rounded-md px-3 py-2 text-sm"
              >
                {REVERSAL_REASON_CODES.map((r) => (
                  <option key={r.code} value={r.code}>
                    {r.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="block">
              <span className="text-sm font-medium text-gray-700">Notes (optional)</span>
              <input
                type="text"
                value={reasonNote}
                onChange={(e) => setReasonNote(e.target.value)}
                placeholder="Additional detail"
                className="mt-1 block w-full border border-gray-300 rounded-md px-3 py-2 text-sm"
              />
            </label>
          </div>
        )}

        {error && (
          <div className="text-sm text-red-700 bg-red-50 border border-red-200 rounded p-3">{error}</div>
        )}
      </div>
    </Modal>
  );
};

export default SupervisorApprovalModal;

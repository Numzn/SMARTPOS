import React, { useState } from 'react';
import Modal from '../ui/Modal';
import { TextAreaField } from '../ui/Field';
import VarianceBadge from './VarianceBadge';
import { money } from '../../lib/tillWords';

const row = (label, value, opts = {}) => (
  <div className={`flex justify-between px-3 py-2 ${opts.strong ? 'font-semibold' : ''}`}>
    <span className={opts.strong ? '' : 'text-gray-600'}>{label}</span>
    <span className={opts.tone || ''}>{value}</span>
  </div>
);

/**
 * Checking a shift: both figures already exist and are read-only by this
 * point — the frozen Z (ZReport.expectedClosingCash) and the cash count
 * (CashierDeclaration.declaredTotal), fetched together via
 * GET /shifts/:id/z-report. There is nothing to enter here, only to confirm.
 *
 * `alone`: this person also worked the shift or counted it. Only the owner gets
 * this far then, and is told what the report will say.
 */
const ReconcileModal = ({ show, onClose, loading, onSubmit, zReport, alone = false }) => {
  const [notes, setNotes] = useState('');

  const expected = zReport?.expectedClosingCash;
  const declaration = zReport?.declaration;
  const countedBy = declaration?.declaredBy?.name || 'the cashier';
  const variance =
    declaration && expected != null ? Number((declaration.declaredTotal - expected).toFixed(2)) : null;

  const handleClose = () => {
    setNotes('');
    onClose();
  };

  const handleSubmit = () => {
    onSubmit({ notes });
  };

  return (
    <Modal
      open={show}
      onClose={handleClose}
      title={`Check ${zReport?.cashier?.name || 'this cashier'}'s shift`}
      description="Compare what should be in the drawer with what was counted, then close the shift."
      size="md"
      footer={
        <>
          <button
            onClick={handleClose}
            className="px-4 py-2 border border-gray-300 rounded-md text-sm font-medium text-gray-700 hover:bg-gray-50 focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            Cancel
          </button>
          <button
            onClick={handleSubmit}
            disabled={loading || !declaration}
            className="px-4 py-2 bg-indigo-600 text-white rounded-md hover:bg-indigo-700 disabled:opacity-50 focus:outline-none focus:ring-2 focus:ring-indigo-500"
          >
            {loading ? 'Closing…' : 'Close shift'}
          </button>
        </>
      }
    >
      <div className="space-y-4">
        {zReport && (
          <div className="border border-gray-200 rounded-md divide-y divide-gray-100 text-sm">
            {row(`Should be in the drawer (${zReport.zNumber || 'Z'})`, money(expected), { strong: true })}
            {declaration ? (
              <>
                {row(
                  `Counted by ${countedBy}${declaration.countedFor ? `, for ${declaration.countedFor.name}` : ''}`,
                  money(declaration.declaredTotal)
                )}
                {row(
                  'Variance',
                  <VarianceBadge variance={variance} />,
                  { strong: true }
                )}
              </>
            ) : (
              row('Counted', 'Not counted yet', { tone: 'text-amber-700' })
            )}
          </div>
        )}

        {alone && (
          <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">
            You worked on this shift or counted it yourself. As the owner you can still close it, and the Z-report will
            say so.
          </p>
        )}

        <TextAreaField
          label="Notes"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          placeholder={variance ? 'Explain the variance if you can (optional)' : 'Optional'}
        />
      </div>
    </Modal>
  );
};

export default ReconcileModal;

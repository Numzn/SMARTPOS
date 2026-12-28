import { useEffect, useState } from 'react';
import Modal from '../ui/Modal';
import { TextField } from '../ui/Field';
import { shiftApi } from '../../services/shiftService';
import { refusal } from '../../lib/tillWords';

/**
 * The cash count of an ended shift, by its cashier, or by somebody counting for
 * them (`shift.countingFor` is then the cashier's name). It never shows what
 * the drawer should hold: that would defeat the point of an independent count.
 * Saved once; a correction afterwards is a ShiftAdjustment, not a second count.
 *
 * `shift`: { id, tillName, countingFor? }, or null when closed. "Count later"
 * loses nothing: the count waits, for the cashier on their till screen and for
 * an approver in Cash Register.
 */
const SubmitDeclarationModal = ({ shift, onClose, onCounted, initialTotal = '', initialError = '' }) => {
  const [declaredTotal, setDeclaredTotal] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    if (!shift) return;
    setDeclaredTotal(initialTotal);
    setError(initialError);
    // Only when it opens: a refresh behind it must not wipe what is being typed.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [shift?.id]);

  const handleSubmit = async () => {
    const value = Number(declaredTotal);
    if (!Number.isFinite(value) || value < 0 || declaredTotal === '') {
      setError('Enter the counted cash total (zero or more)');
      return;
    }
    setSaving(true);
    setError('');
    try {
      await shiftApi.submitDeclaration(shift.id, { declaredTotal: value });
      onCounted();
    } catch (err) {
      setError(refusal(err, 'The count was not saved'));
    } finally {
      setSaving(false);
    }
  };

  const drawer = shift?.tillName ? `the drawer of ${shift.tillName}` : 'the drawer';

  return (
    <Modal
      open={Boolean(shift)}
      onClose={onClose}
      title={shift?.countingFor ? `Count the cash for ${shift.countingFor}` : 'Count the cash'}
      description={`Count the cash in ${drawer} and enter the total. It is saved once and can't be changed afterwards.${
        shift?.countingFor ? ' Your name goes on the count.' : ''
      }`}
      size="sm"
      footer={
        <>
          <button type="button" onClick={onClose} className="btn-secondary">
            Count later
          </button>
          <button type="button" onClick={handleSubmit} disabled={saving} className="btn-primary">
            {saving ? 'Saving…' : 'Save count'}
          </button>
        </>
      }
    >
      <TextField
        label="Counted cash (K)"
        required
        type="number"
        min="0"
        step="0.01"
        placeholder="0.00"
        value={declaredTotal}
        onChange={(e) => setDeclaredTotal(e.target.value)}
        error={error}
      />
    </Modal>
  );
};

export default SubmitDeclarationModal;

import { useState } from 'react';
import Modal from '../ui/Modal';
import { SelectField, TextField } from '../ui/Field';
import SupervisorApprovalModal from '../cashier/modern/SupervisorApprovalModal';
import SubmitDeclarationModal from './SubmitDeclarationModal';
import { usePermissions } from '../../hooks/usePermissions';
import { shiftApi } from '../../services/shiftService';
import { forgetTill } from '../../lib/screenCache';
import { cashResult, refusal, shiftLine } from '../../lib/tillWords';

const SOMETHING_ELSE = 'Something else';
const REASONS = ['Left without closing', 'Had to go home suddenly', 'Closing for the day', SOMETHING_ELSE];

const EMPTY = { reason: REASONS[0], other: '', counted: '', credential: '' };

const reasonIn = (form) => (form.reason === SOMETHING_ELSE ? form.other.trim() : form.reason);
const nameOf = (shift) => shift.cashier?.name || 'this cashier';
const canEndAlone = (shift) => ['LEFT_SHIFT', 'OWNER_ALONE'].includes(shift.you?.end);

/** What was typed, and what is wrong with it, for both sheets below. */
function useForm(start = EMPTY) {
  const [form, setForm] = useState(start);
  const [errors, setErrors] = useState({});
  const set = (field) => (e) => {
    const { value } = e.target;
    setForm((f) => ({ ...f, [field]: value }));
    setErrors((now) => ({ ...now, [field]: undefined }));
  };
  const reset = () => {
    setForm(start);
    setErrors({});
  };
  /** A refusal from the server: beside the PIN when it is about the PIN, which then has to be typed again. */
  const refused = (err) => {
    const aboutPin = ['WRONG_CREDENTIAL', 'CREDENTIAL_REQUIRED', 'APPROVAL_LOCKED'].includes(err?.data?.code);
    const text = refusal(err, 'The shift was not ended');
    setErrors(aboutPin ? { credential: text } : { all: text });
    if (aboutPin) setForm((f) => ({ ...f, credential: '' }));
  };
  return { form, errors, set, setErrors, reset, refused };
}

const Reason = ({ label, form, errors, set }) => (
  <>
    <SelectField label={label} value={form.reason} onChange={set('reason')}>
      {REASONS.map((r) => (
        <option key={r}>{r}</option>
      ))}
    </SelectField>
    {form.reason === SOMETHING_ELSE && (
      <TextField label="Say why" required maxLength={300} value={form.other} onChange={set('other')} error={errors.other} />
    )}
  </>
);

const Credential = ({ form, errors, set }) => (
  <TextField
    label="Your PIN or password"
    required
    type="password"
    autoComplete="off"
    value={form.credential}
    onChange={set('credential')}
    error={errors.credential}
  />
);

const Note = ({ children }) => (
  <p className="rounded-lg border border-blue-200 bg-blue-50 p-3 text-sm text-blue-900">{children}</p>
);

const Problem = ({ children }) =>
  children ? (
    <p role="alert" className="rounded-lg border border-red-200 bg-red-50 p-3 text-sm text-red-700">
      {children}
    </p>
  ) : null;

const Buttons = ({ saving, onCancel, onEnd, label = 'End shift' }) => (
  <>
    <button type="button" onClick={onCancel} disabled={saving} className="btn-secondary">
      Cancel
    </button>
    <button
      type="button"
      onClick={onEnd}
      disabled={saving}
      className="btn border-red-800 bg-red-700 text-white hover:bg-red-800"
    >
      {saving ? 'Ending…' : label}
    </button>
  </>
);

/**
 * Finish one shift, wherever that is done from: the person's own Shift tab, the
 * list of tills, or Cash Register. What it asks for depends on who they are to
 * that shift, which is the server's answer (`shift.you.end`):
 *  - LEFT_SHIFT:    somebody else's shift. Their own PIN or password, and why.
 *  - OWNER_ALONE:   the owner finishing alone. Counted here, it is checked too.
 *  - SECOND_PERSON: another supervisor, manager or admin signs it off.
 *
 * The count can always wait. `onEnded` is called once the shift is over, while
 * the count may still be on screen, so nobody goes on selling behind it, and
 * again once it is counted.
 * `onClose(text)` gives the screen behind a line to show, or nothing when it
 * was called off. Whoever ends it sees no cash figures unless they may.
 */
const EndShiftSheet = ({ shift, onEnded, onClose }) => {
  const { canAccess } = usePermissions();
  const { form, errors, set, setErrors, reset, refused } = useForm();
  const [step, setStep] = useState('ask'); // 'ask' | 'signOff' | 'count'
  const [result, setResult] = useState(null); // { zNumber, endMode } once it is over
  const [countProblem, setCountProblem] = useState('');
  const [saving, setSaving] = useState(false);

  const mine = shift?.you?.mine;
  const mode = shift?.you?.end;
  const whose = !shift ? '' : mine ? 'Your shift' : `${nameOf(shift)}'s shift`;

  const finish = (text) => {
    reset();
    setStep('ask');
    setResult(null);
    setCountProblem('');
    onClose(text);
  };

  const notCounted = ({ zNumber }) => finish(`${whose} is ended (${zNumber}). The cash still has to be counted.`);

  const counted = async ({ zNumber, endMode }) => {
    if (endMode !== 'OWNER_ALONE' || !canAccess.reconcileShift) {
      finish(`${whose} is ended and counted (${zNumber}). ${canAccess.reconcileShift ? 'The count is waiting to be checked in Cash Register.' : 'A supervisor checks the count.'}`);
      return;
    }
    try {
      const closed = await shiftApi.closeShift(shift.id, {});
      finish(
        `${whose} is ended, counted and checked (${zNumber}).${
          canAccess.viewVariance ? ` The cash ${cashResult(closed.variance)}.` : ''
        }`
      );
    } catch (err) {
      const why = refusal(err, 'something went wrong').replace(/\.$/, '');
      finish(`${whose} is ended and counted (${zNumber}), but not checked: ${why}. You can check it in Cash Register.`);
    }
  };

  /** Over, whatever happens next: the till screen must not come back looking open. */
  const over = (ended) => {
    forgetTill();
    setResult(ended);
    onEnded();
  };

  const alreadyOver = (err) => {
    if (err?.data?.code !== 'SHIFT_NOT_OPEN') return false;
    over(null);
    finish(`${whose} had already been ended.`);
    return true;
  };

  const endAlone = async () => {
    const wrong = {};
    const count = form.counted === '' ? null : Number(form.counted);
    if (mode === 'LEFT_SHIFT' && !reasonIn(form)) wrong.other = "Say why you're ending it";
    if (count !== null && (!Number.isFinite(count) || count < 0)) {
      wrong.counted = 'Enter the counted cash (zero or more), or leave it empty';
    }
    if (!form.credential) wrong.credential = 'Enter your PIN or password';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;

    setSaving(true);
    try {
      const ended = await shiftApi.endShift(shift.id, {
        credential: form.credential,
        reason: mode === 'LEFT_SHIFT' ? reasonIn(form) : undefined,
      });
      const problem =
        count !== null &&
        (await shiftApi.submitDeclaration(shift.id, { declaredTotal: count }).then(() => null, (err) => err));
      // After the count: the screen behind looks again now, and must not ask for what was just entered.
      over(ended);
      if (count === null) notCounted(ended);
      else if (!problem) await counted(ended);
      else {
        // The shift is over, so only the count is asked for again.
        setCountProblem(`The shift is ended, but the count was not saved. ${refusal(problem, '')}`.trim());
        setStep('count');
      }
    } catch (err) {
      if (!alreadyOver(err)) refused(err);
    } finally {
      setSaving(false);
    }
  };

  /** A refusal is shown in the sign-off box, which stays open. */
  const endSignedOff = async ({ approvalId }) => {
    try {
      const ended = await shiftApi.endShift(shift.id, { approvalId });
      over(ended);
      // Whoever was on it counts it. Anybody else who worked it may not.
      if (mine) setStep('count');
      else notCounted(ended);
    } catch (err) {
      if (!alreadyOver(err)) throw err;
    }
  };

  const alone = Boolean(shift) && canEndAlone(shift);
  const signingOff = Boolean(shift) && step !== 'count' && (!alone || step === 'signOff');

  return (
    <>
      <Modal
        open={alone && step === 'ask'}
        onClose={saving ? undefined : () => finish()}
        title={mine ? 'End your shift' : `End ${shift ? nameOf(shift) : ''}'s shift`}
        description={shift ? shiftLine(shift) : undefined}
        size="sm"
        footer={<Buttons saving={saving} onCancel={() => finish()} onEnd={endAlone} />}
      >
        <div className="space-y-4">
          {mode === 'LEFT_SHIFT' && <Reason label="Why are you ending it?" {...{ form, errors, set }} />}
          <TextField
            label="Cash counted in the drawer (K)"
            type="number"
            min="0"
            step="0.01"
            placeholder="0.00"
            hint="Leave it empty to count later"
            value={form.counted}
            onChange={set('counted')}
            error={errors.counted}
          />
          <Credential {...{ form, errors, set }} />
          <Note>
            {mode === 'LEFT_SHIFT'
              ? "No second person needed, because you didn't work this shift. Your name and the reason go on the Z-report."
              : 'You own this business, so you can end this alone. The Z-report will say that one person did it.'}
          </Note>
          {mode === 'OWNER_ALONE' && (
            <button
              type="button"
              onClick={() => setStep('signOff')}
              className="text-sm font-medium text-blue-700 underline max-md:min-h-[44px]"
            >
              Have somebody else sign it off
            </button>
          )}
          <Problem>{errors.all}</Problem>
        </div>
      </Modal>

      <SupervisorApprovalModal
        open={signingOff}
        onClose={() => finish()}
        actionType="SHIFT_END"
        target={shift ? { shiftId: shift.id } : undefined}
        itemLabel={shift ? `${mine ? 'Your shift' : whose} · ${shiftLine(shift)}` : undefined}
        onApproved={endSignedOff}
      />

      <SubmitDeclarationModal
        shift={
          shift && step === 'count'
            ? { id: shift.id, tillName: shift.till?.name, countingFor: mine ? undefined : nameOf(shift) }
            : null
        }
        initialTotal={form.counted}
        initialError={countProblem}
        onClose={() => notCounted(result)}
        onCounted={() => {
          onEnded();
          counted(result);
        }}
      />
    </>
  );
};

/**
 * Closing time: end every till that is still open, on one PIN or password.
 * `shifts` is the open ones, or null when closed. Each is ended by itself, so
 * one that cannot be ended yet does not hold the others up.
 */
export const EndAllSheet = ({ shifts, onEnded, onClose }) => {
  const { form, errors, set, setErrors, reset, refused } = useForm({ ...EMPTY, reason: 'Closing for the day' });
  const [saving, setSaving] = useState(false);

  const able = (shifts || []).filter(canEndAlone);
  const needSomebody = (shifts || []).filter((s) => !canEndAlone(s));
  const label = (s) => `${s.till?.name || s.shiftNumber} (${nameOf(s)})`;

  const finish = (text) => {
    reset();
    onClose(text);
  };

  const endAll = async () => {
    const wrong = {};
    if (!reasonIn(form)) wrong.other = "Say why you're ending them";
    if (!form.credential) wrong.credential = 'Enter your PIN or password';
    setErrors(wrong);
    if (Object.keys(wrong).length) return;

    setSaving(true);
    const ended = [];
    const left = [];
    try {
      for (const s of able) {
        try {
          await shiftApi.endShift(s.id, { credential: form.credential, reason: reasonIn(form) });
          ended.push(s);
        } catch (err) {
          // The same PIN would be refused for the next one too, and every try counts.
          if (['WRONG_CREDENTIAL', 'CREDENTIAL_REQUIRED', 'APPROVAL_LOCKED'].includes(err?.data?.code)) throw err;
          if (err?.data?.code !== 'SHIFT_NOT_OPEN') left.push(`${label(s)}: ${refusal(err, 'not ended')}`);
        }
      }
      finish(
        [
          ended.length && `${ended.length === 1 ? '1 shift is' : `${ended.length} shifts are`} ended. The cash still has to be counted.`,
          left.length && `Not ended: ${left.join(' ')}`,
        ]
          .filter(Boolean)
          .join(' ') || 'Those shifts had already been ended.'
      );
    } catch (err) {
      refused(err);
    } finally {
      setSaving(false);
      forgetTill();
      onEnded();
    }
  };

  return (
    <Modal
      open={Boolean(shifts)}
      onClose={saving ? undefined : () => finish()}
      title={able.length === 1 ? 'End 1 shift' : `End ${able.length} shifts`}
      size="sm"
      footer={
        able.length ? (
          <Buttons saving={saving} onCancel={() => finish()} onEnd={endAll} label="End shifts" />
        ) : (
          <button type="button" onClick={() => finish()} className="btn-secondary">
            Close
          </button>
        )
      }
    >
      <div className="space-y-4">
        {able.length > 0 && (
          <>
            <ul className="divide-y divide-gray-100 rounded-lg border border-gray-200 text-sm">
              {able.map((s) => (
                <li key={s.id} className="px-3 py-2">
                  <span className="font-medium text-gray-900">{nameOf(s)}</span>
                  <span className="block text-xs text-gray-500">{shiftLine(s)}</span>
                </li>
              ))}
            </ul>
            <Reason label="Why are you ending them?" {...{ form, errors, set }} />
            <Credential {...{ form, errors, set }} />
            <Note>Your name and the reason go on each Z-report. The cash is counted afterwards.</Note>
          </>
        )}
        {needSomebody.length > 0 && (
          <p className="text-sm text-gray-600">
            {needSomebody.map(label).join(', ')} {needSomebody.length === 1 ? 'needs' : 'need'} somebody else to sign it
            off with you, because you worked on it. End {needSomebody.length === 1 ? 'it' : 'them'} one at a time from the
            list.
          </p>
        )}
        <Problem>{errors.all}</Problem>
      </div>
    </Modal>
  );
};

export default EndShiftSheet;

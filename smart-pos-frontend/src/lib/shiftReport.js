import { cashResult, money } from './tillWords';

/**
 * The words around a shift's figures: what stage it is at, and who did what.
 * Shared by the screens and the PDF, so the printed report says the same thing.
 */
const STATUS = {
  INITIALIZING: { label: 'Not opened yet', classes: 'bg-amber-100 text-amber-800' },
  OPEN: { label: 'Open', classes: 'bg-green-100 text-green-800' },
  TO_COUNT: { label: 'To count', classes: 'bg-amber-100 text-amber-800' },
  TO_CHECK: { label: 'To check', classes: 'bg-blue-100 text-blue-800' },
  CLOSED: { label: 'Closed', classes: 'bg-gray-100 text-gray-700' },
};

/** `counted`: whether an ended shift already has its cash count. */
export function shiftStatus(status, counted) {
  if (status === 'PENDING_RECONCILIATION') return counted ? STATUS.TO_CHECK : STATUS.TO_COUNT;
  return STATUS[status] || { label: status, classes: STATUS.CLOSED.classes };
}

/** An X-report is a look at a running shift. From the moment it ends its figures are frozen: a Z-report. */
export function reportKind(shift) {
  if (shift.status === 'CLOSED') return { ended: true, title: 'Z-Report', stage: 'Final Reconciliation' };
  if (shift.status === 'PENDING_RECONCILIATION') {
    return { ended: true, title: 'Z-Report', stage: shift.countedAt ? 'Counted, Not Checked Yet' : 'Not Counted Yet' };
  }
  return { ended: false, title: 'X-Report', stage: 'Live Snapshot' };
}

const clock = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const stamp = (date) => `${date.toLocaleDateString([], { day: 'numeric', month: 'short' })} ${clock(date)}`;

function between(start, end) {
  const from = new Date(start);
  if (!end) return `${stamp(from)} until now`;
  const to = new Date(end);
  return `${stamp(from)} to ${from.toDateString() === to.toDateString() ? clock(to) : stamp(to)}`;
}

/** [label, value] for everybody who had a part in the shift, in the order they had it. */
export function whoDidWhat(shift) {
  const rows = [];
  const add = (label, value) => value && rows.push([label, value]);

  const turns = shift.turns || [];
  if (turns.length) turns.forEach((t) => add('On the till', `${t.user.name}, ${between(t.startedAt, t.endedAt)}`));
  else add('On the till', shift.cashier?.name);

  add('Ended by', shift.endedBy?.name);
  add('Why', shift.endReason);
  add('Signed off by', shift.endApprovedBy?.name);
  add('Counted by', shift.countedBy && `${shift.countedBy.name}${shift.countedFor ? `, for ${shift.countedFor.name}` : ''}`);
  add('Checked by', shift.closedBy?.name);
  return rows;
}

/** What has to stand out: something that normally takes two people was done by one. Null when nothing was. */
export function doneAlone({ endMode, checkMode }) {
  if (checkMode === 'OWNER_ALONE') {
    return endMode === 'OWNER_ALONE'
      ? 'Ended and checked by the same person, the owner.'
      : 'Checked by the owner, who had also worked on this shift or counted it.';
  }
  if (endMode === 'OWNER_ALONE') return 'Ended by the owner alone.';
  if (endMode === 'LEFT_SHIFT') return 'Ended by somebody who was not on this till.';
  return null;
}

/** [label, value] for each handover: what was counted, and how far out it was for those who may know. */
export const handoverRows = (handovers = []) =>
  handovers.map((h) => [
    `${h.from?.name || 'Somebody'} to ${h.to?.name || 'somebody'}, ${stamp(new Date(h.at))}`,
    `${money(h.countedCash)} counted${h.difference == null ? '' : `, ${cashResult(h.difference).replace(/^is /, '')}`}`,
  ]);

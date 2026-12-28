/**
 * How the till talks about people and times. The server sends names and
 * instants; the words and the reader's own clock belong here.
 */
const valid = (value) => {
  const date = new Date(value);
  return value && !Number.isNaN(date.getTime()) ? date : null;
};
const time = (date) => date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const day = (date) => date.toLocaleDateString([], { day: 'numeric', month: 'short' });
const isToday = (date) => date.toDateString() === new Date().toDateString();

/** "since 08:10", or "since 25 Dec, 08:10" for another day. */
export function since(value) {
  const date = valid(value);
  if (!date) return '';
  return isToday(date) ? `since ${time(date)}` : `since ${day(date)}, ${time(date)}`;
}

/** "at 17:05", or "on 25 Dec at 17:05" for another day. */
export function at(value) {
  const date = valid(value);
  if (!date) return '';
  return isToday(date) ? `at ${time(date)}` : `on ${day(date)} at ${time(date)}`;
}

/** Why somebody is on no till: the server's `lastTurn`, or the details of a NOT_ON_A_TILL refusal. */
export function whyNoTill(turn) {
  if (turn?.reason === 'HANDED_OVER') return `You handed ${turn.tillName} over to ${turn.by} ${at(turn.at)}.`;
  if (turn?.reason === 'ENDED_BY_OTHER') return `${turn.by} ended your shift on ${turn.tillName} ${at(turn.at)}.`;
  return "You're not on a till.";
}

/** "SHIFT-000014 · Till 2 · since 08:10" */
export const shiftLine = (shift) =>
  [shift.shiftNumber, shift.till?.name, since(shift.cashierSince || shift.openedAt)].filter(Boolean).join(' · ');

export const money = (n) => `K${Number(n || 0).toFixed(2)}`;

/** "matches", "is K5.00 short", "is K5.00 over" */
export function cashResult(variance) {
  const off = Math.round((variance || 0) * 100) / 100;
  if (off === 0) return 'matches';
  return `is ${money(Math.abs(off))} ${off < 0 ? 'short' : 'over'}`;
}

/** What the server said when it refused, in its own words. */
export const refusal = (err, fallback) => err?.data?.error || err?.message || fallback;

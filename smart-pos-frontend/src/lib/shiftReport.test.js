import { describe, it, expect } from 'vitest';
import { doneAlone, handoverRows, reportKind, shiftStatus, whoDidWhat } from './shiftReport';

const [alice, brian, boss] = ['Alice', 'Brian', 'Boss'].map((name) => ({ id: name, name }));
const base = {
  status: 'CLOSED',
  cashier: brian,
  openedBy: alice,
  turns: [
    { user: alice, startedAt: '2026-12-28T06:10:00Z', endedAt: '2026-12-28T10:00:00Z' },
    { user: brian, startedAt: '2026-12-28T10:00:00Z', endedAt: '2026-12-28T15:05:00Z' },
  ],
  endMode: 'SECOND_PERSON',
  endedBy: brian,
  endApprovedBy: boss,
  countedAt: '2026-12-28T15:10:00Z',
  countedBy: brian,
  closedBy: boss,
  checkMode: 'SECOND_PERSON',
};

describe('what a shift report says around its figures', () => {
  it('N1: names everybody who was on the till, not only whoever opened it', () => {
    const rows = whoDidWhat(base);
    expect(rows.map(([label]) => label)).toEqual(['On the till', 'On the till', 'Ended by', 'Signed off by', 'Counted by', 'Checked by']);
    expect(rows[0][1]).toMatch(/^Alice, /);
    expect(rows[1][1]).toMatch(/^Brian, /);
    expect(doneAlone(base)).toBeNull();
  });

  it('an older shift, which has no turns, names its cashier', () => {
    expect(whoDidWhat({ status: 'CLOSED', cashier: alice, turns: [] })).toEqual([['On the till', 'Alice']]);
  });

  it('a left shift says who ended it, why, and for whom the cash was counted', () => {
    const left = { ...base, endMode: 'LEFT_SHIFT', endedBy: boss, endApprovedBy: null, endReason: 'Left without closing', countedBy: boss, countedFor: brian };
    const rows = Object.fromEntries(whoDidWhat(left));
    expect(rows).toMatchObject({ 'Ended by': 'Boss', Why: 'Left without closing', 'Counted by': 'Boss, for Brian' });
    expect(rows['Signed off by']).toBeUndefined();
    expect(doneAlone(left)).toMatch(/not on this till/);
  });

  it('says so when one person did what normally takes two', () => {
    expect(doneAlone({ endMode: 'OWNER_ALONE', checkMode: 'OWNER_ALONE' })).toBe('Ended and checked by the same person, the owner.');
    expect(doneAlone({ endMode: 'OWNER_ALONE', checkMode: null })).toBe('Ended by the owner alone.');
    expect(doneAlone({ endMode: 'SECOND_PERSON', checkMode: 'OWNER_ALONE' })).toMatch(/^Checked by the owner/);
  });

  it('is a Z-report from the moment the shift ends, not only once it is checked', () => {
    expect(reportKind({ status: 'OPEN' })).toMatchObject({ ended: false, title: 'X-Report' });
    expect(reportKind({ status: 'PENDING_RECONCILIATION' })).toEqual({ ended: true, title: 'Z-Report', stage: 'Not Counted Yet' });
    expect(reportKind({ status: 'PENDING_RECONCILIATION', countedAt: 'x' }).stage).toBe('Counted, Not Checked Yet');
    expect(reportKind({ status: 'CLOSED' }).stage).toBe('Final Reconciliation');
    expect(shiftStatus('PENDING_RECONCILIATION', false).label).toBe('To count');
    expect(shiftStatus('PENDING_RECONCILIATION', true).label).toBe('To check');
  });

  it('N2: shows what was counted at each handover, and the difference only to those who may know it', () => {
    const h = { from: alice, to: brian, at: '2026-12-28T10:00:00Z', countedCash: 450 };
    expect(handoverRows([{ ...h, difference: -5 }])[0][1]).toBe('K450.00 counted, is K5.00 short');
    expect(handoverRows([{ ...h, difference: 0 }])[0][1]).toBe('K450.00 counted, matches');
    expect(handoverRows([h])[0]).toEqual([expect.stringMatching(/^Alice to Brian, /), 'K450.00 counted']);
  });
});

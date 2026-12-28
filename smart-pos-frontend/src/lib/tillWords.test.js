import { describe, it, expect } from 'vitest';
import { at, cashResult, refusal, since, whyNoTill } from './tillWords';

const today = new Date();
today.setHours(8, 10, 0, 0);
const clock = today.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });

describe('how the till talks', () => {
  it('leaves the date out for today, and says it for any other day', () => {
    expect(since(today.toISOString())).toBe(`since ${clock}`);
    expect(at(today.toISOString())).toBe(`at ${clock}`);
    const earlier = new Date(today);
    earlier.setDate(earlier.getDate() - 3);
    const date = earlier.toLocaleDateString([], { day: 'numeric', month: 'short' });
    expect(since(earlier.toISOString())).toBe(`since ${date}, ${clock}`);
    expect(at(earlier.toISOString())).toBe(`on ${date} at ${clock}`);
  });

  it('says nothing instead of a broken date', () => {
    expect(since(null)).toBe('');
    expect(at('nonsense')).toBe('');
  });

  it('says why somebody is on no till', () => {
    const turn = { tillName: 'Till 1', by: 'Boss', at: today.toISOString() };
    expect(whyNoTill({ ...turn, reason: 'ENDED_BY_OTHER' })).toBe(`Boss ended your shift on Till 1 at ${clock}.`);
    expect(whyNoTill({ ...turn, reason: 'HANDED_OVER' })).toBe(`You handed Till 1 over to Boss at ${clock}.`);
    expect(whyNoTill({ reason: 'NONE' })).toBe("You're not on a till.");
    expect(whyNoTill(undefined)).toBe("You're not on a till.");
  });

  it('puts a difference in words', () => {
    expect(cashResult(0)).toBe('matches');
    expect(cashResult(-0.001)).toBe('matches');
    expect(cashResult(-5)).toBe('is K5.00 short');
    expect(cashResult(12.5)).toBe('is K12.50 over');
  });

  it("uses the server's own words when it refuses", () => {
    expect(refusal({ data: { error: 'No till is open.' }, message: 'x' }, 'Failed')).toBe('No till is open.');
    expect(refusal(new Error('Failed to fetch'), 'Failed')).toBe('Failed to fetch');
    expect(refusal(null, 'Failed')).toBe('Failed');
  });
});

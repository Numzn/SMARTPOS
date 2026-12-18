import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const challenge = req('../../lib/registrationChallenge.js');

let saved;
beforeEach(() => { saved = process.env.REGISTRATION_CHALLENGE; process.env.REGISTRATION_CHALLENGE = 'on'; });
afterEach(() => { process.env.REGISTRATION_CHALLENGE = saved; });

const later = (ms) => Date.now() + ms;

describe('sign-up puzzle', () => {
  it('a solved puzzle is accepted once, after the minimum time', () => {
    const { challenge: c } = challenge.issue();
    const proof = challenge.solve(c);
    expect(challenge.verify(c, proof, later(2000))).toEqual({ ok: true });
    expect(challenge.verify(c, proof, later(2100))).toMatchObject({ ok: false, reason: 'reused' });
  });
  it('refuses a form sent faster than a person could fill it in', () => {
    const { challenge: c } = challenge.issue();
    expect(challenge.verify(c, challenge.solve(c), later(100))).toMatchObject({ ok: false, reason: 'too-fast' });
  });
  it('refuses an expired puzzle', () => {
    const { challenge: c } = challenge.issue();
    expect(challenge.verify(c, challenge.solve(c), later(31 * 60 * 1000))).toMatchObject({ ok: false, reason: 'expired' });
  });
  it('refuses a wrong answer, and one for a different puzzle', () => {
    const a = challenge.issue().challenge;
    const b = challenge.issue().challenge;
    expect(challenge.verify(a, 'nope', later(2000))).toMatchObject({ ok: false, reason: 'wrong' });
    expect(challenge.verify(a, challenge.solve(b), later(2000))).toMatchObject({ ok: false, reason: 'wrong' });
  });
  it('refuses a puzzle the server did not sign, or one that was edited', () => {
    const { challenge: c } = challenge.issue();
    const parts = c.split('.');
    const easier = [...parts.slice(0, 3), '1', parts[4]].join('.'); // asks for one zero instead of four
    expect(challenge.verify(easier, challenge.solve(easier), later(2000))).toMatchObject({ ok: false, reason: 'forged' });
    expect(challenge.verify(`${parts[0]}.1.99999999999999.1.${'A'.repeat(43)}`, 0, later(2000))).toMatchObject({ ok: false, reason: 'forged' });
    expect(challenge.verify('junk', 1)).toMatchObject({ ok: false, reason: 'malformed' });
    expect(challenge.verify(undefined, undefined)).toMatchObject({ ok: false, reason: 'missing' });
  });
  it('can be switched off, and says so', () => {
    process.env.REGISTRATION_CHALLENGE = 'off';
    expect(challenge.verify(undefined, undefined)).toEqual({ ok: true });
  });
});

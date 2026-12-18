'use strict';

/**
 * A small self-hosted "prove you are not a script" step for the public sign-up form.
 *
 * Not a picture CAPTCHA and not a third-party service (nothing to sign up for, nothing leaves the
 * server). The browser is handed a signed puzzle and must find a number that makes a hash start
 * with a few zeros. That takes a person's browser about a second and nothing more, but a script
 * sending thousands of sign-ups has to pay that second every time. Each puzzle works once, expires,
 * and cannot be made up by the sender because the server signs it.
 *
 * This slows mass sign-ups; it does not stop a determined person. The review step, the rate limit,
 * the hidden trap field and the approval gate are still what keep bad businesses out.
 *
 * Off switch for emergencies: REGISTRATION_CHALLENGE=off.
 */
const crypto = require('node:crypto');

const LIFETIME_MS = 30 * 60 * 1000;
const MIN_AGE_MS = 1500; // a form filled in faster than this was not filled in by a person
const MAX_USED = 5000;

const used = new Map(); // puzzle id -> expiry, so a solved puzzle cannot be sent twice

const enabled = () => String(process.env.REGISTRATION_CHALLENGE || 'on').toLowerCase() !== 'off';
const zeros = () => {
  const n = parseInt(process.env.REGISTRATION_CHALLENGE_ZEROS || '4', 10);
  return Number.isInteger(n) && n >= 1 && n <= 6 ? n : 4;
};
const key = () => crypto.createHash('sha256').update(`registration-challenge:${process.env.JWT_SECRET}`).digest();
const sign = (body) => crypto.createHmac('sha256', key()).update(body).digest('base64url');

function issue(now = Date.now()) {
  const id = crypto.randomBytes(16).toString('hex');
  const body = `${id}.${now}.${now + LIFETIME_MS}.${zeros()}`;
  return { challenge: `${body}.${sign(body)}`, zeros: zeros(), expiresAt: now + LIFETIME_MS };
}

function sha256Hex(text) {
  return crypto.createHash('sha256').update(text).digest('hex');
}

function prune(now) {
  for (const [id, exp] of used) if (exp <= now) used.delete(id);
  if (used.size > MAX_USED) used.clear(); // fail open on flood rather than grow without bound; the rate limit still holds
}

/** { ok: true } or { ok: false, reason }. A puzzle that passes is spent. */
function verify(challenge, proof, now = Date.now()) {
  if (!enabled()) return { ok: true };
  if (typeof challenge !== 'string' || (typeof proof !== 'string' && typeof proof !== 'number')) return { ok: false, reason: 'missing' };
  const parts = challenge.split('.');
  if (parts.length !== 5) return { ok: false, reason: 'malformed' };
  const [id, issuedAt, expiresAt, z, sig] = parts;
  const body = `${id}.${issuedAt}.${expiresAt}.${z}`;
  const want = Buffer.from(sign(body));
  const got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return { ok: false, reason: 'forged' };
  if (Number(expiresAt) <= now) return { ok: false, reason: 'expired' };
  if (now - Number(issuedAt) < MIN_AGE_MS) return { ok: false, reason: 'too-fast' };
  prune(now);
  if (used.has(id)) return { ok: false, reason: 'reused' };
  const need = '0'.repeat(Number(z));
  if (!sha256Hex(`${id}:${proof}`).startsWith(need)) return { ok: false, reason: 'wrong' };
  used.set(id, Number(expiresAt));
  return { ok: true };
}

/** What a browser (or a test) does to solve one. */
function solve(challenge) {
  const [id, , , z] = challenge.split('.');
  const need = '0'.repeat(Number(z));
  for (let n = 0; ; n += 1) if (sha256Hex(`${id}:${n}`).startsWith(need)) return n;
}

module.exports = { issue, verify, solve, enabled, MIN_AGE_MS };

'use strict';

/**
 * Password rules for credentials created through the invitation flow:
 * length over composition rules, a common-password blocklist, and no use of
 * the account's own email. No forced rotation.
 */
const MIN_LENGTH = 10;
const MAX_LENGTH = 128;

const COMMON = new Set([
  'password', 'password1', 'password123', 'passw0rd123', '1234567890', '12345678910',
  'qwertyuiop', 'qwerty12345', 'letmein123', 'welcome123', 'admin12345', 'admin123456',
  'iloveyou123', 'smartpos123', 'numzpos123', 'changeme123', 'abc1234567', 'zambia12345',
]);

/** Returns a list of human-readable problems; empty means acceptable. */
function checkPassword(password, { email = '' } = {}) {
  const problems = [];
  if (typeof password !== 'string') return ['Password is required.'];
  if (password.length < MIN_LENGTH) problems.push(`Use at least ${MIN_LENGTH} characters.`);
  if (password.length > MAX_LENGTH) problems.push(`Use at most ${MAX_LENGTH} characters.`);
  if (COMMON.has(password.toLowerCase())) problems.push('That password is too common.');
  const local = String(email).split('@')[0].toLowerCase();
  if (local.length >= 4 && password.toLowerCase().includes(local)) {
    problems.push('Do not include your email name in your password.');
  }
  if (/^(.)\1+$/.test(password)) problems.push('Do not repeat a single character.');
  return problems;
}

module.exports = { MIN_LENGTH, MAX_LENGTH, checkPassword };

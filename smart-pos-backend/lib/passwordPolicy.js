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

// PINs are short, so the rule is about what people reach for first.
const PIN_MIN = 4;
const PIN_MAX = 6;
const COMMON_PINS = new Set(['2580', '1357', '2468', '1004', '6969', '4200', '1980', '2000']);

/** Returns problems with a step-up PIN; empty means acceptable. */
function checkPin(pin) {
  if (typeof pin !== 'string' || !/^\d+$/.test(pin)) return [`PIN must be ${PIN_MIN}-${PIN_MAX} digits.`];
  if (pin.length < PIN_MIN || pin.length > PIN_MAX) return [`PIN must be ${PIN_MIN}-${PIN_MAX} digits.`];
  const digits = [...pin].map(Number);
  const step = (fn) => digits.slice(1).every((d, i) => fn(d, digits[i]));
  const weak =
    /^(\d)\1+$/.test(pin) || // 0000, 111111
    step((d, p) => d === p + 1) || // 1234, 123456
    step((d, p) => d === p - 1) || // 4321, 654321
    (pin.length % 2 === 0 && pin === pin.slice(0, 2).repeat(pin.length / 2)) || // 1212, 121212
    (pin.length === 6 && pin === pin.slice(0, 3).repeat(2)) || // 123123
    COMMON_PINS.has(pin);
  return weak ? ['That PIN is too easy to guess. Avoid repeats and runs like 1234.'] : [];
}

/** A cashier's sign-in PIN is exactly six digits and must not be an easy one. */
function checkSignInPin(pin) {
  if (typeof pin !== 'string' || !/^\d{6}$/.test(pin)) return ['The sign-in PIN must be exactly 6 digits.'];
  return checkPin(pin);
}

module.exports = { MIN_LENGTH, MAX_LENGTH, checkPassword, checkPin, checkSignInPin, PIN_MIN, PIN_MAX };

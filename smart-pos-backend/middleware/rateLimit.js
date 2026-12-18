const rateLimit = require('express-rate-limit');

/**
 * Sign-in limits. Behind the gateway many people can share one address, so the
 * tight limit is per account and counts FAILED attempts only; a much looser
 * one per address catches guessing spread across many accounts.
 */
const MESSAGE = { error: 'Too many login attempts. Try again in a few minutes.', code: 'RATE_LIMITED' };
const WINDOW = 15 * 60 * 1000;

const failedOnly = {
  windowMs: WINDOW,
  standardHeaders: true,
  legacyHeaders: false,
  message: MESSAGE,
  skipSuccessfulRequests: true,
  // Asking for the second-step code is not a failed guess.
  requestWasSuccessful: (req, res) => res.statusCode < 400 || res.locals.mfaPrompt === true,
};

const accountLimiter = rateLimit({
  ...failedOnly,
  max: 10,
  keyGenerator: (req) => `${req.ip}|${String(req.body?.email || '').trim().toLowerCase()}`,
});

const addressLimiter = rateLimit({ ...failedOnly, max: 300 });

// Changing a password asks for the current one, so someone holding a stolen
// token could otherwise guess it. Failed tries only, per account.
const passwordChangeLimiter = rateLimit({
  ...failedOnly,
  max: 5,
  keyGenerator: (req) => `pw|${req.user?.userId || req.ip}`,
});

// Trading a code for a device secret is open to anyone who can reach the server,
// so wrong codes are limited per address.
const enrolLimiter = rateLimit({ ...failedOnly, max: 10, message: { error: 'Too many tries. Try again in a few minutes.', code: 'RATE_LIMITED' } });

// PIN sign-in: the real limits are per cashier and per device (lib/pinLoginThrottle.js).
// This catches one address trying many devices. Shops share one address, so it is loose.
const pinAddressLimiter = rateLimit({
  ...failedOnly,
  max: 200,
  requestWasSuccessful: (req, res) => res.statusCode < 400,
});

module.exports = { loginLimiter: [addressLimiter, accountLimiter], passwordChangeLimiter, enrolLimiter, pinAddressLimiter };

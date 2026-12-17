'use strict';

/**
 * Invitation tokens. The token is 256 bits of CSPRNG output, shown to a person
 * exactly once; only its SHA-256 is stored. Because the token itself is high
 * entropy (unlike a password), an unsalted fast hash is the appropriate
 * primitive and lets the database look the invitation up by hash directly.
 */
const crypto = require('crypto');

// Invitation links work once and expire after 72 hours.
const INVITE_TTL_MS = 72 * 60 * 60 * 1000;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function generateInviteToken() {
  return crypto.randomBytes(32).toString('base64url');
}

function hashToken(token) {
  return crypto.createHash('sha256').update(String(token)).digest('hex');
}

function isWellFormedToken(token) {
  return typeof token === 'string' && TOKEN_PATTERN.test(token);
}

module.exports = { INVITE_TTL_MS, generateInviteToken, hashToken, isWellFormedToken };

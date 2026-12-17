'use strict';

/**
 * Server-side sign-out. Tokens stay stateless, with two checks on every request:
 *  - `tv` must equal the user's tokenVersion (bumped on password change, admin
 *    reset and deactivation: ends ALL of that person's sign-ins);
 *  - `sid` must not be in revoked_sessions (logout: ends ONE sign-in).
 * Tokens issued before this existed carry neither and count as version 0.
 */
const crypto = require('crypto');
const prisma = require('./prisma');

const newSessionId = () => crypto.randomUUID();

async function isTokenRevoked(decoded, user) {
  if ((decoded.tv ?? 0) !== user.tokenVersion) return true;
  if (!decoded.sid) return false;
  return !!(await prisma.revokedSession.findUnique({ where: { sid: decoded.sid }, select: { sid: true } }));
}

/** End one sign-in. `expiresAt` only controls when the row may be forgotten. */
async function revokeSession(sid, userId, expiresAt) {
  if (!sid) return;
  const until = expiresAt || new Date(Date.now() + 8 * 24 * 60 * 60 * 1000);
  await prisma.revokedSession.upsert({
    where: { sid },
    create: { sid, userId, expiresAt: until },
    update: {},
  });
  await prisma.revokedSession.deleteMany({ where: { expiresAt: { lt: new Date() } } });
}

module.exports = { newSessionId, isTokenRevoked, revokeSession };

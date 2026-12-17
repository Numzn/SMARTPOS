'use strict';

/**
 * Creates a single-use administrator invitation. Any earlier unused invitation
 * for the same tenant and email is revoked first, so at most one link is live.
 * Returns the plaintext token exactly once; only its SHA-256 is stored.
 * Callers must be inside a transaction (tx).
 */
const { INVITE_TTL_MS, generateInviteToken, hashToken } = require('./platformTokens');

async function createInvitation(tx, { tenantId, email, createdById }) {
  const now = new Date();
  await tx.adminInvitation.updateMany({
    where: { tenantId, email, usedAt: null, revokedAt: null },
    data: { revokedAt: now },
  });
  const token = generateInviteToken();
  const record = await tx.adminInvitation.create({
    data: {
      tenantId,
      email,
      tokenHash: hashToken(token),
      expiresAt: new Date(now.getTime() + INVITE_TTL_MS),
      createdById: createdById || null,
    },
  });
  return { record, token };
}

module.exports = { createInvitation };

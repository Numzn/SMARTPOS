'use strict';

/**
 * A phone as the barcode scanner for the Products page.
 *
 * The page starts a session and shows its one-time code as a QR. The phone
 * trades the code for a token that can do two things only: send barcodes to
 * that session and end it. It is not a sign-in and not a till.
 */
const crypto = require('crypto');
const prisma = require('./prisma');
const { runAsSystem, runWithTenant } = require('./tenantContext');
const { evaluateTenantAccess } = require('./tenancy');
const { hashToken } = require('./platformTokens');

const CODE_TTL_MS = 5 * 60 * 1000;
const IDLE_TTL_MS = 30 * 60 * 1000;
const MAX_EVENTS = 1000;

const CODE_PATTERN = /^sc_[A-Za-z0-9_-]{32}$/;
const TOKEN_PATTERN = /^[A-Za-z0-9_-]{43}$/;

const generateCode = () => `sc_${crypto.randomBytes(24).toString('base64url')}`;
const generateToken = () => crypto.randomBytes(32).toString('base64url');

const isIdle = (session, now = Date.now()) => now - session.lastActivityAt.getTime() > IDLE_TTL_MS;

/** WAITING for a phone, CONNECTED, or ENDED (closed, idle, or the code ran out unused). */
function statusOf(session, now = Date.now()) {
  if (session.endedAt) return 'ENDED';
  if (session.pairedAt) return isIdle(session, now) ? 'ENDED' : 'CONNECTED';
  return session.codeExpiresAt.getTime() > now ? 'WAITING' : 'ENDED';
}

/** A printable barcode of sensible length, or null. */
function normaliseBarcode(input) {
  const value = typeof input === 'string' ? input.trim() : '';
  return /^[\x20-\x7E]{3,64}$/.test(value) ? value : null;
}

const ENDED = { error: 'This scanning session has ended. Scan a new code.', code: 'SCAN_SESSION_ENDED' };

/**
 * Middleware for the phone: identifies the session from `X-Scan-Token` and runs
 * the rest of the request for that session's business. It stops working when the
 * session ends, the business may not trade, or the person who started it has
 * been disabled.
 */
async function authenticatePhone(req, res, next) {
  try {
    const token = req.headers['x-scan-token'];
    if (typeof token !== 'string' || !TOKEN_PATTERN.test(token)) return res.status(401).json(ENDED);
    const found = await runAsSystem('scan session lookup', async () => {
      const session = await prisma.scanSession.findUnique({ where: { tokenHash: hashToken(token) } });
      if (!session || statusOf(session) !== 'CONNECTED') return null;
      const [tenant, user] = await Promise.all([
        prisma.tenant.findUnique({
          where: { id: session.tenantId },
          select: { id: true, slug: true, status: true, isLegacyDataOwner: true },
        }),
        prisma.user.findUnique({ where: { id: session.userId }, select: { isActive: true } }),
      ]);
      return { session, tenant, user };
    });
    if (!found || !found.tenant || !found.user?.isActive) return res.status(401).json(ENDED);
    const access = evaluateTenantAccess([{ isActive: true, role: 'MEMBER', tenant: found.tenant }], found.session.tenantId);
    if (!access.ok) return res.status(403).json({ error: access.error, code: access.code });

    req.scanSession = found.session;
    return await runWithTenant(found.session.tenantId, async () => next());
  } catch (error) {
    console.error('Scan session check failed:', error);
    return res.status(500).json({ error: 'Could not check this phone.', code: 'SCAN_CHECK_FAILED' });
  }
}

module.exports = {
  CODE_TTL_MS,
  IDLE_TTL_MS,
  MAX_EVENTS,
  CODE_PATTERN,
  generateCode,
  generateToken,
  hashToken,
  statusOf,
  normaliseBarcode,
  authenticatePhone,
  ENDED,
};

'use strict';

/**
 * Tills as devices. A manager enrols a browser or app once; from then on the
 * device proves itself with a long secret (sent as `X-Till-Device`) and cashiers
 * may sign in on it with a name and PIN. Only a SHA-256 of the secret is stored.
 */
const crypto = require('crypto');
const prisma = require('./prisma');
const { runAsSystem, runWithTenant } = require('./tenantContext');
const { evaluateTenantAccess } = require('./tenancy');
const { hashToken } = require('./platformTokens');

const ENROL_TTL_MS = 15 * 60 * 1000;
// No 0/O or 1/I/L, so a code read off a screen is hard to mistype.
const CODE_ALPHABET = 'ABCDEFGHJKMNPQRSTUVWXYZ23456789';
const CODE_LENGTH = 8;
const SECRET_PATTERN = /^[A-Za-z0-9_-]{43}$/;

function generateEnrolCode() {
  let code = '';
  for (let i = 0; i < CODE_LENGTH; i += 1) code += CODE_ALPHABET[crypto.randomInt(0, CODE_ALPHABET.length)];
  return code;
}

/** "abcd-2345" -> "ABCD2345"; anything that cannot be a code -> null. */
function normaliseCode(input) {
  const code = String(input || '').toUpperCase().replace(/[\s-]/g, '');
  return code.length === CODE_LENGTH && [...code].every((c) => CODE_ALPHABET.includes(c)) ? code : null;
}

const displayCode = (code) => `${code.slice(0, 4)}-${code.slice(4)}`;
const generateDeviceSecret = () => crypto.randomBytes(32).toString('base64url');
const hashCode = (code) => hashToken(code);
const hashSecret = (secret) => hashToken(secret);

const NOT_ENROLLED = { error: 'This device is not set up as a till.', code: 'DEVICE_NOT_ENROLLED' };

/**
 * Middleware: identifies the device from `X-Till-Device` and runs the rest of the
 * request for that device's business. Every failure looks the same.
 */
async function authenticateDevice(req, res, next) {
  try {
    const secret = req.headers['x-till-device'];
    if (typeof secret !== 'string' || !SECRET_PATTERN.test(secret)) {
      return res.status(401).json(NOT_ENROLLED);
    }
    const device = await runAsSystem('till device lookup', () =>
      prisma.tillDevice.findUnique({
        where: { secretHash: hashSecret(secret) },
        include: { till: { include: { register: true } } },
      })
    );
    if (!device || device.revokedAt || !device.till.isActive || !device.till.register.isActive) {
      return res.status(401).json(NOT_ENROLLED);
    }
    // The business must still be one that may trade.
    const tenant = await prisma.tenant.findUnique({
      where: { id: device.tenantId },
      select: { id: true, slug: true, status: true, isLegacyDataOwner: true },
    });
    const access = evaluateTenantAccess([{ isActive: true, role: 'MEMBER', tenant }], device.tenantId);
    if (!tenant || !access.ok) return res.status(403).json({ error: access.error, code: access.code });

    req.device = {
      id: device.id,
      name: device.name,
      tenantId: device.tenantId,
      tillId: device.tillId,
      tillName: device.till.name,
      branchId: device.till.register.branchId,
      lastSeenAt: device.lastSeenAt,
    };
    return await runWithTenant(device.tenantId, async () => next());
  } catch (error) {
    console.error('Device check failed:', error);
    return res.status(500).json({ error: 'Could not check this device.', code: 'DEVICE_CHECK_FAILED' });
  }
}

module.exports = {
  ENROL_TTL_MS,
  generateEnrolCode,
  normaliseCode,
  displayCode,
  generateDeviceSecret,
  hashCode,
  hashSecret,
  authenticateDevice,
};

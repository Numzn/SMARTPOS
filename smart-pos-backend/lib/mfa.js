'use strict';

/**
 * The second sign-in step: secret storage and code checking. Secrets are
 * AES-256-GCM encrypted with a key derived from MFA_ENCRYPTION_KEY, or from
 * JWT_SECRET when that is not set (changing it then means re-enrolling).
 */
const crypto = require('crypto');
const prisma = require('./prisma');
const { verifyTotp } = require('./totp');

const key = () =>
  Buffer.from(crypto.hkdfSync('sha256', process.env.MFA_ENCRYPTION_KEY || process.env.JWT_SECRET, 'smartpos', 'mfa-secret', 32));

function seal(text) {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(), iv);
  const body = Buffer.concat([cipher.update(text, 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

function unseal(sealed) {
  const [iv, tag, body] = sealed.split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

const normaliseRecovery = (code) => String(code || '').replace(/[\s-]/g, '').toLowerCase();
const hashRecovery = (code) => crypto.createHash('sha256').update(normaliseRecovery(code)).digest('hex');
const newRecoveryCodes = () =>
  Array.from({ length: 8 }, () => crypto.randomBytes(8).toString('hex').match(/.{4}/g).join('-'));

/**
 * Checks a code for an enrolled user and uses it up: a time code cannot be
 * replayed, and a recovery code works once. Safe under concurrent requests.
 */
async function consumeCode(mfa, code) {
  const step = verifyTotp(unseal(mfa.secretEnc), code);
  if (step !== null) {
    const used = await prisma.userMfa.updateMany({
      where: { userId: mfa.userId, lastStep: { lt: step } },
      data: { lastStep: step },
    });
    return used.count === 1;
  }
  const hash = hashRecovery(code);
  if (!mfa.recoveryHashes.includes(hash)) return false;
  const used = await prisma.userMfa.updateMany({
    where: { userId: mfa.userId, recoveryHashes: { equals: mfa.recoveryHashes } },
    data: { recoveryHashes: mfa.recoveryHashes.filter((h) => h !== hash) },
  });
  return used.count === 1;
}

/** The user's active second step, or null. */
async function enabledMfa(userId) {
  const mfa = await prisma.userMfa.findUnique({ where: { userId } });
  return mfa && mfa.enabledAt ? mfa : null;
}

module.exports = { seal, unseal, hashRecovery, newRecoveryCodes, consumeCode, enabledMfa };

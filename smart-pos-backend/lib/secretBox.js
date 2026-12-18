'use strict';

/**
 * Encrypts a small secret (a third-party login password) for storage. AES-256-GCM with a key derived
 * from ZRA_CREDENTIAL_KEY, or from JWT_SECRET when that is not set (changing it then means the saved
 * passwords must be entered again). The purpose label keeps this key separate from other stored secrets.
 */
const crypto = require('crypto');

const key = (purpose) =>
  Buffer.from(
    crypto.hkdfSync('sha256', process.env.ZRA_CREDENTIAL_KEY || process.env.JWT_SECRET || '', 'smartpos', purpose, 32)
  );

function seal(text, purpose = 'zra-credential') {
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key(purpose), iv);
  const body = Buffer.concat([cipher.update(String(text), 'utf8'), cipher.final()]);
  return [iv, cipher.getAuthTag(), body].map((b) => b.toString('base64')).join('.');
}

function unseal(sealed, purpose = 'zra-credential') {
  const [iv, tag, body] = String(sealed).split('.').map((s) => Buffer.from(s, 'base64'));
  const decipher = crypto.createDecipheriv('aes-256-gcm', key(purpose), iv);
  decipher.setAuthTag(tag);
  return Buffer.concat([decipher.update(body), decipher.final()]).toString('utf8');
}

module.exports = { seal, unseal };

'use strict';

/** RFC 6238 time-based one-time codes (SHA-1, 6 digits, 30 s), as authenticator apps expect. */
const crypto = require('crypto');

const ALPHABET = 'ABCDEFGHIJKLMNOPQRSTUVWXYZ234567';
const PERIOD = 30;

function base32Encode(buf) {
  let bits = '';
  for (const b of buf) bits += b.toString(2).padStart(8, '0');
  return (bits.match(/.{1,5}/g) || []).map((c) => ALPHABET[parseInt(c.padEnd(5, '0'), 2)]).join('');
}

function base32Decode(text) {
  let bits = '';
  for (const ch of text.replace(/[\s=]/g, '').toUpperCase()) bits += ALPHABET.indexOf(ch).toString(2).padStart(5, '0');
  return Buffer.from((bits.match(/.{8}/g) || []).map((b) => parseInt(b, 2)));
}

function hotp(key, counter) {
  const msg = Buffer.alloc(8);
  msg.writeBigUInt64BE(BigInt(counter));
  const mac = crypto.createHmac('sha1', key).update(msg).digest();
  const offset = mac[mac.length - 1] & 0xf;
  return String((mac.readUInt32BE(offset) & 0x7fffffff) % 1000000).padStart(6, '0');
}

const newSecret = () => base32Encode(crypto.randomBytes(20));

/** Returns the matching time step (so it can be refused a second time), or null. */
function verifyTotp(secret, code, now = Date.now()) {
  const given = String(code || '').replace(/\s/g, '');
  if (!/^\d{6}$/.test(given)) return null;
  const key = base32Decode(secret);
  const current = Math.floor(now / 1000 / PERIOD);
  for (const step of [current, current - 1, current + 1]) {
    if (crypto.timingSafeEqual(Buffer.from(hotp(key, step)), Buffer.from(given))) return step;
  }
  return null;
}

const totpAt = (secret, now = Date.now()) => hotp(base32Decode(secret), Math.floor(now / 1000 / PERIOD));

module.exports = { newSecret, verifyTotp, totpAt, base32Encode, base32Decode };

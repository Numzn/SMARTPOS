import { describe, it, expect, beforeAll } from 'vitest';
import { createHash, webcrypto } from 'node:crypto';
import { solveChallenge } from './registrationChallenge';

// Must agree with smart-pos-backend/lib/registrationChallenge.js: sha256("<id>:<n>") in hex starts with the zeros.
const hex = (text) => createHash('sha256').update(text).digest('hex');

beforeAll(() => {
  if (!globalThis.crypto || !globalThis.crypto.subtle) Object.defineProperty(globalThis, 'crypto', { value: webcrypto, configurable: true });
});

describe('solveChallenge', () => {
  it.each([3, 4])('finds an answer the server will accept for %i zeros', async (zeros) => {
    const challenge = `puzzle-${zeros}.1.2.${zeros}.signature`;
    const n = await solveChallenge(challenge);
    expect(hex(`puzzle-${zeros}:${n}`).startsWith('0'.repeat(zeros))).toBe(true);
  });
});

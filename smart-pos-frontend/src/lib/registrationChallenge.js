// Solves the sign-up puzzle the server hands out (smart-pos-backend/lib/registrationChallenge.js):
// find a number n so that SHA-256 of "<puzzle id>:<n>" starts with the required zeros. A person's
// browser needs about a second; a script posting thousands of sign-ups pays that every time.

const MAX_TRIES = 5_000_000;

const startsWithZeros = (bytes, zeros) => {
  const whole = Math.floor(zeros / 2);
  for (let i = 0; i < whole; i += 1) if (bytes[i] !== 0) return false;
  return zeros % 2 === 0 || (bytes[whole] >> 4) === 0;
};

export async function solveChallenge(challenge) {
  const subtle = globalThis.crypto && globalThis.crypto.subtle;
  if (!subtle) throw new Error('This browser cannot check the form. Please use a current browser.');
  const [id, , , zeros] = String(challenge).split('.');
  const need = Number(zeros);
  const enc = new TextEncoder();
  for (let n = 0; n < MAX_TRIES; n += 1) {
    const digest = new Uint8Array(await subtle.digest('SHA-256', enc.encode(`${id}:${n}`)));
    if (startsWithZeros(digest, need)) return n;
  }
  throw new Error('Could not complete the form check. Please reload the page.');
}

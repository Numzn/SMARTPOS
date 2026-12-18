'use strict';

/**
 * Stops guessing of a cashier's PIN at a till. Same idea as lib/approvalThrottle.js:
 * every try is written down BEFORE the PIN is checked and removed again only when
 * it turns out right, so what remains is the failed tries (kept in the database,
 * so a restart does not reset them).
 *
 * Over a sliding 15 minutes:
 *  - 5 failed tries against one cashier on one device lock that cashier there;
 *  - 20 failed tries on one device lock the device for everybody.
 * Tries against names that do not exist count too (against the device), so the
 * answer never tells a guesser whether a name is real.
 * The check and the write happen under one per-device lock, so a burst of parallel
 * requests cannot slip extra guesses through.
 */
const prisma = require('./prisma');

const WINDOW_MS = 15 * 60 * 1000;
const USER_LIMIT = 5;
const DEVICE_LIMIT = 20;
const KEEP_MS = 24 * 60 * 60 * 1000;

function locked(retryAfterSeconds) {
  const err = new Error('Too many incorrect attempts. Wait a few minutes before trying again.');
  err.status = 429;
  err.code = 'PIN_LOCKED';
  err.retryAfter = Math.max(1, retryAfterSeconds);
  return err;
}

const secondsUntilFree = (oldest, now) => Math.ceil((oldest.getTime() + WINDOW_MS - now) / 1000);

/** Records a try, or throws PIN_LOCKED (HTTP 429 with `retryAfter` seconds). Returns { release }. */
async function reserveAttempt({ deviceId, userId }) {
  const now = Date.now();
  const since = new Date(now - WINDOW_MS);
  const who = String(userId).slice(0, 64);

  const row = await prisma.$transaction(async (tx) => {
    // One device's tries are handled one at a time.
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${'pin:' + deviceId}))) AS l`;

    const forUser = await tx.pinLoginAttempt.findMany({
      where: { deviceId, userId: who, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    if (forUser.length >= USER_LIMIT) throw locked(secondsUntilFree(forUser[0].createdAt, now));

    const forDevice = await tx.pinLoginAttempt.findMany({
      where: { deviceId, createdAt: { gte: since } },
      orderBy: { createdAt: 'asc' },
      select: { createdAt: true },
    });
    if (forDevice.length >= DEVICE_LIMIT) throw locked(secondsUntilFree(forDevice[0].createdAt, now));

    return tx.pinLoginAttempt.create({ data: { deviceId, userId: who } });
  });

  prisma.pinLoginAttempt.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_MS) } } }).catch(() => {});

  return {
    release: () => prisma.pinLoginAttempt.deleteMany({ where: { id: row.id } }).catch(() => {}),
  };
}

/** Forget a cashier's failed tries (their PIN was just reset by a manager). */
const clearAttempts = (userId) => prisma.pinLoginAttempt.deleteMany({ where: { userId } });

module.exports = { reserveAttempt, clearAttempts, WINDOW_MS, USER_LIMIT, DEVICE_LIMIT };

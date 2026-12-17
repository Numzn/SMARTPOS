'use strict';

/**
 * Stops guessing of a supervisor's PIN or password at the till.
 *
 * Any signed-in cashier can ask for a sign-off from a named supervisor, so the
 * PIN (4 to 6 digits) is the only thing between them and an approval. Every try
 * is therefore written down BEFORE the credential is checked, and removed again
 * only when it turns out to be right. What remains is the failed tries, kept in
 * the database so a restart does not reset them.
 *
 * Two limits, over a sliding 15 minutes:
 *  - 5 failed tries by one person against one approver, then that pairing is
 *    refused. Locking a pair (not the approver) means a cashier cannot lock a
 *    supervisor out of approving for everyone else.
 *  - 15 failed tries by one person across all approvers.
 *
 * The check and the write happen under one per-person lock, so a burst of
 * parallel requests cannot slip extra guesses through.
 */
const prisma = require('./prisma');

const WINDOW_MS = 15 * 60 * 1000;
const PAIR_LIMIT = 5;
const REQUESTER_LIMIT = 15;
const KEEP_MS = 24 * 60 * 60 * 1000;

function locked(retryAfterSeconds) {
  const err = new Error('Too many incorrect attempts. Wait a few minutes before trying again.');
  err.status = 429;
  err.code = 'APPROVAL_LOCKED';
  err.retryAfter = Math.max(1, retryAfterSeconds);
  return err;
}

/**
 * Records a try, or throws APPROVAL_LOCKED (HTTP 429, with `retryAfter` seconds).
 * Returns { release } : call it when the credential was right.
 */
async function reserveAttempt({ requesterUserId, approverUserId }) {
  const requester = requesterUserId ? String(requesterUserId) : null;
  const approver = String(approverUserId);
  const now = Date.now();
  const since = new Date(now - WINDOW_MS);

  const row = await prisma.$transaction(async (tx) => {
    // One person's tries are handled one at a time.
    // (The function returns nothing readable, so run it and select a plain value.)
    await tx.$queryRaw`SELECT 1 AS locked FROM (SELECT pg_advisory_xact_lock(hashtext(${'approval:' + (requester || approver)}))) AS l`;

    const pairWhere = { requesterUserId: requester || 'unknown', approverUserId: approver, createdAt: { gte: since } };
    const pair = await tx.approvalAttempt.findMany({ where: pairWhere, orderBy: { createdAt: 'asc' }, select: { createdAt: true } });
    if (pair.length >= PAIR_LIMIT) {
      throw locked(Math.ceil((pair[0].createdAt.getTime() + WINDOW_MS - now) / 1000));
    }
    // Without a named requester (library callers only) just the pairing is limited.
    if (requester) {
      const all = await tx.approvalAttempt.findMany({
        where: { requesterUserId: requester, createdAt: { gte: since } },
        orderBy: { createdAt: 'asc' },
        select: { createdAt: true },
      });
      if (all.length >= REQUESTER_LIMIT) {
        throw locked(Math.ceil((all[0].createdAt.getTime() + WINDOW_MS - now) / 1000));
      }
    }
    return tx.approvalAttempt.create({
      data: { requesterUserId: requester || 'unknown', approverUserId: approver },
    });
  });

  // Old rows are of no use; tidy a little on the way (never blocks the request).
  prisma.approvalAttempt.deleteMany({ where: { createdAt: { lt: new Date(now - KEEP_MS) } } }).catch(() => {});

  return {
    release: () => prisma.approvalAttempt.deleteMany({ where: { id: row.id } }).catch(() => {}),
  };
}

module.exports = { reserveAttempt, WINDOW_MS, PAIR_LIMIT, REQUESTER_LIMIT };

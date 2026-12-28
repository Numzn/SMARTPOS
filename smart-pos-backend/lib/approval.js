/**
 * Supervisor step-up approval — short-lived, single-use, action-bound
 * authorization tickets (SupervisorApproval). Deliberately not a reusable
 * credential: a ticket authorizes exactly one action on one session/target
 * and is consumed atomically inside the same transaction as that action.
 *
 * `requestApproval` (somebody else's) and `confirmItIsMe` (your own) are the
 * only places a raw PIN/password is ever checked at the till. Everything
 * downstream (till-lock reversals, order-level discount approval) only ever
 * sees an `approvalId`, never the credential itself.
 */
const bcrypt = require('bcryptjs');
const { ROLE_RANK } = require('../middleware/auth');
const { getDiscountPolicy, canApplyDiscount } = require('./discountPolicy');
const { staffMember } = require('./staff');
const { reserveAttempt } = require('./approvalThrottle');

const APPROVAL_TTL_MS = 3 * 60 * 1000; // 3 minutes — long enough to type a PIN, short enough not to become a standing credential.

/**
 * Per-actionType approver eligibility. LINE_REVERSAL and SHIFT_END keep the
 * original rank-floor check (till-lock/shift-close are unrelated to discount
 * policy — sealing a till just needs a Supervisor+ present, same tier as a
 * reversal). ORDER_DISCOUNT eligibility mirrors discount *apply* authority —
 * approving someone else's discount request requires the same authority as
 * applying one directly, so e.g. a SUPERVISOR whose
 * discountPolicy.supervisorCanApply is false cannot approve a discount
 * either, even though they can still approve reversals/shift-ends.
 */
async function isEligibleApprover(db, approver, actionType) {
  if (actionType === 'ORDER_DISCOUNT') {
    const policy = await getDiscountPolicy(db);
    return canApplyDiscount(approver.role, policy);
  }
  return (ROLE_RANK[approver.role] ?? -1) >= ROLE_RANK.SUPERVISOR;
}

/**
 * Verify an approver's PIN/password and mint an approval ticket bound to one
 * specific action. `db` is either the raw prisma client or an active `tx` —
 * this is normally called standalone (POST /api/till/approvals), outside any
 * other transaction. `requesterUserId` is the authenticated caller asking for
 * the ticket — required so a user can never approve their own request; this
 * is a hard invariant, not policy-configurable.
 */
async function requestApproval(db, { approverUserId, requesterUserId, credential, method, actionType, sessionId, target = {} }) {
  if (!approverUserId || !credential) {
    const err = new Error('Supervisor approval requires approverUserId and a credential');
    err.status = 403;
    throw err;
  }
  if (!['PIN', 'PASSWORD'].includes(method)) {
    const err = new Error(`Unsupported approval method: ${method}`);
    err.status = 400;
    throw err;
  }
  if (!['LINE_REVERSAL', 'ORDER_DISCOUNT', 'SHIFT_END'].includes(actionType)) {
    const err = new Error(`Unsupported approval action type: ${actionType}`);
    err.status = 400;
    throw err;
  }
  if (requesterUserId && approverUserId === requesterUserId) {
    const err = new Error('You cannot approve your own request');
    err.status = 403;
    err.code = 'SELF_APPROVAL_DENIED';
    throw err;
  }

  // Every try is counted before anything is checked, and forgotten only if it turns out right,
  // so a PIN cannot be guessed. Throws APPROVAL_LOCKED (429) once the limit is reached.
  const attempt = await reserveAttempt({ requesterUserId, approverUserId });

  // The approver must work for THIS business, and what counts is the role they hold here.
  const approver = await staffMember(db, approverUserId);
  if (!approver || !approver.isActive || !(await isEligibleApprover(db, approver, actionType))) {
    const err = new Error(
      actionType === 'ORDER_DISCOUNT'
        ? 'Approver is not authorized to apply discounts under the current policy'
        : actionType === 'SHIFT_END'
          ? 'Approver must be an active supervisor, manager, or admin to authorize a shift end'
          : 'Approver must be an active supervisor, manager, or admin'
    );
    err.status = 403;
    throw err;
  }

  const secretHash = method === 'PIN' ? approver.pinHash : approver.password;
  if (!secretHash) {
    const err = new Error(method === 'PIN' ? 'Approver has not set a PIN' : 'Approver has no password on file');
    err.status = 403;
    throw err;
  }

  const credentialOk = await bcrypt.compare(credential, secretHash);
  if (!credentialOk) {
    const err = new Error(method === 'PIN' ? 'Incorrect PIN' : 'Incorrect password');
    err.status = 403;
    throw err;
  }

  await attempt.release();
  return db.supervisorApproval.create({
    data: {
      approverUserId: approver.id,
      actionType,
      sessionId,
      targetProductId: target.productId ?? null,
      targetQuantity: target.quantity ?? null,
      targetDiscountAmount: target.discountAmount ?? null,
      targetShiftId: target.shiftId ?? null,
      authMethod: method,
      expiresAt: new Date(Date.now() + APPROVAL_TTL_MS),
    },
  });
}

/**
 * The person signed in proves it is really them, with their own PIN or their
 * own password (either will do, so there is nothing to choose). For the few
 * things one person may finish alone: see endShift() in lib/shift.js. It is not
 * an approval. It makes no ticket and allows nothing by itself.
 *
 * Tries are counted exactly like a sign-off's, so a screen left signed in does
 * not make a PIN guessable.
 */
async function confirmItIsMe(db, { userId, credential }) {
  if (!userId || typeof credential !== 'string' || !credential) {
    const err = new Error('Enter your PIN or password.');
    err.status = 400;
    err.code = 'CREDENTIAL_REQUIRED';
    throw err;
  }
  const attempt = await reserveAttempt({ requesterUserId: userId, approverUserId: userId });

  const me = await staffMember(db, userId);
  let right = false;
  if (me && me.isActive) {
    for (const hash of [me.pinHash, me.password]) {
      if (!right && hash) right = await bcrypt.compare(credential, hash);
    }
  }
  if (!right) {
    const err = new Error('That PIN or password is not right.');
    err.status = 403;
    err.code = 'WRONG_CREDENTIAL';
    throw err;
  }
  await attempt.release();
  return me;
}

function targetsMatch(approval, target = {}) {
  if (approval.actionType === 'LINE_REVERSAL') {
    return approval.targetProductId === (target.productId ?? null) && approval.targetQuantity === (target.quantity ?? null);
  }
  if (approval.actionType === 'ORDER_DISCOUNT') {
    // Currency comparison — allow a tiny epsilon for float accumulation.
    const a = approval.targetDiscountAmount ?? 0;
    const b = target.discountAmount ?? 0;
    return Math.abs(a - b) < 0.01;
  }
  if (approval.actionType === 'SHIFT_END') {
    return approval.targetShiftId === (target.shiftId ?? null);
  }
  return false;
}

/**
 * Consume a previously-issued ticket for exactly the action/session/target
 * it was minted for. Must be called from inside the same transaction as the
 * action it authorizes — `db` here is expected to be an active `tx`.
 */
async function consumeApproval(tx, approvalId, { actionType, sessionId, target = {} }) {
  // A single stable code for every "you need a fresh approval ticket"
  // outcome (never tried, mismatched, expired, or already used) — lets a
  // caller like CheckoutModal reliably show the approval prompt without
  // fragile string-matching on the message.
  if (!approvalId) {
    const err = new Error(`This action requires supervisor approval (${actionType})`);
    err.status = 403;
    err.code = 'APPROVAL_REQUIRED';
    throw err;
  }

  // Row-lock so two concurrent consumers of the same ticket can't both pass
  // the "not yet consumed" check before either writes consumedAt back.
  const locked = await tx.$queryRaw`SELECT id FROM supervisor_approvals WHERE id = ${approvalId} FOR UPDATE`;
  if (!locked.length) {
    const err = new Error('Approval not found');
    err.status = 403;
    err.code = 'APPROVAL_REQUIRED';
    throw err;
  }

  const approval = await tx.supervisorApproval.findUnique({ where: { id: approvalId } });

  if (approval.actionType !== actionType || approval.sessionId !== sessionId || !targetsMatch(approval, target)) {
    const err = new Error('Approval does not match the requested action');
    err.status = 403;
    err.code = 'APPROVAL_REQUIRED';
    throw err;
  }
  if (approval.consumedAt) {
    const err = new Error('Approval has already been used');
    err.status = 403;
    err.code = 'APPROVAL_REQUIRED';
    throw err;
  }
  if (approval.expiresAt.getTime() < Date.now()) {
    const err = new Error('Approval has expired — request a new one');
    err.status = 403;
    err.code = 'APPROVAL_REQUIRED';
    throw err;
  }

  await tx.supervisorApproval.update({
    where: { id: approvalId },
    data: { consumedAt: new Date() },
  });

  return tx.user.findUnique({ where: { id: approval.approverUserId } });
}

module.exports = { requestApproval, consumeApproval, confirmItIsMe, targetsMatch, APPROVAL_TTL_MS };

'use strict';

/**
 * Set up or remove the second sign-in step on your own account. Offered to every
 * signed-in person (a business can require it of its Admins). Mounted at /api/users/mfa.
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { authenticateAccount } = require('../middleware/auth');
const { issueToken } = require('../lib/issueToken');
const { newSecret, verifyTotp } = require('../lib/totp');
const { seal, unseal, hashRecovery, newRecoveryCodes, consumeCode, enabledMfa } = require('../lib/mfa');
const { loginLimiter } = require('../middleware/rateLimit');
const auditService = require('../services/auditService');
const { forgetMfaState } = require('../lib/securitySettings');

const router = express.Router();
router.use(authenticateAccount);

const handle = (fn) => async (req, res) => {
  try {
    await fn(req, res);
  } catch (error) {
    console.error('Two-step sign-in error:', error.message);
    res.status(500).json({ error: 'Something went wrong.' });
  }
};

// 400, not 401: the browser client signs people out on any 401.
const refuse = (res, error) => res.status(400).json({ error });

async function passwordMatches(userId, password) {
  const user = await prisma.user.findUnique({ where: { id: userId } });
  return !!user && typeof password === 'string' && (await bcrypt.compare(password, user.password));
}

const audit = (req, action, description) =>
  auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
    ...auditService.contextFromReq(req),
    entityType: 'USER',
    entityId: req.user.userId,
    action,
    description,
    riskLevel: 'MEDIUM',
  });

router.get('/', handle(async (req, res) => {
  const mfa = await enabledMfa(req.user.userId);
  res.json({ enabled: !!mfa, recoveryCodesLeft: mfa ? mfa.recoveryHashes.length : 0 });
}));

router.post('/setup', loginLimiter, handle(async (req, res) => {
  if (await enabledMfa(req.user.userId)) return refuse(res, 'Two-step sign-in is already on.');
  if (!(await passwordMatches(req.user.userId, req.body?.password))) return refuse(res, 'Password is incorrect.');
  const secret = newSecret();
  await prisma.userMfa.upsert({
    where: { userId: req.user.userId },
    create: { userId: req.user.userId, secretEnc: seal(secret) },
    update: { secretEnc: seal(secret), enabledAt: null, lastStep: 0, recoveryHashes: [] },
  });
  const label = encodeURIComponent(`NUMZ POS:${req.user.email}`);
  res.json({ secret, otpauthUrl: `otpauth://totp/${label}?secret=${secret}&issuer=NUMZ%20POS` });
}));

router.post('/enable', loginLimiter, handle(async (req, res) => {
  const pending = await prisma.userMfa.findUnique({ where: { userId: req.user.userId } });
  if (!pending || pending.enabledAt) return refuse(res, 'Start the setup first.');
  const step = verifyTotp(unseal(pending.secretEnc), req.body?.code);
  if (step === null) return refuse(res, 'That code is not right. Check the time on your phone and try the newest code.');
  const recoveryCodes = newRecoveryCodes();
  await prisma.userMfa.update({
    where: { userId: req.user.userId },
    data: { enabledAt: new Date(), lastStep: step, recoveryHashes: recoveryCodes.map(hashRecovery) },
  });
  // Sign out everywhere else; this device carries on with a new token.
  const user = await prisma.user.update({ where: { id: req.user.userId }, data: { tokenVersion: { increment: 1 } } });
  const { token } = await issueToken(user);
  audit(req, 'MFA_ENABLED', 'Two-step sign-in turned on');
  res.json({ recoveryCodes, token });
}));

router.post('/disable', loginLimiter, handle(async (req, res) => {
  const mfa = await enabledMfa(req.user.userId);
  if (!mfa) return refuse(res, 'Two-step sign-in is not on.');
  if (!(await passwordMatches(req.user.userId, req.body?.password))) return refuse(res, 'Password is incorrect.');
  if (!(await consumeCode(mfa, req.body?.code))) return refuse(res, 'That code is not right.');
  await prisma.userMfa.delete({ where: { userId: req.user.userId } });
  forgetMfaState(req.user.userId);
  audit(req, 'MFA_DISABLED', 'Two-step sign-in turned off');
  res.json({ enabled: false });
}));

module.exports = router;

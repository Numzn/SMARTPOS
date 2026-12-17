'use strict';

/** Signs a token for `user` and records the session. */
const jwt = require('jsonwebtoken');
const { sessionManager } = require('../middleware/auth');
const { getEffectivePermissions } = require('./permissions');
const { newSessionId } = require('./sessions');
const { getAccountContext } = require('./accountContext');
const { roleFromDecision } = require('./staff');

async function issueToken(user, rememberMe = false) {
  const sid = newSessionId();
  const expiresIn = rememberMe ? '7d' : '24h';
  const account = await getAccountContext(user.id);
  const tenantId = account.decision && account.decision.ok ? account.decision.tenantId : null;
  // The role this person has in the business they are signing in to.
  const role = roleFromDecision(account.decision, user.role);
  const token = jwt.sign(
    {
      userId: user.id,
      email: user.email,
      role,
      // A snapshot for client display only; the server re-resolves it each request.
      permissions: await getEffectivePermissions(role, tenantId),
      tv: user.tokenVersion,
      sid,
    },
    process.env.JWT_SECRET,
    { expiresIn }
  );
  sessionManager.createSession(user.id, token, (rememberMe ? 7 : 1) * 24 * 60 * 60 * 1000, sid);
  return { token, sessionId: sid, expiresIn };
}

module.exports = { issueToken };

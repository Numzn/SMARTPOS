'use strict';

/**
 * Per-business security settings, stored on the business profile:
 *  - idleLockMinutes: when a PIN-only cashier's screen locks (5 to 60, default 10)
 *  - requireMfaForAdmins: Admins and Owners must switch two-step sign-in on
 *
 * Read on every request from an Admin (for the MFA rule), so reads are cached for
 * a few seconds; any change here drops the cache.
 */
const prisma = require('./prisma');
const { runAsSystem } = require('./tenantContext');
const { enabledMfa } = require('./mfa');

const IDLE_MIN = 5;
const IDLE_MAX = 60;
const IDLE_DEFAULT = 10;
const SETTINGS_TTL_MS = 30 * 1000;
const MFA_ON_TTL_MS = 5 * 60 * 1000;

const settingsCache = new Map(); // tenantId -> { value, at }
const mfaOnCache = new Map(); // userId -> at

async function getSecuritySettings(tenantId) {
  const hit = settingsCache.get(tenantId);
  if (hit && Date.now() - hit.at < SETTINGS_TTL_MS) return hit.value;
  const row = await runAsSystem('security settings read', () =>
    prisma.businessProfile.findFirst({ where: { tenantId }, select: { idleLockMinutes: true, requireMfaForAdmins: true } })
  );
  const value = {
    idleLockMinutes: row ? row.idleLockMinutes : IDLE_DEFAULT,
    requireMfaForAdmins: row ? row.requireMfaForAdmins : false,
  };
  settingsCache.set(tenantId, { value, at: Date.now() });
  return value;
}

function forgetSecuritySettings(tenantId) {
  settingsCache.delete(tenantId);
}

/** Does this business make this Admin set up two-step sign-in, and have they not yet? */
async function mfaSetupRequired(tenantId, userId) {
  const { requireMfaForAdmins } = await getSecuritySettings(tenantId);
  if (!requireMfaForAdmins) return false;
  const at = mfaOnCache.get(userId);
  if (at && Date.now() - at < MFA_ON_TTL_MS) return false;
  const on = await runAsSystem('mfa gate check', () => enabledMfa(userId));
  if (on) {
    mfaOnCache.set(userId, Date.now());
    return false;
  }
  return true;
}

function forgetMfaState(userId) {
  mfaOnCache.delete(userId);
}

// What a locked-out Admin may still reach: their own profile, signing out, and the two-step setup.
const EXEMPT = ['/api/users/mfa', '/api/users/profile', '/api/users/logout', '/api/users/validate-session', '/api/settings/security'];
function mfaGateExempt(req) {
  const url = String(req.originalUrl || '').split('?')[0];
  return EXEMPT.some((p) => url === p || url.startsWith(p + '/'));
}

module.exports = {
  IDLE_MIN,
  IDLE_MAX,
  IDLE_DEFAULT,
  getSecuritySettings,
  forgetSecuritySettings,
  mfaSetupRequired,
  forgetMfaState,
  mfaGateExempt,
};

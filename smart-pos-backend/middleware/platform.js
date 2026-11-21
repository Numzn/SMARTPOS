'use strict';

/**
 * Platform-owner authorisation: the NUMZ-side counterpart of requireRole.
 * Always re-read from the database, never from the JWT, so revoking platform
 * access takes effect on the next request. Platform access is a separate table
 * from customer roles: no customer role, however high, grants it.
 */
const prisma = require('../lib/prisma');
const platformAudit = require('../services/platformAudit');

const requirePlatformOwner = async (req, res, next) => {
  try {
    const userId = req.user && req.user.userId;
    const access = userId ? await prisma.platformAccess.findUnique({ where: { userId } }) : null;
    if (!access || !access.isActive || access.role !== 'PLATFORM_OWNER') {
      platformAudit
        .record(null, {
          actor: { id: userId || null, email: req.user && req.user.email },
          action: platformAudit.ACTIONS.PLATFORM_ACCESS_DENIED,
          metadata: { route: `${req.method} ${req.originalUrl}` },
          req,
        })
        .catch(() => {});
      // 404-style ambiguity is avoided on purpose: the caller is authenticated,
      // so an explicit 403 is accurate and does not leak anything.
      return res.status(403).json({ error: 'Platform access required.', code: 'PLATFORM_ACCESS_REQUIRED' });
    }
    req.platform = { role: access.role };
    return next();
  } catch (error) {
    console.error('Platform authorisation failed:', error.message);
    return res.status(500).json({ error: 'Authorisation check failed.' });
  }
};

module.exports = { requirePlatformOwner };

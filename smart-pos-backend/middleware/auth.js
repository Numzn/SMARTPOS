const jwt = require('jsonwebtoken');
const prisma = require('../lib/prisma');
const auditService = require('../services/auditService');
const { DEFAULT_PERMISSIONS, getEffectivePermissions } = require('../lib/permissions');
const { runWithTenant, runAsSystem } = require('../lib/tenantContext');
const { evaluateTenantAccess } = require('../lib/tenancy');
const { roleFromDecision } = require('../lib/staff');
const { newSessionId, isTokenRevoked } = require('../lib/sessions');
const { mfaSetupRequired, mfaGateExempt } = require('../lib/securitySettings');
const zraDevice = require('../lib/zraDevice');

const { defaultBranchCode } = require('../lib/branchCode');

/**
 * Enhanced Authentication & Authorization Middleware
 * Provides role-based and permission-based access control for 100% compliance
 *
 * The role -> permission matrix itself now lives in the `RolePermission`
 * table (lib/permissions.js), not here — this file only enforces whatever
 * `getEffectivePermissions()` returns. `PERMISSIONS` is kept as an alias for
 * `DEFAULT_PERMISSIONS` for backward-compat callers; it is seed/fallback
 * data, not what's actually enforced at request time.
 */
const PERMISSIONS = DEFAULT_PERMISSIONS;

// Ordered role hierarchy for step-up approval checks (lib/approval.js) — an
// approver just needs rank >= the required tier's rank, so adding or
// removing a tier later (e.g. a future 5th level) is one map entry, not a
// redesign of every "who can approve this" check.
const ROLE_RANK = {
  AUDITOR: 0,
  VIEWER: 0,
  CASHIER: 1,
  SUPERVISOR: 2,
  MANAGER: 3,
  ADMIN: 4,
};

// Session manager for tracking active sessions
const sessionManager = {
  activeSessions: new Map(),
  
  createSession(userId, token, expiresIn = 24 * 60 * 60 * 1000, sessionId = newSessionId()) {
    const expiresAt = new Date(Date.now() + expiresIn);
    
    this.activeSessions.set(sessionId, {
      userId,
      token,
      createdAt: new Date(),
      expiresAt,
      lastActivity: new Date()
    });
    
    return sessionId;
  },
  
  validateSession(sessionId) {
    const session = this.activeSessions.get(sessionId);
    if (!session) return false;
    
    if (new Date() > session.expiresAt) {
      this.activeSessions.delete(sessionId);
      return false;
    }
    
    session.lastActivity = new Date();
    return true;
  },
  
  removeSession(sessionId) {
    return this.activeSessions.delete(sessionId);
  },
  
  getUserSessions(userId) {
    const userSessions = [];
    for (const [sessionId, session] of this.activeSessions) {
      if (session.userId === userId) {
        userSessions.push({ sessionId, ...session });
      }
    }
    return userSessions;
  },
  
  cleanupExpiredSessions() {
    const now = new Date();
    for (const [sessionId, session] of this.activeSessions) {
      if (now > session.expiresAt) {
        this.activeSessions.delete(sessionId);
      }
    }
  }
};

// Cleanup expired sessions every hour
setInterval(() => {
  sessionManager.cleanupExpiredSessions();
}, 60 * 60 * 1000);

/**
 * Enhanced JWT authentication middleware with session validation.
 *
 * Two flavours share one implementation:
 *  - authenticateToken   — the default for every business route. After the
 *    identity checks it enforces TENANT ACCESS (see lib/tenancy.js): the user
 *    must have an active membership in an ACTIVE tenant that is allowed to use
 *    business data. This is the central backend isolation gate.
 *  - authenticateAccount — identity only, no tenant gate. Used where a person
 *    must still be able to act as themselves while their workspace is
 *    suspended or unavailable (own profile, logout, password change) and by
 *    the platform-owner namespace, which has no tenant at all.
 */
const buildAuthenticator = (enforceTenant) => async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (!token) {
      return res.status(401).json({ 
        error: 'Access token required',
        code: 'TOKEN_MISSING'
      });
    }
    
    // Verify JWT token
    const decoded = jwt.verify(token, process.env.JWT_SECRET);
    
    // Validate user still exists and is active
    const user = await prisma.user.findUnique({
      where: { id: decoded.userId },
      select: {
        id: true,
        email: true,
        role: true,
        isActive: true,
        branchId: true,
        tokenVersion: true,
        tenantMemberships: {
          where: { isActive: true },
          select: {
            role: true,
            staffRole: true,
            branchId: true,
            endsAt: true,
            isActive: true,
            createdAt: true,
            tenant: { select: { id: true, slug: true, status: true, isLegacyDataOwner: true } },
          },
        },
      }
    });

    if (!user || !user.isActive) {
      auditService.safeLog(auditService.eventTypes.UNAUTHORIZED_ACCESS, {
        userId: decoded.userId,
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        description: 'Token valid but user account inactive or not found',
        action: `${req.method} ${req.originalUrl}`,
        success: false,
      });
      return res.status(403).json({
        error: 'User account is inactive or not found',
        code: 'USER_INACTIVE'
      });
    }

    if (await isTokenRevoked(decoded, user)) {
      return res.status(401).json({
        error: 'You have been signed out. Please sign in again.',
        code: 'SESSION_REVOKED'
      });
    }

    // Tenant gate: re-read from the database on every request, so a
    // suspension or membership removal takes effect on the very next call.
    let tenantContext = {};
    // The merchant this request acts for. Work out for every sign-in (so even
    // identity-only routes tag their audit entries and read the right permission
    // matrix), but only refuse the request on a failure when the route needs a workspace.
    const requestedTenant = req.headers['x-tenant-id'];
    const decision = evaluateTenantAccess(
      user.tenantMemberships,
      typeof requestedTenant === 'string' && requestedTenant ? requestedTenant : undefined
    );
    const scopeTenantId = decision.ok ? decision.tenantId : null;

    // A sign-in made on an enrolled till stops working the moment that device is revoked.
    if (decoded.dev) {
      const device = await runAsSystem('till device session check', () =>
        prisma.tillDevice.findUnique({ where: { id: decoded.dev }, select: { tenantId: true, revokedAt: true } })
      );
      if (!device || device.revokedAt || (decision.ok && device.tenantId !== decision.tenantId)) {
        return res.status(401).json({
          error: 'This till was switched off. Please sign in again on an enrolled till.',
          code: 'SESSION_REVOKED'
        });
      }
    }
    if (enforceTenant) {
      if (!decision.ok) {
        auditService.safeLog(auditService.eventTypes.UNAUTHORIZED_ACCESS, {
          userId: user.id,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          description: `Tenant access refused (${decision.code})`,
          action: `${req.method} ${req.originalUrl}`,
          success: false,
        });
        return res.status(decision.status).json({ error: decision.error, code: decision.code });
      }
      // A business can require two-step sign-in for its Admins (and Owners, who work as Admin).
      // Until it is switched on they can only reach their own profile and the two-step setup.
      if (roleFromDecision(decision, user.role) === 'ADMIN' && !mfaGateExempt(req) && (await mfaSetupRequired(decision.tenantId, user.id))) {
        return res.status(403).json({
          error: 'Your company requires two-step sign-in for administrators. Set it up to continue.',
          code: 'MFA_SETUP_REQUIRED'
        });
      }
      tenantContext = {
        tenantId: decision.tenantId,
        tenantRole: decision.tenantRole,
        tenantSlug: decision.tenant.slug,
      };
    }

    // Add user info and permissions to request. Always resolved fresh from
    // the RolePermission table (not the JWT's embedded snapshot) so a
    // permission change via PUT /api/settings/roles/:role takes effect on
    // this user's very next request — no re-login, no redeploy. branchId is
    // needed by shifts:recordMovement holders (Cashier) to find the
    // branch's currently active shift, since they no longer own one.
    // Everything this request does from here on, in any handler it reaches, runs
    // for this one merchant (lib/tenantScope.js enforces it on every query).
    // The role is the one this person holds IN THIS BUSINESS (their membership),
    // falling back to the account-level role for older rows.
    const effectiveRole = roleFromDecision(decision, user.role);
    const proceed = async () => {
      req.user = {
        ...decoded,
        role: effectiveRole,
        // The branch this person works at in THIS business, else their account-level branch.
        branchId: (decision.ok && decision.membership.branchId) || user.branchId || defaultBranchCode(scopeTenantId),
        permissions: await getEffectivePermissions(effectiveRole, scopeTenantId),
        ...tenantContext,
      };
      // A business other than the original uses its own ZRA tax device; load it (cached) so any ZRA
      // work this request does talks to that device and no other.
      if (scopeTenantId) await zraDevice.prime(scopeTenantId);
      next();
    };
    if (scopeTenantId) await runWithTenant(scopeTenantId, proceed);
    else await proceed();
  } catch (error) {
    if (error.name === 'TokenExpiredError') {
      return res.status(401).json({ 
        error: 'Token expired',
        code: 'TOKEN_EXPIRED'
      });
    }
    
    if (error.name === 'JsonWebTokenError') {
      auditService.safeLog(auditService.eventTypes.UNAUTHORIZED_ACCESS, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        description: 'Invalid JWT presented',
        action: `${req.method} ${req.originalUrl}`,
        success: false,
      });
      return res.status(403).json({
        error: 'Invalid token',
        code: 'TOKEN_INVALID'
      });
    }
    
    console.error('Token validation error:', error);
    return res.status(500).json({ 
      error: 'Token validation failed',
      code: 'TOKEN_VALIDATION_ERROR'
    });
  }
};

const authenticateToken = buildAuthenticator(true);
const authenticateAccount = buildAuthenticator(false);

/**
 * Fire-and-forget PERMISSION_DENIED audit entry for a blocked request.
 */
const logPermissionDenied = (req, required) => {
  auditService.safeLog(auditService.eventTypes.PERMISSION_DENIED, {
    userId: req.user?.userId || req.user?.id || null,
    userRole: req.user?.role || null,
    ipAddress: req.ip,
    userAgent: req.headers['user-agent'],
    action: `${req.method} ${req.originalUrl}`,
    description: `Access denied. Required: ${required}`,
    success: false,
  });
};

/**
 * Role-based authorization middleware
 */
const requireRole = (...allowedRoles) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    
    if (!allowedRoles.includes(req.user.role)) {
      logPermissionDenied(req, `role in [${allowedRoles.join(', ')}]`);
      return res.status(403).json({
        error: `Access denied. Required roles: ${allowedRoles.join(', ')}`,
        code: 'INSUFFICIENT_ROLE',
        userRole: req.user.role,
        requiredRoles: allowedRoles
      });
    }
    
    next();
  };
};

/**
 * Permission-based authorization middleware
 */
const requirePermission = (permission) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    
    if (!req.user.permissions.includes(permission)) {
      logPermissionDenied(req, permission);
      return res.status(403).json({
        error: `Access denied. Required permission: ${permission}`,
        code: 'INSUFFICIENT_PERMISSION',
        userPermissions: req.user.permissions,
        requiredPermission: permission
      });
    }
    
    next();
  };
};

/**
 * Multiple permissions check (user must have ALL permissions)
 */
const requireAllPermissions = (...permissions) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    
    const missingPermissions = permissions.filter(
      permission => !req.user.permissions.includes(permission)
    );
    
    if (missingPermissions.length > 0) {
      logPermissionDenied(req, `all of [${permissions.join(', ')}]`);
      return res.status(403).json({
        error: `Access denied. Missing permissions: ${missingPermissions.join(', ')}`,
        code: 'INSUFFICIENT_PERMISSIONS',
        userPermissions: req.user.permissions,
        requiredPermissions: permissions,
        missingPermissions
      });
    }
    
    next();
  };
};

/**
 * Any permission check (user must have at least ONE permission)
 */
const requireAnyPermission = (...permissions) => {
  return (req, res, next) => {
    if (!req.user) {
      return res.status(401).json({ 
        error: 'Authentication required',
        code: 'AUTH_REQUIRED'
      });
    }
    
    const hasPermission = permissions.some(
      permission => req.user.permissions.includes(permission)
    );
    
    if (!hasPermission) {
      logPermissionDenied(req, `one of [${permissions.join(', ')}]`);
      return res.status(403).json({
        error: `Access denied. Required one of: ${permissions.join(', ')}`,
        code: 'INSUFFICIENT_PERMISSIONS',
        userPermissions: req.user.permissions,
        requiredPermissions: permissions
      });
    }
    
    next();
  };
};

/**
 * Optional authentication - adds user info if token provided but doesn't require it
 */
const optionalAuth = async (req, res, next) => {
  try {
    const authHeader = req.headers['authorization'];
    const token = authHeader && authHeader.split(' ')[1];
    
    if (token) {
      const decoded = jwt.verify(token, process.env.JWT_SECRET);
      const user = await prisma.user.findUnique({
        where: { id: decoded.userId },
        select: { id: true, email: true, role: true, isActive: true, branchId: true, tokenVersion: true }
      });

      if (user && user.isActive && !(await isTokenRevoked(decoded, user))) {
        req.user = {
          ...decoded,
          role: user.role,
          branchId: user.branchId || defaultBranchCode(),
          permissions: await getEffectivePermissions(user.role),
        };
      }
    }
    
    next();
  } catch (error) {
    // Ignore auth errors for optional auth
    next();
  }
};

module.exports = {
  authenticateToken,
  authenticateAccount,
  requireRole,
  requirePermission,
  requireAllPermissions,
  requireAnyPermission,
  optionalAuth,
  sessionManager,
  PERMISSIONS,
  ROLE_RANK
};

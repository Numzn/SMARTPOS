const express = require('express');
const { revokeSession } = require('../lib/sessions');
const { issueToken } = require('../lib/issueToken');
const { enabledMfa, consumeCode } = require('../lib/mfa');
const router = express.Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const { authenticateToken, authenticateAccount, requireRole, requirePermission, sessionManager } = require('../middleware/auth');
const { getAccountContext, memberOfTenant, findManagedUser, findStaffTarget, isProtectedFromCaller } = require('../lib/accountContext');
const { roleOf, roleFromDecision, countOwners } = require('../lib/staff');
const { getEffectivePermissions } = require('../lib/permissions');
const { loginLimiter, passwordChangeLimiter } = require('../middleware/rateLimit');
const { checkPassword, checkPin, checkSignInPin } = require('../lib/passwordPolicy');
const { clearAttempts, WINDOW_MS: PIN_WINDOW_MS, USER_LIMIT: PIN_USER_LIMIT } = require('../lib/pinLoginThrottle');
const auditService = require('../services/auditService');
const { getSecuritySettings, mfaSetupRequired } = require('../lib/securitySettings');
const staffInvitations = require('../lib/staffInvitations');

const VALID_ROLES = ['ADMIN', 'MANAGER', 'SUPERVISOR', 'CASHIER', 'VIEWER'];
const MAX_PIN_LENGTH = 6;

function generateTempPassword() {
  return crypto.randomBytes(9).toString('base64url'); // ~12 chars, URL-safe
}

/** Sends the password-rule problem as a 400 and returns true when there is one. */
function rejectWeakPassword(res, password, email) {
  const problems = checkPassword(password, { email });
  if (!problems.length) return false;
  res.status(400).json({ error: problems[0], code: 'WEAK_PASSWORD', details: problems });
  return true;
}

// A real bcrypt hash to compare against when the email is unknown, so an unknown
// address costs the same time as a known one.
const DUMMY_HASH = bcrypt.hashSync('not-a-real-password', 10);

// Fire-and-forget audit logging — must never block or fail the request path.
const safeAuditAuth = (userId, success, details) => {
  Promise.resolve()
    .then(() => auditService.logUserAuth(userId, success, details))
    .catch((err) => console.warn('[users] audit log skipped:', err.message));
};

/** Sessions an admin may see or end: people in their own company. */
async function companyUserIds(tenantId) {
  const members = await prisma.user.findMany({ where: memberOfTenant(tenantId), select: { id: true } });
  return new Set(members.map((m) => m.id));
}

// Get all users (protected route - Admin only)
router.get('/', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    // Tenant isolation: users are a global identity table, so a company
    // admin only ever lists the people who are members of THEIR company, each
    // with the role they hold in it.
    const memberships = await prisma.tenantMembership.findMany({
      where: { tenantId: req.user.tenantId, isActive: true },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            // isActive and lastLoginAt were missing, which made the list unable to
            // show who is deactivated even though PUT /:id can set it — an admin
            // could disable an account and see no evidence of it afterwards.
            isActive: true,
            pinOnly: true,
            branchId: true,
            lastLoginAt: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });
    const users = memberships
      .map((m) => ({ ...m.user, role: roleOf(m, m.user.role), isOwner: m.role === 'OWNER' }))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || new Date(b.createdAt) - new Date(a.createdAt));
    res.json(users);
  } catch (error) {
    console.error('Error fetching users:', error);
    res.status(500).json({ error: 'Failed to fetch users' });
  }
});

// Get current user profile
router.get('/profile', authenticateAccount, async (req, res) => {
  try {
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        pinOnly: true,
        branchId: true,
        createdAt: true
      }
    });
    
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    
    const account = await getAccountContext(user.id);
    const role = roleFromDecision(account.decision, user.role);
    const profileTenantId = account.decision.ok ? account.decision.tenantId : null;
    const securitySettings = profileTenantId ? await getSecuritySettings(profileTenantId) : null;
    res.json({
      ...user,
      // The branch they work at in this business, else their account-level branch.
      branchId: (account.decision.ok && account.decision.membership.branchId) || user.branchId,
      // Business security rules the screens need: when to lock a PIN-only till, and whether this
      // Admin still has to set up two-step sign-in.
      security: securitySettings && {
        idleLockMinutes: securitySettings.idleLockMinutes,
        mfaSetupRequired: role === 'ADMIN' && (await mfaSetupRequired(profileTenantId, user.id)),
      },
      // A PIN-only cashier has no real email address (only an internal placeholder).
      email: user.pinOnly ? null : user.email,
      role,
      isOwner: account.decision.ok && account.decision.membership.role === 'OWNER',
      permissions: await getEffectivePermissions(role, account.decision.ok ? account.decision.tenantId : null),
      platform: account.platform,
      tenant: account.tenant,
      workspace: account.workspace,
    });
  } catch (error) {
    console.error('Error fetching user profile:', error);
    res.status(500).json({ error: 'Failed to fetch user profile' });
  }
});

// ---- Staff invitations by email (Owner and Admin). Cashiers are added with a PIN instead.
const inviteGuard = [authenticateToken, requirePermission('users:invite')];
const inviteFail = (res, error) => {
  if (error instanceof staffInvitations.StaffInviteError) {
    return res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
  }
  console.error('Staff invitation error:', error);
  return res.status(500).json({ error: 'Something went wrong.', code: 'INTERNAL_ERROR' });
};

router.get('/invitations', ...inviteGuard, async (req, res) => {
  try {
    const out = await staffInvitations.listInvitations(req);
    res.json({ ...out, allowedRoles: staffInvitations.invitableRoles({ isOwner: req.user.tenantRole === 'OWNER', role: req.user.role }) });
  } catch (error) {
    inviteFail(res, error);
  }
});

router.post('/invitations', ...inviteGuard, async (req, res) => {
  try {
    const { email, role, branchId, accessEndsAt } = req.body || {};
    res.status(201).json(await staffInvitations.createInvitation(req, { email, role, branchId, accessEndsAt }));
  } catch (error) {
    inviteFail(res, error);
  }
});

router.post('/invitations/:id/resend', ...inviteGuard, async (req, res) => {
  try {
    res.json(await staffInvitations.resendInvitation(req, req.params.id));
  } catch (error) {
    inviteFail(res, error);
  }
});

router.delete('/invitations/:id', ...inviteGuard, async (req, res) => {
  try {
    res.json(await staffInvitations.revokeInvitation(req, req.params.id));
  } catch (error) {
    inviteFail(res, error);
  }
});

// Register new user (Admin only)
router.post('/register', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const { email, name, password, role = 'CASHIER' } = req.body;
    
    // Validate input
    if (!email || !name || !password) {
      return res.status(400).json({ error: 'Email, name, and password are required' });
    }

    if (rejectWeakPassword(res, password, email)) return;

    if (role && !VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Invalid role: ${role}` });
    }

    // Check if user already exists
    const existingUser = await prisma.user.findUnique({
      where: { email }
    });
    
    if (existingUser) {
      return res.status(400).json({ error: 'User with this email already exists' });
    }
    
    // Hash password
    const hashedPassword = await bcrypt.hash(password, 10);
    
    // Create user
    const user = await prisma.user.create({
      data: {
        email,
        name,
        password: hashedPassword,
        role,
        // New staff belong to the creating admin's company only.
        tenantMemberships: {
          create: { tenantId: req.user.tenantId, role: role === 'ADMIN' ? 'TENANT_ADMIN' : 'MEMBER', staffRole: role },
        },
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        createdAt: true
      }
    });
    
    auditService.safeLog(auditService.eventTypes.USER_CREATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: user.id,
      action: 'CREATE',
      newValues: { email: user.email, name: user.name, role: user.role },
      description: `User created: ${user.email} (${user.role})`,
    });

    res.status(201).json({
      message: 'User created successfully',
      user
    });
  } catch (error) {
    console.error('Error creating user:', error);
    res.status(500).json({ error: 'Failed to create user' });
  }
});


/**
 * Cashiers sign in with a name and a PIN on an enrolled till (routes/devices.js), so
 * they have no email, no invitation and no password. An Owner or Admin adds them for
 * any branch; a Manager for their own branch only.
 */
const cashierBranchAllowed = (req, branchId) => req.user.role !== 'MANAGER' || req.user.branchId === branchId;

function newSignInPin() {
  let pin;
  do {
    pin = String(crypto.randomInt(0, 10 ** 6)).padStart(6, '0');
  } while (checkSignInPin(pin).length);
  return pin;
}

router.post('/cashiers', authenticateToken, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
    const branchId = typeof req.body?.branchId === 'string' ? req.body.branchId : '';
    if (name.length < 2 || name.length > 80) {
      return res.status(400).json({ error: 'Enter the cashier\'s name (2 to 80 characters).', code: 'INVALID_INPUT' });
    }
    if (!branchId || !cashierBranchAllowed(req, branchId)) {
      return res.status(403).json({ error: 'You can only add cashiers to your own branch.', code: 'BRANCH_NOT_ALLOWED' });
    }
    const branch = await prisma.branch.findUnique({ where: { code: branchId }, select: { code: true } });
    if (!branch) return res.status(404).json({ error: 'Branch not found.', code: 'BRANCH_NOT_FOUND' });

    const supplied = req.body?.pin;
    const pin = supplied === undefined || supplied === '' ? newSignInPin() : supplied;
    const pinProblems = checkSignInPin(pin);
    if (pinProblems.length) return res.status(400).json({ error: pinProblems[0], code: 'WEAK_PIN' });

    // Names are the tiles on the till, so two cashiers in a branch cannot share one.
    const sameName = await prisma.tenantMembership.count({
      where: {
        tenantId: req.user.tenantId,
        isActive: true,
        user: { pinOnly: true, isActive: true, branchId, name: { equals: name, mode: 'insensitive' } },
      },
    });
    if (sameName) {
      return res.status(409).json({ error: 'A cashier with that name already works in this branch.', code: 'NAME_TAKEN' });
    }

    const id = crypto.randomUUID();
    const user = await prisma.user.create({
      data: {
        // Not a real address: it can never receive mail or be used to sign in.
        email: `cashier-${id}@cashier.invalid`,
        name,
        // Nobody knows this password; the account only works through PIN sign-in.
        password: await bcrypt.hash(crypto.randomBytes(32).toString('base64url'), 10),
        pinHash: await bcrypt.hash(pin, 10),
        pinOnly: true,
        role: 'CASHIER',
        branchId,
        tenantMemberships: { create: { tenantId: req.user.tenantId, role: 'MEMBER', staffRole: 'CASHIER' } },
      },
      select: { id: true, name: true, branchId: true, role: true, pinOnly: true, createdAt: true },
    });
    auditService.safeLog(auditService.eventTypes.USER_CREATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: user.id,
      action: 'CREATE_CASHIER',
      newValues: { name: user.name, branchId, role: 'CASHIER', pinOnly: true },
      description: `Cashier added: ${user.name} (${branchId})`,
    });
    res.status(201).json({
      message: 'Cashier added',
      user,
      // Only handed back when generated; it cannot be read again.
      temporaryPin: supplied === undefined || supplied === '' ? pin : undefined,
    });
  } catch (error) {
    console.error('Error adding cashier:', error);
    res.status(500).json({ error: 'Failed to add the cashier' });
  }
});

/** A PIN-only cashier the caller may manage, or an error response already sent. */
async function managedCashier(req, res) {
  const managed = await findManagedUser(req.params.id, req.user.tenantId);
  if (managed.error) {
    res.status(managed.status).json({ error: managed.error, code: managed.code });
    return null;
  }
  const person = managed.user;
  if (!person.pinOnly || !cashierBranchAllowed(req, person.branchId)) {
    res.status(404).json({ error: 'Cashier not found', code: 'USER_NOT_FOUND' });
    return null;
  }
  return person;
}

// The cashiers a manager looks after (a Manager sees their own branch only).
router.get('/cashiers', authenticateToken, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const rows = await prisma.tenantMembership.findMany({
      where: {
        tenantId: req.user.tenantId,
        isActive: true,
        user: { pinOnly: true, ...(req.user.role === 'MANAGER' ? { branchId: req.user.branchId } : {}) },
      },
      select: { user: { select: { id: true, name: true, branchId: true, isActive: true, lastLoginAt: true, createdAt: true } } },
    });
    const ids = rows.map((r) => r.user.id);
    const recent = ids.length
      ? await prisma.pinLoginAttempt.findMany({
          where: { userId: { in: ids }, createdAt: { gte: new Date(Date.now() - PIN_WINDOW_MS) } },
          select: { userId: true },
        })
      : [];
    const failed = new Map();
    recent.forEach((a) => failed.set(a.userId, (failed.get(a.userId) || 0) + 1));
    const list = rows
      .map((r) => ({ ...r.user, pinOnly: true, role: 'CASHIER', locked: (failed.get(r.user.id) || 0) >= PIN_USER_LIMIT }))
      .sort((a, b) => Number(b.isActive) - Number(a.isActive) || String(a.name || '').localeCompare(String(b.name || '')));
    res.json(list);
  } catch (error) {
    console.error('Error listing cashiers:', error);
    res.status(500).json({ error: 'Failed to list cashiers' });
  }
});

router.post('/cashiers/:id/activate', authenticateToken, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const person = await managedCashier(req, res);
    if (!person) return;
    await prisma.user.update({ where: { id: person.id }, data: { isActive: true } });
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: person.id,
      action: 'ACTIVATE_CASHIER',
      description: `Cashier ${person.name} reactivated`,
      riskLevel: 'MEDIUM',
    });
    res.json({ message: 'Cashier reactivated.' });
  } catch (error) {
    console.error('Error reactivating cashier:', error);
    res.status(500).json({ error: 'Failed to reactivate the cashier' });
  }
});

router.post('/cashiers/:id/pin', authenticateToken, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const person = await managedCashier(req, res);
    if (!person) return;
    const supplied = req.body?.pin;
    const pin = supplied === undefined || supplied === '' ? newSignInPin() : supplied;
    const pinProblems = checkSignInPin(pin);
    if (pinProblems.length) return res.status(400).json({ error: pinProblems[0], code: 'WEAK_PIN' });
    if (person.pinHash && (await bcrypt.compare(pin, person.pinHash))) {
      return res.status(400).json({ error: 'Choose a PIN that is different from the current one.', code: 'WEAK_PIN' });
    }
    // A new PIN ends every sign-in the old one made and clears the lock.
    await prisma.user.update({
      where: { id: person.id },
      data: { pinHash: await bcrypt.hash(pin, 10), tokenVersion: { increment: 1 } },
    });
    await clearAttempts(person.id);
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: person.id,
      action: 'RESET_CASHIER_PIN',
      description: `Sign-in PIN reset for cashier ${person.name}`,
      riskLevel: 'MEDIUM',
    });
    res.json({ message: 'PIN set successfully', temporaryPin: supplied === undefined || supplied === '' ? pin : undefined });
  } catch (error) {
    console.error('Error resetting cashier PIN:', error);
    res.status(500).json({ error: 'Failed to set the PIN' });
  }
});

router.post('/cashiers/:id/deactivate', authenticateToken, requireRole('ADMIN', 'MANAGER'), async (req, res) => {
  try {
    const person = await managedCashier(req, res);
    if (!person) return;
    await prisma.user.update({ where: { id: person.id }, data: { isActive: false, tokenVersion: { increment: 1 } } });
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: person.id,
      action: 'DEACTIVATE_CASHIER',
      description: `Cashier ${person.name} deactivated`,
      riskLevel: 'MEDIUM',
    });
    res.json({ message: 'Cashier deactivated. Their sign-ins have ended.' });
  } catch (error) {
    console.error('Error deactivating cashier:', error);
    res.status(500).json({ error: 'Failed to deactivate the cashier' });
  }
});

// Enhanced login with session management
router.post('/login', loginLimiter, async (req, res) => {
  try {
    const { email, password, rememberMe = false } = req.body;

    // Validate input
    if (!email || !password) {
      return res.status(400).json({
        error: 'Email and password are required',
        code: 'MISSING_CREDENTIALS'
      });
    }

    // Find user
    // Accounts created through invitations are stored lower-cased; accept the
    // address however the person types it.
    const user =
      (typeof email === 'string' && (await prisma.user.findUnique({ where: { email } }))) ||
      (typeof email === 'string' && email !== email.toLowerCase()
        ? await prisma.user.findUnique({ where: { email: email.toLowerCase() } })
        : null);

    // The password is always checked (against a dummy hash when the email is
    // unknown), and only a person who has proved it learns that the account is
    // switched off. Before this, an unknown email answered at once with one
    // message and a deactivated account with another, before any password.
    // A PIN-only cashier has no password to give: same answer as a wrong one.
    const isMatch =
      typeof password === 'string' && (await bcrypt.compare(password, user ? user.password : DUMMY_HASH)) && !(user && user.pinOnly);

    if (!user || !isMatch) {
      if (user) {
        safeAuditAuth(user.id, false, {
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          errorMessage: 'Invalid password',
        });
      }
      return res.status(400).json({
        error: 'Invalid email or password',
        code: 'INVALID_CREDENTIALS'
      });
    }

    // Check if user is active
    if (!user.isActive) {
      return res.status(403).json({
        error: 'Account is deactivated',
        code: 'ACCOUNT_DEACTIVATED'
      });
    }
    
    // Workspace check, AFTER the credentials are proven (so it cannot be used
    // to probe which emails exist). A person whose company is suspended, or
    // whose company workspace is not available yet, gets a clear refusal and no
    // token; platform owners have no workspace and are let through.
    const account = await getAccountContext(user.id);
    if (!account.platform && !account.workspace.ok) {
      safeAuditAuth(user.id, false, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        errorMessage: `Workspace unavailable: ${account.workspace.code}`,
      });
      return res.status(403).json({ error: account.workspace.message, code: account.workspace.code });
    }

    // Second step, only once the password has been proved.
    const mfa = await enabledMfa(user.id);
    if (mfa) {
      const otp = req.body.otp;
      if (!otp) {
        res.locals.mfaPrompt = true;
        return res.status(400).json({ error: 'Enter the code from your authenticator app.', code: 'MFA_REQUIRED' });
      }
      if (!(await consumeCode(mfa, otp))) {
        safeAuditAuth(user.id, false, { ipAddress: req.ip, userAgent: req.headers['user-agent'], loginMethod: 'totp' });
        return res.status(400).json({ error: 'That code is not right.', code: 'MFA_INVALID' });
      }
    }

    const { token, sessionId, expiresIn } = await issueToken(user, rememberMe);
    // The role this person holds in the business they signed in to.
    const roleHere = roleFromDecision(account.decision, user.role);
    
    // Update last login
    await prisma.user.update({
      where: { id: user.id },
      data: { lastLoginAt: new Date() }
    });

    safeAuditAuth(user.id, true, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      sessionId,
      userRole: roleHere,
      loginMethod: 'password',
      rememberMe,
    });

    res.json({
      message: 'Login successful',
      token,
      sessionId,
      expiresIn,
      user: {
        id: user.id,
        email: user.email,
        name: user.name,
        role: roleHere,
        isOwner: account.decision.ok && account.decision.membership.role === 'OWNER',
        permissions: await getEffectivePermissions(roleHere, account.decision.ok ? account.decision.tenantId : null),
        platform: account.platform,
        tenant: account.tenant,
      }
    });
  } catch (error) {
    console.error('Error during login:', error);
    res.status(500).json({ 
      error: 'Failed to login',
      code: 'LOGIN_ERROR'
    });
  }
});

// Update user profile
router.put('/profile', authenticateAccount, async (req, res) => {
  try {
    const { name, email } = req.body;
    
    const user = await prisma.user.update({
      where: { id: req.user.userId },
      data: {
        name,
        email
      },
      select: {
        id: true,
        email: true,
        name: true,
        role: true,
        updatedAt: true
      }
    });
    
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: user.id,
      action: 'UPDATE_PROFILE',
      newValues: { name: user.name, email: user.email },
      description: `Profile updated: ${user.email}`,
    });

    res.json({
      message: 'Profile updated successfully',
      user
    });
  } catch (error) {
    console.error('Error updating profile:', error);
    res.status(500).json({ error: 'Failed to update profile' });
  }
});

// Change password
router.put('/change-password', authenticateAccount, passwordChangeLimiter, async (req, res) => {
  try {
    const { currentPassword, newPassword } = req.body;
    
    if (!currentPassword || !newPassword) {
      return res.status(400).json({ error: 'Current password and new password are required' });
    }

    // Get current user
    const user = await prisma.user.findUnique({
      where: { id: req.user.userId }
    });
    
    // Verify current password
    const isMatch = typeof currentPassword === 'string' && (await bcrypt.compare(currentPassword, user.password));
    if (!isMatch) {
      return res.status(400).json({ error: 'Current password is incorrect' });
    }
    if (rejectWeakPassword(res, newPassword, user.email)) return;
    if (newPassword === currentPassword) {
      return res.status(400).json({ error: 'Choose a password you have not used just now.', code: 'WEAK_PASSWORD' });
    }
    
    // Hash new password
    const hashedNewPassword = await bcrypt.hash(newPassword, 10);
    
    // Update password; bumping the version signs out every existing token.
    const updatedUser = await prisma.user.update({
      where: { id: req.user.userId },
      data: {
        password: hashedNewPassword,
        tokenVersion: { increment: 1 }
      }
    });
    
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: req.user.userId,
      action: 'CHANGE_PASSWORD',
      description: 'Password changed',
    });

    const { token, sessionId } = await issueToken(updatedUser);
    res.json({ message: 'Password changed successfully', token, sessionId });
  } catch (error) {
    console.error('Error changing password:', error);
    res.status(500).json({ error: 'Failed to change password' });
  }
});

// Enhanced logout with session management
router.post('/logout', authenticateAccount, async (req, res) => {
  try {
    if (req.user.sid) {
      await revokeSession(req.user.sid, req.user.userId, req.user.exp && new Date(req.user.exp * 1000));
      sessionManager.removeSession(req.user.sid);
    } else {
      // A token from before per-session sign-out: end all of this person's sign-ins.
      await prisma.user.update({ where: { id: req.user.userId }, data: { tokenVersion: { increment: 1 } } });
    }

    auditService.safeLog(auditService.eventTypes.USER_LOGOUT, {
      ...auditService.contextFromReq(req),
      description: 'User logged out',
    });

    res.json({
      message: 'Logout successful',
      code: 'LOGOUT_SUCCESS'
    });
  } catch (error) {
    console.error('Error during logout:', error);
    res.status(500).json({ 
      error: 'Failed to logout',
      code: 'LOGOUT_ERROR'
    });
  }
});

// Get active sessions (own sessions or admin can see all)
router.get('/sessions', authenticateToken, async (req, res) => {
  try {
    let sessions;
    
    if (req.user.role === 'ADMIN') {
      const mine = await companyUserIds(req.user.tenantId);
      sessions = Array.from(sessionManager.activeSessions.entries())
        .filter(([, session]) => mine.has(session.userId))
        .map(([sessionId, session]) => ({
          sessionId,
          userId: session.userId,
          createdAt: session.createdAt,
          expiresAt: session.expiresAt,
          lastActivity: session.lastActivity
        }));
    } else {
      // Users can only see their own sessions
      sessions = sessionManager.getUserSessions(req.user.userId);
    }
    
    res.json({ sessions });
  } catch (error) {
    console.error('Error fetching sessions:', error);
    res.status(500).json({ 
      error: 'Failed to fetch sessions',
      code: 'SESSIONS_FETCH_ERROR'
    });
  }
});

// Terminate specific session (own session or admin can terminate any)
router.delete('/sessions/:sessionId', authenticateToken, async (req, res) => {
  try {
    const { sessionId } = req.params;
    const session = sessionManager.activeSessions.get(sessionId);
    
    if (!session) {
      return res.status(404).json({ 
        error: 'Session not found',
        code: 'SESSION_NOT_FOUND'
      });
    }
    
    // Check permissions
    const allowed = session.userId === req.user.userId
      || (req.user.role === 'ADMIN' && (await companyUserIds(req.user.tenantId)).has(session.userId));
    if (!allowed) {
      return res.status(403).json({ 
        error: 'Cannot terminate another user\'s session',
        code: 'INSUFFICIENT_PERMISSION'
      });
    }
    
    await revokeSession(sessionId, session.userId, session.expiresAt);
    sessionManager.removeSession(sessionId);
    
    res.json({
      message: 'Session terminated successfully',
      code: 'SESSION_TERMINATED'
    });
  } catch (error) {
    console.error('Error terminating session:', error);
    res.status(500).json({ 
      error: 'Failed to terminate session',
      code: 'SESSION_TERMINATE_ERROR'
    });
  }
});

// Validate current session
router.get('/validate-session', authenticateToken, (req, res) => {
  try {
    const sessionId = req.headers['x-session-id'];
    
    if (sessionId && sessionManager.validateSession(sessionId)) {
      res.json({
        valid: true,
        user: {
          id: req.user.userId,
          email: req.user.email,
          role: req.user.role,
          permissions: req.user.permissions
        }
      });
    } else {
      res.status(401).json({
        valid: false,
        error: 'Session expired or invalid',
        code: 'SESSION_INVALID'
      });
    }
  } catch (error) {
    console.error('Error validating session:', error);
    res.status(500).json({ 
      error: 'Failed to validate session',
      code: 'SESSION_VALIDATION_ERROR'
    });
  }
});

// Check user permissions
router.get('/permissions', authenticateToken, (req, res) => {
  res.json({
    role: req.user.role,
    permissions: req.user.permissions || []
  });
});

// Get a specific user (Admin only) — placed after all fixed-path routes above
// so this wildcard segment can never shadow /profile, /sessions, etc.
router.get('/:id', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const membership = await prisma.tenantMembership.findFirst({
      where: { userId: req.params.id, tenantId: req.user.tenantId, isActive: true },
      include: {
        user: {
          select: {
            id: true,
            email: true,
            name: true,
            role: true,
            isActive: true,
            lastLoginAt: true,
            createdAt: true,
            updatedAt: true,
          },
        },
      },
    });

    if (!membership) {
      return res.status(404).json({ error: 'User not found' });
    }

    res.json({ ...membership.user, role: roleOf(membership, membership.user.role), isOwner: membership.role === 'OWNER' });
  } catch (error) {
    console.error('Error fetching user:', error);
    res.status(500).json({ error: 'Failed to fetch user' });
  }
});

// Admin: update another user's role, active status, or name — the
// disable/activate and permission-management (role-based) lifecycle.
router.put('/:id', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    const { role, isActive, name } = req.body;

    if (role !== undefined && !VALID_ROLES.includes(role)) {
      return res.status(400).json({ error: `Invalid role: ${role}` });
    }

    // A role belongs to the person's membership of THIS company, so changing it
    // (or removing them from it) is safe even when they also work elsewhere.
    // Their name is part of the shared sign-in and stays off limits then.
    const target = await findStaffTarget(id, req.user.tenantId);
    if (target.error) {
      return res.status(target.status).json({ error: target.error, code: target.code });
    }
    const { user: existing, membership, shared } = target;
    const targetIsOwner = membership.role === 'OWNER';
    const existingRole = roleOf(membership, existing.role);

    if (existing.pinOnly && role !== undefined && role !== 'CASHIER') {
      return res.status(400).json({ error: 'A PIN-only cashier can only be a cashier.', code: 'PIN_ONLY_ROLE' });
    }

    if (targetIsOwner && req.user.tenantRole !== 'OWNER') {
      return res.status(403).json({ error: 'Only an owner can change an owner.', code: 'OWNER_PROTECTED' });
    }
    if (id === req.user.userId && isActive === false) {
      return res.status(400).json({ error: 'You cannot deactivate your own account' });
    }
    if (targetIsOwner && role !== undefined && role !== 'ADMIN') {
      return res.status(409).json({
        error: 'An owner always works as an administrator. Remove their ownership first.',
        code: 'OWNER_ROLE_FIXED',
      });
    }
    if (name !== undefined && shared) {
      return res.status(403).json({
        error: 'This person belongs to more than one company, so only they can change their name.',
        code: 'SHARED_IDENTITY',
      });
    }

    const membershipData = {};
    const userData = {};
    if (role !== undefined) {
      membershipData.staffRole = role;
      if (!targetIsOwner) membershipData.role = role === 'ADMIN' ? 'TENANT_ADMIN' : 'MEMBER';
      // Keep the account-level role in step only while this is the person's one company.
      if (!shared) userData.role = role;
    }
    if (isActive !== undefined) {
      if (shared) {
        // Another company still relies on this sign-in: only take them out of THIS one.
        membershipData.isActive = isActive;
      } else {
        userData.isActive = isActive;
        // So that reactivating later does not revive old tokens.
        if (isActive === false) userData.tokenVersion = { increment: 1 };
      }
    }
    if (name !== undefined) userData.name = name;

    let user;
    let ownerRefused = false;
    await prisma.$transaction(async (tx) => {
      if (targetIsOwner && isActive === false) {
        // Lock this company's owners so two people cannot remove the last two at once.
        await tx.$queryRaw`SELECT id FROM tenant_memberships WHERE "tenantId" = ${req.user.tenantId} AND role = 'OWNER' FOR UPDATE`;
        if ((await countOwners(tx, req.user.tenantId)) <= 1) {
          ownerRefused = true;
          return;
        }
      }
      if (Object.keys(membershipData).length) {
        await tx.tenantMembership.update({ where: { id: membership.id }, data: membershipData });
      }
      user = await tx.user.update({
        where: { id },
        data: userData,
        select: { id: true, email: true, name: true, role: true, isActive: true, updatedAt: true },
      });
      // Owners are told whenever Admin or Auditor access is given.
      if (role !== undefined && role !== existingRole && ['ADMIN', 'AUDITOR'].includes(role)) {
        await staffInvitations.queueAccessNotice(tx, { tenantId: req.user.tenantId, granteeId: id, granteeName: user.name, role, grantedById: req.user.userId, via: 'role' });
      }
    });
    if (ownerRefused) {
      return res.status(409).json({
        error: 'Every company needs at least one active owner. Make someone else an owner first.',
        code: 'LAST_OWNER',
      });
    }
    // What the caller sees is the person's role in this company.
    user = {
      ...user,
      role: role !== undefined ? role : existingRole,
      isActive: isActive !== undefined ? isActive : existing.isActive,
    };

    if (isActive === false && !shared) {
      // authenticateToken already blocks a deactivated user on their next
      // request via the isActive DB check — this just keeps the in-memory
      // sessions list from showing stale "active" entries for them.
      for (const s of sessionManager.getUserSessions(id)) {
        sessionManager.removeSession(s.sessionId);
      }
    }

    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: user.id,
      action: 'ADMIN_UPDATE',
      oldValues: { role: existingRole, isActive: existing.isActive, name: existing.name },
      newValues: { role: user.role, isActive: user.isActive, name: user.name },
      description: `User ${user.email} updated by admin (role=${user.role}, isActive=${user.isActive})`,
      riskLevel: isActive === false ? 'MEDIUM' : 'LOW',
    });

    res.json({ message: 'User updated successfully', user });
  } catch (error) {
    console.error('Error updating user:', error);
    res.status(500).json({ error: 'Failed to update user' });
  }
});

/**
 * POST /api/users/:id/ownership  { owner: true | false }
 *
 * Grants or removes ownership of the company. Only an owner may do this, and a
 * company can never be left without one. Owners always work as administrators.
 */
router.post('/:id/ownership', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    if (req.user.tenantRole !== 'OWNER') {
      return res.status(403).json({ error: 'Only an owner can grant or remove ownership.', code: 'OWNER_ONLY' });
    }
    const { owner } = req.body || {};
    if (typeof owner !== 'boolean') {
      return res.status(400).json({ error: 'owner must be true or false', code: 'INVALID_INPUT' });
    }
    const target = await findStaffTarget(req.params.id, req.user.tenantId);
    if (target.error) return res.status(target.status).json({ error: target.error, code: target.code });
    const { user: person, membership } = target;
    if (!person.isActive) {
      return res.status(400).json({ error: 'This account is deactivated.', code: 'ACCOUNT_DEACTIVATED' });
    }
    if (person.pinOnly) {
      return res.status(400).json({ error: 'A PIN-only cashier cannot be an owner.', code: 'PIN_ONLY_ROLE' });
    }

    let refused = false;
    await prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM tenant_memberships WHERE "tenantId" = ${req.user.tenantId} AND role = 'OWNER' FOR UPDATE`;
      if (owner) {
        await tx.tenantMembership.update({ where: { id: membership.id }, data: { role: 'OWNER', staffRole: 'ADMIN' } });
        if (membership.role !== 'OWNER') {
          await staffInvitations.queueAccessNotice(tx, { tenantId: req.user.tenantId, granteeId: person.id, granteeName: person.name, role: 'OWNER', grantedById: req.user.userId, via: 'ownership' });
        }
      } else if (membership.role === 'OWNER') {
        if ((await countOwners(tx, req.user.tenantId)) <= 1) {
          refused = true;
          return;
        }
        await tx.tenantMembership.update({ where: { id: membership.id }, data: { role: 'TENANT_ADMIN', staffRole: 'ADMIN' } });
      }
    });
    if (refused) {
      return res.status(409).json({
        error: 'Every company needs at least one owner. Make someone else an owner first.',
        code: 'LAST_OWNER',
      });
    }

    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: person.id,
      action: owner ? 'OWNERSHIP_GRANTED' : 'OWNERSHIP_REMOVED',
      oldValues: { isOwner: membership.role === 'OWNER' },
      newValues: { isOwner: owner },
      description: `${owner ? 'Ownership granted to' : 'Ownership removed from'} ${person.email}`,
      riskLevel: 'HIGH',
    });
    res.json({ message: owner ? 'Ownership granted' : 'Ownership removed', userId: person.id, isOwner: owner });
  } catch (error) {
    console.error('Error changing ownership:', error);
    res.status(500).json({ error: 'Failed to change ownership' });
  }
});

// Admin: reset another user's password — generates a one-time temporary
// password when the admin doesn't supply one, and invalidates their
// existing sessions so the reset actually forces re-authentication.
router.post('/:id/reset-password', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    const managed = await findManagedUser(id, req.user.tenantId);
    if (managed.error) {
      return res.status(managed.status).json({ error: managed.error, code: managed.code });
    }
    if (await isProtectedFromCaller(req, id)) {
      return res.status(403).json({ error: 'Only an owner can do this to an owner.', code: 'OWNER_PROTECTED' });
    }
    const existing = managed.user;
    if (existing.pinOnly) {
      return res.status(400).json({ error: 'This cashier signs in with a PIN. Reset the PIN instead.', code: 'PIN_ONLY' });
    }

    const suppliedPassword = req.body?.newPassword;
    const newPassword = suppliedPassword || generateTempPassword();

    if (suppliedPassword !== undefined && rejectWeakPassword(res, newPassword, existing.email)) return;

    const hashed = await bcrypt.hash(newPassword, 10);
    await prisma.user.update({ where: { id }, data: { password: hashed, tokenVersion: { increment: 1 } } });

    for (const s of sessionManager.getUserSessions(id)) {
      sessionManager.removeSession(s.sessionId);
    }

    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: id,
      action: 'ADMIN_RESET_PASSWORD',
      description: `Password reset for ${existing.email} by admin`,
      riskLevel: 'MEDIUM',
    });

    res.json({
      message: 'Password reset successfully',
      // Only handed back when the admin didn't supply their own value —
      // this is the one and only time it's readable; give it to the user now.
      temporaryPassword: suppliedPassword ? undefined : newPassword,
    });
  } catch (error) {
    console.error('Error resetting password:', error);
    res.status(500).json({ error: 'Failed to reset password' });
  }
});

/**
 * POST /api/users/:id/pin — set/reset a supervisor step-up PIN (POS Control
 * Phase 1). Mirrors /:id/reset-password: admin-only, invalidates nothing
 * else, generates a temp PIN if none supplied. The PIN itself is never
 * readable again after this response — same "only handed back once"
 * contract as reset-password's temporaryPassword.
 */
router.post('/:id/pin', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const { id } = req.params;
    const managed = await findManagedUser(id, req.user.tenantId);
    if (managed.error) {
      return res.status(managed.status).json({ error: managed.error, code: managed.code });
    }
    if (await isProtectedFromCaller(req, id)) {
      return res.status(403).json({ error: 'Only an owner can do this to an owner.', code: 'OWNER_PROTECTED' });
    }
    const existing = managed.user;
    if (existing.pinOnly) {
      return res.status(400).json({ error: 'Use the cashier PIN reset for this person.', code: 'PIN_ONLY' });
    }

    const suppliedPin = req.body?.pin;
    let newPin = suppliedPin;
    if (!newPin) {
      // Pick a random PIN that is not an easy one.
      do {
        newPin = String(crypto.randomInt(0, 10 ** MAX_PIN_LENGTH)).padStart(MAX_PIN_LENGTH, '0');
      } while (checkPin(newPin).length);
    }

    const pinProblems = checkPin(String(newPin));
    if (pinProblems.length) {
      return res.status(400).json({ error: pinProblems[0], code: 'WEAK_PIN' });
    }

    const pinHash = await bcrypt.hash(newPin, 10);
    await prisma.user.update({ where: { id }, data: { pinHash } });

    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: id,
      action: 'ADMIN_SET_PIN',
      description: `Supervisor PIN set for ${existing.email} by admin`,
      riskLevel: 'MEDIUM',
    });

    res.json({
      message: 'PIN set successfully',
      temporaryPin: suppliedPin ? undefined : newPin,
    });
  } catch (error) {
    console.error('Error setting PIN:', error);
    res.status(500).json({ error: 'Failed to set PIN' });
  }
});

/**
 * POST /api/users/:id/zra-sync — register this staff account as a ZRA
 * branch user (VSDC POST /branches/saveBrancheUser). Requires the user to
 * already have a branch assigned — bhfId is a required field on that
 * endpoint, so a user with no branch cannot be pushed.
 */
router.post('/:id/zra-sync', authenticateToken, requireRole('ADMIN'), async (req, res) => {
  try {
    const user = await prisma.user.findFirst({
      where: { id: req.params.id, ...memberOfTenant(req.user.tenantId) },
      include: { branch: { select: { bhfId: true } } },
    });
    if (!user) {
      return res.status(404).json({ error: 'User not found' });
    }
    if (!user.branch?.bhfId) {
      return res.status(400).json({
        error: 'User has no assigned branch — cannot register as a ZRA branch user (bhfId is required by the spec)',
      });
    }

    const { zraOff, OFF_MESSAGE } = require('../lib/zraMode');
    if (zraOff()) return res.status(409).json({ error: OFF_MESSAGE, code: 'ZRA_OFF' });

    const vsdcGateway = require('../lib/vsdc-gateway');
    const actor = { id: req.user?.userId, name: req.user?.name, email: req.user?.email };

    try {
      await vsdcGateway.saveBranchUser(user, actor);
    } catch (zraError) {
      return res.status(422).json({ error: zraError.message });
    }

    const updated = await prisma.user.findUnique({
      where: { id: user.id },
      select: { id: true, email: true, name: true, zraSyncedAt: true, zraSyncError: true },
    });

    auditService.safeLog(auditService.eventTypes.USER_ZRA_SYNC, {
      ...auditService.contextFromReq(req),
      entityType: 'USER',
      entityId: user.id,
      action: 'ZRA_SYNC',
      description: `User synced to ZRA as branch user: ${user.email}`,
    });

    res.json({ success: true, user: updated, message: 'User registered with ZRA' });
  } catch (error) {
    console.error('Error syncing user to ZRA:', error.message);
    res.status(500).json({ error: 'Failed to sync user to ZRA' });
  }
});

module.exports = router;

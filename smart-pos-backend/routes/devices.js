'use strict';

/**
 * Tills as devices and cashier PIN sign-in (phase 4, part A).
 *
 *  Managers (Owner, Admin, or Manager for their own branch):
 *    POST /enrolments        a one-time code to enrol a device as a till
 *    GET  /                  enrolled devices
 *    POST /:id/revoke        switch a device off (ends sessions signed in on it)
 *  The device itself:
 *    POST /enrol             trade the code for the device secret (once)
 *    GET  /me/staff          the name tiles for this till's branch
 *    POST /pin-login         a cashier signs in with name + PIN
 */
const express = require('express');
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { authenticateToken, requireRole } = require('../middleware/auth');
const { enrolLimiter, pinAddressLimiter } = require('../middleware/rateLimit');
const auditService = require('../services/auditService');
const { runAsSystem, runWithTenant } = require('../lib/tenantContext');
const { getAccountContext } = require('../lib/accountContext');
const { staffMember } = require('../lib/staff');
const { getEffectivePermissions } = require('../lib/permissions');
const { issueToken } = require('../lib/issueToken');
const { reserveAttempt } = require('../lib/pinLoginThrottle');
const {
  ENROL_TTL_MS,
  generateEnrolCode,
  normaliseCode,
  displayCode,
  generateDeviceSecret,
  hashCode,
  hashSecret,
  authenticateDevice,
} = require('../lib/tillDevice');

const router = express.Router();

const SIGN_IN_HOURS = 12;
const DUMMY_HASH = bcrypt.hashSync('not-a-real-pin', 10);
const manager = requireRole('ADMIN', 'MANAGER');

/** A Manager works within their own branch; Owners and Admins within the whole business. */
const branchAllowed = (req, branchId) => req.user.role !== 'MANAGER' || req.user.branchId === branchId;

const safeAuditAuth = (userId, success, details) =>
  Promise.resolve()
    .then(() => auditService.logUserAuth(userId, success, details))
    .catch((err) => console.warn('[devices] audit log skipped:', err.message));

const audit = (req, entityId, action, description, riskLevel = 'MEDIUM') =>
  auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
    ...auditService.contextFromReq(req),
    entityType: 'TILL_DEVICE',
    entityId,
    action,
    description,
    riskLevel,
  });

// ── Managers ────────────────────────────────────────────────────────────────

router.post('/enrolments', authenticateToken, manager, async (req, res) => {
  try {
    const { tillId } = req.body || {};
    if (typeof tillId !== 'string' || !tillId) {
      return res.status(400).json({ error: 'Choose a till.', code: 'INVALID_INPUT' });
    }
    const till = await prisma.till.findUnique({ where: { id: tillId }, include: { register: true } });
    if (!till || !till.isActive || !branchAllowed(req, till.register.branchId)) {
      return res.status(404).json({ error: 'Till not found.', code: 'TILL_NOT_FOUND' });
    }

    const code = generateEnrolCode();
    const expiresAt = new Date(Date.now() + ENROL_TTL_MS);
    // One open code per till: a new one replaces any that was never used.
    await prisma.deviceEnrolment.deleteMany({ where: { tillId, usedAt: null } });
    const enrolment = await prisma.deviceEnrolment.create({
      data: { tillId, codeHash: hashCode(code), createdById: req.user.userId, expiresAt },
    });
    audit(req, enrolment.id, 'ENROLMENT_CODE_CREATED', `Enrolment code created for till ${till.code}`);
    // The code is shown now and never again.
    res.status(201).json({ code: displayCode(code), expiresAt, till: { id: till.id, code: till.code, name: till.name } });
  } catch (error) {
    console.error('Error creating enrolment code:', error);
    res.status(500).json({ error: 'Failed to create the code' });
  }
});

// The tills a manager may enrol a device for (Admin: all, Manager: own branch).
router.get('/tills', authenticateToken, manager, async (req, res) => {
  try {
    const tills = await prisma.till.findMany({ where: { isActive: true }, include: { register: true }, orderBy: { code: 'asc' } });
    res.json(
      tills
        .filter((t) => t.register.isActive && branchAllowed(req, t.register.branchId))
        .map((t) => ({ id: t.id, code: t.code, name: t.name, registerName: t.register.name, branchId: t.register.branchId }))
    );
  } catch (error) {
    console.error('Error listing tills:', error);
    res.status(500).json({ error: 'Failed to list tills' });
  }
});

router.get('/', authenticateToken, manager, async (req, res) => {
  try {
    const devices = await prisma.tillDevice.findMany({
      include: { till: { include: { register: true } } },
      orderBy: { enrolledAt: 'desc' },
    });
    res.json(
      devices
        .filter((d) => branchAllowed(req, d.till.register.branchId))
        .map((d) => ({
          id: d.id,
          name: d.name,
          till: { id: d.till.id, code: d.till.code, name: d.till.name },
          branchId: d.till.register.branchId,
          enrolledAt: d.enrolledAt,
          lastSeenAt: d.lastSeenAt,
          revokedAt: d.revokedAt,
        }))
    );
  } catch (error) {
    console.error('Error listing devices:', error);
    res.status(500).json({ error: 'Failed to list devices' });
  }
});

router.post('/:id/revoke', authenticateToken, manager, async (req, res) => {
  try {
    const device = await prisma.tillDevice.findUnique({ where: { id: req.params.id }, include: { till: { include: { register: true } } } });
    if (!device || !branchAllowed(req, device.till.register.branchId)) {
      return res.status(404).json({ error: 'Device not found.', code: 'DEVICE_NOT_FOUND' });
    }
    if (!device.revokedAt) {
      await prisma.tillDevice.update({ where: { id: device.id }, data: { revokedAt: new Date(), revokedById: req.user.userId } });
    }
    audit(req, device.id, 'DEVICE_REVOKED', `Device ${device.name} (till ${device.till.code}) revoked`, 'HIGH');
    res.json({ message: 'Device revoked. Everyone signed in on it is signed out.' });
  } catch (error) {
    console.error('Error revoking device:', error);
    res.status(500).json({ error: 'Failed to revoke the device' });
  }
});

// ── The device ──────────────────────────────────────────────────────────────

router.post('/enrol', enrolLimiter, async (req, res) => {
  const refuse = () => {
    res.status(400).json({ error: 'That code is not valid or has expired.', code: 'ENROL_CODE_INVALID' });
  };
  try {
    const code = normaliseCode(req.body && req.body.code);
    if (!code) return refuse();

    // The code is looked up across businesses (the device does not know which it is yet).
    const claimed = await runAsSystem('device enrolment', async () => {
      const found = await prisma.deviceEnrolment.findUnique({
        where: { codeHash: hashCode(code) },
        include: { till: { include: { register: true } } },
      });
      if (!found || found.usedAt || found.expiresAt <= new Date()) return null;
      // Claim it atomically: of two simultaneous tries only one wins.
      const won = await prisma.deviceEnrolment.updateMany({ where: { id: found.id, usedAt: null }, data: { usedAt: new Date() } });
      return won.count === 1 ? found : null;
    });
    if (!claimed || !claimed.till.isActive || !claimed.till.register.isActive) return refuse();

    const secret = generateDeviceSecret();
    const name = typeof req.body.name === 'string' && req.body.name.trim() ? req.body.name.trim().slice(0, 60) : claimed.till.name;
    const device = await runWithTenant(claimed.tenantId, () =>
      prisma.tillDevice.create({
        data: { tillId: claimed.tillId, name, secretHash: hashSecret(secret), enrolledById: claimed.createdById },
      })
    );
    auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
      userId: claimed.createdById,
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      entityType: 'TILL_DEVICE',
      entityId: device.id,
      action: 'DEVICE_ENROLLED',
      description: `Device ${name} enrolled as till ${claimed.till.code}`,
      riskLevel: 'MEDIUM',
    });
    // The secret is handed over now and never again.
    res.status(201).json({
      deviceSecret: secret,
      device: { id: device.id, name, till: { id: claimed.till.id, code: claimed.till.code, name: claimed.till.name }, branchId: claimed.till.register.branchId },
    });
  } catch (error) {
    console.error('Error enrolling device:', error);
    res.status(500).json({ error: 'Failed to enrol the device' });
  }
});

router.get('/me/staff', authenticateDevice, async (req, res) => {
  try {
    if (!req.device.lastSeenAt || Date.now() - new Date(req.device.lastSeenAt).getTime() > 60 * 1000) {
      await prisma.tillDevice.update({ where: { id: req.device.id }, data: { lastSeenAt: new Date() } }).catch(() => {});
    }
    const rows = await prisma.tenantMembership.findMany({
      where: {
        tenantId: req.device.tenantId,
        isActive: true,
        staffRole: 'CASHIER',
        user: { isActive: true, pinOnly: true, branchId: req.device.branchId, pinHash: { not: null } },
      },
      select: { user: { select: { id: true, name: true } } },
    });
    const staff = rows
      .map((r) => ({ id: r.user.id, name: r.user.name }))
      .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
    res.json({ device: { id: req.device.id, name: req.device.name, tillName: req.device.tillName, branchId: req.device.branchId }, staff });
  } catch (error) {
    console.error('Error listing till staff:', error);
    res.status(500).json({ error: 'Failed to list staff' });
  }
});

router.post('/pin-login', pinAddressLimiter, authenticateDevice, async (req, res) => {
  const wrong = () => {
    res.locals.pinFailed = true;
    return res.status(400).json({ error: 'That PIN is not right.', code: 'INVALID_PIN' });
  };
  try {
    const { userId, pin } = req.body || {};
    if (typeof userId !== 'string' || !userId || userId.length > 64 || typeof pin !== 'string' || !/^\d{6}$/.test(pin)) {
      return wrong();
    }

    // Counted before anything is checked; forgotten only if the PIN is right.
    let attempt;
    try {
      attempt = await reserveAttempt({ deviceId: req.device.id, userId });
    } catch (error) {
      if (error.code === 'PIN_LOCKED') {
        res.set('Retry-After', String(error.retryAfter));
        res.locals.pinFailed = true;
        auditService.safeLog(auditService.eventTypes.PERMISSION_DENIED, {
          userId: null,
          ipAddress: req.ip,
          userAgent: req.headers['user-agent'],
          entityType: 'TILL_DEVICE',
          entityId: req.device.id,
          action: 'PIN_LOCKED',
          description: `PIN sign-in locked on device ${req.device.name}`,
          riskLevel: 'HIGH',
        });
        return res.status(429).json({ error: error.message, code: 'PIN_LOCKED' });
      }
      throw error;
    }

    const member = await staffMember(prisma, userId, req.device.tenantId);
    const eligible =
      member &&
      member.isActive &&
      member.pinOnly &&
      member.pinHash &&
      member.role === 'CASHIER' &&
      member.branchId === req.device.branchId;
    // Always one comparison, so a real name and an invented one take the same time.
    const pinMatches = await bcrypt.compare(pin, eligible ? member.pinHash : DUMMY_HASH);

    let account = null;
    if (eligible && pinMatches) {
      account = await getAccountContext(member.id);
      if (!account.workspace.ok || account.decision.tenantId !== req.device.tenantId) account = null;
    }
    if (!account) {
      safeAuditAuth(eligible ? member.id : null, false, {
        ipAddress: req.ip,
        userAgent: req.headers['user-agent'],
        errorMessage: `Wrong PIN on device ${req.device.name}`,
        loginMethod: 'pin',
      });
      return wrong();
    }

    await attempt.release();
    const { token, sessionId, expiresIn } = await issueToken(member, false, { deviceId: req.device.id, hours: SIGN_IN_HOURS });
    await prisma.user.update({ where: { id: member.id }, data: { lastLoginAt: new Date() } });
    safeAuditAuth(member.id, true, {
      ipAddress: req.ip,
      userAgent: req.headers['user-agent'],
      sessionId,
      loginMethod: 'pin',
    });
    res.json({
      message: 'Login successful',
      token,
      sessionId,
      expiresIn,
      user: {
        id: member.id,
        email: null,
        name: member.name,
        role: 'CASHIER',
        isOwner: false,
        pinOnly: true,
        branchId: member.branchId,
        permissions: await getEffectivePermissions('CASHIER', req.device.tenantId),
        platform: null,
        tenant: account.tenant,
      },
      device: { id: req.device.id, tillId: req.device.tillId, branchId: req.device.branchId },
    });
  } catch (error) {
    console.error('PIN sign-in failed:', error);
    res.status(500).json({ error: 'Sign-in failed' });
  }
});

module.exports = router;

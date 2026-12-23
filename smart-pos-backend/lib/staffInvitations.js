'use strict';

/**
 * Staff invitations by email (Admin, Manager, Supervisor, Viewer, Auditor).
 * Cashiers are not invited: a manager adds them with a name and PIN.
 *
 * Who may invite whom (a fixed security rule, not a setting):
 *   Owner  -> Admin, Manager, Supervisor, Viewer, Auditor
 *   Admin  -> Manager, Supervisor, Viewer, Auditor
 *   anyone else -> nobody
 *
 * The link is made when the email is sent (or, while email is off, shown once to the
 * inviter), only its SHA-256 is stored, it works once and lasts 72 hours. Resending
 * replaces the stored hash, so only the newest link works. Every public failure gives
 * the same answer, so the link and the form cannot be used to learn who has an account.
 */
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const prisma = require('./prisma');
const { runAsSystem, runWithTenant } = require('./tenantContext');
const { INVITE_TTL_MS, generateInviteToken, hashToken, isWellFormedToken } = require('./platformTokens');
const { checkPassword } = require('./passwordPolicy');
const { roleOf } = require('./staff');
const mailer = require('./mailer');
const auditService = require('../services/auditService');

class StaffInviteError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.name = 'StaffInviteError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const ROLE_LABELS = { ADMIN: 'Administrator', MANAGER: 'Manager', SUPERVISOR: 'Supervisor', VIEWER: 'Viewer', AUDITOR: 'Auditor' };
const AUDITOR_DEFAULT_DAYS = 90;
const AUDITOR_MAX_DAYS = 365;
const DAY_MS = 24 * 60 * 60 * 1000;
const LIMITS = { perInviterPerHour: 10, perBusinessPerDay: 50, pendingPerBusiness: 100, resendCooldownMs: 60 * 1000 };
const EMAIL_PATTERN = /^[^\s@]{1,64}@[^\s@]+\.[^\s@]{2,}$/;

const INVALID_LINK = () =>
  new StaffInviteError(400, 'INVITATION_INVALID', 'This invitation link is invalid or has expired. Ask the person who invited you to send a new one.');

/** Roles a person may invite, given whether they are an Owner and the role they work as. */
function invitableRoles({ isOwner, role }) {
  if (isOwner) return ['ADMIN', 'MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR'];
  if (role === 'ADMIN') return ['MANAGER', 'SUPERVISOR', 'VIEWER', 'AUDITOR'];
  return [];
}

const actorFacts = (req) => ({
  userId: req.user.userId,
  tenantId: req.user.tenantId,
  isOwner: req.user.tenantRole === 'OWNER',
  role: req.user.role,
});

/** Is the person who sent this still an active member allowed to invite that role? (checked again on send and accept) */
async function inviterStillAllowed(db, inv) {
  const m = await db.tenantMembership.findFirst({
    where: { userId: inv.invitedById, tenantId: inv.tenantId, isActive: true, user: { isActive: true } },
    select: { role: true, staffRole: true, endsAt: true, user: { select: { role: true } } },
  });
  if (!m || (m.endsAt && m.endsAt <= new Date())) return false;
  const role = roleOf(m, m.user.role);
  return invitableRoles({ isOwner: m.role === 'OWNER', role }).includes(inv.staffRole);
}

const liveWhere = (now) => ({ usedAt: null, revokedAt: null, OR: [{ expiresAt: null }, { expiresAt: { gt: now } }] });

function statusOf(inv, outbox, now = new Date()) {
  if (inv.usedAt) return 'ACCEPTED';
  if (inv.revokedAt) return 'REVOKED';
  if (inv.expiresAt && inv.expiresAt <= now) return 'EXPIRED';
  if (inv.sentAt && inv.tokenHash) return 'SENT';
  if (outbox && outbox.status === 'FAILED') return 'FAILED';
  return 'WAITING';
}

/** Makes (or replaces) the link for an invitation. Returns the plaintext token once. */
async function mintLink(db, inv) {
  const token = generateInviteToken();
  const expiresAt = new Date(Date.now() + INVITE_TTL_MS);
  await db.staffInvitation.update({ where: { id: inv.id }, data: { tokenHash: hashToken(token), expiresAt, sentAt: new Date() } });
  return { token, expiresAt };
}

const audit = (actor, entityId, action, description, newValues) =>
  auditService.safeLog(auditService.eventTypes.USER_UPDATE, {
    userId: actor.userId,
    entityType: 'STAFF_INVITATION',
    entityId,
    action,
    description,
    newValues,
    riskLevel: 'MEDIUM',
    ...(actor.ctx || {}),
  });

// ---------------------------------------------------------------- create / list / resend / revoke

async function createInvitation(req, { email, role, branchId, accessEndsAt }) {
  const actor = { ...actorFacts(req), ctx: auditService.contextFromReq(req) };
  const allowed = invitableRoles(actor);
  const address = String(email || '').trim().toLowerCase();
  if (!EMAIL_PATTERN.test(address) || address.length > 254) {
    throw new StaffInviteError(400, 'VALIDATION_FAILED', 'Enter a valid email address.', { email: 'Enter a valid email address.' });
  }
  if (!allowed.length) throw new StaffInviteError(403, 'INVITE_NOT_ALLOWED', 'You cannot invite staff.');
  if (!allowed.includes(role)) {
    throw new StaffInviteError(403, 'ROLE_NOT_ALLOWED', 'You cannot invite someone to that role.');
  }
  let branch = null;
  if (branchId) {
    const found = await prisma.branch.findFirst({ where: { code: String(branchId) }, select: { code: true } });
    if (!found) throw new StaffInviteError(400, 'VALIDATION_FAILED', 'Choose a branch of this business.', { branchId: 'Unknown branch.' });
    branch = found.code;
  }
  let endsAt = null;
  if (role === 'AUDITOR') {
    endsAt = accessEndsAt ? new Date(accessEndsAt) : new Date(Date.now() + AUDITOR_DEFAULT_DAYS * DAY_MS);
    const ms = endsAt.getTime() - Date.now();
    if (Number.isNaN(ms) || ms <= 0 || ms > AUDITOR_MAX_DAYS * DAY_MS) {
      throw new StaffInviteError(400, 'VALIDATION_FAILED', `An auditor's access must end within ${AUDITOR_MAX_DAYS} days.`, { accessEndsAt: 'Choose a date in the next year.' });
    }
  }

  const emailOn = mailer.readConfig().enabled;
  const now = new Date();
  const result = await prisma.$transaction(async (tx) => {
    const member = await tx.tenantMembership.findFirst({
      where: { tenantId: actor.tenantId, isActive: true, user: { email: { equals: address, mode: 'insensitive' }, isActive: true } },
      select: { id: true },
    });
    if (member) throw new StaffInviteError(409, 'ALREADY_MEMBER', 'This person already works in this business.');

    const [byInviter, byBusiness, pending] = await Promise.all([
      tx.staffInvitation.count({ where: { tenantId: actor.tenantId, invitedById: actor.userId, createdAt: { gt: new Date(now.getTime() - 60 * 60 * 1000) } } }),
      tx.staffInvitation.count({ where: { tenantId: actor.tenantId, createdAt: { gt: new Date(now.getTime() - DAY_MS) } } }),
      tx.staffInvitation.count({ where: { tenantId: actor.tenantId, ...liveWhere(now) } }),
    ]);
    if (byInviter >= LIMITS.perInviterPerHour || byBusiness >= LIMITS.perBusinessPerDay || pending >= LIMITS.pendingPerBusiness) {
      throw new StaffInviteError(429, 'TOO_MANY_INVITATIONS', 'Too many invitations just now. Try again later.');
    }

    // One live invitation per address: a new one replaces the old one.
    await tx.staffInvitation.updateMany({
      where: { tenantId: actor.tenantId, email: address, ...liveWhere(now) },
      data: { revokedAt: now },
    });
    const inv = await tx.staffInvitation.create({
      data: { tenantId: actor.tenantId, email: address, staffRole: role, branchId: branch, accessEndsAt: endsAt, invitedById: actor.userId, sendCount: emailOn ? 1 : 0 },
    });
    let link = null;
    if (emailOn) {
      await tx.emailOutbox.create({
        data: { kind: 'STAFF_INVITATION', tenantId: actor.tenantId, recipientEmail: address, staffInvitationId: inv.id, dedupeKey: `staff-invite:${inv.id}:1` },
      });
    } else {
      // Email is off: the inviter is shown the link once, to hand over themselves.
      link = await mintLink(tx, inv);
    }
    return { inv, link };
  });

  audit(actor, result.inv.id, 'STAFF_INVITE_CREATED', `Invited a ${ROLE_LABELS[role]} (${emailOn ? 'by email' : 'link shown to inviter'})`, { role, branchId: branch });
  if (emailOn) require('../services/emailOutbox').kick();
  return shape(result.inv, null, result.link);
}

function shape(inv, outbox, link, inviterName) {
  return {
    id: inv.id,
    email: inv.email,
    role: inv.staffRole,
    roleLabel: ROLE_LABELS[inv.staffRole],
    branchId: inv.branchId,
    accessEndsAt: inv.accessEndsAt,
    status: statusOf(inv, outbox),
    createdAt: inv.createdAt,
    sentAt: inv.sentAt,
    expiresAt: inv.expiresAt,
    invitedBy: inviterName || null,
    // Only present once, when email is off.
    ...(link ? { invitePath: `/invite/${link.token}` } : {}),
  };
}

async function listInvitations(req) {
  const { tenantId } = actorFacts(req);
  const rows = await prisma.staffInvitation.findMany({ where: { tenantId }, orderBy: { createdAt: 'desc' }, take: 200 });
  const ids = rows.map((r) => r.id);
  const [outbox, inviters] = await Promise.all([
    runAsSystem('staff invitation list', () =>
      prisma.emailOutbox.findMany({ where: { staffInvitationId: { in: ids } }, orderBy: { createdAt: 'desc' }, select: { staffInvitationId: true, status: true } })
    ),
    prisma.user.findMany({ where: { id: { in: [...new Set(rows.map((r) => r.invitedById))] } }, select: { id: true, name: true } }),
  ]);
  const latest = new Map();
  for (const o of outbox) if (!latest.has(o.staffInvitationId)) latest.set(o.staffInvitationId, o);
  const names = new Map(inviters.map((u) => [u.id, u.name]));
  return {
    emailEnabled: mailer.readConfig().enabled,
    invitations: rows.map((r) => shape(r, latest.get(r.id), null, names.get(r.invitedById))),
  };
}

async function loadMine(req, id) {
  const actor = actorFacts(req);
  const inv = await prisma.staffInvitation.findFirst({ where: { id, tenantId: actor.tenantId } });
  if (!inv) throw new StaffInviteError(404, 'NOT_FOUND', 'Invitation not found.');
  // Only someone who could invite that role (or who sent it) manages it.
  if (!(inv.invitedById === actor.userId || invitableRoles(actor).includes(inv.staffRole))) {
    throw new StaffInviteError(403, 'ROLE_NOT_ALLOWED', 'You cannot manage that invitation.');
  }
  return { inv, actor: { ...actor, ctx: auditService.contextFromReq(req) } };
}

async function resendInvitation(req, id) {
  const { inv, actor } = await loadMine(req, id);
  if (inv.usedAt || inv.revokedAt) throw new StaffInviteError(409, 'NOT_PENDING', 'This invitation can no longer be resent. Invite them again.');
  if (!invitableRoles(actor).includes(inv.staffRole)) throw new StaffInviteError(403, 'ROLE_NOT_ALLOWED', 'You cannot invite someone to that role.');
  const last = inv.sentAt || inv.createdAt;
  if (Date.now() - last.getTime() < LIMITS.resendCooldownMs) {
    throw new StaffInviteError(429, 'RESEND_TOO_SOON', 'Wait a minute before sending it again.');
  }
  const emailOn = mailer.readConfig().enabled;
  const link = await prisma.$transaction(async (tx) => {
    if (emailOn) {
      const next = inv.sendCount + 1;
      // Email goes out with a NEW link made at send time; clear the old one now so it stops working.
      await tx.staffInvitation.update({ where: { id: inv.id }, data: { sendCount: next, tokenHash: null, sentAt: null, expiresAt: null } });
      await tx.emailOutbox.create({
        data: { kind: 'STAFF_INVITATION', tenantId: inv.tenantId, recipientEmail: inv.email, staffInvitationId: inv.id, dedupeKey: `staff-invite:${inv.id}:${next}` },
      });
      return null;
    }
    return mintLink(tx, inv);
  });
  audit(actor, inv.id, 'STAFF_INVITE_RESENT', 'Invitation sent again', { role: inv.staffRole });
  if (emailOn) require('../services/emailOutbox').kick();
  const fresh = await prisma.staffInvitation.findUnique({ where: { id: inv.id } });
  return shape(fresh, null, link);
}

async function revokeInvitation(req, id) {
  const { inv, actor } = await loadMine(req, id);
  if (inv.usedAt) throw new StaffInviteError(409, 'NOT_PENDING', 'This invitation was already accepted.');
  await prisma.staffInvitation.update({ where: { id: inv.id }, data: { revokedAt: inv.revokedAt || new Date(), tokenHash: null } });
  audit(actor, inv.id, 'STAFF_INVITE_REVOKED', 'Invitation cancelled', { role: inv.staffRole });
  return { revoked: true };
}

// ---------------------------------------------------------------- email worker support

/**
 * Called by the email worker for a STAFF_INVITATION row. Checks everything is still true,
 * makes the link and returns what the email needs. Returns { skip: reason } when no email
 * should go out (the row is then cancelled).
 */
async function prepareSend(row) {
  return runAsSystem('staff invitation send', async () => {
    const inv = await prisma.staffInvitation.findUnique({ where: { id: row.staffInvitationId }, include: { tenant: { select: { status: true, tradingName: true } } } });
    if (!inv || inv.usedAt || inv.revokedAt) return { skip: 'Invitation is no longer open.' };
    if (!inv.tenant || inv.tenant.status !== 'ACTIVE') return { skip: 'Customer is not active.' };
    if (!(await inviterStillAllowed(prisma, inv))) return { skip: 'The inviter may no longer invite this role.' };
    const inviter = await prisma.user.findUnique({ where: { id: inv.invitedById }, select: { name: true } });
    const link = await mintLink(prisma, inv);
    return { inv, businessName: inv.tenant.tradingName, inviterName: inviter && inviter.name, roleLabel: ROLE_LABELS[inv.staffRole], link };
  });
}

/** Undo a link whose email failed to go out. */
async function abandonLink(invitationId, tokenHash) {
  await runAsSystem('staff invitation revoke link', () =>
    prisma.staffInvitation.updateMany({ where: { id: invitationId, usedAt: null }, data: { tokenHash: null, sentAt: null, expiresAt: null } })
  ).catch(() => {});
}

// ---------------------------------------------------------------- notices to Owners

/**
 * Tells every Owner (by email) that someone was given Admin, Auditor or Owner access.
 * Writes the outbox rows in `tx`, so the notice cannot be lost after the grant.
 */
async function queueAccessNotice(tx, { tenantId, granteeId, granteeName, role, grantedBy, grantedById, via }) {
  if (!['ADMIN', 'AUDITOR', 'OWNER'].includes(role)) return 0;
  if (!grantedBy && grantedById) {
    const by = await tx.user.findUnique({ where: { id: grantedById }, select: { name: true } });
    grantedBy = by && by.name;
  }
  const owners = await tx.tenantMembership.findMany({
    where: { tenantId, role: 'OWNER', isActive: true, userId: { not: granteeId }, user: { isActive: true, pinOnly: false } },
    select: { user: { select: { email: true } } },
  });
  for (const o of owners) {
    await tx.emailOutbox.create({
      data: {
        kind: 'ACCESS_NOTICE',
        tenantId,
        recipientEmail: o.user.email,
        dedupeKey: `access:${crypto.randomUUID()}`,
        detail: { granteeName: String(granteeName || '').slice(0, 100), role, grantedBy: String(grantedBy || '').slice(0, 100), via, at: new Date().toISOString() },
      },
    });
  }
  return owners.length;
}

// ---------------------------------------------------------------- public: read and accept

async function findLive(token) {
  if (!isWellFormedToken(token)) return null;
  const inv = await prisma.staffInvitation.findUnique({ where: { tokenHash: hashToken(token) }, include: { tenant: { select: { id: true, status: true, tradingName: true } } } });
  if (!inv || inv.usedAt || inv.revokedAt || !inv.expiresAt || inv.expiresAt <= new Date()) return null;
  if (!inv.tenant || inv.tenant.status !== 'ACTIVE') return null;
  if (!(await inviterStillAllowed(prisma, inv))) return null;
  return inv;
}

/** Null when the link is not a staff invitation at all (the caller then tries the Admin kind). */
async function getInfo(token) {
  return runAsSystem('staff invitation read', async () => {
    if (!isWellFormedToken(token)) return null;
    const exists = await prisma.staffInvitation.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true } });
    if (!exists) return null;
    const inv = await findLive(token);
    if (!inv) throw INVALID_LINK();
    const [account, inviter] = await Promise.all([
      prisma.user.findFirst({ where: { email: { equals: inv.email, mode: 'insensitive' } }, select: { id: true, platformAccess: { select: { isActive: true } } } }),
      prisma.user.findUnique({ where: { id: inv.invitedById }, select: { name: true } }),
    ]);
    return {
      kind: 'STAFF',
      company: inv.tenant.tradingName,
      email: inv.email,
      role: inv.staffRole,
      roleLabel: ROLE_LABELS[inv.staffRole],
      invitedBy: inviter ? inviter.name : null,
      accessEndsAt: inv.accessEndsAt,
      accountExists: !!account,
      needsOtherEmail: !!(account && account.platformAccess && account.platformAccess.isActive),
      expiresAt: inv.expiresAt,
    };
  });
}

async function accept(token, { name, password } = {}, req) {
  return runAsSystem('staff invitation accept', async () => {
    if (!isWellFormedToken(token)) return null;
    const known = await prisma.staffInvitation.findUnique({ where: { tokenHash: hashToken(token) }, select: { id: true } });
    if (!known) return null;
    const inv = await findLive(token);
    if (!inv) throw INVALID_LINK();

    const user = await prisma.user.findFirst({
      where: { email: { equals: inv.email, mode: 'insensitive' } },
      include: { platformAccess: true },
    });
    let passwordHash = null;
    let displayName = null;
    if (user) {
      if (typeof password !== 'string' || !password) {
        throw new StaffInviteError(400, 'PASSWORD_REQUIRED', 'Enter the password for your existing account to accept.');
      }
      // A cashier account has no email or password; platform accounts cannot hold company roles.
      const ok = user.isActive && !user.pinOnly && (await bcrypt.compare(password, user.password));
      if (!ok) throw new StaffInviteError(400, 'INVALID_CREDENTIALS', 'That email and password do not match.');
      if (user.platformAccess && user.platformAccess.isActive) {
        throw new StaffInviteError(409, 'PLATFORM_ACCOUNT', 'Platform accounts cannot also hold a company role. Use a different email address.');
      }
    } else {
      displayName = String(name || '').trim();
      if (displayName.length < 2 || displayName.length > 100) {
        throw new StaffInviteError(400, 'VALIDATION_FAILED', 'Enter your full name.', { name: 'Enter your full name (2 to 100 characters).' });
      }
      const problems = checkPassword(password, { email: inv.email });
      if (problems.length) throw new StaffInviteError(400, 'WEAK_PASSWORD', problems[0], { password: problems.join(' ') });
      passwordHash = await bcrypt.hash(password, 10);
    }

    const done = await prisma.$transaction(async (tx) => {
      // Single use under concurrency: only one transaction can flip usedAt.
      const claimed = await tx.staffInvitation.updateMany({ where: { id: inv.id, usedAt: null, revokedAt: null }, data: { usedAt: new Date(), tokenHash: null } });
      if (claimed.count !== 1) throw INVALID_LINK();
      let userId;
      let granteeName;
      if (user) {
        userId = user.id;
        granteeName = user.name;
      } else {
        const created = await tx.user.create({
          data: { email: inv.email, name: displayName, password: passwordHash, role: inv.staffRole, isActive: true, ...(inv.branchId ? { branchId: inv.branchId } : {}) },
          select: { id: true, name: true },
        });
        userId = created.id;
        granteeName = created.name;
      }
      const mine = await tx.tenantMembership.findUnique({ where: { userId_tenantId: { userId, tenantId: inv.tenantId } }, select: { role: true } });
      const keepOwner = mine && mine.role === 'OWNER';
      const data = {
        role: keepOwner ? 'OWNER' : inv.staffRole === 'ADMIN' ? 'TENANT_ADMIN' : 'MEMBER',
        staffRole: inv.staffRole,
        branchId: inv.branchId,
        endsAt: inv.accessEndsAt,
        isActive: true,
      };
      await tx.tenantMembership.upsert({
        where: { userId_tenantId: { userId, tenantId: inv.tenantId } },
        create: { userId, tenantId: inv.tenantId, ...data },
        update: data,
      });
      await tx.staffInvitation.update({ where: { id: inv.id }, data: { acceptedUserId: userId } });
      const inviter = await tx.user.findUnique({ where: { id: inv.invitedById }, select: { name: true } });
      await queueAccessNotice(tx, { tenantId: inv.tenantId, granteeId: userId, granteeName, role: inv.staffRole, grantedBy: inviter && inviter.name, via: 'invitation' });
      return { userId, newAccount: !user };
    });

    await runWithTenant(inv.tenantId, async () =>
      auditService.safeLog(auditService.eventTypes.USER_CREATE, {
        userId: done.userId,
        entityType: 'STAFF_INVITATION',
        entityId: inv.id,
        action: 'STAFF_INVITE_ACCEPTED',
        description: `Accepted an invitation as ${ROLE_LABELS[inv.staffRole]}`,
        riskLevel: ['ADMIN', 'AUDITOR'].includes(inv.staffRole) ? 'HIGH' : 'MEDIUM',
        ipAddress: req && req.ip,
      })
    );
    require('../services/emailOutbox').kick();
    return { kind: 'STAFF', company: inv.tenant.tradingName, email: inv.email, newAccount: done.newAccount, role: inv.staffRole };
  });
}

module.exports = {
  StaffInviteError,
  ROLE_LABELS,
  LIMITS,
  invitableRoles,
  inviterStillAllowed,
  createInvitation,
  listInvitations,
  resendInvitation,
  revokeInvitation,
  prepareSend,
  abandonLink,
  queueAccessNotice,
  getInfo,
  accept,
};

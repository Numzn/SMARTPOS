'use strict';

/**
 * Platform Owner: customer registration, provisioning, administrator
 * invitations, activation/suspension.
 *
 * Design rules (see docs/PLATFORM_OWNER_IMPACT_REPORT.md):
 *  - No second user system: people are global `User` rows; a TenantMembership
 *    links them to a company. Nothing here creates a Branch.
 *  - Provisioning is one transaction and is safe to retry: the registration is
 *    claimed with a conditional update and the tenant carries a UNIQUE
 *    registrationId, so a retry or a concurrent approval returns the same
 *    tenant instead of creating a second one.
 *  - Invitations: random 256-bit token, only its hash is stored, single use
 *    (conditional update), expiring, revocable. No password is ever generated
 *    or sent.
 */
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const platformAudit = require('./platformAudit');
const { ACTIONS } = platformAudit;
const { hashToken, isWellFormedToken } = require('../lib/platformTokens');
const { createInvitation } = require('../lib/invitations');
const { provisionWorkspace } = require('../lib/provisionWorkspace');
const emailOutbox = require('./emailOutbox');
const registrationAlerts = require('./registrationAlerts');
const { checkPassword } = require('../lib/passwordPolicy');

class PlatformError extends Error {
  constructor(status, code, message, details) {
    super(message);
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

const RESERVED_SLUGS = new Set(['default', 'platform', 'admin', 'api', 'public', 'www', 'numz', 'system']);
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
const MAX_PENDING_PER_EMAIL = 2;
const MAX_PENDING_SELF_SERVICE = 500;
const MIN_REASON = 5;

// ---------------------------------------------------------------- validation

const str = (v) => (typeof v === 'string' ? v.trim().replace(/\s+/g, ' ') : '');
const lowerEmail = (v) => str(v).toLowerCase();

function validateRegistration(input = {}) {
  const errors = {};
  const legalName = str(input.legalName);
  const tradingName = str(input.tradingName) || legalName;
  const contactName = str(input.contactName);
  const contactEmail = lowerEmail(input.contactEmail);
  const contactPhone = str(input.contactPhone);
  const adminName = str(input.adminName) || contactName;
  const adminEmail = lowerEmail(input.adminEmail) || contactEmail;
  const tpin = str(input.tpin).toUpperCase();
  const country = (str(input.country) || 'ZM').toUpperCase();
  const address = str(input.address);
  const notes = typeof input.notes === 'string' ? input.notes.trim() : '';

  if (legalName.length < 2 || legalName.length > 120) errors.legalName = 'Enter the registered company name (2 to 120 characters).';
  if (tradingName.length < 2 || tradingName.length > 120) errors.tradingName = 'Trading name must be 2 to 120 characters.';
  if (contactName.length < 2 || contactName.length > 100) errors.contactName = 'Enter a contact person (2 to 100 characters).';
  if (!EMAIL_RE.test(contactEmail) || contactEmail.length > 254) errors.contactEmail = 'Enter a valid contact email address.';
  if (adminName.length < 2 || adminName.length > 100) errors.adminName = 'Enter the administrator name (2 to 100 characters).';
  if (!EMAIL_RE.test(adminEmail) || adminEmail.length > 254) errors.adminEmail = 'Enter a valid administrator email address.';
  if (contactPhone && !/^[+()\d][\d\s()+-]{5,24}$/.test(contactPhone)) errors.contactPhone = 'Enter a valid phone number.';
  if (tpin && !/^[A-Z0-9]{6,20}$/.test(tpin)) errors.tpin = 'TPIN must be 6 to 20 letters or digits.';
  if (!/^[A-Z]{2}$/.test(country)) errors.country = 'Use a two-letter country code, for example ZM.';
  if (address.length > 300) errors.address = 'Address must be at most 300 characters.';
  if (notes.length > 1000) errors.notes = 'Notes must be at most 1000 characters.';

  if (Object.keys(errors).length) {
    return { errors };
  }
  return {
    value: {
      legalName, tradingName, contactName, contactEmail,
      contactPhone: contactPhone || null,
      adminName, adminEmail,
      tpin: tpin || null,
      country,
      address: address || null,
      notes: notes || null,
    },
  };
}

function slugify(text) {
  const base = String(text || '')
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 40)
    .replace(/-+$/g, '');
  return base || 'customer';
}

async function uniqueSlug(tx, tradingName) {
  let base = slugify(tradingName);
  if (RESERVED_SLUGS.has(base)) base = `${base}-co`;
  const taken = new Set(
    (await tx.tenant.findMany({ where: { slug: { startsWith: base } }, select: { slug: true } })).map((t) => t.slug)
  );
  if (!taken.has(base)) return base;
  for (let i = 2; i < 1000; i += 1) {
    const candidate = `${base}-${i}`;
    if (!taken.has(candidate)) return candidate;
  }
  throw new PlatformError(500, 'SLUG_EXHAUSTED', 'Could not generate a unique customer identifier.');
}

const actorOf = (user) => ({ id: user.userId || user.id, email: user.email });

// -------------------------------------------------------------- registration

async function submitRegistration(input, { source, ip, actor, req } = {}) {
  const { errors, value } = validateRegistration(input);
  if (errors) throw new PlatformError(400, 'VALIDATION_FAILED', 'Please correct the highlighted fields.', errors);

  if (source === 'SELF_SERVICE') {
    const pendingForEmail = await prisma.customerRegistration.count({
      where: { status: 'PENDING', OR: [{ contactEmail: value.contactEmail }, { adminEmail: value.adminEmail }] },
    });
    if (pendingForEmail >= MAX_PENDING_PER_EMAIL) {
      throw new PlatformError(429, 'REGISTRATION_LIMIT', 'You already have registrations awaiting review. We will contact you.');
    }
    const pendingTotal = await prisma.customerRegistration.count({ where: { status: 'PENDING', source: 'SELF_SERVICE' } });
    if (pendingTotal >= MAX_PENDING_SELF_SERVICE) {
      throw new PlatformError(503, 'REGISTRATION_QUEUE_FULL', 'Registrations are temporarily unavailable. Please try again later.');
    }
  }

  return prisma.$transaction(async (tx) => {
    const registration = await tx.customerRegistration.create({
      data: { ...value, source, submittedIp: ip || null },
    });
    await platformAudit.record(tx, {
      actor: actor || null,
      action: ACTIONS.REGISTRATION_SUBMITTED,
      targetType: 'REGISTRATION',
      targetId: registration.id,
      metadata: { source, tradingName: value.tradingName },
      req,
    });
    return registration;
  }).then((registration) => {
    // Digest alert to the platform owner: throttled, off unless configured, never throws.
    if (source === 'SELF_SERVICE') registrationAlerts.kick();
    return registration;
  });
}

/**
 * A platform login can never accept a company invitation (see acceptInvitation), so do not
 * send one: the person would be asked for a password and then refused.
 */
async function assertNotPlatformLogin(tx, email, message, fields) {
  const account = await tx.user.findFirst({
    where: { email: { equals: email, mode: 'insensitive' }, platformAccess: { is: { isActive: true } } },
    select: { id: true },
  });
  if (account) throw new PlatformError(409, 'PLATFORM_ACCOUNT', message, fields);
}

async function approveInTx(tx, registrationId, actor, req, { emailInvite = false, acknowledged = [] } = {}) {
  const claimed = await tx.customerRegistration.updateMany({
    where: { id: registrationId, status: 'PENDING' },
    data: { status: 'APPROVED', reviewedById: actor.id, reviewedAt: new Date() },
  });

  if (claimed.count === 0) {
    const existing = await tx.customerRegistration.findUnique({
      where: { id: registrationId },
      include: { tenant: true },
    });
    if (!existing) throw new PlatformError(404, 'REGISTRATION_NOT_FOUND', 'Registration not found.');
    if (existing.status === 'REJECTED') {
      throw new PlatformError(409, 'REGISTRATION_REJECTED', 'This registration was rejected and cannot be approved.');
    }
    if (existing.tenant) {
      // Retry or concurrent approval: same tenant, nothing created twice.
      return { tenant: existing.tenant, registration: existing, created: false, invitation: null };
    }
    throw new PlatformError(409, 'REGISTRATION_STATE', 'Registration is in an unexpected state.');
  }

  const registration = await tx.customerRegistration.findUnique({ where: { id: registrationId } });
  await assertNotPlatformLogin(
    tx, registration.adminEmail,
    `${registration.adminEmail} is a NUMZ platform login, which cannot also run a business. Register the business with a different administrator email.`,
    { adminEmail: 'This is a NUMZ platform login. Use a different email address.' }
  );
  const slug = await uniqueSlug(tx, registration.tradingName);
  const tenant = await tx.tenant.create({
    data: {
      slug,
      legalName: registration.legalName,
      tradingName: registration.tradingName,
      tpin: registration.tpin,
      country: registration.country,
      address: registration.address,
      contactName: registration.contactName,
      contactEmail: registration.contactEmail,
      contactPhone: registration.contactPhone,
      status: 'ACTIVE',
      registrationId: registration.id,
      createdById: actor.id,
    },
  });
  // Its branch, first till, receipt profile and permission matrix, so it is ready to trade on first sign-in.
  const workspace = await provisionWorkspace(tx, tenant);
  // Email on: the invitation (and its token) is created when the email is sent.
  // Email off, or a manual customer: the link is created now for manual delivery.
  const queueEmail = emailInvite && emailOutbox.isEnabled();
  const issued = queueEmail
    ? null
    : await createInvitation(tx, { tenantId: tenant.id, email: registration.adminEmail, createdById: actor.id });

  await platformAudit.record(tx, {
    actor,
    action: ACTIONS.REGISTRATION_APPROVED,
    targetType: 'REGISTRATION',
    targetId: registration.id,
    tenantId: tenant.id,
    metadata: acknowledged.length ? { acknowledgedDuplicateOf: acknowledged } : undefined,
    req,
  });
  await platformAudit.record(tx, {
    actor,
    action: ACTIONS.TENANT_PROVISIONED,
    targetType: 'TENANT',
    targetId: tenant.id,
    tenantId: tenant.id,
    metadata: { slug, firstBranchCreated: true, branchCode: workspace.branchCode, permissionRows: workspace.permissionRows },
    req,
  });
  if (issued) {
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.INVITATION_ISSUED,
      targetType: 'INVITATION',
      targetId: issued.record.id,
      tenantId: tenant.id,
      metadata: { email: issued.record.email, expiresAt: issued.record.expiresAt },
      req,
    });
  }
  if (queueEmail) {
    await emailOutbox.enqueueInvitation(tx, {
      tenantId: tenant.id,
      registrationId: registration.id,
      recipientEmail: registration.adminEmail,
    });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.EMAIL_QUEUED,
      targetType: 'REGISTRATION',
      targetId: registration.id,
      tenantId: tenant.id,
      metadata: { kind: 'INVITATION' },
      req,
    });
  }

  return {
    tenant,
    registration,
    created: true,
    emailQueued: queueEmail,
    invitation: issued
      ? { id: issued.record.id, email: issued.record.email, expiresAt: issued.record.expiresAt, token: issued.token }
      : null,
  };
}

async function withProvisioningRetry(fn) {
  for (let attempt = 0; ; attempt += 1) {
    try {
      return await prisma.$transaction(fn, { timeout: 15000 });
    } catch (e) {
      // Unique-constraint race on the slug: pick the next free slug and retry.
      if (e && e.code === 'P2002' && attempt < 3) continue;
      throw e;
    }
  }
}

async function approveRegistration(registrationId, platformUser, req, { acknowledgeDuplicates = false } = {}) {
  const actor = actorOf(platformUser);
  const pending = await prisma.customerRegistration.findUnique({ where: { id: registrationId } });
  let acknowledged = [];
  if (pending && pending.status === 'PENDING') {
    const blocking = (await findDuplicates(pending)).filter((d) => d.severity === 'block');
    if (blocking.length && !acknowledgeDuplicates) {
      throw new PlatformError(
        409,
        'DUPLICATE_REGISTRATION',
        'This tax number already belongs to another customer or approved application. Check it is a different business, then confirm.',
        { duplicates: blocking }
      );
    }
    acknowledged = blocking.map((d) => d.with.id);
  }
  const out = await withProvisioningRetry((tx) => approveInTx(tx, registrationId, actor, req, { emailInvite: true, acknowledged }));
  if (out.emailQueued) emailOutbox.kick();
  return out;
}

async function createManualCustomer(input, platformUser, { approveNow = true, req } = {}) {
  const { errors, value } = validateRegistration(input);
  if (errors) throw new PlatformError(400, 'VALIDATION_FAILED', 'Please correct the highlighted fields.', errors);
  const actor = actorOf(platformUser);
  return withProvisioningRetry(async (tx) => {
    const registration = await tx.customerRegistration.create({
      data: { ...value, source: 'MANUAL', submittedIp: null },
    });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.CUSTOMER_CREATED_MANUAL,
      targetType: 'REGISTRATION',
      targetId: registration.id,
      metadata: { tradingName: value.tradingName, approveNow },
      req,
    });
    if (!approveNow) return { registration, tenant: null, created: false, invitation: null };
    return approveInTx(tx, registration.id, actor, req);
  });
}

async function rejectRegistration(registrationId, reason, platformUser, req) {
  const text = str(reason);
  if (text.length < MIN_REASON) {
    throw new PlatformError(400, 'REASON_REQUIRED', `Give a reason of at least ${MIN_REASON} characters.`);
  }
  const actor = actorOf(platformUser);
  return prisma.$transaction(async (tx) => {
    const claimed = await tx.customerRegistration.updateMany({
      where: { id: registrationId, status: 'PENDING' },
      data: { status: 'REJECTED', rejectionReason: text.slice(0, 500), reviewedById: actor.id, reviewedAt: new Date() },
    });
    const registration = await tx.customerRegistration.findUnique({ where: { id: registrationId } });
    if (!registration) throw new PlatformError(404, 'REGISTRATION_NOT_FOUND', 'Registration not found.');
    if (claimed.count === 0) {
      if (registration.status === 'REJECTED') return { registration, changed: false };
      throw new PlatformError(409, 'REGISTRATION_APPROVED', 'This registration was already approved and cannot be rejected.');
    }
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.REGISTRATION_REJECTED,
      targetType: 'REGISTRATION',
      targetId: registrationId,
      metadata: { reason: text.slice(0, 500) },
      req,
    });
    return { registration, changed: true };
  });
}

// --------------------------------------------------------------- invitations

function invitationStatus(inv, now = new Date()) {
  if (inv.usedAt) return 'ACCEPTED';
  if (inv.revokedAt) return 'REVOKED';
  if (inv.expiresAt <= now) return 'EXPIRED';
  return 'PENDING';
}

const publicInvitation = (inv) => ({
  id: inv.id,
  email: inv.email,
  status: invitationStatus(inv),
  expiresAt: inv.expiresAt,
  usedAt: inv.usedAt,
  revokedAt: inv.revokedAt,
  createdAt: inv.createdAt,
});

async function issueInvitation(tenantId, email, platformUser, req) {
  const actor = actorOf(platformUser);
  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId }, include: { registration: true } });
    if (!tenant) throw new PlatformError(404, 'TENANT_NOT_FOUND', 'Customer not found.');
    if (tenant.status !== 'ACTIVE') {
      throw new PlatformError(409, 'TENANT_NOT_ACTIVE', 'Reactivate this customer before inviting administrators.');
    }
    const target = lowerEmail(email) || (tenant.registration && tenant.registration.adminEmail) || '';
    if (!EMAIL_RE.test(target)) throw new PlatformError(400, 'VALIDATION_FAILED', 'Enter a valid email address.', { email: 'Enter a valid email address.' });
    await assertNotPlatformLogin(
      tx, target,
      `${target} is a NUMZ platform login, which cannot also run a business. Use a different email address.`,
      { email: 'This is a NUMZ platform login. Use a different email address.' }
    );
    const { record, token } = await createInvitation(tx, { tenantId, email: target, createdById: actor.id });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.INVITATION_ISSUED,
      targetType: 'INVITATION',
      targetId: record.id,
      tenantId,
      metadata: { email: target, expiresAt: record.expiresAt },
      req,
    });
    return { invitation: { ...publicInvitation(record), token } };
  });
}

async function revokeInvitation(tenantId, invitationId, platformUser, req) {
  const actor = actorOf(platformUser);
  return prisma.$transaction(async (tx) => {
    const inv = await tx.adminInvitation.findFirst({ where: { id: invitationId, tenantId } });
    if (!inv) throw new PlatformError(404, 'INVITATION_NOT_FOUND', 'Invitation not found.');
    const claimed = await tx.adminInvitation.updateMany({
      where: { id: invitationId, usedAt: null, revokedAt: null },
      data: { revokedAt: new Date() },
    });
    if (claimed.count === 1) {
      await platformAudit.record(tx, {
        actor,
        action: ACTIONS.INVITATION_REVOKED,
        targetType: 'INVITATION',
        targetId: invitationId,
        tenantId,
        metadata: { email: inv.email },
        req,
      });
    }
    const fresh = await tx.adminInvitation.findUnique({ where: { id: invitationId } });
    return { invitation: publicInvitation(fresh), changed: claimed.count === 1 };
  });
}

const INVALID_INVITE = () =>
  new PlatformError(400, 'INVITATION_INVALID', 'This invitation link is invalid or has expired. Ask NUMZ to send a new one.');

async function findLiveInvitation(token) {
  if (!isWellFormedToken(token)) return null;
  const inv = await prisma.adminInvitation.findUnique({
    where: { tokenHash: hashToken(token) },
    include: { tenant: { select: { id: true, tradingName: true, status: true } } },
  });
  if (!inv || invitationStatus(inv) !== 'PENDING' || inv.tenant.status !== 'ACTIVE') return null;
  return inv;
}

async function getInvitationInfo(token) {
  const inv = await findLiveInvitation(token);
  if (!inv) throw INVALID_INVITE();
  const existing = await prisma.user.findFirst({
    where: { OR: [{ email: inv.email }, { email: inv.email.toLowerCase() }] },
    select: { id: true, platformAccess: { select: { isActive: true } } },
  });
  return {
    company: inv.tenant.tradingName,
    email: inv.email,
    accountExists: !!existing,
    // Accepting would be refused whatever password is given, so the page says so instead of asking.
    needsOtherEmail: !!(existing && existing.platformAccess && existing.platformAccess.isActive),
    expiresAt: inv.expiresAt,
  };
}

async function acceptInvitation(token, { name, password } = {}, req) {
  const inv = await findLiveInvitation(token);
  if (!inv) throw INVALID_INVITE();

  const user = await prisma.user.findFirst({
    where: { OR: [{ email: inv.email }, { email: inv.email.toLowerCase() }] },
    include: { platformAccess: true },
  });

  let passwordHash = null;
  let displayName = null;
  if (user) {
    // Existing global identity: prove it is theirs. Nothing about the account
    // (password, role, other memberships) is changed.
    if (typeof password !== 'string' || !password) {
      throw new PlatformError(400, 'PASSWORD_REQUIRED', 'Enter the password for your existing account to accept.');
    }
    const ok = user.isActive && (await bcrypt.compare(password, user.password));
    // 400, not 401: the browser client signs people out on any 401.
    if (!ok) throw new PlatformError(400, 'INVALID_CREDENTIALS', 'That email and password do not match.');
    if (user.platformAccess && user.platformAccess.isActive) {
      throw new PlatformError(409, 'PLATFORM_ACCOUNT', 'Platform accounts cannot also be company administrators. Use a different email address.');
    }
  } else {
    displayName = str(name);
    if (displayName.length < 2 || displayName.length > 100) {
      throw new PlatformError(400, 'VALIDATION_FAILED', 'Enter your full name.', { name: 'Enter your full name (2 to 100 characters).' });
    }
    const problems = checkPassword(password, { email: inv.email });
    if (problems.length) {
      throw new PlatformError(400, 'WEAK_PASSWORD', problems[0], { password: problems.join(' ') });
    }
    passwordHash = await bcrypt.hash(password, 10);
  }

  return prisma.$transaction(async (tx) => {
    // Single use under concurrency: only one transaction can flip usedAt.
    const claimed = await tx.adminInvitation.updateMany({
      where: { id: inv.id, usedAt: null, revokedAt: null, expiresAt: { gt: new Date() } },
      data: { usedAt: new Date() },
    });
    if (claimed.count !== 1) throw INVALID_INVITE();

    let userId;
    if (user) {
      userId = user.id;
    } else {
      const created = await tx.user.create({
        data: { email: inv.email, name: displayName, password: passwordHash, role: 'ADMIN', isActive: true },
        select: { id: true },
      });
      userId = created.id;
    }
    // The first administrator a company accepts becomes its Owner; later ones are administrators.
    const alreadyOwned = await tx.tenantMembership.count({
      where: { tenantId: inv.tenantId, role: 'OWNER', isActive: true },
    });
    const mine = await tx.tenantMembership.findUnique({
      where: { userId_tenantId: { userId, tenantId: inv.tenantId } },
      select: { role: true },
    });
    const grant = mine && mine.role === 'OWNER' ? 'OWNER' : alreadyOwned ? 'TENANT_ADMIN' : 'OWNER';
    // An Owner works as an administrator, whatever their account-level role is elsewhere.
    await tx.tenantMembership.upsert({
      where: { userId_tenantId: { userId, tenantId: inv.tenantId } },
      create: { userId, tenantId: inv.tenantId, role: grant, staffRole: 'ADMIN', isActive: true },
      update: { role: grant, staffRole: 'ADMIN', isActive: true },
    });
    await tx.adminInvitation.update({ where: { id: inv.id }, data: { acceptedUserId: userId } });
    await platformAudit.record(tx, {
      actor: { id: userId, email: inv.email },
      action: ACTIONS.INVITATION_ACCEPTED,
      targetType: 'INVITATION',
      targetId: inv.id,
      tenantId: inv.tenantId,
      metadata: { newAccount: !user },
      req,
    });
    return { company: inv.tenant.tradingName, email: inv.email, newAccount: !user };
  });
}

// ----------------------------------------------------- suspend / reactivate

function dropSessions(userIds) {
  try {
    const { sessionManager } = require('../middleware/auth');
    for (const id of userIds) {
      for (const s of sessionManager.getUserSessions(id)) sessionManager.removeSession(s.sessionId);
    }
  } catch {
    /* in-memory hygiene only; the database gate already blocks access */
  }
}

async function suspendTenant(tenantId, { reason, confirmSlug } = {}, platformUser, req) {
  const text = str(reason);
  if (text.length < MIN_REASON) {
    throw new PlatformError(400, 'REASON_REQUIRED', `Give a reason of at least ${MIN_REASON} characters.`);
  }
  const actor = actorOf(platformUser);
  const result = await prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new PlatformError(404, 'TENANT_NOT_FOUND', 'Customer not found.');
    if (tenant.isLegacyDataOwner && confirmSlug !== tenant.slug) {
      throw new PlatformError(
        409, 'CONFIRMATION_REQUIRED',
        'This is the original SmartPOS workspace; suspending it locks out everyone using it today. Type its identifier to confirm.'
      );
    }
    if (tenant.status === 'SUSPENDED') return { tenant, changed: false, members: [] };
    const updated = await tx.tenant.update({
      where: { id: tenantId },
      data: { status: 'SUSPENDED', suspendedAt: new Date(), suspendedReason: text.slice(0, 500) },
    });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.TENANT_SUSPENDED,
      targetType: 'TENANT',
      targetId: tenantId,
      tenantId,
      metadata: { reason: text.slice(0, 500) },
      req,
    });
    const members = await tx.tenantMembership.findMany({ where: { tenantId }, select: { userId: true } });
    return { tenant: updated, changed: true, members: members.map((m) => m.userId) };
  });
  if (result.changed) dropSessions(result.members);
  return { tenant: result.tenant, changed: result.changed };
}

async function reactivateTenant(tenantId, platformUser, req) {
  const actor = actorOf(platformUser);
  return prisma.$transaction(async (tx) => {
    const tenant = await tx.tenant.findUnique({ where: { id: tenantId } });
    if (!tenant) throw new PlatformError(404, 'TENANT_NOT_FOUND', 'Customer not found.');
    if (tenant.status === 'ACTIVE') return { tenant, changed: false };
    const updated = await tx.tenant.update({
      where: { id: tenantId },
      data: { status: 'ACTIVE', suspendedAt: null, suspendedReason: null },
    });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.TENANT_REACTIVATED,
      targetType: 'TENANT',
      targetId: tenantId,
      tenantId,
      req,
    });
    return { tenant: updated, changed: true };
  });
}

// -------------------------------------------------------------------- reads

function paging(query) {
  const page = Math.max(1, parseInt(query.page, 10) || 1);
  const pageSize = Math.min(100, Math.max(1, parseInt(query.pageSize, 10) || 20));
  return { page, pageSize, skip: (page - 1) * pageSize, take: pageSize };
}

const tenantSummary = (t) => ({
  id: t.id,
  slug: t.slug,
  legalName: t.legalName,
  tradingName: t.tradingName,
  tpin: t.tpin,
  country: t.country,
  contactName: t.contactName,
  contactEmail: t.contactEmail,
  contactPhone: t.contactPhone,
  status: t.status,
  suspendedAt: t.suspendedAt,
  suspendedReason: t.suspendedReason,
  isLegacyDataOwner: t.isLegacyDataOwner,
  createdAt: t.createdAt,
});

async function listTenants(query = {}) {
  const { page, pageSize, skip, take } = paging(query);
  const where = {};
  if (query.status === 'ACTIVE' || query.status === 'SUSPENDED') where.status = query.status;
  const q = str(query.search);
  if (q) {
    where.OR = [
      { tradingName: { contains: q, mode: 'insensitive' } },
      { legalName: { contains: q, mode: 'insensitive' } },
      { slug: { contains: q, mode: 'insensitive' } },
      { contactEmail: { contains: q, mode: 'insensitive' } },
      { tpin: { contains: q, mode: 'insensitive' } },
    ];
  }
  const [total, rows] = await Promise.all([
    prisma.tenant.count({ where }),
    prisma.tenant.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip,
      take,
      include: { _count: { select: { memberships: { where: { isActive: true } } } } },
    }),
  ]);
  return {
    total, page, pageSize,
    items: rows.map((t) => ({ ...tenantSummary(t), memberCount: t._count.memberships })),
  };
}

async function getTenantDetail(id) {
  const tenant = await prisma.tenant.findUnique({
    where: { id },
    include: {
      registration: true,
      invitations: { orderBy: { createdAt: 'desc' }, take: 20 },
      memberships: {
        orderBy: { createdAt: 'asc' },
        include: { user: { select: { id: true, email: true, name: true, role: true, isActive: true, lastLoginAt: true } } },
      },
    },
  });
  if (!tenant) throw new PlatformError(404, 'TENANT_NOT_FOUND', 'Customer not found.');
  const audit = await prisma.platformAuditLog.findMany({
    where: { tenantId: id },
    orderBy: { createdAt: 'desc' },
    take: 30,
  });
  return {
    ...tenantSummary(tenant),
    address: tenant.address,
    registration: tenant.registration
      ? {
          id: tenant.registration.id,
          source: tenant.registration.source,
          adminName: tenant.registration.adminName,
          adminEmail: tenant.registration.adminEmail,
          createdAt: tenant.registration.createdAt,
          notes: tenant.registration.notes,
        }
      : null,
    members: tenant.memberships.map((m) => ({
      userId: m.user.id,
      email: m.user.email,
      name: m.user.name,
      // Owners are reported as company administrators (what the console already shows), plus a flag.
      role: m.role === 'OWNER' ? 'TENANT_ADMIN' : m.role,
      isOwner: m.role === 'OWNER',
      userRole: m.user.role,
      isActive: m.isActive && m.user.isActive,
      lastLoginAt: m.user.lastLoginAt,
      since: m.createdAt,
    })),
    invitations: tenant.invitations.map(publicInvitation),
    audit,
  };
}

async function listRegistrations(query = {}) {
  const { page, pageSize, skip, take } = paging(query);
  const where = {};
  if (['PENDING', 'APPROVED', 'REJECTED'].includes(query.status)) where.status = query.status;
  if (['SELF_SERVICE', 'MANUAL'].includes(query.source)) where.source = query.source;
  const q = str(query.search);
  if (q) {
    where.OR = [
      { legalName: { contains: q, mode: 'insensitive' } },
      { tradingName: { contains: q, mode: 'insensitive' } },
      { contactEmail: { contains: q, mode: 'insensitive' } },
      { adminEmail: { contains: q, mode: 'insensitive' } },
    ];
  }
  const [total, items] = await Promise.all([
    prisma.customerRegistration.count({ where }),
    prisma.customerRegistration.findMany({
      where,
      orderBy: [{ createdAt: 'desc' }],
      skip,
      take,
      include: { tenant: { select: { id: true, slug: true, status: true } } },
    }),
  ]);
  // Only the ones still waiting for a decision need the "does this look like one we already have" check.
  const withFlags = await Promise.all(
    items.map(async (r) => (r.status === 'PENDING' ? { ...r, duplicates: await findDuplicates(r) } : r))
  );
  return { total, page, pageSize, items: withFlags };
}

/**
 * Other applications and customers that look like the same business, for the person reviewing this one.
 *
 *   TPIN matching an existing customer or an approved application   -> "block": approving needs an explicit
 *                                                                      acknowledgement (two businesses should
 *                                                                      not trade under one tax number)
 *   everything else (same TPIN as another pending application, same administrator or contact address, same
 *   company name, an administrator address that already has an account)                       -> "warn"
 */
async function findDuplicates(reg) {
  const ci = (v) => ({ equals: v, mode: 'insensitive' });
  const sameAs = [{ adminEmail: ci(reg.adminEmail) }, { contactEmail: ci(reg.contactEmail) }, { legalName: ci(reg.legalName) }];
  if (reg.tpin) sameAs.push({ tpin: ci(reg.tpin) });
  const tenantMatch = [{ legalName: ci(reg.legalName) }];
  if (reg.tpin) tenantMatch.push({ tpin: ci(reg.tpin) });

  const [registrations, tenants, account] = await Promise.all([
    prisma.customerRegistration.findMany({ where: { id: { not: reg.id }, OR: sameAs } }),
    prisma.tenant.findMany({ where: { OR: tenantMatch, NOT: { registrationId: reg.id } } }),
    prisma.user.findFirst({ where: { email: ci(reg.adminEmail) }, select: { id: true } }),
  ]);

  const found = [];
  const eq = (a, b) => a && b && String(a).toLowerCase() === String(b).toLowerCase();
  for (const o of registrations) {
    const who = { type: 'APPLICATION', id: o.id, name: o.tradingName, status: o.status };
    // An approved application is already a customer, listed below; do not show the same business twice.
    const isCustomerToo = o.status === 'APPROVED';
    if (reg.tpin && eq(o.tpin, reg.tpin) && !isCustomerToo) found.push({ kind: 'TPIN', severity: 'warn', with: who });
    if (eq(o.adminEmail, reg.adminEmail) || eq(o.contactEmail, reg.adminEmail)) found.push({ kind: 'ADMIN_EMAIL', severity: 'warn', with: who });
    else if (eq(o.contactEmail, reg.contactEmail) || eq(o.adminEmail, reg.contactEmail)) found.push({ kind: 'CONTACT_EMAIL', severity: 'warn', with: who });
    if (eq(o.legalName, reg.legalName) && !isCustomerToo) found.push({ kind: 'COMPANY_NAME', severity: 'warn', with: who });
  }
  for (const t of tenants) {
    const who = { type: 'CUSTOMER', id: t.id, name: t.tradingName, status: t.status };
    if (reg.tpin && eq(t.tpin, reg.tpin)) found.push({ kind: 'TPIN', severity: 'block', with: who });
    if (eq(t.legalName, reg.legalName)) found.push({ kind: 'COMPANY_NAME', severity: 'warn', with: who });
  }
  if (account) found.push({ kind: 'EXISTING_ACCOUNT', severity: 'warn', with: { type: 'ACCOUNT', id: account.id, name: reg.adminEmail, status: 'EXISTS' } });
  return found;
}

async function getRegistration(id) {
  const reg = await prisma.customerRegistration.findUnique({
    where: { id },
    include: { tenant: { select: { id: true, slug: true, status: true } } },
  });
  if (!reg) throw new PlatformError(404, 'REGISTRATION_NOT_FOUND', 'Registration not found.');
  return { ...reg, duplicates: await findDuplicates(reg) };
}

async function overview() {
  const weekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000);
  const [active, suspended, pending, newThisWeek, awaitingAdmin, recentRegistrations, recentAudit] = await Promise.all([
    prisma.tenant.count({ where: { status: 'ACTIVE' } }),
    prisma.tenant.count({ where: { status: 'SUSPENDED' } }),
    prisma.customerRegistration.count({ where: { status: 'PENDING' } }),
    prisma.tenant.count({ where: { createdAt: { gte: weekAgo } } }),
    // Provisioned customers whose first administrator has not accepted yet.
    prisma.tenant.count({
      where: { status: 'ACTIVE', isLegacyDataOwner: false, memberships: { none: { role: { in: ['OWNER', 'TENANT_ADMIN'] }, isActive: true } } },
    }),
    prisma.customerRegistration.findMany({
      where: { status: 'PENDING' },
      orderBy: { createdAt: 'desc' },
      take: 5,
      select: { id: true, tradingName: true, contactName: true, contactEmail: true, source: true, createdAt: true },
    }),
    prisma.platformAuditLog.findMany({ orderBy: { createdAt: 'desc' }, take: 8 }),
  ]);
  return {
    counts: { activeCustomers: active, suspendedCustomers: suspended, pendingRegistrations: pending, newThisWeek, awaitingAdmin },
    recentRegistrations,
    recentAudit,
  };
}

async function listAudit(query = {}) {
  const { page, pageSize, skip, take } = paging(query);
  const where = {};
  if (query.tenantId) where.tenantId = String(query.tenantId);
  if (query.action && /^[A-Z_]{3,40}$/.test(String(query.action))) where.action = String(query.action);
  const [total, items] = await Promise.all([
    prisma.platformAuditLog.count({ where }),
    prisma.platformAuditLog.findMany({ where, orderBy: { createdAt: 'desc' }, skip, take }),
  ]);
  return { total, page, pageSize, items };
}

// ---- Platform email queue (failed emails, resend) ----

const EMAIL_LIST_LIMIT = 100;

function publicEmail(row) {
  return {
    id: row.id,
    kind: row.kind,
    status: row.status,
    recipientEmail: row.recipientEmail,
    attempts: row.attempts,
    lastError: row.lastError,
    nextAttemptAt: row.nextAttemptAt,
    sentAt: row.sentAt,
    createdAt: row.createdAt,
    updatedAt: row.updatedAt,
    tenant: row.tenant ? { id: row.tenant.id, tradingName: row.tenant.tradingName } : null,
  };
}

async function listEmails(query = {}) {
  const where = {};
  if (emailOutbox.STATUSES.includes(query.status)) where.status = query.status;
  if (query.tenantId) where.tenantId = String(query.tenantId);
  const [rows, groups] = await Promise.all([
    prisma.emailOutbox.findMany({
      where,
      orderBy: { updatedAt: 'desc' },
      take: EMAIL_LIST_LIMIT,
      include: { tenant: { select: { id: true, tradingName: true } } },
    }),
    prisma.emailOutbox.groupBy({ by: ['status'], _count: { _all: true } }),
  ]);
  const counts = Object.fromEntries(emailOutbox.STATUSES.map((status) => [status, 0]));
  for (const group of groups) counts[group.status] = group._count._all;
  return { emails: rows.map(publicEmail), counts };
}

// Only a failed email can be resent. It goes back into the queue with a fresh
// attempt count, and its invitation is created again at send time.
async function resendEmail(emailId, platformUser, req) {
  const actor = actorOf(platformUser);
  const result = await prisma.$transaction(async (tx) => {
    const row = await tx.emailOutbox.findUnique({ where: { id: emailId } });
    if (!row) throw new PlatformError(404, 'EMAIL_NOT_FOUND', 'Email not found.');
    if (row.status !== 'FAILED') {
      throw new PlatformError(409, 'EMAIL_NOT_RESENDABLE', 'Only a failed email can be resent.');
    }
    await tx.emailOutbox.update({
      where: { id: row.id },
      data: { status: 'PENDING', attempts: 0, nextAttemptAt: new Date(), lastError: null },
    });
    await platformAudit.record(tx, {
      actor,
      action: ACTIONS.EMAIL_RESENT,
      targetType: 'EMAIL',
      targetId: row.id,
      tenantId: row.tenantId,
      metadata: { kind: row.kind },
      req,
    });
    return row;
  });
  emailOutbox.kick();
  return { id: result.id, status: 'PENDING' };
}

module.exports = {
  PlatformError,
  validateRegistration,
  slugify,
  invitationStatus,
  submitRegistration,
  approveRegistration,
  createManualCustomer,
  rejectRegistration,
  issueInvitation,
  revokeInvitation,
  getInvitationInfo,
  acceptInvitation,
  suspendTenant,
  reactivateTenant,
  listTenants,
  getTenantDetail,
  listRegistrations,
  getRegistration,
  overview,
  listAudit,
  listEmails,
  resendEmail,
};

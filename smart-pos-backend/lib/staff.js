'use strict';

/**
 * Who works for a business, and in what role.
 *
 * A person's role is a property of their MEMBERSHIP of a business (one login
 * can be a manager in one business and a cashier in another). `staffRole` on
 * the membership holds it; when it is empty the account-level `User.role` is
 * used, so older rows keep working. An Owner always works as an ADMIN.
 *
 * Every lookup here is bound to a business, so a person can only ever be found
 * through a business they actually belong to. That matters because `User` is a
 * global table: asking it directly would see everybody, in every business.
 */
const prisma = require('./prisma');
const { currentTenantId } = require('./tenantContext');

/** The role this membership gives, given the person's account-level role. */
function roleOf(membership, accountRole) {
  if (!membership) return accountRole;
  if (membership.role === 'OWNER') return 'ADMIN';
  return membership.staffRole || accountRole;
}

/** Role in the business chosen by a tenant-access decision (see lib/tenancy.js). */
function roleFromDecision(decision, accountRole) {
  return decision && decision.ok ? roleOf(decision.membership, accountRole) : accountRole;
}

/**
 * An ACTIVE member of the business, with their role there, or null when they
 * are not a member (or no business is in play). `db` may be a transaction.
 */
async function staffMember(db, userId, tenantId = currentTenantId()) {
  if (!userId || !tenantId) return null;
  const membership = await db.tenantMembership.findFirst({
    where: { userId, tenantId, isActive: true },
    include: { user: true },
  });
  if (!membership || !membership.user) return null;
  return {
    ...membership.user,
    role: roleOf(membership, membership.user.role),
    membershipRole: membership.role,
    isOwner: membership.role === 'OWNER',
  };
}

/**
 * Active staff of the current business holding one of `roles`, as
 * [{ id, name, email, role, hasPin }] ordered by name. For the small pick-lists a till
 * needs ("who can approve this", "who can take over my shift").
 */
async function listStaff({ roles, excludeUserId, tenantId = currentTenantId() }) {
  if (!tenantId) return [];
  const rows = await prisma.tenantMembership.findMany({
    where: {
      tenantId,
      isActive: true,
      user: { isActive: true, ...(excludeUserId ? { id: { not: excludeUserId } } : {}) },
    },
    include: { user: { select: { id: true, name: true, email: true, role: true, pinHash: true } } },
  });
  return rows
    .map(({ user, ...m }) => ({
      id: user.id,
      name: user.name,
      email: user.email,
      role: roleOf(m, user.role),
      hasPin: Boolean(user.pinHash),
    }))
    .filter((p) => roles.includes(p.role))
    .sort((a, b) => String(a.name || '').localeCompare(String(b.name || '')));
}

/** Number of active owners of a business. */
const countOwners = (db, tenantId) =>
  db.tenantMembership.count({ where: { tenantId, role: 'OWNER', isActive: true, user: { isActive: true } } });

module.exports = { roleOf, roleFromDecision, staffMember, listStaff, countOwners };

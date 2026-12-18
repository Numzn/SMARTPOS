'use strict';

/**
 * Account-level tenant/platform context, shared by login and profile, plus the
 * helpers the user-admin routes use to stay inside the caller's company.
 */
const prisma = require('./prisma');
const { evaluateTenantAccess } = require('./tenancy');

const memberOfTenant = (tenantId) => ({
  tenantMemberships: { some: { tenantId, isActive: true } },
});

async function getAccountContext(userId) {
  const [memberships, platformAccess] = await Promise.all([
    prisma.tenantMembership.findMany({
      where: { userId, isActive: true },
      select: {
        role: true,
        staffRole: true,
        branchId: true,
        endsAt: true,
        isActive: true,
        createdAt: true,
        tenant: { select: { id: true, slug: true, tradingName: true, status: true, isLegacyDataOwner: true } },
      },
    }),
    prisma.platformAccess.findUnique({ where: { userId } }),
  ]);
  const platform = platformAccess && platformAccess.isActive ? { role: platformAccess.role } : null;
  const decision = evaluateTenantAccess(memberships);
  const chosen = decision.ok ? decision.tenant : memberships[0] && memberships[0].tenant;
  return {
    platform,
    tenant: chosen
      ? { id: chosen.id, slug: chosen.slug, name: chosen.tradingName, status: chosen.status }
      : null,
    // `workspace.ok` says whether business routes will serve this person.
    workspace: decision.ok
      ? { ok: true }
      : { ok: false, code: decision.code, message: decision.error },
    decision,
  };
}

/**
 * Look up a user the caller is allowed to MANAGE (change role, status,
 * password or PIN). The target must be a member of the caller's company and of
 * no other company: a global identity shared by several companies cannot be
 * altered by any single one of them.
 */
async function findManagedUser(id, tenantId) {
  const user = await prisma.user.findFirst({
    where: { id, ...memberOfTenant(tenantId) },
    include: { tenantMemberships: { where: { isActive: true }, select: { tenantId: true } } },
  });
  if (!user) return { status: 404, error: 'User not found', code: 'USER_NOT_FOUND' };
  const elsewhere = user.tenantMemberships.some((m) => m.tenantId !== tenantId);
  if (elsewhere) {
    return {
      status: 403,
      code: 'SHARED_IDENTITY',
      error: 'This person belongs to more than one company, so only they can change their sign-in details.',
    };
  }
  const { tenantMemberships, ...rest } = user;
  return { user: rest };
}

/**
 * Look up a person in the caller's company for a change that only touches
 * THEIR ROLE OR STANDING IN THIS COMPANY (role, removal). Unlike
 * findManagedUser, belonging to other companies too is fine here, because the
 * role lives on the membership and the change cannot reach those companies.
 * Returns { user, membership, shared }.
 */
async function findStaffTarget(id, tenantId) {
  const user = await prisma.user.findFirst({
    where: { id, ...memberOfTenant(tenantId) },
    include: { tenantMemberships: { where: { isActive: true }, select: { id: true, tenantId: true, role: true, staffRole: true } } },
  });
  if (!user) return { status: 404, error: 'User not found', code: 'USER_NOT_FOUND' };
  const membership = user.tenantMemberships.find((m) => m.tenantId === tenantId);
  const shared = user.tenantMemberships.some((m) => m.tenantId !== tenantId);
  const { tenantMemberships, ...rest } = user;
  return { user: rest, membership, shared };
}

/** True when `targetId` is an owner of the caller's company and the caller is not one. */
async function isProtectedFromCaller(req, targetId) {
  if (req.user.tenantRole === 'OWNER') return false;
  const owner = await prisma.tenantMembership.findFirst({
    where: { userId: targetId, tenantId: req.user.tenantId, role: 'OWNER', isActive: true },
    select: { id: true },
  });
  return !!owner;
}

module.exports = { memberOfTenant, getAccountContext, findManagedUser, findStaffTarget, isProtectedFromCaller };

'use strict';

/**
 * The existing single business is the "legacy" tenant: it owns all business
 * data that is not yet tenant-keyed. The migration creates it for existing
 * databases; this makes fresh installs, seeds and tests converge on the same
 * state. Idempotent.
 */
const prisma = require('./prisma');
const { runAsSystem } = require('./tenantContext');

async function ensureDefaultTenant(client = prisma) {
  const existing = await client.tenant.findFirst({ where: { isLegacyDataOwner: true } });
  if (existing) return existing;
  // Bootstrap of the original workspace: it reads the one pre-merchant profile row, unfiltered.
  const profile = await runAsSystem('bootstrap original workspace', () => client.businessProfile.findUnique({ where: { id: 'default' } }));
  try {
    return await client.tenant.create({
      data: {
        id: 'tenant_legacy_default',
        slug: 'default',
        legalName: (profile && profile.tradingName) || 'Default business',
        tradingName: (profile && profile.tradingName) || 'Default business',
        tpin: (profile && profile.tpin) || null,
        contactName: 'Administrator',
        contactEmail: 'admin@localhost',
        status: 'ACTIVE',
        isLegacyDataOwner: true,
      },
    });
  } catch (e) {
    if (e && e.code === 'P2002') return client.tenant.findFirst({ where: { isLegacyDataOwner: true } });
    throw e;
  }
}

async function ensureDefaultMembership(userId, role, client = prisma) {
  const tenant = await ensureDefaultTenant(client);
  return client.tenantMembership.upsert({
    where: { userId_tenantId: { userId, tenantId: tenant.id } },
    create: { userId, tenantId: tenant.id, role: role === 'ADMIN' ? 'TENANT_ADMIN' : 'MEMBER', isActive: true },
    update: {},
  });
}

module.exports = { ensureDefaultTenant, ensureDefaultMembership };

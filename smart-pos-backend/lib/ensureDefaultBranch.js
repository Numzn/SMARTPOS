/**
 * Ensure a business's default operational branch exists. The original business's is code
 * "main" with its bhfId from the environment; every other business gets its own uniquely
 * coded "main" branch (lib/branchCode.js), with the bhfId from its own ZRA device settings.
 */

const prisma = require('./prisma');
const { currentTenantId, runWithTenant } = require('./tenantContext');
const { ORIGINAL_WORKSPACE, isOriginal, defaultBranchCode } = require('./branchCode');

const DEFAULT_BRANCH_CODE = 'main';

async function ensureDefaultBranch(tenantId = currentTenantId() || ORIGINAL_WORKSPACE, client = prisma) {
  if (isOriginal(tenantId)) {
    const bhfId = (process.env.BRANCH_ID || '000').padStart(3, '0').slice(-3);

    return client.branch.upsert({
      where: { code: DEFAULT_BRANCH_CODE },
      update: {
        bhfId,
        isActive: true,
      },
      create: {
        id: 'default-main-branch',
        code: DEFAULT_BRANCH_CODE,
        bhfId,
        name: process.env.BRANCH_NAME || 'Main Branch',
        address: process.env.BRANCH_ADDRESS || 'Lusaka, Zambia',
        province: process.env.BRANCH_PROVINCE || 'Lusaka',
        district: process.env.BRANCH_DISTRICT || 'Lusaka',
        isActive: true,
        zraRegistered: false,
      },
    });
  }

  // Another business: created once, then left exactly as its people edited it.
  return runWithTenant(tenantId, async () => {
    const code = defaultBranchCode(tenantId);
    const existing = await client.branch.findUnique({ where: { code } });
    if (existing) return existing;

    const own = await client.tenant.findUnique({ where: { id: tenantId } });
    if (!own) throw new Error(`ensureDefaultBranch: no business ${tenantId}`);
    const device = await client.zraDeviceSettings.findUnique({ where: { tenantId } });
    try {
      return await client.branch.create({
        data: {
          id: `branch_${tenantId}`,
          code,
          bhfId: (device && device.bhfId) || '000',
          name: 'Main Branch',
          address: own.address || 'Address not set yet',
          isActive: true,
          zraRegistered: false,
        },
      });
    } catch (e) {
      if (e && e.code === 'P2002') return client.branch.findUnique({ where: { code } }); // created a moment ago
      throw e;
    }
  });
}

module.exports = {
  DEFAULT_BRANCH_CODE,
  ensureDefaultBranch,
};

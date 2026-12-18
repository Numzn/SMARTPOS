'use strict';

/**
 * Everything a newly approved business needs before its first sign-in, created in the
 * same transaction as the business itself so there is never a half-set-up business:
 *
 *   - its own "main" branch (lib/ensureDefaultBranch.js, uniquely coded per business),
 *   - one register and one till on that branch, so its first till can be enrolled,
 *   - its receipt profile (its own registered name and TPIN),
 *   - its own role -> permission matrix (a copy of the defaults it then owns and can edit).
 *
 * Idempotent: running it again changes nothing that already exists.
 */
const { runWithTenant } = require('./tenantContext');
const { ensureDefaultBranch } = require('./ensureDefaultBranch');
const { ensureDefaultBusinessProfile } = require('./ensureBusinessProfile');
const { DEFAULT_PERMISSIONS } = require('./permissions');

const FIRST_REGISTER = { code: 'REG-01', name: 'Main register' };
const FIRST_TILL = { code: 'TILL-01', name: 'Till 1' };

async function provisionWorkspace(tx, tenant) {
  return runWithTenant(tenant.id, async () => {
    const branch = await ensureDefaultBranch(tenant.id, tx);

    let register = await tx.register.findFirst({ where: { branchId: branch.code } });
    if (!register) {
      register = await tx.register.create({ data: { ...FIRST_REGISTER, branchId: branch.code } });
    }
    let till = await tx.till.findFirst({ where: { registerId: register.id } });
    if (!till) {
      till = await tx.till.create({ data: { ...FIRST_TILL, registerId: register.id } });
    }

    await ensureDefaultBusinessProfile(tenant.id, tx);

    const rows = [];
    for (const [role, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
      for (const permission of permissions) rows.push({ role, permission, granted: true });
    }
    const made = await tx.rolePermission.createMany({ data: rows, skipDuplicates: true });

    return { branchCode: branch.code, registerId: register.id, tillId: till.id, permissionRows: made.count };
  });
}

module.exports = { provisionWorkspace, FIRST_REGISTER, FIRST_TILL };

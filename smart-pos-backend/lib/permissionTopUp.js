'use strict';

/**
 * Gives every business the permissions a release added since its role matrix was copied.
 *
 * Each business owns a copy of the default role -> permission matrix (made when it was approved).
 * A later release can add a permission to the defaults; without this, only the original business
 * would ever get it. This adds the MISSING rows, as granted, and nothing else:
 *
 *   - a permission an administrator switched off has a row (granted = false), so it is not found
 *     "missing" and stays off;
 *   - rows that exist are never changed or removed;
 *   - running it twice adds nothing the second time.
 *
 * It runs once when the server starts.
 */
const prisma = require('./prisma');
const { runAsSystem } = require('./tenantContext');
const { DEFAULT_PERMISSIONS, invalidatePermissionsCache } = require('./permissions');

async function topUpPermissions({ tenantIds } = {}) {
  const result = await runAsSystem('permission top-up for every business', async () => {
    const tenants = await prisma.tenant.findMany({
      where: tenantIds ? { id: { in: tenantIds } } : undefined,
      select: { id: true },
    });
    let added = 0;
    let businesses = 0;
    for (const { id: tenantId } of tenants) {
      const have = new Set(
        (await prisma.rolePermission.findMany({ where: { tenantId }, select: { role: true, permission: true } }))
          .map((r) => `${r.role}|${r.permission}`)
      );
      const missing = [];
      for (const [role, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
        for (const permission of permissions) {
          if (!have.has(`${role}|${permission}`)) missing.push({ tenantId, role, permission, granted: true });
        }
      }
      if (missing.length) {
        const made = await prisma.rolePermission.createMany({ data: missing, skipDuplicates: true });
        added += made.count;
        if (made.count) businesses += 1;
      }
    }
    return { added, businesses, checked: tenants.length };
  });
  if (result.added) invalidatePermissionsCache();
  return result;
}

module.exports = { topUpPermissions };

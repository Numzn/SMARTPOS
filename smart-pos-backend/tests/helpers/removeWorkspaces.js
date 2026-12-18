import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const { runAsSystem } = req('../../lib/tenantContext');

/**
 * Removes what approving a business creates for it (branch, register, till, receipt profile,
 * permission matrix) plus the audit rows it picked up, so a test can delete the business itself.
 * `tenantWhere` selects the businesses.
 */
export default async function removeWorkspaces(prisma, tenantWhere) {
  const tenants = await prisma.tenant.findMany({ where: tenantWhere, select: { id: true } });
  const ids = tenants.map((t) => t.id);
  if (!ids.length) return;
  await new Promise((r) => setTimeout(r, 300)); // background audit writes land first
  await runAsSystem('test cleanup of provisioned businesses', async () => {
    const where = { tenantId: { in: ids } };
    await prisma.till.deleteMany({ where });
    await prisma.register.deleteMany({ where });
    await prisma.businessProfile.deleteMany({ where });
    await prisma.rolePermission.deleteMany({ where });
    await prisma.auditLog.deleteMany({ where });
    await prisma.branch.deleteMany({ where });
  });
}

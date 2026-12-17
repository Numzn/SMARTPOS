/**
 * Vitest globalSetup: runs once, before any test file.
 *
 * Many integration tests assume the configurable role -> permission matrix
 * (the `role_permissions` table) is already seeded, as it is in every real
 * environment: docker-entrypoint.sh runs prisma/seed.js on start. A database
 * that has only had `prisma migrate deploy` applied (CI, a throwaway test
 * database) has no rows, and then lib/permissions.js falls back to the code
 * defaults until the first test writes a single row. From that moment the role
 * holds exactly that one grant, so every later request is a 403.
 *
 * This applies the same idempotent upsert as seed.js (it never changes a row
 * that already exists) and nothing else: no users, branches or business
 * profile, which individual tests create for themselves.
 */
import prisma from '../../lib/prisma.js';
import permissionsLib from '../../lib/permissions.js';

const { DEFAULT_PERMISSIONS } = permissionsLib;

export default async function setup() {
  try {
    for (const [role, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
      for (const permission of permissions) {
        await prisma.rolePermission.upsert({
          where: { role_permission: { role, permission } },
          update: {},
          create: { role, permission, granted: true },
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

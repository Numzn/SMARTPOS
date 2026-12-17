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
 * that already exists) for the original workspace, and nothing else: no users,
 * branches or business profile, which individual tests create for themselves.
 *
 * It uses its own plain Prisma client rather than lib/prisma.js: this runs in
 * the test runner's main process, outside any merchant context, and it names the
 * workspace it seeds explicitly.
 */
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { PrismaClient } = require('@prisma/client');
const { DEFAULT_PERMISSIONS } = require('../../lib/permissions.js');

const ORIGINAL_WORKSPACE = 'tenant_legacy_default';

export default async function setup() {
  const prisma = new PrismaClient();
  try {
    for (const [role, permissions] of Object.entries(DEFAULT_PERMISSIONS)) {
      for (const permission of permissions) {
        await prisma.rolePermission.upsert({
          where: { tenantId_role_permission: { tenantId: ORIGINAL_WORKSPACE, role, permission } },
          update: {},
          create: { tenantId: ORIGINAL_WORKSPACE, role, permission, granted: true },
        });
      }
    }
  } finally {
    await prisma.$disconnect();
  }
}

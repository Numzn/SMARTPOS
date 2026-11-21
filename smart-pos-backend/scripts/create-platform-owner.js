#!/usr/bin/env node
'use strict';

/**
 * Bootstrap a NUMZ platform owner. There is intentionally no default platform
 * account and no HTTP endpoint that can create one: the first owner is made by
 * someone with shell access to the server.
 *
 *   PLATFORM_OWNER_PASSWORD='...' node scripts/create-platform-owner.js --email you@numz.example --name "Your Name"
 *   node scripts/create-platform-owner.js --email existing@numz.example --existing
 *
 * The password comes from the environment (never argv, which is visible in the
 * process list). With --existing, an already-registered user is granted
 * platform access and their password is left untouched. A platform owner is
 * never given a customer membership, so they cannot reach customer data.
 */
const bcrypt = require('bcryptjs');
const prisma = require('../lib/prisma');
const { checkPassword } = require('../lib/passwordPolicy');

function arg(name) {
  const i = process.argv.indexOf(`--${name}`);
  return i > -1 ? process.argv[i + 1] : undefined;
}
const flag = (name) => process.argv.includes(`--${name}`);

async function main() {
  const email = (arg('email') || '').trim().toLowerCase();
  const name = (arg('name') || '').trim();
  if (!email) throw new Error('--email is required');

  const existing = await prisma.user.findUnique({ where: { email }, include: { tenantMemberships: true } });
  let userId;
  if (existing) {
    if (!flag('existing')) throw new Error(`A user with ${email} already exists. Re-run with --existing to grant it platform access.`);
    if (existing.tenantMemberships.some((m) => m.isActive)) {
      throw new Error('That user belongs to a customer company. Platform owners must be separate accounts; use a different email.');
    }
    userId = existing.id;
  } else {
    if (flag('existing')) throw new Error(`No user ${email} exists.`);
    if (name.length < 2) throw new Error('--name is required for a new account');
    const password = process.env.PLATFORM_OWNER_PASSWORD || '';
    const problems = checkPassword(password, { email });
    if (password.length < 12) problems.push('Platform owner passwords must be at least 12 characters.');
    if (problems.length) throw new Error(`PLATFORM_OWNER_PASSWORD rejected: ${problems.join(' ')}`);
    const user = await prisma.user.create({
      data: { email, name, password: await bcrypt.hash(password, 12), role: 'VIEWER', isActive: true },
    });
    userId = user.id;
  }

  await prisma.platformAccess.upsert({
    where: { userId },
    create: { userId, role: 'PLATFORM_OWNER', isActive: true },
    update: { isActive: true },
  });
  await prisma.platformAuditLog.create({
    data: { actorEmail: 'bootstrap-script', action: 'PLATFORM_OWNER_GRANTED', targetType: 'USER', targetId: userId, metadata: { email } },
  });
  console.log(`Platform owner ready: ${email}`);
}

main()
  .catch((e) => {
    console.error(`Failed: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

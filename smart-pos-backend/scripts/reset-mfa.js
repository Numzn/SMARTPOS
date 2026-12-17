#!/usr/bin/env node
'use strict';

/** For a lost phone: turns two-step sign-in off for one account. Needs shell access to the server. */
const prisma = require('../lib/prisma');

async function main() {
  const i = process.argv.indexOf('--email');
  const email = (i > -1 ? process.argv[i + 1] || '' : '').trim().toLowerCase();
  if (!email) throw new Error('--email is required');
  const user = await prisma.user.findUnique({ where: { email } });
  if (!user) throw new Error(`No user ${email} exists.`);
  const { count } = await prisma.userMfa.deleteMany({ where: { userId: user.id } });
  await prisma.user.update({ where: { id: user.id }, data: { tokenVersion: { increment: 1 } } });
  console.log(count ? `Two-step sign-in turned off for ${email}` : `${email} did not have two-step sign-in on`);
}

main()
  .catch((e) => {
    console.error(`Failed: ${e.message}`);
    process.exitCode = 1;
  })
  .finally(() => prisma.$disconnect());

const { PrismaClient } = require('@prisma/client');
const { extension } = require('./tenantScope');

// One client for the whole app. Every business query passes through the
// merchant scope (lib/tenantScope.js): filtered to, and stamped with, the
// merchant of the signed-in request.
const prisma = new PrismaClient().$extends(extension);

module.exports = prisma;

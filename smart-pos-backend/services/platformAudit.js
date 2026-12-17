'use strict';

/**
 * Platform audit trail. Separate from the customer-facing AuditLog on purpose:
 * it records NUMZ-side administration (registrations, provisioning, invitations,
 * suspension). Written inside the same transaction as the change it describes
 * whenever a transaction client is supplied, so the trail cannot disagree with
 * the data. Never stores tokens, passwords or hashes.
 */
const prisma = require('../lib/prisma');

const ACTIONS = Object.freeze({
  REGISTRATION_SUBMITTED: 'REGISTRATION_SUBMITTED',
  REGISTRATION_APPROVED: 'REGISTRATION_APPROVED',
  REGISTRATION_REJECTED: 'REGISTRATION_REJECTED',
  CUSTOMER_CREATED_MANUAL: 'CUSTOMER_CREATED_MANUAL',
  TENANT_PROVISIONED: 'TENANT_PROVISIONED',
  INVITATION_ISSUED: 'INVITATION_ISSUED',
  INVITATION_REVOKED: 'INVITATION_REVOKED',
  INVITATION_ACCEPTED: 'INVITATION_ACCEPTED',
  TENANT_SUSPENDED: 'TENANT_SUSPENDED',
  TENANT_REACTIVATED: 'TENANT_REACTIVATED',
  PLATFORM_ACCESS_DENIED: 'PLATFORM_ACCESS_DENIED',
  EMAIL_QUEUED: 'EMAIL_QUEUED',
  EMAIL_SENT: 'EMAIL_SENT',
  EMAIL_FAILED: 'EMAIL_FAILED',
  EMAIL_CANCELLED: 'EMAIL_CANCELLED',
  EMAIL_RESENT: 'EMAIL_RESENT',
  REGISTRATION_ALERT_CLAIMED: 'REGISTRATION_ALERT_CLAIMED',
  REGISTRATION_ALERT_SENT: 'REGISTRATION_ALERT_SENT',
  REGISTRATION_ALERT_FAILED: 'REGISTRATION_ALERT_FAILED',
});

const SENSITIVE = /token|password|secret|hash/i;

function scrub(meta) {
  if (!meta || typeof meta !== 'object') return undefined;
  const out = {};
  for (const [k, v] of Object.entries(meta)) {
    if (SENSITIVE.test(k)) continue;
    out[k] = v;
  }
  return out;
}

function ctx(req) {
  if (!req) return {};
  return {
    ipAddress: req.ip || null,
    userAgent: (req.headers && req.headers['user-agent'] ? String(req.headers['user-agent']) : '').slice(0, 300) || null,
  };
}

async function record(client, { actor, action, targetType, targetId, tenantId, metadata, req }) {
  const db = client || prisma;
  return db.platformAuditLog.create({
    data: {
      actorId: actor && actor.id ? actor.id : null,
      actorEmail: actor && actor.email ? actor.email : null,
      action,
      targetType: targetType || null,
      targetId: targetId || null,
      tenantId: tenantId || null,
      metadata: scrub(metadata),
      ...ctx(req),
    },
  });
}

module.exports = { ACTIONS, record };

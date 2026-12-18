'use strict';

/**
 * Email outbox. An approval writes its email row in the same transaction as
 * the approval, so "approved without an email queued" cannot happen.
 *
 * Delivery rules:
 *  - Rows are claimed with FOR UPDATE SKIP LOCKED under a lease, so two backend
 *    processes never claim the same row at the same time.
 *  - A row holds no secret. The invitation token is created at send time; if the
 *    send fails, that invitation is revoked straight away.
 *  - Four attempts (1 min, 5 min, 30 min between them), then FAILED, which the
 *    platform owner sees and can resend.
 *  - Nothing is sent to a customer that is no longer ACTIVE (CANCELLED).
 *  - Delivery is at-least-once: if the process dies after the mail is accepted
 *    but before SENT is written, the lease expires and the email is sent again.
 *    The earlier link is revoked by the newer invitation.
 */
const crypto = require('crypto');
const prisma = require('../lib/prisma');
const mailer = require('../lib/mailer');
const { createInvitation } = require('../lib/invitations');
const { invitationEmail, staffInvitationEmail, accessNoticeEmail } = require('../lib/emailTemplates');
const staffInvitations = require('../lib/staffInvitations');
const platformAudit = require('./platformAudit');
const { ACTIONS } = platformAudit;

const MAX_ATTEMPTS = 4;
const RETRY_DELAYS_MS = [60 * 1000, 5 * 60 * 1000, 30 * 60 * 1000];
const LEASE_MS = 5 * 60 * 1000;
const BATCH_SIZE = 10;
const POLL_MS = 30 * 1000;
const STATUSES = ['PENDING', 'SENDING', 'SENT', 'FAILED', 'CANCELLED'];

let running = false;
let rerun = false; // a kick arrived mid-run: go round again instead of dropping it
let timer = null;

const isEnabled = () => mailer.readConfig().enabled;

/** Called inside the approval transaction. */
async function enqueueInvitation(tx, { tenantId, registrationId, recipientEmail }) {
  return tx.emailOutbox.create({
    data: {
      kind: 'INVITATION',
      tenantId,
      recipientEmail,
      dedupeKey: `invitation:${registrationId}`,
    },
  });
}

async function claimDue(now) {
  const lockToken = crypto.randomUUID();
  const lockedUntil = new Date(now.getTime() + LEASE_MS);
  return prisma.$queryRaw`
    UPDATE "email_outbox" AS o
       SET status = 'SENDING',
           "lockToken" = ${lockToken},
           "lockedUntil" = ${lockedUntil},
           attempts = o.attempts + 1,
           "updatedAt" = now()
     WHERE o.id IN (
           SELECT e.id FROM "email_outbox" AS e
            WHERE (e.status = 'PENDING' AND e."nextAttemptAt" <= ${now})
               OR (e.status = 'SENDING' AND e."lockedUntil" < ${now})
            ORDER BY e."nextAttemptAt"
            LIMIT ${BATCH_SIZE}
            FOR UPDATE SKIP LOCKED)
    RETURNING o.id, o.kind, o."tenantId", o."recipientEmail", o."staffInvitationId", o.detail, o.attempts, o."lockToken"`;
}

// What is kept on the row. A provider's own message can quote the address, so only
// a short code is stored (the same codes EventPass uses). The one exception is a
// settings problem, whose text names the variable and never repeats its value.
function describeError(error) {
  if (error && error.code === 'EMAIL_CONFIG') return String(error.message).slice(0, 200);
  return mailer.failureCode(error);
}

/** Writes the final state for a claimed row, only if this worker still holds the lease. */
async function finish(row, status, { lastError = null, sentAt = null, nextAttemptAt, audit = null } = {}) {
  return prisma.$transaction(async (tx) => {
    const result = await tx.emailOutbox.updateMany({
      where: { id: row.id, status: 'SENDING', lockToken: row.lockToken },
      data: {
        status,
        lastError,
        sentAt,
        nextAttemptAt,
        lockToken: null,
        lockedUntil: null,
      },
    });
    if (result.count === 0) return false; // lease lost: another worker owns this row now
    if (audit) {
      await platformAudit.record(tx, {
        actor: null,
        action: audit,
        targetType: 'EMAIL',
        targetId: row.id,
        tenantId: row.tenantId,
        metadata: { kind: row.kind || 'INVITATION', attempts: row.attempts },
      });
    }
    return true;
  });
}

async function failAttempt(row, error) {
  const last = row.attempts >= MAX_ATTEMPTS;
  const delay = RETRY_DELAYS_MS[Math.min(row.attempts, RETRY_DELAYS_MS.length) - 1];
  return finish(row, last ? 'FAILED' : 'PENDING', {
    lastError: describeError(error),
    nextAttemptAt: last ? undefined : new Date(Date.now() + delay),
    audit: last ? ACTIONS.EMAIL_FAILED : null,
  });
}

async function deliver(row) {
  if (row.kind === 'STAFF_INVITATION') return deliverStaffInvitation(row);
  if (row.kind === 'ACCESS_NOTICE') return deliverAccessNotice(row);
  const tenant = await prisma.tenant.findUnique({
    where: { id: row.tenantId },
    select: { status: true, tradingName: true },
  });
  if (!tenant || tenant.status !== 'ACTIVE') {
    return finish(row, 'CANCELLED', {
      lastError: 'Customer is not active.',
      audit: ACTIONS.EMAIL_CANCELLED,
    });
  }

  // Configuration is checked inside the try, so a bad setup is a failed attempt
  // (retried, then visible), and no link is created before it passes.
  let issued = null;
  try {
    const cfg = mailer.readConfig();
    mailer.assertReady(cfg);
    issued = await prisma.$transaction(async (tx) => {
      const created = await createInvitation(tx, {
        tenantId: row.tenantId,
        email: row.recipientEmail,
        createdById: null,
      });
      await platformAudit.record(tx, {
        actor: null,
        action: ACTIONS.INVITATION_ISSUED,
        targetType: 'INVITATION',
        targetId: created.record.id,
        tenantId: row.tenantId,
        metadata: { email: row.recipientEmail, expiresAt: created.record.expiresAt, delivery: 'EMAIL' },
      });
      return created;
    });
    const message = invitationEmail({
      businessName: tenant.tradingName,
      inviteUrl: `${cfg.appUrl}/invite/${issued.token}`,
    });
    await mailer.send({ to: row.recipientEmail, ...message }, cfg);
  } catch (error) {
    if (issued) {
      await prisma.adminInvitation
        .updateMany({ where: { id: issued.record.id, usedAt: null }, data: { revokedAt: new Date() } })
        .catch(() => {});
    }
    return failAttempt(row, error);
  }

  return finish(row, 'SENT', { sentAt: new Date(), audit: ACTIONS.EMAIL_SENT });
}

/** A staff member's invitation: checked, then given a new link at send time, like the administrator one. */
async function deliverStaffInvitation(row) {
  let prepared = null;
  try {
    const cfg = mailer.readConfig();
    mailer.assertReady(cfg);
    prepared = await staffInvitations.prepareSend(row);
    if (prepared.skip) {
      return finish(row, 'CANCELLED', { lastError: prepared.skip, audit: ACTIONS.EMAIL_CANCELLED });
    }
    const message = staffInvitationEmail({
      businessName: prepared.businessName,
      inviterName: prepared.inviterName,
      roleLabel: prepared.roleLabel,
      accessEndsAt: prepared.inv.accessEndsAt,
      inviteUrl: `${cfg.appUrl}/invite/${prepared.link.token}`,
    });
    await mailer.send({ to: row.recipientEmail, ...message }, cfg);
  } catch (error) {
    if (prepared && prepared.inv) await staffInvitations.abandonLink(prepared.inv.id);
    return failAttempt(row, error);
  }
  return finish(row, 'SENT', { sentAt: new Date(), audit: ACTIONS.EMAIL_SENT });
}

/** "Someone was given Admin, Auditor or Owner access": a fixed notice to an Owner. No link, no secret. */
async function deliverAccessNotice(row) {
  const tenant = await prisma.tenant.findUnique({ where: { id: row.tenantId }, select: { status: true, tradingName: true } });
  if (!tenant || tenant.status !== 'ACTIVE') {
    return finish(row, 'CANCELLED', { lastError: 'Customer is not active.', audit: ACTIONS.EMAIL_CANCELLED });
  }
  try {
    const cfg = mailer.readConfig();
    mailer.assertReady(cfg);
    const d = row.detail || {};
    const message = accessNoticeEmail({
      businessName: tenant.tradingName,
      granteeName: d.granteeName,
      roleLabel: d.role === 'OWNER' ? 'Owner' : staffInvitations.ROLE_LABELS[d.role],
      grantedBy: d.grantedBy,
      via: d.via,
      at: d.at,
      reviewUrl: `${cfg.appUrl}/users`,
    });
    await mailer.send({ to: row.recipientEmail, ...message }, cfg);
  } catch (error) {
    return failAttempt(row, error);
  }
  return finish(row, 'SENT', { sentAt: new Date(), audit: ACTIONS.EMAIL_SENT });
}

/** Claims and processes due rows. Returns how many rows it handled. */
async function processDue() {
  if (!isEnabled()) return { handled: 0 };
  if (running) {
    rerun = true;
    return { handled: 0 };
  }
  running = true;
  let handled = 0;
  try {
    let rows;
    do {
      rerun = false;
      rows = await claimDue(new Date());
      handled += rows.length;
      for (const row of rows) {
        try {
          if (row.attempts > MAX_ATTEMPTS) {
            // Reclaimed after a crash more often than allowed: stop, do not loop forever.
            await finish(row, 'FAILED', { lastError: 'Interrupted too many times.', audit: ACTIONS.EMAIL_FAILED });
          } else {
            await deliver(row);
          }
        } catch (error) {
          console.error('[email] worker error:', describeError(error));
        }
      }
    } while (rows.length === BATCH_SIZE || rerun);
    return { handled };
  } finally {
    running = false;
  }
}

/** Runs the worker soon, without waiting for the next poll. No-op while email is disabled. */
function kick() {
  if (!isEnabled()) return;
  setImmediate(() => {
    processDue().catch((error) => console.error('[email] worker error:', describeError(error)));
  });
}

function startWorker() {
  if (timer) return;
  timer = setInterval(() => {
    processDue().catch((error) => console.error('[email] worker error:', describeError(error)));
  }, POLL_MS);
  timer.unref();
}

function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = {
  MAX_ATTEMPTS,
  STATUSES,
  enqueueInvitation,
  processDue,
  kick,
  startWorker,
  stopWorker,
  describeError,
  isEnabled,
};

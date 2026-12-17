'use strict';

/**
 * New-registration alert for the platform owner.
 *
 * The public registration form is open to anyone, so this can never be a
 * per-registration email: that would let a stranger flood the owner's inbox and
 * burn the shared Brevo daily allowance. Instead it is one digest, at most once
 * per interval (default one hour): "N new registrations are waiting", the company
 * names (escaped, trimmed, links removed), and a link to the portal.
 *
 * - Off unless EMAIL_ENABLED=true AND PLATFORM_ALERT_EMAIL is one valid address.
 * - The subject is fixed text. Nothing an applicant types reaches it.
 * - No contact name, email, phone or TPIN is ever included.
 * - The throttle lives in the platform audit log (REGISTRATION_ALERT_CLAIMED /
 *   _SENT / _FAILED), so it survives restarts and needs no schema change. A claim
 *   row is written under an advisory lock BEFORE sending, so two overlapping runs
 *   (or two server instances) cannot both send. A crash after the claim means the
 *   alert is treated as sent and the next one waits a full interval: it never
 *   sends twice, at the cost of occasionally skipping one.
 * - A failed send is retried after a short back-off (never faster than 15 minutes),
 *   and the registrations stay "new" until an alert has really been sent.
 */
const prisma = require('../lib/prisma');
const mailer = require('../lib/mailer');
const { registrationAlertEmail } = require('../lib/emailTemplates');
const { ACTIONS } = require('./platformAudit');

const LOCK_KEY = 76310042; // arbitrary, fixed: "registration alert" advisory lock
const FAILURE_BACKOFF_MS = 15 * 60 * 1000;
const POLL_MS = 60 * 1000;
const MAX_NAMES = 5;

let running = false;
let timer = null;

function intervalMs(env = process.env) {
  const n = Number(env.REGISTRATION_ALERT_INTERVAL_MS);
  return Number.isInteger(n) && n >= 1000 ? n : 60 * 60 * 1000;
}

/** The one address that receives alerts, or null (nobody) when unset or not a single valid address. */
function recipient(env = process.env) {
  const value = (env.PLATFORM_ALERT_EMAIL || '').trim();
  return mailer.isMailbox(value) ? value : null;
}

function isActive(env = process.env) {
  return mailer.readConfig(env).enabled && !!recipient(env);
}

async function lastRow(db, action) {
  return db.platformAuditLog.findFirst({ where: { action }, orderBy: { createdAt: 'desc' } });
}

/**
 * Sends one alert if one is due. Returns { sent, reason }. Safe to call often:
 * it does nothing unless active, not throttled, and there is something new.
 */
async function process_(now = new Date(), env = process.env) {
  if (!isActive(env)) return { sent: false, reason: 'inactive' };
  if (running) return { sent: false, reason: 'busy' };
  running = true;
  try {
    // Reserve the slot under an advisory lock, then release the lock before the (slow) send.
    const claim = await prisma.$transaction(async (tx) => {
      const [{ locked }] = await tx.$queryRaw`select pg_try_advisory_xact_lock(${LOCK_KEY}) as locked`;
      if (!locked) return null;

      const lastClaim = await lastRow(tx, ACTIONS.REGISTRATION_ALERT_CLAIMED);
      const lastSent = await lastRow(tx, ACTIONS.REGISTRATION_ALERT_SENT);
      const lastFailed = await lastRow(tx, ACTIONS.REGISTRATION_ALERT_FAILED);
      if (lastClaim) {
        const failedAfterClaim = lastFailed && lastFailed.createdAt >= lastClaim.createdAt;
        const wait = failedAfterClaim ? Math.min(FAILURE_BACKOFF_MS, intervalMs(env)) : intervalMs(env);
        if (now.getTime() < lastClaim.createdAt.getTime() + wait) return null;
      }

      const where = {
        status: 'PENDING',
        source: 'SELF_SERVICE',
        ...(lastSent ? { createdAt: { gt: lastSent.createdAt } } : {}),
      };
      const newCount = await tx.customerRegistration.count({ where });
      if (newCount === 0) return null;
      const waiting = await tx.customerRegistration.count({ where: { status: 'PENDING', source: 'SELF_SERVICE' } });
      const rows = await tx.customerRegistration.findMany({
        where,
        orderBy: { createdAt: 'asc' },
        take: MAX_NAMES,
        select: { tradingName: true },
      });
      await tx.platformAuditLog.create({
        data: { action: ACTIONS.REGISTRATION_ALERT_CLAIMED, metadata: { newCount, waiting } },
      });
      return { newCount, waiting, names: rows.map((r) => r.tradingName) };
    });
    if (!claim) return { sent: false, reason: 'nothing due' };

    const cfg = mailer.readConfig(env);
    try {
      mailer.assertReady(cfg);
      const message = registrationAlertEmail({
        newCount: claim.newCount,
        waiting: claim.waiting,
        names: claim.names,
        portalUrl: `${cfg.appUrl}/platform/registrations`,
      });
      await mailer.send({ to: recipient(env), ...message }, cfg);
      await prisma.platformAuditLog.create({
        data: { action: ACTIONS.REGISTRATION_ALERT_SENT, metadata: { newCount: claim.newCount, waiting: claim.waiting } },
      });
      return { sent: true, newCount: claim.newCount, waiting: claim.waiting };
    } catch (error) {
      const code = error && error.code === 'EMAIL_CONFIG' ? 'EMAIL_CONFIG' : mailer.failureCode(error);
      await prisma.platformAuditLog.create({
        data: { action: ACTIONS.REGISTRATION_ALERT_FAILED, metadata: { code } },
      });
      return { sent: false, reason: code };
    }
  } finally {
    running = false;
  }
}

function logError(error) {
  console.error('[alerts] error:', error && error.code ? error.code : 'UNKNOWN');
}

/** Called after a registration is saved. Never throws, never delays the response. */
function kick() {
  if (!isActive()) return;
  setImmediate(() => {
    process_().catch(logError);
  });
}

/** Also runs on a timer, so a registration held back by the throttle is reported once the interval ends. */
function startWorker() {
  if (timer) return;
  timer = setInterval(() => {
    process_().catch(logError);
  }, POLL_MS);
  timer.unref();
}

function stopWorker() {
  if (timer) clearInterval(timer);
  timer = null;
}

module.exports = { process: process_, kick, startWorker, stopWorker, isActive, recipient, intervalMs };

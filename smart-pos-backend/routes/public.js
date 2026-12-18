'use strict';

/**
 * /api/public — unauthenticated endpoints: customer self-registration and the
 * administrator-invitation landing/accept calls. Everything here is rate
 * limited, returns generic messages (no account/company enumeration), and is
 * never cached. Self-registration only records an application: it creates no
 * user, no tenant and no credentials.
 */
const express = require('express');
const rateLimit = require('express-rate-limit');
const svc = require('../services/platformService');
const staffInvitations = require('../lib/staffInvitations');
const registrationChallenge = require('../lib/registrationChallenge');

const DEFAULT_LIMITS = {
  register: { windowMs: 60 * 60 * 1000, max: 30 },
  inviteRead: { windowMs: 15 * 60 * 1000, max: 40 },
  inviteAccept: { windowMs: 15 * 60 * 1000, max: 10 },
  challenge: { windowMs: 15 * 60 * 1000, max: 60 },
};

// Invitation routes are keyed by address AND link, so one person retrying
// does not use up the allowance of everyone behind the same gateway.
function limiter({ windowMs, max }) {
  return rateLimit({
    windowMs,
    max,
    keyGenerator: (req) => `${req.ip}|${req.params?.token || ''}`,
    standardHeaders: true,
    legacyHeaders: false,
    message: { error: 'Too many requests. Please try again later.', code: 'RATE_LIMITED' },
  });
}

function buildPublicRouter(limits = DEFAULT_LIMITS) {
  const router = express.Router();

  router.use((req, res, next) => {
    res.set({
      'Cache-Control': 'no-store',
      'Referrer-Policy': 'no-referrer',
      'X-Content-Type-Options': 'nosniff',
    });
    next();
  });

  const fail = (res, error) => {
    if (error instanceof svc.PlatformError || error instanceof staffInvitations.StaffInviteError) {
      return res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
    }
    console.error('Public route error:', error);
    return res.status(500).json({ error: 'Something went wrong.', code: 'INTERNAL_ERROR' });
  };

  // A fresh puzzle for the sign-up form (see lib/registrationChallenge.js).
  router.get('/registration-challenge', limiter(limits.challenge || DEFAULT_LIMITS.challenge), (req, res) => {
    res.json(registrationChallenge.issue());
  });

  router.post('/registrations', limiter(limits.register), async (req, res) => {
    try {
      const body = req.body || {};
      // Honeypot: real people never fill the hidden "website" field. Behave
      // exactly as if it succeeded so a bot learns nothing.
      if (typeof body.website === 'string' && body.website.trim() !== '') {
        return res.status(202).json({ message: 'Thank you. Your registration has been received.' });
      }
      const proved = registrationChallenge.verify(body.challenge, body.proof);
      if (!proved.ok) {
        return res.status(400).json({
          error: 'We could not check that this form was filled in by a person. Please reload the page and try again.',
          code: 'CHALLENGE_FAILED',
        });
      }
      await svc.submitRegistration(body, { source: 'SELF_SERVICE', ip: req.ip, actor: null, req });
      return res.status(202).json({ message: 'Thank you. Your registration has been received and will be reviewed by NUMZ.' });
    } catch (error) {
      return fail(res, error);
    }
  });

  router.get('/invitations/:token', limiter(limits.inviteRead), async (req, res) => {
    try {
      // A staff link (from someone in a business) or the administrator link NUMZ sends on approval.
      return res.json((await staffInvitations.getInfo(req.params.token)) || (await svc.getInvitationInfo(req.params.token)));
    } catch (error) {
      return fail(res, error);
    }
  });

  router.post('/invitations/:token/accept', limiter(limits.inviteAccept), async (req, res) => {
    try {
      const { name, password } = req.body || {};
      const staff = await staffInvitations.accept(req.params.token, { name, password }, req);
      return res.json(staff || (await svc.acceptInvitation(req.params.token, { name, password }, req)));
    } catch (error) {
      return fail(res, error);
    }
  });

  return router;
}

module.exports = buildPublicRouter();
module.exports.buildPublicRouter = buildPublicRouter;

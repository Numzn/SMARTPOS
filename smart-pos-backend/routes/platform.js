'use strict';

/**
 * /api/platform — NUMZ platform administration. Separate namespace, separate
 * authorisation (PlatformAccess), separate audit trail. Customer roles never
 * reach here, and platform owners never reach customer business routes.
 */
const express = require('express');
const { authenticateAccount } = require('../middleware/auth');
const { requirePlatformOwner } = require('../middleware/platform');
const svc = require('../services/platformService');

const router = express.Router();
router.use(authenticateAccount, requirePlatformOwner);

function handle(fn) {
  return async (req, res) => {
    try {
      res.set('Cache-Control', 'no-store');
      await fn(req, res);
    } catch (error) {
      if (error instanceof svc.PlatformError) {
        return res.status(error.status).json({ error: error.message, code: error.code, details: error.details });
      }
      console.error('Platform route error:', error);
      return res.status(500).json({ error: 'Something went wrong.', code: 'INTERNAL_ERROR' });
    }
  };
}

router.get('/overview', handle(async (req, res) => res.json(await svc.overview())));

router.get('/customers', handle(async (req, res) => res.json(await svc.listTenants(req.query))));
router.get('/customers/:id', handle(async (req, res) => res.json(await svc.getTenantDetail(req.params.id))));

// Manual registration by the platform owner. approveNow (default true) provisions
// the tenant and the first-admin invitation in the same transaction.
router.post('/customers', handle(async (req, res) => {
  const approveNow = req.body && req.body.approveNow === false ? false : true;
  const out = await svc.createManualCustomer(req.body, req.user, { approveNow, req });
  res.status(201).json(out);
}));

router.post('/customers/:id/suspend', handle(async (req, res) => {
  res.json(await svc.suspendTenant(req.params.id, req.body || {}, req.user, req));
}));
router.post('/customers/:id/reactivate', handle(async (req, res) => {
  res.json(await svc.reactivateTenant(req.params.id, req.user, req));
}));

router.post('/customers/:id/invitations', handle(async (req, res) => {
  res.status(201).json(await svc.issueInvitation(req.params.id, req.body && req.body.email, req.user, req));
}));
router.delete('/customers/:id/invitations/:invitationId', handle(async (req, res) => {
  res.json(await svc.revokeInvitation(req.params.id, req.params.invitationId, req.user, req));
}));

router.get('/registrations', handle(async (req, res) => res.json(await svc.listRegistrations(req.query))));
router.get('/registrations/:id', handle(async (req, res) => res.json(await svc.getRegistration(req.params.id))));
router.post('/registrations/:id/approve', handle(async (req, res) => {
  const out = await svc.approveRegistration(req.params.id, req.user, req, {
    acknowledgeDuplicates: Boolean(req.body && req.body.acknowledgeDuplicates === true),
  });
  res.status(out.created ? 201 : 200).json(out);
}));
router.post('/registrations/:id/reject', handle(async (req, res) => {
  res.json(await svc.rejectRegistration(req.params.id, req.body && req.body.reason, req.user, req));
}));

router.get('/audit', handle(async (req, res) => res.json(await svc.listAudit(req.query))));

router.get('/emails', handle(async (req, res) => res.json(await svc.listEmails(req.query))));
router.post('/emails/:id/resend', handle(async (req, res) => res.json(await svc.resendEmail(req.params.id, req.user, req))));

module.exports = router;

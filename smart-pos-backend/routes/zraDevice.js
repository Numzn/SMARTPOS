'use strict';

/**
 * A business's own ZRA tax device (VSDC) settings.
 *
 *   GET  /api/zra/device/ready  whether this business can sell yet (any signed-in person; no settings shown)
 *   GET  /api/zra/device        what is saved (never the password) and the device's state
 *   PUT  /api/zra/device        save the settings (zra:admin: Admins and Owners)
 *   POST /api/zra/device/test   reach the device and sign in, and record the result
 *
 * Initialising the device with ZRA stays at POST /api/vsdc/initialize, now for this business's own device.
 * The original business keeps the server's settings and cannot change them from here.
 */
const express = require('express');
const realAuth = require('../middleware/auth');
const auditService = require('../services/auditService');
const vsdcService = require('../services/vsdcService');
const zraDevice = require('../lib/zraDevice');

const original = (req) => req.user.tenantId === zraDevice.ORIGINAL_WORKSPACE;

function fail(res, err, fallback) {
  if (err instanceof zraDevice.ZraDeviceError) {
    return res.status(err.status).json({ error: err.message, code: err.code, details: err.fields });
  }
  if (err instanceof zraDevice.ZraNotConfiguredError) {
    return res.status(err.status).json({ error: err.message, code: err.code });
  }
  console.error(`ZRA device settings error: ${err.message}`);
  return res.status(500).json({ error: fallback });
}

/** The router, built with the given sign-in checks (tests supply their own; the server uses the real ones). */
function buildRouter({ authenticateToken, requirePermission } = realAuth) {
  const router = express.Router();

  // The till asks this before checkout so it can say "ask your administrator to set up the ZRA device"
  // instead of letting someone build a basket that cannot be sold.
  router.get('/ready', authenticateToken, async (req, res) => {
    try {
      if (require('../lib/zraMode').zraOff()) return res.json({ ready: true });
      await zraDevice.assertConfigured(req.user.tenantId);
      res.json({ ready: true });
    } catch (err) {
      if (err instanceof zraDevice.ZraNotConfiguredError) {
        const perms = req.user.permissions || [];
        return res.json({ ready: false, code: err.code, message: err.message, canConfigure: perms.includes('zra:admin') });
      }
      fail(res, err, 'Failed to check the ZRA device');
    }
  });

  router.get('/', authenticateToken, requirePermission('zra:admin'), async (req, res) => {
    try {
      const managedByServer = original(req);
      const row = managedByServer ? null : await zraDevice.getRow(req.user.tenantId);
      let status = null;
      try {
        status = await vsdcService.getDeviceStatus();
      } catch (err) {
        if (!(err instanceof zraDevice.ZraNotConfiguredError)) throw err;
      }
      res.json({
        managedByServer,
        configured: managedByServer || Boolean(row),
        mode: (process.env.VSDC_MODE || 'mock').toLowerCase() === 'official' ? 'official' : 'test',
        settings: zraDevice.publicView(row),
        status,
      });
    } catch (err) {
      fail(res, err, 'Failed to load the ZRA device settings');
    }
  });

  router.put('/', authenticateToken, requirePermission('zra:admin'), async (req, res) => {
    try {
      const before = await zraDevice.getRow(req.user.tenantId);
      const row = await zraDevice.save(req.user.tenantId, req.body, req.user.userId);
      auditService.safeLog(auditService.eventTypes.SETTINGS_UPDATE, {
        ...auditService.contextFromReq(req),
        entityType: 'ZRA_DEVICE',
        entityId: row.id,
        action: before ? 'UPDATE' : 'CREATE',
        // What changed, never the password.
        newValues: { tpin: row.tpin, bhfId: row.bhfId, dvcSrlNo: row.dvcSrlNo, baseUrl: row.baseUrl, enabled: row.enabled, passwordChanged: Boolean(req.body && req.body.password) },
        description: `ZRA tax device settings ${before ? 'updated' : 'created'}`,
        riskLevel: 'HIGH',
      });
      res.json({ settings: zraDevice.publicView(row) });
    } catch (err) {
      fail(res, err, 'Failed to save the ZRA device settings');
    }
  });

  router.post('/test', authenticateToken, requirePermission('zra:admin'), async (req, res) => {
    try {
      const tenantId = req.user.tenantId;
      // Use what is saved right now, not a copy from a few seconds ago.
      zraDevice.forget(tenantId);
      await vsdcService.prime(tenantId);

      const ping = await vsdcService.ping();
      let ok = false;
      let message = 'The tax device did not answer. Check the address and that the VSDC is running.';
      if (ping.success) {
        const auth = await vsdcService.authenticate();
        ok = Boolean(auth.success);
        message = ok ? 'Connected and signed in to the tax device.' : 'The device answered, but the username or password was refused.';
      }
      if (!original(req)) await zraDevice.recordCheck(tenantId, ok, message);
      auditService.safeLog(auditService.eventTypes.SETTINGS_UPDATE, {
        ...auditService.contextFromReq(req),
        entityType: 'ZRA_DEVICE',
        action: 'TEST',
        description: `ZRA tax device connection test: ${ok ? 'passed' : 'failed'}`,
        riskLevel: 'LOW',
      });
      res.json({ ok, message });
    } catch (err) {
      fail(res, err, 'Failed to test the ZRA device');
    }
  });

  return router;
}

module.exports = buildRouter();
module.exports.buildRouter = buildRouter;

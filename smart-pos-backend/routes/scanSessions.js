'use strict';

const express = require('express');
const rateLimit = require('express-rate-limit');
const router = express.Router();
const prisma = require('../lib/prisma');
const { authenticateToken, requirePermission } = require('../middleware/auth');
const { enrolLimiter } = require('../middleware/rateLimit');
const { runAsSystem } = require('../lib/tenantContext');
const scan = require('../lib/scanSession');

const scanLimiter = rateLimit({
  windowMs: 60 * 1000,
  max: 120,
  standardHeaders: true,
  legacyHeaders: false,
  keyGenerator: (req) => `scan|${req.scanSession.id}`,
  message: { error: 'Scanning too fast. Wait a moment.', code: 'RATE_LIMITED' },
});

// The phone's lookup: what this barcode already is in the business, if anything.
const productFor = (barcode) =>
  prisma.product.findFirst({ where: { OR: [{ barcode }, { sku: barcode }] }, select: { id: true, name: true } });

/* ---------- the phone ---------- */

router.post('/pair', enrolLimiter, async (req, res) => {
  try {
    const code = req.body?.code;
    const invalid = { error: 'That code has expired or was already used. Show a new one.', code: 'SCAN_CODE_INVALID' };
    if (typeof code !== 'string' || !scan.CODE_PATTERN.test(code)) return res.status(400).json(invalid);

    const token = scan.generateToken();
    const session = await runAsSystem('scan pairing', async () => {
      const now = new Date();
      const codeHash = scan.hashToken(code);
      // Conditional update, so two phones cannot both use one code.
      const claimed = await prisma.scanSession.updateMany({
        where: { codeHash, pairedAt: null, endedAt: null, codeExpiresAt: { gt: now } },
        data: { tokenHash: scan.hashToken(token), pairedAt: now, lastActivityAt: now },
      });
      if (claimed.count !== 1) return null;
      return prisma.scanSession.findUnique({
        where: { codeHash },
        select: { tenant: { select: { tradingName: true } } },
      });
    });
    if (!session) return res.status(400).json(invalid);
    res.json({ token, businessName: session.tenant.tradingName });
  } catch (error) {
    console.error('Scan pairing failed:', error);
    res.status(500).json({ error: 'Could not connect the phone.' });
  }
});

router.post('/scan', scan.authenticatePhone, scanLimiter, async (req, res) => {
  try {
    const barcode = scan.normaliseBarcode(req.body?.barcode);
    const clientId = typeof req.body?.scanId === 'string' ? req.body.scanId : '';
    if (!barcode || !/^[A-Za-z0-9-]{8,64}$/.test(clientId)) {
      return res.status(400).json({ error: 'That barcode could not be read.', code: 'BAD_BARCODE' });
    }
    const sessionId = req.scanSession.id;
    const where = { sessionId_clientId: { sessionId, clientId } };
    if (!(await prisma.scanEvent.findUnique({ where }))) {
      if ((await prisma.scanEvent.count({ where: { sessionId } })) >= scan.MAX_EVENTS) {
        return res.status(409).json(scan.ENDED);
      }
      try {
        await prisma.scanEvent.create({ data: { sessionId, clientId, barcode } });
      } catch (error) {
        if (error.code !== 'P2002') throw error; // the same read arrived twice at once
      }
    }
    await prisma.scanSession.update({ where: { id: sessionId }, data: { lastActivityAt: new Date() } });
    const product = await productFor(barcode);
    res.json({ found: Boolean(product), productName: product?.name ?? null });
  } catch (error) {
    console.error('Scan failed:', error);
    res.status(500).json({ error: 'Could not send that scan.' });
  }
});

router.post('/leave', scan.authenticatePhone, async (req, res) => {
  try {
    await prisma.scanSession.update({ where: { id: req.scanSession.id }, data: { endedAt: new Date() } });
    res.status(204).end();
  } catch (error) {
    console.error('Scan leave failed:', error);
    res.status(500).json({ error: 'Could not disconnect.' });
  }
});

/* ---------- the Products page ---------- */

const signedIn = [authenticateToken, requirePermission('products:write')];
const mine = (req) => prisma.scanSession.findFirst({ where: { id: req.params.id, userId: req.user.userId } });

router.post('/', ...signedIn, async (req, res) => {
  try {
    const code = scan.generateCode();
    const now = new Date();
    // One scanner per person, and yesterday's sessions are not worth keeping.
    await prisma.scanSession.updateMany({ where: { userId: req.user.userId, endedAt: null }, data: { endedAt: now } });
    await prisma.scanSession.deleteMany({ where: { createdAt: { lt: new Date(now.getTime() - 24 * 60 * 60 * 1000) } } });
    const session = await prisma.scanSession.create({
      data: {
        userId: req.user.userId,
        codeHash: scan.hashToken(code),
        codeExpiresAt: new Date(now.getTime() + scan.CODE_TTL_MS),
      },
    });
    res.status(201).json({ id: session.id, code, expiresAt: session.codeExpiresAt });
  } catch (error) {
    console.error('Could not start a scan session:', error);
    res.status(500).json({ error: 'Could not start phone scanning.' });
  }
});

router.get('/:id/events', ...signedIn, async (req, res) => {
  try {
    const session = await mine(req);
    if (!session) return res.status(404).json({ error: 'No such scanning session.' });
    const after = Number.parseInt(req.query.after, 10) || 0;
    const events = await prisma.scanEvent.findMany({
      where: { sessionId: session.id, id: { gt: after } },
      orderBy: { id: 'asc' },
      take: 20,
    });
    const withProducts = await Promise.all(
      events.map(async (e) => ({ seq: e.id, barcode: e.barcode, productId: (await productFor(e.barcode))?.id ?? null }))
    );
    res.json({ status: scan.statusOf(session), events: withProducts });
  } catch (error) {
    console.error('Could not read scans:', error);
    res.status(500).json({ error: 'Could not read scans.' });
  }
});

router.delete('/:id', ...signedIn, async (req, res) => {
  try {
    const session = await mine(req);
    if (session && !session.endedAt) {
      await prisma.scanSession.update({ where: { id: session.id }, data: { endedAt: new Date() } });
    }
    res.status(204).end();
  } catch (error) {
    console.error('Could not end a scan session:', error);
    res.status(500).json({ error: 'Could not stop phone scanning.' });
  }
});

module.exports = router;

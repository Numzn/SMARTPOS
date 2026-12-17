import { describe, it, expect, beforeEach, afterAll } from 'vitest';
import request from 'supertest';
import express from 'express';
import { createRequire } from 'node:module';
import testData from '../helpers/testData.js';
import publicRoutes from '../../routes/public.js';

// Shared module instances (Node's require cache), as in the email outbox test.
const req = createRequire(import.meta.url);
const mailer = req('../../lib/mailer.js');
const alerts = req('../../services/registrationAlerts.js');
const svc = req('../../services/platformService.js');
const { prisma } = testData;
const { buildPublicRouter } = publicRoutes;

const BIG = { register: { windowMs: 1000, max: 1000 }, inviteRead: { windowMs: 1000, max: 1000 }, inviteAccept: { windowMs: 1000, max: 1000 } };
const app = express();
app.use(express.json());
app.use('/api/public', buildPublicRouter(BIG));

const EMAIL_ENV = {
  EMAIL_ENABLED: 'true',
  EMAIL_PROVIDER: 'smtp',
  EMAIL_HOST: '10.99.2.1',
  EMAIL_PORT: '2525',
  EMAIL_TLS_SERVERNAME: 'smtp-relay.brevo.com',
  EMAIL_USER: 'test-user',
  EMAIL_PASSWORD: 'test-password',
  EMAIL_FROM: 'arlets@numz.site',
  PUBLIC_APP_URL: 'https://pos.lab.numz.site',
};
const OWNER_ADDRESS = 'owner-alerts@platform.test';
const KEYS = [...Object.keys(EMAIL_ENV), 'PLATFORM_ALERT_EMAIL', 'REGISTRATION_ALERT_INTERVAL_MS'];
const ALERT_ACTIONS = ['REGISTRATION_ALERT_CLAIMED', 'REGISTRATION_ALERT_SENT', 'REGISTRATION_ALERT_FAILED'];
const FIXED_SUBJECT = 'NUMZ POS: new registrations waiting';
const HOUR = 60 * 60 * 1000;

function alertsOn(extra = {}) {
  for (const key of KEYS) delete process.env[key];
  Object.assign(process.env, EMAIL_ENV, { PLATFORM_ALERT_EMAIL: OWNER_ADDRESS }, extra);
}
function alertsOff() {
  for (const key of KEYS) delete process.env[key];
}

let sent = [];
let failing = null;
function installSender() {
  mailer.setSenderForTests(async (message) => {
    if (failing) throw failing;
    sent.push(message);
    return { accepted: [message.to] };
  });
}

let seq = 0;
const uniq = () => `${Date.now()}${++seq}`;
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
// Saves a registration with alerts switched off, so the automatic alert (kick) cannot
// run in the background and race the explicit alerts.process() calls below. The
// automatic path has its own test.
async function register(over = {}, source = 'SELF_SERVICE') {
  const saved = {};
  for (const key of KEYS) saved[key] = process.env[key];
  for (const key of KEYS) delete process.env[key];
  try {
    return await registerNow(over, source);
  } finally {
    for (const key of KEYS) if (saved[key] !== undefined) process.env[key] = saved[key];
  }
}
async function registerNow(over = {}, source = 'SELF_SERVICE') {
  const n = uniq();
  return svc.submitRegistration(
    {
      legalName: `TEST-Alert-${n} Limited`,
      tradingName: `TEST-Alert-${n}`,
      contactName: 'Chanda Mwansa',
      contactEmail: `owner-${n}@alerts.test`,
      contactPhone: '+260 977 123456',
      adminName: 'Chanda Mwansa',
      adminEmail: `admin-${n}@alerts.test`,
      tpin: 'TPIN123456',
      ...over,
    },
    { source, ip: '127.0.0.1', actor: null }
  );
}
async function clearAlertRows() {
  await prisma.platformAuditLog.deleteMany({ where: { action: { in: ALERT_ACTIONS } } });
}
async function actionCount(action) {
  return prisma.platformAuditLog.count({ where: { action } });
}

beforeEach(async () => {
  alertsOff();
  sent = [];
  failing = null;
  installSender();
  await clearAlertRows();
  // Baseline: registrations from other test files that exist now are "already alerted".
  await prisma.platformAuditLog.create({ data: { action: 'REGISTRATION_ALERT_SENT', metadata: { newCount: 0, waiting: 0 } } });
  await sleep(10);
});

afterAll(async () => {
  alertsOff();
  mailer.setSenderForTests(null);
  await clearAlertRows();
  const mine = await prisma.customerRegistration.findMany({ where: { tradingName: { startsWith: 'TEST-Alert-' } }, select: { id: true } });
  await prisma.platformAuditLog.deleteMany({ where: { targetId: { in: mine.map((m) => m.id) } } });
  await prisma.customerRegistration.deleteMany({ where: { tradingName: { startsWith: 'TEST-Alert-' } } });
});

describe('switched off', () => {
  it('sends nothing while email is disabled', async () => {
    alertsOn({ EMAIL_ENABLED: 'false' });
    await register();
    expect(await alerts.process()).toMatchObject({ sent: false, reason: 'inactive' });
    expect(sent).toHaveLength(0);
  });

  it('sends nothing until an alert address is set', async () => {
    alertsOn();
    delete process.env.PLATFORM_ALERT_EMAIL;
    await register();
    expect(await alerts.process()).toMatchObject({ sent: false, reason: 'inactive' });
    expect(sent).toHaveLength(0);
  });

  it('accepts one address only, never a list or a header trick', async () => {
    for (const bad of ['a@b.zm, c@d.zm', 'Name <a@b.zm>', 'a@b.zm\nBcc: x@y.zm']) {
      alertsOn({ PLATFORM_ALERT_EMAIL: bad });
      await register();
      expect(await alerts.process()).toMatchObject({ sent: false, reason: 'inactive' });
    }
    expect(sent).toHaveLength(0);
  });
});

describe('the digest', () => {
  it('sends one email with a fixed subject, the company name and a portal link, and no personal details', async () => {
    alertsOn();
    const r = await register();
    const out = await alerts.process();
    expect(out).toMatchObject({ sent: true, newCount: 1 });
    expect(sent).toHaveLength(1);
    const m = sent[0];
    expect(m.to).toBe(OWNER_ADDRESS);
    expect(m.subject).toBe(FIXED_SUBJECT);
    for (const body of [m.text, m.html]) {
      expect(body).toContain(r.tradingName);
      expect(body).toContain('https://pos.lab.numz.site/platform/registrations');
      expect(body).not.toContain('Chanda');
      expect(body).not.toContain('alerts.test');
      expect(body).not.toContain('977');
      expect(body).not.toContain('TPIN123456');
    }
    expect(await actionCount('REGISTRATION_ALERT_CLAIMED')).toBe(1);
  });

  it('sends the alert automatically after a public registration', async () => {
    alertsOn();
    const n = uniq();
    const res = await request(app).post('/api/public/registrations').send({
      legalName: `TEST-Alert-${n} Limited`, tradingName: `TEST-Alert-${n}`, contactName: 'Pat Banda',
      contactEmail: `pat-${n}@alerts.test`, adminName: 'Pat Banda', adminEmail: `pat-${n}@alerts.test`,
    });
    expect(res.status).toBe(202);
    for (let i = 0; i < 40 && sent.length === 0; i += 1) await sleep(50);
    expect(sent).toHaveLength(1);
    expect(sent[0].subject).toBe(FIXED_SUBJECT);
  });

  it('cannot be flooded: a burst of registrations produces one email per hour, summarised', async () => {
    alertsOn();
    await register();
    expect((await alerts.process()).sent).toBe(true);
    expect(sent).toHaveLength(1);

    for (let i = 0; i < 8; i += 1) await register();
    // Inside the hour: nothing, however often it is asked.
    for (let i = 0; i < 5; i += 1) expect((await alerts.process(new Date(Date.now() + 59 * 60 * 1000))).sent).toBe(false);
    expect(sent).toHaveLength(1);

    // After the hour: exactly one digest for everything new, even when asked concurrently.
    const later = new Date(Date.now() + HOUR + 60 * 1000);
    const results = await Promise.all([alerts.process(later), alerts.process(later), alerts.process(later), alerts.process(later)]);
    expect(results.filter((x) => x.sent)).toHaveLength(1);
    expect(sent).toHaveLength(2);
    expect(sent[1].text).toContain('8 new registrations are waiting');
    expect(sent[1].text).toContain('and 3 more'); // only five names are listed
    expect(sent[1].subject).toBe(FIXED_SUBJECT);
  });

  it('sends nothing when there is nothing new', async () => {
    alertsOn();
    expect(await alerts.process(new Date(Date.now() + 5 * HOUR))).toMatchObject({ sent: false, reason: 'nothing due' });
    expect(sent).toHaveLength(0);
  });

  it('ignores manual and already-reviewed registrations', async () => {
    alertsOn();
    await register({}, 'MANUAL');
    const done = await register();
    await prisma.customerRegistration.update({ where: { id: done.id }, data: { status: 'REJECTED' } });
    expect(await alerts.process()).toMatchObject({ sent: false, reason: 'nothing due' });
    expect(sent).toHaveLength(0);
  });
});

describe('what a stranger can put in the email', () => {
  it('shows a hostile company name as plain, harmless text and never in the subject', async () => {
    alertsOn();
    await register({
      tradingName: 'Acme <script>alert(1)</script> http://evil.example/pay www.evil.example boss@evil.example',
      legalName: 'Acme Hostile Limited',
    });
    expect((await alerts.process()).sent).toBe(true);
    const m = sent[0];
    expect(m.subject).toBe(FIXED_SUBJECT);
    expect(m.html).not.toContain('<script>');
    expect(m.html).toContain('&lt;script&gt;');
    for (const body of [m.text, m.html]) {
      expect(body).not.toContain('evil.example');
    }
    expect(m.text).toContain('[link]');
  });
});

describe('failures', () => {
  it('keeps the registrations as new, backs off, then retries and sends', async () => {
    alertsOn();
    failing = Object.assign(new Error('relay said no'), { code: 'EAUTH' });
    await register();

    expect(await alerts.process()).toMatchObject({ sent: false, reason: 'AUTH' });
    expect(await actionCount('REGISTRATION_ALERT_FAILED')).toBe(1);
    // Straight away: backing off, not hammering the relay.
    expect(await alerts.process(new Date(Date.now() + 5 * 60 * 1000))).toMatchObject({ sent: false, reason: 'nothing due' });
    // After the back-off it tries again, and fails again.
    expect(await alerts.process(new Date(Date.now() + 16 * 60 * 1000))).toMatchObject({ sent: false, reason: 'AUTH' });
    expect(await actionCount('REGISTRATION_ALERT_FAILED')).toBe(2);

    failing = null;
    const out = await alerts.process(new Date(Date.now() + 40 * 60 * 1000));
    expect(out).toMatchObject({ sent: true, newCount: 1 });
    expect(sent).toHaveLength(1);
    // Only a short code is recorded, never the provider's words.
    const failed = await prisma.platformAuditLog.findFirst({ where: { action: 'REGISTRATION_ALERT_FAILED' } });
    expect(failed.metadata).toEqual({ code: 'AUTH' });
  });

  it('reports a configuration problem by name without sending', async () => {
    alertsOn({ PUBLIC_APP_URL: '' });
    await register();
    expect(await alerts.process()).toMatchObject({ sent: false, reason: 'EMAIL_CONFIG' });
    expect(sent).toHaveLength(0);
  });
});

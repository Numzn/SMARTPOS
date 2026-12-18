'use strict';

/**
 * Each business's own ZRA tax device (VSDC).
 *
 * ZRA issues the tax number (TPIN), branch id and device serial to one taxpayer, so a business
 * connects with its own. This file stores those settings (password encrypted) and hands out the
 * connection that belongs to the business a request is for.
 *
 *  - The original business has no row: it keeps using the server settings (environment), exactly
 *    as before. Its settings are managed on the server, not on screen.
 *  - Every other business must save its own. Until it has, ZRA work for it fails with
 *    ZRA_NOT_CONFIGURED. It never falls back to another business's device: that would report one
 *    business's sales under another's tax number.
 *  - Connections are kept in memory per business and rebuilt whenever the saved settings change.
 */
const prisma = require('./prisma');
const { runAsSystem } = require('./tenantContext');
const { seal, unseal } = require('./secretBox');

const ORIGINAL_WORKSPACE = 'tenant_legacy_default';
const TTL_MS = 30 * 1000;

class ZraNotConfiguredError extends Error {
  constructor(detail) {
    super(
      detail ||
        'This business has not set up its ZRA tax device yet. An administrator can do this under ZRA Sync, \"Your ZRA tax device\".'
    );
    this.name = 'ZraNotConfiguredError';
    this.status = 409;
    this.code = 'ZRA_NOT_CONFIGURED';
  }
}

class ZraDeviceError extends Error {
  constructor(message, { status = 400, code = 'INVALID_INPUT', fields = {} } = {}) {
    super(message);
    this.name = 'ZraDeviceError';
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

// --- input checking -----------------------------------------------------------------------------

const BLOCKED_HOSTS = new Set(['metadata.google.internal', 'metadata', '0.0.0.0']);

/** Link-local and cloud-metadata addresses are never a tax device. Everything else (a LAN or local VSDC) is allowed. */
function isForbiddenHost(host) {
  const h = host.toLowerCase().replace(/^\[|\]$/g, '');
  if (BLOCKED_HOSTS.has(h)) return true;
  if (/^169\.254\./.test(h)) return true;
  if (/^fe[89ab][0-9a-f]:/.test(h)) return true;
  if (h === 'fd00:ec2::254') return true;
  return false;
}

function cleanUrl(raw) {
  let u;
  try {
    u = new URL(String(raw || '').trim());
  } catch {
    return { error: 'Enter the full address of the VSDC, for example http://192.168.1.20:8080.' };
  }
  if (u.protocol !== 'http:' && u.protocol !== 'https:') return { error: 'The address must start with http:// or https://.' };
  if (u.username || u.password) return { error: 'Do not put a login in the address. Use the username and password fields.' };
  if (isForbiddenHost(u.hostname)) return { error: 'That address cannot be used for a tax device.' };
  if (u.search || u.hash) return { error: 'Leave the address without ? or # parts.' };
  const out = `${u.protocol}//${u.host}${u.pathname.replace(/\/+$/, '')}`;
  if (out.length > 200) return { error: 'That address is too long.' };
  return { value: out };
}

/**
 * Checks what an administrator typed. `existing` is the saved row when updating, so a blank password
 * keeps the saved one.
 */
function validate(input, existing) {
  const fields = {};
  const body = input || {};
  const out = {};

  const url = cleanUrl(body.baseUrl);
  if (url.error) fields.baseUrl = url.error;
  else out.baseUrl = url.value;

  const basePath = String(body.basePath || '').trim().replace(/^\/+|\/+$/g, '');
  if (!/^[A-Za-z0-9/_.-]{0,100}$/.test(basePath)) fields.basePath = 'Use letters, numbers and / _ . - only.';
  else out.basePath = basePath;

  const username = String(body.username || '').trim();
  if (!username || username.length > 100) fields.username = 'Enter the VSDC username.';
  else out.username = username;

  const password = typeof body.password === 'string' ? body.password : '';
  if (password) {
    if (password.length > 200) fields.password = 'That password is too long.';
    else out.password = password;
  } else if (!existing) {
    fields.password = 'Enter the VSDC password.';
  }

  const tpin = String(body.tpin || '').trim();
  if (!/^\d{10}$/.test(tpin)) fields.tpin = 'A tax number (TPIN) has 10 digits.';
  else out.tpin = tpin;

  const bhfId = String(body.bhfId === undefined || body.bhfId === null || body.bhfId === '' ? '000' : body.bhfId).trim();
  if (!/^[A-Za-z0-9]{1,10}$/.test(bhfId)) fields.bhfId = 'The branch id is letters or numbers, up to 10.';
  else out.bhfId = bhfId;

  const dvcSrlNo = String(body.dvcSrlNo || '').trim();
  if (!/^[A-Za-z0-9._-]{1,50}$/.test(dvcSrlNo)) fields.dvcSrlNo = 'Enter the device serial number ZRA gave you.';
  else out.dvcSrlNo = dvcSrlNo;

  out.enabled = body.enabled === undefined ? true : body.enabled === true;

  if (Object.keys(fields).length) {
    throw new ZraDeviceError('Some details need fixing.', { fields });
  }
  return out;
}

// --- storage ------------------------------------------------------------------------------------

const getRow = (tenantId) => runAsSystem('zra device settings read', () => prisma.zraDeviceSettings.findFirst({ where: { tenantId } }));

/** What the browser may see: never the password, only whether one is saved. */
function publicView(row) {
  if (!row) return null;
  return {
    enabled: row.enabled,
    baseUrl: row.baseUrl,
    basePath: row.basePath,
    username: row.username,
    passwordSet: Boolean(row.passwordEnc),
    tpin: row.tpin,
    bhfId: row.bhfId,
    dvcSrlNo: row.dvcSrlNo,
    lastCheckAt: row.lastCheckAt,
    lastCheckOk: row.lastCheckOk,
    lastCheckMessage: row.lastCheckMessage,
    updatedAt: row.updatedAt,
  };
}

async function save(tenantId, input, actorId) {
  if (tenantId === ORIGINAL_WORKSPACE) {
    throw new ZraDeviceError('This business uses the tax device set up on the server. Ask the person who runs the server to change it.', {
      status: 409,
      code: 'MANAGED_BY_SERVER',
    });
  }
  const existing = await getRow(tenantId);
  const v = validate(input, existing);
  if (process.env.BUSINESS_TPIN && v.tpin === process.env.BUSINESS_TPIN) {
    throw new ZraDeviceError('That tax number is already registered to another business.', {
      status: 409,
      code: 'TPIN_IN_USE',
      fields: { tpin: 'That tax number is already registered to another business.' },
    });
  }
  const data = {
    enabled: v.enabled,
    baseUrl: v.baseUrl,
    basePath: v.basePath,
    username: v.username,
    tpin: v.tpin,
    bhfId: v.bhfId,
    dvcSrlNo: v.dvcSrlNo,
    updatedById: actorId || null,
    // A changed device must be checked again before anyone relies on it.
    lastCheckAt: null,
    lastCheckOk: null,
    lastCheckMessage: null,
  };
  if (v.password) data.passwordEnc = seal(v.password);
  try {
    const row = await runAsSystem('zra device settings save', () =>
      existing
        ? prisma.zraDeviceSettings.update({ where: { id: existing.id }, data })
        : prisma.zraDeviceSettings.create({ data: { ...data, tenantId, passwordEnc: seal(v.password) } })
    );
    forget(tenantId);
    return row;
  } catch (err) {
    if (err && err.code === 'P2002') {
      throw new ZraDeviceError('That tax number is already registered to another business.', {
        status: 409,
        code: 'TPIN_IN_USE',
        fields: { tpin: 'That tax number is already registered to another business.' },
      });
    }
    throw err;
  }
}

async function recordCheck(tenantId, ok, message) {
  await runAsSystem('zra device check result', () =>
    prisma.zraDeviceSettings.updateMany({
      where: { tenantId },
      data: { lastCheckAt: new Date(), lastCheckOk: ok, lastCheckMessage: String(message || '').slice(0, 300) },
    })
  );
}

// --- the connection each business uses ------------------------------------------------------------

const cache = new Map(); // tenantId -> { at, fingerprint, instance | null }
let factory = null;

/** Registered by services/vsdcService.js (which owns the connection class). */
function setFactory(fn) {
  factory = fn;
}

const fingerprint = (row) =>
  [row.enabled, row.baseUrl, row.basePath, row.username, row.passwordEnc, row.tpin, row.bhfId, row.dvcSrlNo].join('|');

function forget(tenantId) {
  cache.delete(tenantId);
}

/** Loads (or refreshes) a business's connection. A no-op for the original business. */
async function prime(tenantId) {
  if (!tenantId || tenantId === ORIGINAL_WORKSPACE) return;
  const hit = cache.get(tenantId);
  if (hit && Date.now() - hit.at < TTL_MS) return;
  let row;
  try {
    row = await getRow(tenantId);
  } catch (err) {
    console.warn('[zraDevice] could not read settings:', err.message);
    if (hit) hit.at = Date.now(); // keep serving the last known connection for another interval
    return;
  }
  if (!row || !row.enabled) {
    cache.set(tenantId, { at: Date.now(), fingerprint: null, instance: null, reason: row ? 'off' : 'missing' });
    return;
  }
  const fp = fingerprint(row);
  if (hit && hit.instance && hit.fingerprint === fp) {
    hit.at = Date.now();
    return;
  }
  let password;
  try {
    password = unseal(row.passwordEnc);
  } catch {
    cache.set(tenantId, { at: Date.now(), fingerprint: null, instance: null, reason: 'unreadable' });
    return;
  }
  cache.set(tenantId, { at: Date.now(), fingerprint: fp, instance: factory(row, password), reason: null });
}

/**
 * Refuse, before anything is written, work that must reach ZRA when this business has no usable tax
 * device. A sale started without one would reserve stock and then fail at the fiscal step.
 */
async function assertConfigured(tenantId) {
  if (!tenantId || tenantId === ORIGINAL_WORKSPACE) return;
  await prime(tenantId);
  instanceFor(tenantId);
}

/** The connection for a business, straight from memory. Throws when it has none, never returns another's. */
function instanceFor(tenantId) {
  const hit = cache.get(tenantId);
  if (!hit) throw new Error('ZRA settings for this business were not loaded (call prime first).');
  if (!hit.instance) {
    throw new ZraNotConfiguredError(
      hit.reason === 'off'
        ? 'The ZRA tax device is switched off for this business. An administrator can turn it on under ZRA Sync, \"Your ZRA tax device\".'
        : hit.reason === 'unreadable'
          ? 'The saved ZRA password could not be read. An administrator needs to enter it again under ZRA Sync, \"Your ZRA tax device\".'
          : undefined
    );
  }
  return hit.instance;
}

module.exports = {
  ORIGINAL_WORKSPACE,
  ZraNotConfiguredError,
  ZraDeviceError,
  validate,
  getRow,
  publicView,
  save,
  recordCheck,
  setFactory,
  prime,
  forget,
  instanceFor,
  assertConfigured,
};

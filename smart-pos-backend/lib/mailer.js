'use strict';

/**
 * Outgoing mail through one small module, so the provider can change without
 * touching platform code. Off by default (EMAIL_ENABLED=false): nothing is sent
 * and the manual invitation link stays the way to onboard a customer.
 *
 * SMTP goes through the NumzLab gateway relay (see /srv/numzgateway/docs/smtp-relay.md):
 * EMAIL_HOST is the relay address and EMAIL_TLS_SERVERNAME is the real Brevo
 * hostname, so the certificate is still fully verified.
 */
const nodemailer = require('nodemailer');

function readConfig(env = process.env) {
  return {
    enabled: env.EMAIL_ENABLED === 'true',
    provider: (env.EMAIL_PROVIDER || 'smtp').trim().toLowerCase(),
    host: (env.EMAIL_HOST || '').trim(),
    port: Number(env.EMAIL_PORT) || 0,
    secure: env.EMAIL_SECURE === 'true',
    user: env.EMAIL_USER || '',
    password: env.EMAIL_PASSWORD || '',
    from: (env.EMAIL_FROM || '').trim(),
    fromName: (env.EMAIL_FROM_NAME || 'NUMZ POS').trim(),
    timeoutMs: Number(env.EMAIL_TIMEOUT_MS) || 30000,
    tlsServerName: (env.EMAIL_TLS_SERVERNAME || '').trim(),
    appUrl: (env.PUBLIC_APP_URL || '').trim().replace(/\/+$/, ''),
    logLinks: env.EMAIL_LOG_LINKS === 'true',
  };
}

/** Throws a plain Error naming what is missing. Fails closed: nothing is sent. */
function assertReady(cfg = readConfig()) {
  const missing = [];
  if (!cfg.appUrl) missing.push('PUBLIC_APP_URL');
  if (cfg.appUrl) {
    let url;
    try {
      url = new URL(cfg.appUrl);
    } catch {
      missing.push('PUBLIC_APP_URL (not a valid URL)');
    }
    if (url && url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      missing.push('PUBLIC_APP_URL (must be https)');
    }
  }
  if (cfg.provider === 'smtp') {
    if (!cfg.host) missing.push('EMAIL_HOST');
    if (!cfg.port) missing.push('EMAIL_PORT');
    if (!cfg.from) missing.push('EMAIL_FROM');
    if (!cfg.user) missing.push('EMAIL_USER');
    if (!cfg.password) missing.push('EMAIL_PASSWORD');
  } else if (cfg.provider !== 'log') {
    missing.push('EMAIL_PROVIDER (must be smtp or log)');
  }
  if (missing.length) throw new Error(`EMAIL_CONFIG: missing ${missing.join(', ')}`);
}

// Tests replace the network sender here; production never sets it.
let senderOverride = null;
function setSenderForTests(fn) {
  senderOverride = fn;
}

/** Sends one message. Throws on failure; the caller decides about retries. */
async function send({ to, subject, text, html }, cfg = readConfig()) {
  assertReady(cfg);
  const message = {
    from: { name: cfg.fromName, address: cfg.from },
    to,
    subject,
    text,
    html,
  };
  if (senderOverride) return senderOverride(message, cfg);

  if (cfg.provider === 'log') {
    // Development only. The link is printed only when EMAIL_LOG_LINKS=true.
    console.log(`[email:log] to=${to} subject="${subject}"`);
    if (cfg.logLinks) console.log(text);
    return { accepted: [to], logged: true };
  }

  const transport = nodemailer.createTransport({
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    connectionTimeout: cfg.timeoutMs,
    greetingTimeout: cfg.timeoutMs,
    socketTimeout: cfg.timeoutMs,
    tls: cfg.tlsServerName ? { servername: cfg.tlsServerName } : undefined,
  });
  try {
    return await transport.sendMail(message);
  } finally {
    transport.close();
  }
}

module.exports = { readConfig, assertReady, send, setSenderForTests };

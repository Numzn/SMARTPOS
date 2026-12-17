'use strict';

/**
 * Outgoing mail through one small module, so the provider can change without
 * touching platform code. Off by default (EMAIL_ENABLED=false): nothing is sent
 * and the manual invitation link stays the way to onboard a customer.
 *
 * Modelled on EventPass's mail module (numzscan-app/api/src/v1/mail.js), which
 * reaches Brevo the same way: nodemailer, through the NumzLab gateway relay.
 * EMAIL_HOST is the relay's address and EMAIL_TLS_SERVERNAME is the name Brevo's
 * certificate carries, so the certificate is still checked in full. Never point
 * smtp-relay.brevo.com at the relay with extra_hosts or /etc/hosts: nodemailer
 * asks DNS first and would go straight to Brevo from the home address.
 *
 * Credentials come from the environment only. They are never logged. A bad
 * setting names the variable and never repeats its value.
 */
const { isIP } = require('node:net');
const nodemailer = require('nodemailer');

// One mailbox and nothing else. A comma, space or angle bracket could name
// several recipients or smuggle in a header, so they are refused, not escaped.
const MAILBOX = /^[^\s@,;<>"()[\]\\:]+@[^\s@,;<>"()[\]\\:]+\.[^\s@,;<>"()[\]\\:]+$/;
const HOSTNAME = /^(?=.{1,253}$)[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?(?:\.[A-Za-z0-9](?:[A-Za-z0-9-]{0,61}[A-Za-z0-9])?)+$/;

function isMailbox(value) {
  return typeof value === 'string' && value.length <= 254 && MAILBOX.test(value);
}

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

/** Throws an Error with code EMAIL_CONFIG that names what is wrong, never a value. */
function assertReady(cfg = readConfig()) {
  const problems = [];
  if (!cfg.appUrl) problems.push('PUBLIC_APP_URL');
  if (cfg.appUrl) {
    let url;
    try {
      url = new URL(cfg.appUrl);
    } catch {
      problems.push('PUBLIC_APP_URL (not a valid URL)');
    }
    if (url && url.protocol !== 'https:' && !(url.protocol === 'http:' && ['localhost', '127.0.0.1'].includes(url.hostname))) {
      problems.push('PUBLIC_APP_URL (must be https)');
    }
  }
  if (cfg.provider === 'smtp') {
    if (!cfg.host) problems.push('EMAIL_HOST');
    if (!cfg.port) problems.push('EMAIL_PORT');
    if (!cfg.user) problems.push('EMAIL_USER');
    if (!cfg.password) problems.push('EMAIL_PASSWORD');
    if (!cfg.from) problems.push('EMAIL_FROM');
    else if (!isMailbox(cfg.from)) problems.push('EMAIL_FROM (must be a single email address)');
    if (/[\r\n]/.test(cfg.fromName)) problems.push('EMAIL_FROM_NAME (must be one line)');
    if (cfg.tlsServerName && (!HOSTNAME.test(cfg.tlsServerName) || isIP(cfg.tlsServerName))) {
      problems.push('EMAIL_TLS_SERVERNAME (must be a host name)');
    } else if (cfg.host && isIP(cfg.host) && !cfg.tlsServerName) {
      // Through the relay the host is an address; the certificate still needs the real name.
      problems.push('EMAIL_TLS_SERVERNAME (required when EMAIL_HOST is an address)');
    }
  } else if (cfg.provider !== 'log') {
    problems.push('EMAIL_PROVIDER (must be smtp or log)');
  }
  if (problems.length) {
    throw Object.assign(new Error(`EMAIL_CONFIG: missing ${problems.join(', ')}`), { code: 'EMAIL_CONFIG' });
  }
}

const FAILURE_CODES = new Set(['TIMEOUT', 'AUTH', 'CONNECTION', 'REJECTED', 'TEMPORARY', 'UNKNOWN', 'DISABLED']);

/** A short, stable class for a failure. The provider's own message is never kept: it can quote the address. */
function failureCode(err) {
  if (FAILURE_CODES.has(err && err.code)) return err.code;
  if (err && (err.mailTimeout || err.code === 'ETIMEDOUT' || err.code === 'ESOCKETTIMEDOUT')) return 'TIMEOUT';
  if (err && err.code === 'EAUTH') return 'AUTH';
  if (err && ['ECONNECTION', 'ECONNREFUSED', 'ECONNRESET', 'ENOTFOUND', 'EDNS', 'ESOCKET', 'ETLS'].includes(err.code)) return 'CONNECTION';
  if (err && err.code === 'EENVELOPE') return 'REJECTED';
  const status = Number(err && err.responseCode);
  if (status >= 400 && status < 500) return 'TEMPORARY';
  if (status >= 500) return 'REJECTED';
  return 'UNKNOWN';
}

/** The address with its middle hidden: enough to recognise, not enough to reuse. */
function hideAddress(address) {
  const [local, domain] = String(address).split('@');
  if (!domain) return 'hidden';
  return `${local.slice(0, 1)}***@${domain}`;
}

/** What nodemailer is given. Exported so tests can check the relay settings. */
function transportOptions(cfg) {
  return {
    host: cfg.host,
    port: cfg.port,
    secure: cfg.secure,
    requireTLS: !cfg.secure,
    auth: { user: cfg.user, pass: cfg.password },
    connectionTimeout: cfg.timeoutMs,
    greetingTimeout: cfg.timeoutMs,
    socketTimeout: cfg.timeoutMs,
    ...(cfg.tlsServerName ? { tls: { servername: cfg.tlsServerName } } : {}),
  };
}

// Tests replace the network sender here; production never sets it.
let senderOverride = null;
function setSenderForTests(fn) {
  senderOverride = fn;
}

/** Sends one message. Throws an Error whose .code is a failure code; the caller decides about retries. */
async function send({ to, subject, text, html }, cfg = readConfig()) {
  assertReady(cfg);
  if (!isMailbox(to)) throw Object.assign(new Error('Recipient is not a single address'), { code: 'REJECTED' });
  const message = {
    from: { name: cfg.fromName, address: cfg.from },
    to,
    subject,
    text,
    html,
  };
  if (senderOverride) return senderOverride(message, cfg);

  if (cfg.provider === 'log') {
    // Development only: nothing leaves the server and the address is hidden.
    console.log(`[email:log] to=${hideAddress(to)} subject="${subject}"`);
    if (cfg.logLinks) console.log(text);
    return { accepted: [to], logged: true };
  }

  const transport = nodemailer.createTransport(transportOptions(cfg));
  let timer;
  const timeout = new Promise((_, reject) => {
    timer = setTimeout(() => reject(Object.assign(new Error('Mail send timed out'), { mailTimeout: true })), cfg.timeoutMs);
  });
  try {
    return await Promise.race([transport.sendMail(message), timeout]);
  } catch (err) {
    throw Object.assign(new Error('Mail send failed'), { code: failureCode(err), responseCode: err && err.responseCode });
  } finally {
    clearTimeout(timer);
    transport.close();
  }
}

module.exports = {
  readConfig,
  assertReady,
  send,
  setSenderForTests,
  isMailbox,
  failureCode,
  hideAddress,
  transportOptions,
};

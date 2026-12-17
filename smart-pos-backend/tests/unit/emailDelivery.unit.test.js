import { describe, it, expect, afterEach } from 'vitest';
import { invitationEmail, escapeHtml, plainLine } from '../../lib/emailTemplates.js';
import { readConfig, assertReady, isMailbox, failureCode, hideAddress, transportOptions } from '../../lib/mailer.js';

const SMTP_ENV = {
  EMAIL_PROVIDER: 'smtp',
  EMAIL_HOST: '10.99.2.1',
  EMAIL_PORT: '2525',
  EMAIL_TLS_SERVERNAME: 'smtp-relay.brevo.com',
  EMAIL_USER: 'relay-user',
  EMAIL_PASSWORD: 'relay-secret',
  EMAIL_FROM: 'no-reply@numz.site',
  PUBLIC_APP_URL: 'https://pos.lab.numz.site',
};

describe('email templates', () => {
  it('escape every value and keep the subject on one plain line', () => {
    const msg = invitationEmail({
      businessName: 'Acme <script>alert(1)</script>\r\nBcc: x@evil.test',
      inviteUrl: 'https://pos.lab.numz.site/invite/abc',
    });
    expect(msg.subject).not.toMatch(/[\r\n]/);
    expect(msg.html).not.toContain('<script>');
    expect(msg.html).toContain('&lt;script&gt;');
    expect(msg.text).toContain('https://pos.lab.numz.site/invite/abc');
  });

  it('state the 72-hour, single-use rule and never ask for a password', () => {
    const msg = invitationEmail({ businessName: 'Acme', inviteUrl: 'https://pos.lab.numz.site/invite/x' });
    expect(msg.text).toMatch(/works once and expires in 72 hours/);
    expect(msg.text).toMatch(/never ask for your password/);
  });

  it('has no tracking pixel or redirect', () => {
    const msg = invitationEmail({ businessName: 'Acme', inviteUrl: 'https://pos.lab.numz.site/invite/x' });
    expect(msg.html).not.toMatch(/<img/i);
  });

  it('escapeHtml and plainLine handle hostile input', () => {
    expect(escapeHtml(`"'&<>`)).toBe('&quot;&#39;&amp;&lt;&gt;');
    expect(plainLine('a\u0000b\nc', 50)).toBe('a b c');
    expect(plainLine('x'.repeat(500), 10)).toHaveLength(10);
  });
});

describe('mail configuration', () => {
  const saved = { ...process.env };
  afterEach(() => {
    for (const key of Object.keys(process.env)) if (!(key in saved)) delete process.env[key];
    Object.assign(process.env, saved);
  });

  it('is disabled unless EMAIL_ENABLED is exactly "true"', () => {
    expect(readConfig({}).enabled).toBe(false);
    expect(readConfig({ EMAIL_ENABLED: 'yes' }).enabled).toBe(false);
    expect(readConfig({ EMAIL_ENABLED: 'true' }).enabled).toBe(true);
  });

  it('accepts a complete SMTP setup through the relay', () => {
    expect(() => assertReady(readConfig(SMTP_ENV))).not.toThrow();
  });

  it('refuses a missing PUBLIC_APP_URL, and names it', () => {
    const cfg = readConfig({ ...SMTP_ENV, PUBLIC_APP_URL: '' });
    expect(() => assertReady(cfg)).toThrow(/EMAIL_CONFIG: missing PUBLIC_APP_URL/);
  });

  it('refuses a plain http public URL except on localhost', () => {
    expect(() => assertReady(readConfig({ ...SMTP_ENV, PUBLIC_APP_URL: 'http://pos.example.com' }))).toThrow(/must be https/);
    expect(() => assertReady(readConfig({ ...SMTP_ENV, PUBLIC_APP_URL: 'http://localhost:5173' }))).not.toThrow();
  });

  it('refuses SMTP without credentials or sender', () => {
    expect(() => assertReady(readConfig({ ...SMTP_ENV, EMAIL_PASSWORD: '', EMAIL_FROM: '' }))).toThrow(/EMAIL_PASSWORD/);
  });

  it('refuses an unknown provider', () => {
    expect(() => assertReady(readConfig({ ...SMTP_ENV, EMAIL_PROVIDER: 'carrier-pigeon' }))).toThrow(/EMAIL_PROVIDER/);
  });

  it('needs the real server name when the host is the relay address', () => {
    const cfg = readConfig({ ...SMTP_ENV, EMAIL_TLS_SERVERNAME: '' });
    expect(() => assertReady(cfg)).toThrow(/EMAIL_TLS_SERVERNAME \(required when EMAIL_HOST is an address\)/);
  });

  it('refuses a TLS server name that is an address, as EventPass does', () => {
    expect(() => assertReady(readConfig({ ...SMTP_ENV, EMAIL_TLS_SERVERNAME: '10.99.2.1' }))).toThrow(/must be a host name/);
    expect(() => assertReady(readConfig({ ...SMTP_ENV, EMAIL_TLS_SERVERNAME: 'not a host' }))).toThrow(/must be a host name/);
  });

  it('refuses a sender that is not one plain address', () => {
    for (const bad of ['a@b.zm, c@d.zm', 'Name <a@b.zm>', 'a@b.zm\nBcc: x@y.zm', 'nobody']) {
      expect(() => assertReady(readConfig({ ...SMTP_ENV, EMAIL_FROM: bad }))).toThrow(/EMAIL_FROM/);
    }
  });

  it('names the setting but never repeats its value', () => {
    try {
      assertReady(readConfig({ ...SMTP_ENV, EMAIL_PASSWORD: '', EMAIL_FROM: 'bad value;here' }));
    } catch (error) {
      expect(error.code).toBe('EMAIL_CONFIG');
      expect(error.message).not.toContain('bad value;here');
      expect(error.message).not.toContain('relay-secret');
    }
  });

  it('gives nodemailer the relay address, STARTTLS and the real certificate name', () => {
    const options = transportOptions(readConfig(SMTP_ENV));
    expect(options.host).toBe('10.99.2.1');
    expect(options.port).toBe(2525);
    expect(options.requireTLS).toBe(true);
    expect(options.tls).toEqual({ servername: 'smtp-relay.brevo.com' });
    expect(options.connectionTimeout).toBe(30000);
  });
});

describe('mail failures', () => {
  it('map to the same short codes EventPass records', () => {
    expect(failureCode({ code: 'EAUTH' })).toBe('AUTH');
    expect(failureCode({ code: 'ECONNREFUSED' })).toBe('CONNECTION');
    expect(failureCode({ code: 'ETLS' })).toBe('CONNECTION');
    expect(failureCode({ code: 'ETIMEDOUT' })).toBe('TIMEOUT');
    expect(failureCode({ mailTimeout: true })).toBe('TIMEOUT');
    expect(failureCode({ code: 'EENVELOPE' })).toBe('REJECTED');
    expect(failureCode({ responseCode: 451 })).toBe('TEMPORARY');
    expect(failureCode({ responseCode: 550 })).toBe('REJECTED');
    expect(failureCode(new Error('anything else'))).toBe('UNKNOWN');
  });

  it('keep an already-classified code', () => {
    expect(failureCode({ code: 'AUTH' })).toBe('AUTH');
    expect(failureCode({ code: 'TIMEOUT' })).toBe('TIMEOUT');
  });

  it('hide the middle of an address in logs', () => {
    expect(hideAddress('chanda@acme.zm')).toBe('c***@acme.zm');
    expect(hideAddress('no-at-sign')).toBe('hidden');
  });

  it('accept one mailbox only', () => {
    expect(isMailbox('chanda@acme.zm')).toBe(true);
    expect(isMailbox('a@b.zm,c@d.zm')).toBe(false);
    expect(isMailbox('<a@b.zm>')).toBe(false);
    expect(isMailbox('a@b')).toBe(false);
  });
});

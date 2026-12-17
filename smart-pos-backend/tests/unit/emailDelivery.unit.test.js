import { describe, it, expect, afterEach } from 'vitest';
import { invitationEmail, escapeHtml, plainLine } from '../../lib/emailTemplates.js';
import { readConfig, assertReady } from '../../lib/mailer.js';

const SMTP_ENV = {
  EMAIL_PROVIDER: 'smtp',
  EMAIL_HOST: '10.99.1.1',
  EMAIL_PORT: '2525',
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
});

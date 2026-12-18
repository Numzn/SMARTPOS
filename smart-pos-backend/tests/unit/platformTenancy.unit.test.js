import { describe, it, expect } from 'vitest';
import { evaluateTenantAccess } from '../../lib/tenancy.js';
import { generateInviteToken, hashToken, isWellFormedToken, INVITE_TTL_MS } from '../../lib/platformTokens.js';
import { checkPassword } from '../../lib/passwordPolicy.js';
import { validateRegistration, slugify, invitationStatus } from '../../services/platformService.js';

const m = (tenant, extra = {}) => ({
  isActive: true,
  role: 'MEMBER',
  createdAt: new Date('2026-01-01'),
  tenant: { id: 't1', slug: 's', status: 'ACTIVE', isLegacyDataOwner: true, ...tenant },
  ...extra,
});

describe('evaluateTenantAccess (central isolation gate)', () => {
  it('serves an active member of the active legacy tenant', () => {
    const r = evaluateTenantAccess([m({})]);
    expect(r.ok).toBe(true);
    expect(r.tenantId).toBe('t1');
  });
  it('refuses a user with no membership', () => {
    expect(evaluateTenantAccess([])).toMatchObject({ ok: false, code: 'TENANT_REQUIRED' });
    expect(evaluateTenantAccess(undefined)).toMatchObject({ ok: false, code: 'TENANT_REQUIRED' });
  });
  it('ignores inactive memberships', () => {
    expect(evaluateTenantAccess([m({}, { isActive: false })])).toMatchObject({ ok: false, code: 'TENANT_REQUIRED' });
  });
  it('refuses a suspended tenant even for its legacy owner', () => {
    expect(evaluateTenantAccess([m({ status: 'SUSPENDED' })])).toMatchObject({ ok: false, code: 'TENANT_SUSPENDED' });
  });
  it('serves any active business, not only the original one', () => {
    expect(evaluateTenantAccess([m({ isLegacyDataOwner: false })])).toMatchObject({ ok: true, tenantId: 't1' });
  });
  it('an explicitly requested tenant must be one the user belongs to', () => {
    expect(evaluateTenantAccess([m({})], 'other')).toMatchObject({ ok: false, code: 'TENANT_FORBIDDEN' });
    expect(evaluateTenantAccess([], 'other')).toMatchObject({ ok: false, code: 'TENANT_REQUIRED' });
    expect(evaluateTenantAccess([m({})], 't1').ok).toBe(true);
  });
  it('with several memberships and no request, takes the earliest active one', () => {
    const r = evaluateTenantAccess([
      m({ id: 'new', isLegacyDataOwner: false }, { createdAt: new Date('2025-01-01') }),
      m({ id: 'legacy' }),
    ]);
    expect(r.ok).toBe(true);
    expect(r.tenantId).toBe('new');
  });
  it('skips a suspended business when another membership is active', () => {
    const r = evaluateTenantAccess([
      m({ id: 'old', status: 'SUSPENDED' }, { createdAt: new Date('2025-01-01') }),
      m({ id: 'live' }),
    ]);
    expect(r).toMatchObject({ ok: true, tenantId: 'live' });
  });
  it('a request for a business the person belongs to is served; for one they do not, refused', () => {
    const memberships = [m({ id: 'new', isLegacyDataOwner: false }), m({ id: 'legacy' })];
    expect(evaluateTenantAccess(memberships, 'new')).toMatchObject({ ok: true, tenantId: 'new' });
    expect(evaluateTenantAccess(memberships, 'stranger')).toMatchObject({ ok: false, code: 'TENANT_FORBIDDEN' });
  });
});

describe('invitation tokens', () => {
  it('are 256-bit, URL-safe, unique, and recognisable', () => {
    const a = generateInviteToken();
    const b = generateInviteToken();
    expect(a).not.toBe(b);
    expect(a).toHaveLength(43);
    expect(isWellFormedToken(a)).toBe(true);
  });
  it('rejects malformed tokens before any database lookup', () => {
    for (const bad of ['', 'short', 'a'.repeat(44), '../etc/passwd', null, undefined, 42, `${'a'.repeat(42)}!`]) {
      expect(isWellFormedToken(bad)).toBe(false);
    }
  });
  it('hash is deterministic, hex SHA-256, and never equals the token', () => {
    const t = generateInviteToken();
    expect(hashToken(t)).toBe(hashToken(t));
    expect(hashToken(t)).toMatch(/^[0-9a-f]{64}$/);
    expect(hashToken(t)).not.toContain(t);
  });
  it('expire after 72 hours', () => {
    expect(INVITE_TTL_MS).toBe(72 * 60 * 60 * 1000);
  });
});

describe('invitationStatus', () => {
  const now = new Date('2026-06-01');
  const base = { usedAt: null, revokedAt: null, expiresAt: new Date('2026-06-05') };
  it('derives the lifecycle state', () => {
    expect(invitationStatus(base, now)).toBe('PENDING');
    expect(invitationStatus({ ...base, expiresAt: new Date('2026-05-30') }, now)).toBe('EXPIRED');
    expect(invitationStatus({ ...base, revokedAt: new Date() }, now)).toBe('REVOKED');
    expect(invitationStatus({ ...base, usedAt: new Date(), revokedAt: new Date() }, now)).toBe('ACCEPTED');
  });
});

describe('password policy', () => {
  it('requires length, not composition', () => {
    expect(checkPassword('short')).not.toEqual([]);
    expect(checkPassword('correct horse battery')).toEqual([]);
  });
  it('blocks common passwords, repeated characters, and the email name', () => {
    expect(checkPassword('Password123')).not.toEqual([]);
    expect(checkPassword('aaaaaaaaaaaa')).not.toEqual([]);
    expect(checkPassword('chanda-mwansa-2026', { email: 'chanda.mwansa@x.com' })).toEqual([]);
    expect(checkPassword('mychandaofficepass', { email: 'chanda@x.com' })).not.toEqual([]);
  });
  it('rejects non-strings', () => {
    expect(checkPassword(undefined)).not.toEqual([]);
  });
});

describe('registration validation and slugs', () => {
  const good = { legalName: 'Acme Trading Ltd', contactName: 'Chanda M', contactEmail: ' Chanda@Acme.ZM ' };
  it('defaults trading name, admin name and admin email, and lower-cases emails', () => {
    const { value, errors } = validateRegistration(good);
    expect(errors).toBeUndefined();
    expect(value).toMatchObject({
      tradingName: 'Acme Trading Ltd',
      adminName: 'Chanda M',
      adminEmail: 'chanda@acme.zm',
      contactEmail: 'chanda@acme.zm',
      country: 'ZM',
    });
  });
  it('reports every bad field', () => {
    const { errors } = validateRegistration({ legalName: 'A', contactName: '', contactEmail: 'nope', tpin: '!!', country: 'ZMB' });
    expect(Object.keys(errors)).toEqual(expect.arrayContaining(['legalName', 'contactName', 'contactEmail', 'tpin', 'country']));
  });
  it('slugifies safely', () => {
    expect(slugify('  Acme & Sons (Pty) Ltd. ')).toBe('acme-sons-pty-ltd');
    expect(slugify('Café Zambezi')).toBe('cafe-zambezi');
    expect(slugify('!!!')).toBe('customer');
    expect(slugify('x'.repeat(100)).length).toBeLessThanOrEqual(40);
  });
});

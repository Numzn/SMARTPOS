'use strict';

/**
 * Tenant access decision, kept pure so it can be unit-tested exhaustively and
 * so the single place that decides "may this request reach business data"
 * (middleware/auth.js) has no hidden inputs.
 *
 * A request is served only when the user has an ACTIVE membership in an
 * ACTIVE tenant. Every business table is tenant-keyed and every query is
 * filtered to the signed-in business (lib/tenantScope.js, plus database guards),
 * so any active business may trade. A suspended business is refused.
 *
 * WORKSPACE_NOT_AVAILABLE is kept for older clients; nothing returns it now.
 */

const CODES = Object.freeze({
  TENANT_REQUIRED: {
    status: 403,
    error: 'This account is not linked to a company workspace.',
  },
  TENANT_FORBIDDEN: {
    status: 403,
    error: 'You do not have access to the requested company workspace.',
  },
  TENANT_SUSPENDED: {
    status: 403,
    error: 'This company account is suspended. Please contact NUMZ support.',
  },
  WORKSPACE_NOT_AVAILABLE: {
    status: 403,
    error: 'Your company account is registered, but its workspace is not available yet.',
  },
});

/**
 * @param {Array} memberships rows with { isActive, role, createdAt, tenant: { id, slug, status, isLegacyDataOwner } }
 * @param {string|undefined} requestedTenantId optional explicit tenant (X-Tenant-Id)
 */
function evaluateTenantAccess(memberships, requestedTenantId) {
  // A membership with an end date (an Auditor's) stops working on that date, with no clean-up job needed.
  const now = Date.now();
  const active = (memberships || []).filter(
    (m) => m && m.isActive && m.tenant && !(m.endsAt && new Date(m.endsAt).getTime() <= now)
  );
  const fail = (code) => ({ ok: false, code, ...CODES[code] });

  if (requestedTenantId) {
    const chosen = active.find((m) => m.tenant.id === requestedTenantId);
    if (!chosen) return fail(active.length ? 'TENANT_FORBIDDEN' : 'TENANT_REQUIRED');
    return judge(chosen);
  }
  if (active.length === 0) return fail('TENANT_REQUIRED');

  const usable = (m) => m.tenant.status === 'ACTIVE';
  const ordered = [...active].sort((a, b) => new Date(a.createdAt) - new Date(b.createdAt));
  const chosen =
    ordered.find(usable) || ordered.find((m) => m.tenant.status === 'ACTIVE') || ordered[0];
  return judge(chosen);

  function judge(m) {
    if (m.tenant.status !== 'ACTIVE') return fail('TENANT_SUSPENDED');
    return { ok: true, membership: m, tenant: m.tenant, tenantId: m.tenant.id, tenantRole: m.role, staffRole: m.staffRole || null };
  }
}

module.exports = { CODES, evaluateTenantAccess };

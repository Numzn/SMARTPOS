'use strict';

/**
 * Branch codes are unique across the whole system (tills, shifts and sales point at a
 * branch by its code). So every business other than the original one keeps its own
 * codes apart by a short suffix taken from its id: "main~k3f9a2b1cd". The person never
 * types or sees the suffix; displayCode() strips it.
 *
 * The original business keeps plain codes ("main"), exactly as before.
 */
const { currentTenantId } = require('./tenantContext');

const ORIGINAL_WORKSPACE = 'tenant_legacy_default';
const SEPARATOR = '~';

const isOriginal = (tenantId) => !tenantId || tenantId === ORIGINAL_WORKSPACE;

function tenantKey(tenantId) {
  return String(tenantId).toLowerCase().replace(/[^a-z0-9]/g, '').slice(-10);
}

/** The stored code for a branch the person calls `code`, in this business. */
function branchCodeFor(tenantId, code) {
  const plain = displayCode(String(code));
  return isOriginal(tenantId) ? plain : `${plain}${SEPARATOR}${tenantKey(tenantId)}`;
}

/** The branch a request uses when it names none: this business's own "main" branch. */
function defaultBranchCode(tenantId = currentTenantId()) {
  return branchCodeFor(tenantId, 'main');
}

/** What the person sees: the code without the internal suffix. */
function displayCode(code) {
  const s = String(code == null ? '' : code);
  const at = s.indexOf(SEPARATOR);
  return at === -1 ? s : s.slice(0, at);
}

module.exports = { ORIGINAL_WORKSPACE, SEPARATOR, isOriginal, tenantKey, branchCodeFor, defaultBranchCode, displayCode };

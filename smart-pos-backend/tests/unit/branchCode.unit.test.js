import { describe, it, expect } from 'vitest';
import { createRequire } from 'node:module';

const req = createRequire(import.meta.url);
const { branchCodeFor, defaultBranchCode, displayCode, tenantKey } = req('../../lib/branchCode.js');
const context = req('../../lib/tenantContext.js');
const { scopeCreate } = req('../../lib/tenantScope.js');

const ORIGINAL = 'tenant_legacy_default';
const A = 'cmxtep5me0006lk9bz5cwr9wq';
const B = 'cmxtep5me0007lk9bz5cwr9xy';

describe('branch codes', () => {
  it('the original business keeps plain codes', () => {
    expect(defaultBranchCode(ORIGINAL)).toBe('main');
    expect(branchCodeFor(ORIGINAL, 'shop2')).toBe('shop2');
  });
  it('every other business gets codes that cannot meet another business\'s', () => {
    expect(defaultBranchCode(A)).toBe('main~9bz5cwr9wq');
    expect(defaultBranchCode(A)).not.toBe(defaultBranchCode(B));
    expect(branchCodeFor(A, 'shop2')).not.toBe(branchCodeFor(B, 'shop2'));
    expect(branchCodeFor(A, 'shop2')).not.toBe('shop2');
  });
  it('is stable: coding an already-coded branch does not stack suffixes', () => {
    expect(branchCodeFor(A, defaultBranchCode(A))).toBe(defaultBranchCode(A));
  });
  it('shows people the plain code', () => {
    expect(displayCode('main~9bz5cwr9wq')).toBe('main');
    expect(displayCode('main')).toBe('main');
    expect(displayCode(null)).toBe('');
  });
  it('the default follows the signed-in business', () => {
    expect(defaultBranchCode()).toBe('main'); // test runs as the original business
    expect(context.runWithTenant(A, () => defaultBranchCode())).toBe(defaultBranchCode(A));
  });
  it('uses the tail of the id, which is the random part', () => {
    expect(tenantKey(A)).toBe('9bz5cwr9wq');
  });
});

describe('a new row that names no branch', () => {
  it('goes to the business\'s own default branch, not to "main"', () => {
    const row = scopeCreate('Shift', { shiftNumber: 'S-1', userId: 'u1' }, A);
    expect(row.branchId).toBe(defaultBranchCode(A));
  });
  it('stays as the original business\'s "main" for the original business (left to the schema default)', () => {
    const row = scopeCreate('Shift', { shiftNumber: 'S-1', userId: 'u1' }, ORIGINAL);
    expect(row.branchId).toBeUndefined();
  });
  it('keeps a branch the caller named', () => {
    const row = scopeCreate('Shift', { shiftNumber: 'S-1', userId: 'u1', branchId: 'shop2~9bz5cwr9wq' }, A);
    expect(row.branchId).toBe('shop2~9bz5cwr9wq');
  });
});

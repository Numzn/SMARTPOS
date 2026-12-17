'use strict';

/**
 * Who is this database work being done for?
 *
 * The signed-in request's merchant (tenant) is carried alongside the request in
 * an AsyncLocalStorage, so it follows every await, timer and promise the request
 * starts without being passed around by hand. lib/tenantScope.js reads it to
 * filter every read and write to that merchant.
 *
 *  - runWithTenant(id, fn)  work for one merchant (set by sign-in middleware).
 *  - runAsSystem(why, fn)   deliberate cross-merchant work (timers, maintenance).
 *                           Named, so every use is greppable and reviewable.
 *  - No context at all      business data is refused (fail closed), except in the
 *                           test suite, which may name a fallback merchant.
 */
const { AsyncLocalStorage } = require('async_hooks');

const store = new AsyncLocalStorage();

function current() {
  return store.getStore() || null;
}

/**
 * Prisma queries are lazy: they only start when awaited. A function that returns
 * an unstarted query would therefore leave this context before it ever ran, and
 * the query would execute with no merchant. So anything thenable that comes back
 * is started here, inside the context.
 */
function inside(ctx, fn) {
  return store.run(ctx, () => {
    const result = fn();
    return result && typeof result.then === 'function' ? result.then((v) => v) : result;
  });
}

function runWithTenant(tenantId, fn) {
  if (typeof tenantId !== 'string' || !tenantId) {
    throw new Error('runWithTenant needs a tenant id');
  }
  return inside({ tenantId }, fn);
}

function runAsSystem(reason, fn) {
  if (typeof reason !== 'string' || !reason) {
    throw new Error('runAsSystem needs a reason, so every use can be reviewed');
  }
  return inside({ system: true, reason }, fn);
}

/**
 * Test-only convenience: the suite calls the database directly in many places
 * with no request around it. Honoured ONLY while vitest is running (it sets
 * VITEST; a production process never does) and only when the test config names a
 * merchant (TENANT_TEST_FALLBACK), so a real server can never silently adopt a
 * default merchant. NODE_ENV is not used: the test image runs as production.
 */
function testFallbackTenantId() {
  if (!process.env.VITEST) return null;
  return process.env.TENANT_TEST_FALLBACK || null;
}

/** The merchant to act for right now, or null (also null inside a system context). */
function currentTenantId() {
  const c = current();
  if (c && c.tenantId) return c.tenantId;
  if (c && c.system) return null;
  return testFallbackTenantId();
}

module.exports = { current, currentTenantId, runWithTenant, runAsSystem, testFallbackTenantId };

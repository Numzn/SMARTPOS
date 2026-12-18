const { defineConfig } = require('vitest/config');

module.exports = defineConfig({
  test: {
    environment: 'node',
    globals: false,
    // Seeds the role -> permission matrix on a migrate-only database (see the file).
    globalSetup: ['./tests/helpers/globalSetup.js'],
    testTimeout: 15000,
    hookTimeout: 30000,
    // Integration tests share one Postgres connection pool and mutate shared
    // rows (products/inventory) — run test files serially to avoid cross-file
    // interference, same reason validate-system.js runs as one sequential script.
    fileParallelism: false,
    // The suite calls the database directly, with no signed-in request around it.
    // Honoured only while vitest runs (lib/tenantContext.js); production never defaults.
    // The public sign-up puzzle is off for the many tests that post sign-ups; its own tests switch it on.
    env: { TENANT_TEST_FALLBACK: 'tenant_legacy_default', REGISTRATION_CHALLENGE: 'off' },
  },
});

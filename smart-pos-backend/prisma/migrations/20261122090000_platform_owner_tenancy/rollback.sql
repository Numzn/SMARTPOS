-- Rollback for 20261122090000_platform_owner_tenancy.
-- Safe because the migration only ADDED objects; no existing data is touched.
-- WARNING: this deletes all platform/customer registration, tenant,
-- membership, invitation and platform-audit data. Take a backup first.
--
-- Run (after stopping the backend that depends on the new schema):
--   psql "$DATABASE_URL" -f prisma/migrations/20261122090000_platform_owner_tenancy/rollback.sql
--   npx prisma migrate resolve --rolled-back 20261122090000_platform_owner_tenancy
-- then deploy the previous application version.

BEGIN;
DROP TABLE IF EXISTS "platform_audit_logs";
DROP TABLE IF EXISTS "platform_access";
DROP TABLE IF EXISTS "admin_invitations";
DROP TABLE IF EXISTS "tenant_memberships";
DROP TABLE IF EXISTS "tenants";
DROP TABLE IF EXISTS "customer_registrations";
DROP TYPE IF EXISTS "PlatformRole";
DROP TYPE IF EXISTS "MembershipRole";
DROP TYPE IF EXISTS "RegistrationSource";
DROP TYPE IF EXISTS "RegistrationStatus";
DROP TYPE IF EXISTS "TenantStatus";
COMMIT;

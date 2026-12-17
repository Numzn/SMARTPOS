-- Phase 3: every business has at least one Owner. For a business that has none
-- yet, its earliest active company administrator becomes the Owner. Nobody
-- loses anything: an Owner works as an administrator and can do all they could.
UPDATE "tenant_memberships"
SET "role" = 'OWNER'
WHERE "id" IN (
  SELECT DISTINCT ON ("tenantId") "id"
  FROM "tenant_memberships"
  WHERE "role" = 'TENANT_ADMIN' AND "isActive" = true
    AND "tenantId" NOT IN (
      SELECT "tenantId" FROM "tenant_memberships" WHERE "role" = 'OWNER' AND "isActive" = true
    )
  ORDER BY "tenantId", "createdAt", "id"
);

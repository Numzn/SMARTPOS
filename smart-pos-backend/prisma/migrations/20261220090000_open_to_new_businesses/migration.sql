-- Phase 6: open the system to new businesses.
--
-- Until now every business table defaulted its owning business ("tenantId") to the original
-- business. That was a migration aid: a row written by code that forgot to name its business
-- silently became the original business's. With other businesses trading, that would put one
-- business's record under another's name. The application stamps the signed-in business on every
-- write (lib/tenantScope.js); from here the database refuses a row that names none.
--
-- Rows that already exist are untouched. Only the default is removed.
DO $$
DECLARE
  r record;
  dropped integer := 0;
BEGIN
  FOR r IN
    SELECT table_name
    FROM information_schema.columns
    WHERE table_schema = 'public'
      AND column_name = 'tenantId'
      AND column_default LIKE '%tenant_legacy_default%'
  LOOP
    EXECUTE format('ALTER TABLE %I ALTER COLUMN "tenantId" DROP DEFAULT', r.table_name);
    dropped := dropped + 1;
  END LOOP;
  RAISE NOTICE 'removed the original-business default from % tables', dropped;
END $$;

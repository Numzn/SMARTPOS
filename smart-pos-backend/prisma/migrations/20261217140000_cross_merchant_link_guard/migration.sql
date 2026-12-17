-- Phase 2 backstop: the database itself refuses to mix merchants.
--
-- The application filters every query to the signed-in merchant and checks the
-- rows it connects (lib/tenantScope.js). That does not cover a foreign key set
-- by raw id, an update that re-points an existing row, raw SQL, or a plain bug.
-- This is the layer that cannot be talked round: on every business table, a trigger
--   * refuses a row whose foreign key points at a row owned by ANOTHER merchant
--     (a product in shop B pointing at a category of shop A), and
--   * refuses changing which merchant owns an existing row.
-- It runs inside whatever transaction the write belongs to, so rows created
-- earlier in the same transaction are visible to it, and raw SQL is covered too.
--
-- The rule is generated from the catalog, so it follows the real foreign keys.
-- After adding a business table or a foreign key, run:
--     SELECT smartpos_refresh_tenant_link_guards();
-- (a test fails if any such foreign key is left unguarded).

CREATE OR REPLACE FUNCTION smartpos_refresh_tenant_link_guards() RETURNS integer
LANGUAGE plpgsql AS $outer$
DECLARE
  -- Platform tables carry a "tenantId" that names the customer they are ABOUT; they are not guarded.
  platform_tables text[] := ARRAY['tenant_memberships','admin_invitations','email_outbox','platform_audit_logs'];
  child record;
  fk record;
  body text;
  fname text;
  made integer := 0;
BEGIN
  FOR child IN
    SELECT c.relname AS tbl, c.oid AS oid
    FROM pg_class c
    JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
    JOIN pg_attribute a ON a.attrelid = c.oid AND a.attname = 'tenantId' AND NOT a.attisdropped
    WHERE c.relkind = 'r' AND NOT (c.relname = ANY (platform_tables))
    ORDER BY c.relname
  LOOP
    fname := 'tg_' || child.tbl || '_tenant_guard';
    body := $b$
      IF TG_OP = 'UPDATE' AND NEW."tenantId" IS DISTINCT FROM OLD."tenantId" THEN
        RAISE EXCEPTION 'a record cannot be moved to another merchant' USING ERRCODE = '23514';
      END IF;
    $b$;

    FOR fk IN
      SELECT ca.attname AS child_col, pc.relname AS parent_tbl, pa.attname AS parent_col
      FROM pg_constraint k
      JOIN pg_class pc ON pc.oid = k.confrelid
      JOIN pg_attribute ca ON ca.attrelid = k.conrelid AND ca.attnum = k.conkey[1]
      JOIN pg_attribute pa ON pa.attrelid = k.confrelid AND pa.attnum = k.confkey[1]
      WHERE k.contype = 'f' AND k.conrelid = child.oid AND array_length(k.conkey, 1) = 1
        AND NOT (pc.relname = ANY (platform_tables))
        AND EXISTS (SELECT 1 FROM pg_attribute x WHERE x.attrelid = k.confrelid AND x.attname = 'tenantId' AND NOT x.attisdropped)
    LOOP
      body := body || format($b$
      IF NEW.%1$I IS NOT NULL AND NEW."tenantId" IS NOT NULL
         AND (TG_OP = 'INSERT' OR NEW.%1$I IS DISTINCT FROM OLD.%1$I)
         AND NOT EXISTS (SELECT 1 FROM %2$I p WHERE p.%3$I = NEW.%1$I AND p."tenantId" = NEW."tenantId") THEN
        RAISE EXCEPTION '%4$s.%1$s points at a record that belongs to another merchant' USING ERRCODE = '23503';
      END IF;
      $b$, fk.child_col, fk.parent_tbl, fk.parent_col, child.tbl);
    END LOOP;

    EXECUTE format('CREATE OR REPLACE FUNCTION %I() RETURNS trigger LANGUAGE plpgsql AS $g$ BEGIN %s RETURN NEW; END $g$', fname, body);
    EXECUTE format('DROP TRIGGER IF EXISTS tenant_link_guard ON %I', child.tbl);
    EXECUTE format('CREATE TRIGGER tenant_link_guard BEFORE INSERT OR UPDATE ON %I FOR EACH ROW EXECUTE FUNCTION %I()', child.tbl, fname);
    made := made + 1;
  END LOOP;
  RETURN made;
END
$outer$;

SELECT smartpos_refresh_tenant_link_guards();

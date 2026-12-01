-- Read-only Postgres role of the FutureMart SQL console (POST /api/lab/sql). Run as a SUPERUSER, on the
-- lab database, AFTER `npm run db:deploy -w apps/lab-api` (migration 20261201140000_teams_sql_console):
--
--   sudo -u postgres psql -d futuremart -v sql_password="<openssl rand -hex 24>" \
--        < /root/app/apps/lab-api/prisma/sql/sql-reader-role.sql   (stdin: the postgres user cannot read /root)
--
-- No extra quotes around the value: :'sql_password' quotes it itself (or the quotes become part of the password).
-- Idempotent: safe to run again (e.g. to rotate the password). Does not touch the app role `futuremart`.
-- Then set in apps/lab-api/.env:
--   LAB_SQL_DATABASE_URL=postgresql://futuremart_sql:<password>@127.0.0.1:5432/futuremart
--
-- What the role can do: SELECT on the per-tenant views of schema sql_lab (each view filters by the
-- tenant signed into the transaction by lab-api) — nothing else. Every session is read-only, has a
-- 3 s statement timeout and search_path = sql_lab; lab-api also sets these per transaction.

\set ON_ERROR_STOP on

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'futuremart_sql') THEN
    CREATE ROLE futuremart_sql LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10;
  END IF;
END $$;

ALTER ROLE futuremart_sql WITH LOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT NOREPLICATION NOBYPASSRLS CONNECTION LIMIT 10 PASSWORD :'sql_password';
ALTER ROLE futuremart_sql SET default_transaction_read_only = on;
ALTER ROLE futuremart_sql SET statement_timeout = '3s';
ALTER ROLE futuremart_sql SET idle_in_transaction_session_timeout = '10s';
ALTER ROLE futuremart_sql SET search_path = sql_lab;

-- Nothing in public (the real tables, with password hashes and every tenant) and no private schema.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM futuremart_sql;
REVOKE ALL ON ALL SEQUENCES IN SCHEMA public FROM futuremart_sql;
REVOKE ALL ON SCHEMA sql_lab_private FROM futuremart_sql;
REVOKE ALL ON ALL TABLES IN SCHEMA sql_lab_private FROM futuremart_sql;

DO $$
BEGIN
  EXECUTE format('GRANT CONNECT ON DATABASE %I TO futuremart_sql', current_database());
END $$;

-- The per-tenant views (created by the migration).
GRANT USAGE ON SCHEMA sql_lab TO futuremart_sql;
GRANT SELECT ON ALL TABLES IN SCHEMA sql_lab TO futuremart_sql;
GRANT EXECUTE ON FUNCTION sql_lab.current_tenant() TO futuremart_sql;

-- Check (expect: f | f | t):
SELECT r.rolsuper AS superuser,
       has_table_privilege('futuremart_sql', 'public.users', 'SELECT') AS can_read_public_users,
       has_table_privilege('futuremart_sql', 'sql_lab.orders', 'SELECT') AS can_read_sql_lab_orders
FROM pg_roles r WHERE r.rolname = 'futuremart_sql';

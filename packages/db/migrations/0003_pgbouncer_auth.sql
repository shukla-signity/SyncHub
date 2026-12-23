-- pgbouncer auth_query: lets pgbouncer authenticate app_rw and worker_rw without a copy of their
-- passwords in its userlist. pgbouncer logs in as `pgbouncer_auth` and calls pgbouncer.get_auth(),
-- which returns the SCRAM verifier from pg_shadow for those two roles only.
-- NOLOGIN here; the migrate CLI sets LOGIN + password from PGBOUNCER_AUTH_PASSWORD.
-- pg_shadow is readable only by superusers, so this needs a superuser migrator (as auth_lookup does).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'pgbouncer_auth') THEN
    CREATE ROLE pgbouncer_auth NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS;
  END IF;
END $$;--> statement-breakpoint
CREATE SCHEMA IF NOT EXISTS pgbouncer;--> statement-breakpoint
REVOKE ALL ON SCHEMA pgbouncer FROM PUBLIC;--> statement-breakpoint
GRANT USAGE ON SCHEMA pgbouncer TO pgbouncer_auth;--> statement-breakpoint

-- Allow-list, not deny-list: superusers, the migrator and any future role can never log in through
-- the pool unless they are added here on purpose.
CREATE FUNCTION pgbouncer.get_auth(p_usename text)
RETURNS TABLE (usename name, passwd text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.usename, s.passwd
  FROM pg_catalog.pg_shadow s
  WHERE s.usename = p_usename
    AND s.usename IN ('app_rw', 'worker_rw')
    AND NOT s.usesuper
$$;--> statement-breakpoint
REVOKE ALL ON FUNCTION pgbouncer.get_auth(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION pgbouncer.get_auth(text) TO pgbouncer_auth;

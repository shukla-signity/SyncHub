-- Roles for the two new services (ADR-026). NOLOGIN here; the migrate CLI sets LOGIN + password.
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ingestion_rw') THEN CREATE ROLE ingestion_rw NOLOGIN NOBYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'relay_rw') THEN CREATE ROLE relay_rw NOLOGIN NOBYPASSRLS; END IF;
END $$;--> statement-breakpoint
ALTER ROLE ingestion_rw NOBYPASSRLS;--> statement-breakpoint
ALTER ROLE relay_rw NOBYPASSRLS;--> statement-breakpoint

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['connections','connection_credentials','webhook_subscriptions','sync_state','sync_runs','webhook_receipts','raw_events','outbox_events'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;--> statement-breakpoint

-- The relay publishes for every tenant. These policies open the outbox to that one role only.
CREATE POLICY relay_read ON outbox_events FOR SELECT TO relay_rw USING (true);--> statement-breakpoint
CREATE POLICY relay_mark ON outbox_events FOR UPDATE TO relay_rw USING (true) WITH CHECK (true);--> statement-breakpoint

GRANT USAGE ON SCHEMA public TO ingestion_rw, relay_rw;--> statement-breakpoint

GRANT SELECT ON providers TO app_rw, worker_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON connections TO app_rw;--> statement-breakpoint
GRANT SELECT, UPDATE ON connections TO worker_rw;--> statement-breakpoint

-- The api stores tokens after OAuth but can never read the ciphertext back.
GRANT INSERT, UPDATE, DELETE ON connection_credentials TO app_rw;--> statement-breakpoint
GRANT SELECT (connection_id, tenant_id, master_key_version, expires_at) ON connection_credentials TO app_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON connection_credentials TO worker_rw;--> statement-breakpoint

GRANT SELECT, INSERT, UPDATE, DELETE ON webhook_subscriptions TO app_rw, worker_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON sync_state, sync_runs TO app_rw, worker_rw;--> statement-breakpoint
GRANT SELECT ON raw_events TO app_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON raw_events TO worker_rw;--> statement-breakpoint
GRANT SELECT, INSERT ON outbox_events TO app_rw, worker_rw;--> statement-breakpoint

-- Ingestion faces the internet: it can only add events. SELECT covers the ON CONFLICT target columns.
GRANT INSERT ON webhook_receipts, raw_events, outbox_events TO ingestion_rw;--> statement-breakpoint
GRANT SELECT (provider, account_ref, provider_event_id) ON webhook_receipts TO ingestion_rw;--> statement-breakpoint

GRANT SELECT ON outbox_events TO relay_rw;--> statement-breakpoint
GRANT UPDATE (published_at) ON outbox_events TO relay_rw;--> statement-breakpoint

-- Ingestion learns the tenant from the account named in a signature-verified webhook. Returns ids only.
-- Suspended companies keep receiving, so their data is not lost.
GRANT SELECT ON connections TO auth_lookup;--> statement-breakpoint
CREATE FUNCTION ingest_connection(p_provider text, p_account_ref text)
RETURNS TABLE (tenant_id uuid, connection_id uuid)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.tenant_id, c.id
  FROM connections c
  JOIN tenants t ON t.id = c.tenant_id AND t.status <> 'deleted'
  WHERE c.provider = p_provider AND c.account_ref = p_account_ref
    AND c.status NOT IN ('connecting', 'disconnected')
$$;--> statement-breakpoint

-- Cross-tenant cleanup of the duplicate check. The age is fixed so a caller cannot widen it.
GRANT SELECT (received_at), DELETE ON webhook_receipts TO auth_lookup;--> statement-breakpoint
CREATE FUNCTION prune_webhook_receipts() RETURNS bigint
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  WITH gone AS (DELETE FROM webhook_receipts WHERE received_at < now() - interval '30 days' RETURNING 1)
  SELECT count(*) FROM gone
$$;--> statement-breakpoint

ALTER FUNCTION ingest_connection(text, text) OWNER TO auth_lookup;--> statement-breakpoint
ALTER FUNCTION prune_webhook_receipts() OWNER TO auth_lookup;--> statement-breakpoint
REVOKE ALL ON FUNCTION ingest_connection(text, text), prune_webhook_receipts() FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION ingest_connection(text, text) TO ingestion_rw;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION prune_webhook_receipts() TO worker_rw;--> statement-breakpoint

-- Let the two new roles log in through pgbouncer (same allow-list as 0003).
CREATE OR REPLACE FUNCTION pgbouncer.get_auth(p_usename text)
RETURNS TABLE (usename name, passwd text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = pg_catalog AS $$
  SELECT s.usename, s.passwd
  FROM pg_catalog.pg_shadow s
  WHERE s.usename = p_usename
    AND s.usename IN ('app_rw', 'worker_rw', 'ingestion_rw', 'relay_rw')
    AND NOT s.usesuper
$$;--> statement-breakpoint

INSERT INTO providers (code, name, enabled) VALUES
  ('shopify', 'Shopify', true),
  ('stripe', 'Stripe', false),
  ('hubspot', 'HubSpot', false),
  ('google_sheets', 'Google Sheets', false),
  ('zendesk', 'Zendesk', false)
ON CONFLICT (code) DO NOTHING;

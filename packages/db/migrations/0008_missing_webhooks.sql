-- The setup sweep (ADR-032) looks for active connections that have no live webhook subscription at
-- the current address, in every company. SECURITY DEFINER like ingest_connection(): ids only, and
-- worker_rw still needs the tenant context to read or change anything.
-- Random order: if many connections keep failing, they cannot starve the others out of the 100.
GRANT SELECT (connection_id, status, address) ON webhook_subscriptions TO auth_lookup;--> statement-breakpoint
CREATE FUNCTION connections_missing_webhooks(p_provider text, p_address text)
RETURNS TABLE (tenant_id uuid, connection_id uuid)
LANGUAGE sql VOLATILE SECURITY DEFINER SET search_path = public AS $$
  SELECT c.tenant_id, c.id
  FROM connections c
  JOIN tenants t ON t.id = c.tenant_id AND t.status <> 'deleted'
  WHERE c.provider = p_provider AND c.status = 'active'
    AND NOT EXISTS (
      SELECT 1 FROM webhook_subscriptions s
      WHERE s.connection_id = c.id AND s.status = 'active' AND s.address = p_address
    )
  ORDER BY random()
  LIMIT 100
$$;--> statement-breakpoint
ALTER FUNCTION connections_missing_webhooks(text, text) OWNER TO auth_lookup;--> statement-breakpoint
REVOKE ALL ON FUNCTION connections_missing_webhooks(text, text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION connections_missing_webhooks(text, text) TO worker_rw;

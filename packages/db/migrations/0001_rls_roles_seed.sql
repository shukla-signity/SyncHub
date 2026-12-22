-- Roles. NOLOGIN here; the migrate CLI sets LOGIN + password from env (secrets never live in SQL).
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rw') THEN CREATE ROLE app_rw NOLOGIN NOBYPASSRLS; END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'worker_rw') THEN CREATE ROLE worker_rw NOLOGIN NOBYPASSRLS; END IF;
END $$;--> statement-breakpoint
ALTER ROLE app_rw NOBYPASSRLS;--> statement-breakpoint
ALTER ROLE worker_rw NOBYPASSRLS;--> statement-breakpoint

-- Row-Level Security on every tenant table. FORCE applies it to the table owner too.
-- current_setting(..., true) returns NULL when unset, so "no tenant" matches zero rows.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['tenant_settings','memberships','invitations','api_keys','audit_logs'] LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('ALTER TABLE %I FORCE ROW LEVEL SECURITY', t);
    EXECUTE format($p$CREATE POLICY tenant_isolation ON %I
      USING (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)
      WITH CHECK (tenant_id = nullif(current_setting('app.tenant_id', true), '')::uuid)$p$, t);
  END LOOP;
END $$;--> statement-breakpoint

-- Grants: least privilege. Platform tables are read/insert only for the app roles.
GRANT USAGE ON SCHEMA public TO app_rw, worker_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE, DELETE ON tenant_settings, memberships, invitations, api_keys TO app_rw, worker_rw;--> statement-breakpoint
GRANT SELECT, INSERT, UPDATE ON tenants, users TO app_rw;--> statement-breakpoint
GRANT SELECT ON tenants, users TO worker_rw;--> statement-breakpoint
GRANT SELECT ON roles, permissions, role_permissions TO app_rw, worker_rw;--> statement-breakpoint
-- audit_logs is append-only: no UPDATE or DELETE for anyone but the owner.
GRANT SELECT, INSERT ON audit_logs TO app_rw, worker_rw;--> statement-breakpoint
REVOKE UPDATE, DELETE, TRUNCATE ON audit_logs FROM app_rw, worker_rw, PUBLIC;--> statement-breakpoint

-- Seed system roles and permissions (fixed ids are not needed; names are the stable keys).
INSERT INTO roles (id, name, description) VALUES
  (gen_random_uuid(), 'owner', 'Full control, including billing and deleting the tenant'),
  (gen_random_uuid(), 'admin', 'Manage members, connections and settings'),
  (gen_random_uuid(), 'member', 'Use and edit data and mappings'),
  (gen_random_uuid(), 'viewer', 'Read-only access')
ON CONFLICT (name) DO NOTHING;--> statement-breakpoint
INSERT INTO permissions (id, key, description) VALUES
  (gen_random_uuid(), 'tenant:manage', 'Edit tenant settings and delete the tenant'),
  (gen_random_uuid(), 'members:read', 'List members'),
  (gen_random_uuid(), 'members:write', 'Invite, change and remove members'),
  (gen_random_uuid(), 'apikeys:read', 'List API keys'),
  (gen_random_uuid(), 'apikeys:write', 'Create and revoke API keys'),
  (gen_random_uuid(), 'connections:read', 'View connections'),
  (gen_random_uuid(), 'connections:write', 'Create and change connections'),
  (gen_random_uuid(), 'data:read', 'Read synced data'),
  (gen_random_uuid(), 'data:write', 'Edit mappings and trigger syncs'),
  (gen_random_uuid(), 'audit:read', 'Read the audit log')
ON CONFLICT (key) DO NOTHING;--> statement-breakpoint
INSERT INTO role_permissions (role_id, permission_id)
SELECT r.id, p.id FROM roles r JOIN permissions p ON
  r.name = 'owner'
  OR (r.name = 'admin'  AND p.key <> 'tenant:manage')
  OR (r.name = 'member' AND p.key IN ('members:read','apikeys:read','connections:read','data:read','data:write'))
  OR (r.name = 'viewer' AND p.key IN ('members:read','connections:read','data:read'))
ON CONFLICT DO NOTHING;

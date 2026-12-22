-- Auth tables are global (no tenant_id, no RLS). The api role needs full access to run Better Auth.
GRANT SELECT, INSERT, UPDATE, DELETE ON sessions, accounts, verifications, two_factors TO app_rw;--> statement-breakpoint

-- Some lookups must happen BEFORE a tenant is known (login, accepting an invite, API-key auth), but RLS
-- hides tenant rows until app.tenant_id is set. These narrow SECURITY DEFINER functions are the only
-- way around it. They run as `auth_lookup`, a NOLOGIN role that may bypass RLS, expose no secrets
-- beyond what the caller needs, and are executable only by the app roles.
-- (Creating a BYPASSRLS role needs a superuser migrator; document this for staging and prod.)
DO $$ BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'auth_lookup') THEN
    CREATE ROLE auth_lookup NOLOGIN BYPASSRLS;
  END IF;
END $$;--> statement-breakpoint
GRANT USAGE ON SCHEMA public TO auth_lookup;--> statement-breakpoint
GRANT SELECT ON memberships, invitations, api_keys, tenants, roles, permissions, role_permissions TO auth_lookup;--> statement-breakpoint

-- Companies a user belongs to (login: pick the active company).
CREATE FUNCTION auth_user_memberships(p_user_id uuid)
RETURNS TABLE (tenant_id uuid, tenant_name text, tenant_slug text, role_name text, status text)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT m.tenant_id, t.name, t.slug, r.name, m.status
  FROM memberships m
  JOIN tenants t ON t.id = m.tenant_id AND t.status <> 'deleted'
  JOIN roles r ON r.id = m.role_id
  WHERE m.user_id = p_user_id
  ORDER BY t.name
$$;--> statement-breakpoint

-- Role and permissions of one user in one company (checked on every request).
CREATE FUNCTION auth_membership_access(p_user_id uuid, p_tenant_id uuid)
RETURNS TABLE (role_name text, status text, permissions text[])
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT r.name, m.status,
         COALESCE((SELECT array_agg(p.key ORDER BY p.key) FROM role_permissions rp
                   JOIN permissions p ON p.id = rp.permission_id WHERE rp.role_id = r.id), '{}')
  FROM memberships m
  JOIN tenants t ON t.id = m.tenant_id AND t.status IN ('trial', 'active')
  JOIN roles r ON r.id = m.role_id
  WHERE m.user_id = p_user_id AND m.tenant_id = p_tenant_id
$$;--> statement-breakpoint

-- An invitation by the hash of its token (accepting an invite, before the user has any membership).
CREATE FUNCTION auth_invitation_by_hash(p_token_hash text)
RETURNS TABLE (id uuid, tenant_id uuid, email text, role_id uuid, role_name text, expires_at timestamptz, accepted_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT i.id, i.tenant_id, i.email, i.role_id, r.name, i.expires_at, i.accepted_at
  FROM invitations i JOIN roles r ON r.id = i.role_id
  WHERE i.token_hash = p_token_hash
$$;--> statement-breakpoint

-- An API key by its public prefix (the caller then verifies the secret against key_hash).
CREATE FUNCTION auth_api_key_by_prefix(p_prefix text)
RETURNS TABLE (id uuid, tenant_id uuid, key_hash text, scopes text[], expires_at timestamptz, revoked_at timestamptz)
LANGUAGE sql STABLE SECURITY DEFINER SET search_path = public AS $$
  SELECT k.id, k.tenant_id, k.key_hash, k.scopes, k.expires_at, k.revoked_at
  FROM api_keys k JOIN tenants t ON t.id = k.tenant_id AND t.status IN ('trial', 'active')
  WHERE k.prefix = p_prefix
$$;--> statement-breakpoint

ALTER FUNCTION auth_user_memberships(uuid) OWNER TO auth_lookup;--> statement-breakpoint
ALTER FUNCTION auth_membership_access(uuid, uuid) OWNER TO auth_lookup;--> statement-breakpoint
ALTER FUNCTION auth_invitation_by_hash(text) OWNER TO auth_lookup;--> statement-breakpoint
ALTER FUNCTION auth_api_key_by_prefix(text) OWNER TO auth_lookup;--> statement-breakpoint
REVOKE ALL ON FUNCTION auth_user_memberships(uuid), auth_membership_access(uuid, uuid), auth_invitation_by_hash(text), auth_api_key_by_prefix(text) FROM PUBLIC;--> statement-breakpoint
GRANT EXECUTE ON FUNCTION auth_user_memberships(uuid), auth_membership_access(uuid, uuid), auth_invitation_by_hash(text), auth_api_key_by_prefix(text) TO app_rw, worker_rw;

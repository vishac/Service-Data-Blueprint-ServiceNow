-- 001_init: CI Compass storage on PostgreSQL 16 (Azure Database for PostgreSQL Flexible Server).
--
-- Model: one table per record type. Each row keeps the application record as JSONB in `doc`,
-- with the columns that need constraints (keys, tenant, project, ordering, version) lifted out.
--
-- Tenancy: a tenant is a customer. Every customer-owned table has tenant_id NOT NULL and a
-- row-level security policy that only shows rows whose tenant_id is in the transaction's
-- `app.tenant_ids` setting. No setting = no rows (fail closed). Child tables reference their
-- project with (tenant_id, project_id), so a row can never point at another tenant's project.
--
-- Roles (created here if missing; the migration login must be allowed to create roles):
--   ci_compass_owner  NOLOGIN, owns every object. Not subject to RLS (not forced), so only
--                     migrations, imports and the SECURITY DEFINER scope function run as it.
--   ci_compass_app    NOLOGIN, what the running app uses (the pool does SET ROLE). Subject to
--                     RLS. DML only, no DDL; audit_logs is insert + select only.
-- The runtime login (a password user locally, the App Service managed identity on Azure) is
-- granted ci_compass_app by the operator: see docs/RUNBOOK.md.

DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_compass_owner') THEN
    CREATE ROLE ci_compass_owner NOLOGIN;
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'ci_compass_app') THEN
    CREATE ROLE ci_compass_app NOLOGIN;
  END IF;
END $$;

GRANT ci_compass_owner TO CURRENT_USER;
-- Objects go into the current schema: public by default, or PG_SCHEMA (the migration runner
-- creates it and sets search_path), so one server can host several environments side by side.
DO $$
BEGIN
  EXECUTE format('GRANT USAGE ON SCHEMA %I TO ci_compass_app', current_schema());
  EXECUTE format('GRANT CREATE, USAGE ON SCHEMA %I TO ci_compass_owner', current_schema());
END $$;
GRANT SELECT ON schema_migrations TO ci_compass_app; -- the health endpoint reads the schema version

SET ROLE ci_compass_owner;

-- ---------------------------------------------------------------- tenant scope helper
-- The transaction's tenant scope, from SET LOCAL app.tenant_ids = '<uuid>,<uuid>'.
CREATE FUNCTION app_current_tenants() RETURNS text[]
  LANGUAGE sql STABLE
AS $$
  SELECT COALESCE(
    string_to_array(NULLIF(current_setting('app.tenant_ids', true), ''), ','),
    '{}'::text[]
  )
$$;

-- ---------------------------------------------------------------- global tables (no tenant)
CREATE TABLE users (
  id          text PRIMARY KEY,
  doc         jsonb NOT NULL,
  ord         double precision NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now()
);
CREATE UNIQUE INDEX users_email_uq ON users (lower(doc->>'email'));

CREATE TABLE access_requests (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE azure_environment_config (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

-- Review decisions on the (single, global) ServiceNow governance queues. Keyed by item_key.
CREATE TABLE governance_review_decisions (
  item_key text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

-- Append-only: the app role can insert and read, never update or delete.
CREATE TABLE audit_logs (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX audit_logs_ord_idx ON audit_logs (ord);

-- ---------------------------------------------------------------- tenants
CREATE TABLE customers (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  doc         jsonb NOT NULL,
  ord         double precision NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT customers_tenant_is_self CHECK (tenant_id = id)
);
CREATE UNIQUE INDEX customers_code_uq ON customers (upper(doc->>'code'));

CREATE TABLE projects (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  doc         jsonb NOT NULL,
  ord         double precision NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT projects_tenant_id_uq UNIQUE (tenant_id, id)
);
CREATE INDEX projects_tenant_idx ON projects (tenant_id);

-- Tables that belong to exactly one project.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_members','project_charters','project_milestones','sprints',
                           'stories','project_risks','action_plans','cmdb_snapshots']
  LOOP
    EXECUTE format($f$
      CREATE TABLE %1$I (
        id          text PRIMARY KEY,
        tenant_id   text NOT NULL,
        project_id  text NOT NULL,
        doc         jsonb NOT NULL,
        ord         double precision NOT NULL DEFAULT 0,
        version     integer NOT NULL DEFAULT 1,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT %1$s_project_fk FOREIGN KEY (tenant_id, project_id)
          REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
      );
      CREATE INDEX %1$s_tenant_project_idx ON %1$I (tenant_id, project_id);
    $f$, t);
  END LOOP;
END $$;

-- Tables that belong to a customer and optionally to one of its projects.
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customer_table_exceptions','customer_scenarios']
  LOOP
    EXECUTE format($f$
      CREATE TABLE %1$I (
        id          text PRIMARY KEY,
        tenant_id   text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
        project_id  text NULL,
        doc         jsonb NOT NULL,
        ord         double precision NOT NULL DEFAULT 0,
        version     integer NOT NULL DEFAULT 1,
        created_at  timestamptz NOT NULL DEFAULT now(),
        updated_at  timestamptz NOT NULL DEFAULT now(),
        CONSTRAINT %1$s_project_fk FOREIGN KEY (tenant_id, project_id)
          REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
      );
      CREATE INDEX %1$s_tenant_idx ON %1$I (tenant_id);
    $f$, t);
  END LOOP;
END $$;

-- ---------------------------------------------------------------- row-level security
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['customers','projects','project_members','project_charters','project_milestones',
                           'sprints','stories','project_risks','action_plans','cmdb_snapshots',
                           'customer_table_exceptions','customer_scenarios']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ci_compass_app', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON users, access_requests, azure_environment_config, governance_review_decisions TO ci_compass_app;
GRANT SELECT, INSERT ON audit_logs TO ci_compass_app;
GRANT EXECUTE ON FUNCTION app_current_tenants() TO ci_compass_app;

-- ---------------------------------------------------------------- scope resolution
-- Which tenants a user may see. Runs as the owner (bypasses RLS) and returns only ids.
-- Admins: every customer. Others: customers they created, plus customers of projects they
-- manage, created or are a member of. Suspended or unknown users: none.
CREATE FUNCTION app_tenants_for_user(p_user text) RETURNS text[]
  LANGUAGE sql STABLE SECURITY DEFINER
AS $$
  WITH u AS (
    SELECT doc->>'role' AS role FROM users WHERE id = p_user AND doc->>'status' = 'approved'
  )
  SELECT COALESCE(array_agg(DISTINCT tid), '{}'::text[]) FROM (
    SELECT c.id AS tid FROM customers c, u WHERE u.role = 'admin'
    UNION
    SELECT c.id FROM customers c, u WHERE c.doc->>'createdBy' = p_user
    UNION
    SELECT p.tenant_id FROM projects p, u
      WHERE p.doc->>'managerId' = p_user OR p.doc->>'createdBy' = p_user
    UNION
    SELECT m.tenant_id FROM project_members m, u WHERE m.doc->>'userId' = p_user
  ) s
$$;
-- Pin the function's search_path to this schema (a SECURITY DEFINER function must not
-- resolve names through the caller's search_path).
DO $$
BEGIN
  EXECUTE format('ALTER FUNCTION app_tenants_for_user(text) SET search_path = %I, pg_temp', current_schema());
END $$;
REVOKE ALL ON FUNCTION app_tenants_for_user(text) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION app_tenants_for_user(text) TO ci_compass_app;

RESET ROLE;

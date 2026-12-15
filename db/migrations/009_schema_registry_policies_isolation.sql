-- Migration 009: Dynamic Schema Registry, JSONB Telemetry Profiles and Policy Enforcement Audit Logs.
-- Respects customer tenant isolation via PostgreSQL Row-Level Security.

SET ROLE ci_compass_owner;

-- 1. Discovered CMDB, Foundation and Custom (u_*) Table & Column Registry
CREATE TABLE discovered_schema_registry (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  table_name      text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'tableName', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT discovered_schema_registry_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX discovered_schema_registry_lookup_idx ON discovered_schema_registry (tenant_id, instance_id, table_name);

-- 2. Compact JSONB Telemetry Profiles per Table & Scan (O(scans x tables) bounded storage)
CREATE TABLE schema_telemetry_profiles (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  table_name      text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'tableName', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT schema_telemetry_profiles_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX schema_telemetry_profiles_lookup_idx ON schema_telemetry_profiles (tenant_id, instance_id, table_name, created_at DESC);

-- 3. Append-Only Audit Log for ServiceNow Recommended Policy Auto-Enablement
CREATE TABLE policy_enforcement_logs (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT policy_enforcement_logs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX policy_enforcement_logs_lookup_idx ON policy_enforcement_logs (tenant_id, instance_id, created_at DESC);

-- Row-Level Security + least-privilege grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'discovered_schema_registry',
    'schema_telemetry_profiles'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ci_compass_app', t);
  END LOOP;
END $$;

ALTER TABLE policy_enforcement_logs ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation ON policy_enforcement_logs TO ci_compass_app
  USING (tenant_id = ANY (app_current_tenants()))
  WITH CHECK (tenant_id = ANY (app_current_tenants()));
GRANT SELECT, INSERT ON policy_enforcement_logs TO ci_compass_app;

RESET ROLE;

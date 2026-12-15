-- Migration 008: Per-Project ServiceNow Instance Scope Bindings, Async Scan Job Queue,
-- and Project-Isolated Topology Cache (with Row-Level Security).

-- 1. Project <-> ServiceNow Instance Binding & Shared-PDI Scope Filters
CREATE TABLE project_instance_scopes (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  preferred_mode  text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'preferredMode', 'stateless_zero_copy')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_instance_scopes_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX project_instance_scopes_lookup_idx ON project_instance_scopes (tenant_id, project_id, instance_id);

-- 2. Async Background Scan Job Queue (prevents HTTP gateway timeouts on heavy CMDB scans)
CREATE TABLE scan_jobs (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  job_type        text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'jobType', 'cached_scan')) STORED,
  status          text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'status', 'queued')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scan_jobs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX scan_jobs_status_idx ON scan_jobs (tenant_id, project_id, instance_id, status, created_at DESC);

-- 3. Project/Instance-Isolated Cached Topology Snapshot (replaces single global currentCis)
CREATE TABLE scoped_topology_cache (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  instance_id     text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'instanceId', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT scoped_topology_cache_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX scoped_topology_cache_lookup_idx ON scoped_topology_cache (tenant_id, project_id, instance_id);

-- Row-Level Security for tenant isolation
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'project_instance_scopes',
    'scan_jobs',
    'scoped_topology_cache'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
  END LOOP;
END $$;

GRANT SELECT, INSERT, UPDATE, DELETE ON project_instance_scopes, scan_jobs, scoped_topology_cache TO ci_compass_app;

RESET ROLE;

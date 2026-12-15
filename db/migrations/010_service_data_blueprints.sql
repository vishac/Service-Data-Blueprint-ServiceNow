-- Migration 010: Service Data Blueprints, Exact Audit Runs and Stakeholder Tasks.
-- Respects customer tenant isolation via PostgreSQL Row-Level Security.

SET ROLE ci_compass_owner;

-- 1. Visual CMDB and CSDM Service Data Blueprints
CREATE TABLE IF NOT EXISTS data_blueprints (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  csdm_stage      text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'csdmStage', 'Foundation')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT data_blueprints_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS data_blueprints_lookup_idx ON data_blueprints (tenant_id, project_id, csdm_stage);

-- 2. Immutable Blueprint Audit Runs with Exact Universe Counts and ROI Metrics
CREATE TABLE IF NOT EXISTS blueprint_audit_runs (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  blueprint_id    text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'blueprintId', '')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blueprint_audit_runs_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS blueprint_audit_runs_lookup_idx ON blueprint_audit_runs (tenant_id, blueprint_id, created_at DESC);

-- 3. Stakeholder Data Quality Action Tasks ("My Actionable CIs")
CREATE TABLE IF NOT EXISTS blueprint_audit_tasks (
  id              text PRIMARY KEY,
  tenant_id       text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id      text NULL,
  blueprint_id    text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'blueprintId', '')) STORED,
  status          text NOT NULL GENERATED ALWAYS AS (COALESCE(doc->>'status', 'open')) STORED,
  doc             jsonb NOT NULL,
  ord             double precision NOT NULL DEFAULT 0,
  version         integer NOT NULL DEFAULT 1,
  created_at      timestamptz NOT NULL DEFAULT now(),
  updated_at      timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT blueprint_audit_tasks_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
CREATE INDEX IF NOT EXISTS blueprint_audit_tasks_lookup_idx ON blueprint_audit_tasks (tenant_id, project_id, status);

-- Row-Level Security and least-privilege grants
DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY[
    'data_blueprints',
    'blueprint_audit_runs',
    'blueprint_audit_tasks'
  ]
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format('DROP POLICY IF EXISTS tenant_isolation ON %I', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ci_compass_app', t);
  END LOOP;
END $$;

RESET ROLE;

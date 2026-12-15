-- 003_value_cases_ci_overrides: Value & ROI inputs per project, and CI inspector edits per
-- customer (tenant), optionally tied to a project. Same shape, tenancy and row-level security as
-- the 001 tables. Nothing here is ever written to ServiceNow: CI overrides are app-side notes over
-- the CMDB data read from it.
SET ROLE ci_compass_owner;

CREATE TABLE project_value_cases (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL,
  project_id  text NOT NULL,
  doc         jsonb NOT NULL,
  ord         double precision NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT project_value_cases_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
-- One value case per project.
CREATE UNIQUE INDEX project_value_cases_project_uq ON project_value_cases (tenant_id, project_id);

CREATE TABLE ci_overrides (
  id          text PRIMARY KEY,
  tenant_id   text NOT NULL REFERENCES customers (id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED,
  project_id  text NULL,
  doc         jsonb NOT NULL,
  ord         double precision NOT NULL DEFAULT 0,
  version     integer NOT NULL DEFAULT 1,
  created_at  timestamptz NOT NULL DEFAULT now(),
  updated_at  timestamptz NOT NULL DEFAULT now(),
  CONSTRAINT ci_overrides_project_fk FOREIGN KEY (tenant_id, project_id)
    REFERENCES projects (tenant_id, id) ON UPDATE CASCADE ON DELETE CASCADE DEFERRABLE INITIALLY DEFERRED
);
-- One override per CI per customer.
CREATE UNIQUE INDEX ci_overrides_ci_uq ON ci_overrides (tenant_id, (doc->>'ciId'));

DO $$
DECLARE t text;
BEGIN
  FOREACH t IN ARRAY ARRAY['project_value_cases','ci_overrides']
  LOOP
    EXECUTE format('ALTER TABLE %I ENABLE ROW LEVEL SECURITY', t);
    EXECUTE format(
      'CREATE POLICY tenant_isolation ON %I TO ci_compass_app
         USING (tenant_id = ANY (app_current_tenants()))
         WITH CHECK (tenant_id = ANY (app_current_tenants()))', t);
    EXECUTE format('GRANT SELECT, INSERT, UPDATE, DELETE ON %I TO ci_compass_app', t);
  END LOOP;
END $$;

RESET ROLE;

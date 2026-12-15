-- 006: product backlog shown in Admin > Product Backlog (src/server/backlog.ts).
-- Global like servicenow_write_settings and benchmark_consent: these rows are product work items,
-- not customer (tenant) data, so there is no tenant_id and no RLS. Only admins can read or change
-- them (requirePermission('canManageBacklog') on every route); every change is audit-logged by the app.
-- admin_backlog_meta holds one row recording that the one-time seed ran, so deleted seed items never return.
SET ROLE ci_compass_owner;

CREATE TABLE admin_backlog (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

CREATE TABLE admin_backlog_meta (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE, DELETE ON admin_backlog TO ci_compass_app;
GRANT SELECT, INSERT, UPDATE ON admin_backlog_meta TO ci_compass_app;

RESET ROLE;

-- 002: admin switch for writes from the app to ServiceNow (src/server/serviceNowWriteSettings.ts).
-- One row per app tenant id (today a single row, id 'default'). Global table like users: no RLS.
-- No row = the built-in default (writes on, through IRE).
SET ROLE ci_compass_owner;

CREATE TABLE servicenow_write_settings (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON servicenow_write_settings TO ci_compass_app;

RESET ROLE;

-- 005: per client instance, whether its contract allows anonymised scores to be pooled into the
-- cross-client benchmark (src/server/assuranceScores.ts). Opt-in: no row = never pooled.
-- Global like assurance_scores: no RLS. Changes are audit-logged by the app.
SET ROLE ci_compass_owner;

CREATE TABLE benchmark_consent (
  id text PRIMARY KEY, doc jsonb NOT NULL, ord double precision NOT NULL DEFAULT 0,
  version integer NOT NULL DEFAULT 1, created_at timestamptz NOT NULL DEFAULT now(), updated_at timestamptz NOT NULL DEFAULT now()
);

GRANT SELECT, INSERT, UPDATE ON benchmark_consent TO ci_compass_app;

RESET ROLE;
